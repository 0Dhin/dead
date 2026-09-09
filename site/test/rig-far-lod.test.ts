import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { DT, LocalSequencer, Registry, SimWorld, qIdent, type V3 } from '@schizo/engine'
import { PrimPools, RigRenderer } from '@schizo/client'
import { pawnView } from '@schizo/body'
import { registerAll } from './fixtures'

/**
 * The far-band bone LOD (`FAR_DROP_BONES` in render/rig.ts): a body past the
 * rig's far gate stops WRITING its sub-pixel prims — eyes, fingers, thumbs,
 * the shoulder caps — while still composing them, and the zero write is
 * latched so it lands once. Pinned here because the goldens can never see it:
 * they run with no LOD centre, where every body is band 0.
 */

const FAR: V3 = [0, 0.9, 70]
const NEAR: V3 = [0, 0.9, 6]

const scaleOf = (m: THREE.Matrix4): number => {
  const e = m.elements
  return Math.hypot(e[0]!, e[1]!, e[2]!) + Math.hypot(e[4]!, e[5]!, e[6]!) + Math.hypot(e[8]!, e[9]!, e[10]!)
}

describe('the far-band bone LOD', () => {
  it('drops the sub-pixel prims past the far gate, keeps the limbs, and brings them back near', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const rig = new RigRenderer(pools, { pawn: pawnView() })

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const me = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: me, client: 1, seat: '' })
    const far = seq.spawn('pawn', FAR, qIdent(), 0)
    world.step(seq.drain())

    const m = new THREE.Matrix4()
    const center: V3 = [0, 0, 0]
    // The far stride is 4; a dozen frames guarantees a posed far frame.
    for (let t = 0; t < 12; t++) {
      world.step()
      rig.frame(world, 1, DT, center)
    }
    expect(rig.lodBandOf(far)).toBe(2)
    expect(rig.lodBandOf(me)).toBe(0)

    // Far: the eye and a finger are drawn at zero scale; the arm is not.
    expect(pools.matrixOf(rig.vidOf(far, 'eyeL')!, m)).toBe(true)
    expect(scaleOf(m)).toBe(0)
    expect(pools.matrixOf(rig.vidOf(far, 'fingersR')!, m)).toBe(true)
    expect(scaleOf(m)).toBe(0)
    expect(pools.matrixOf(rig.vidOf(far, 'armL')!, m)).toBe(true)
    expect(scaleOf(m)).toBeGreaterThan(0.1)
    // The neck is deliberately kept — a gap under the head reads at any range.
    expect(pools.matrixOf(rig.vidOf(far, 'neck')!, m)).toBe(true)
    expect(scaleOf(m)).toBeGreaterThan(0.01)

    // Near: the same prims are drawn.
    expect(pools.matrixOf(rig.vidOf(me, 'eyeL')!, m)).toBe(true)
    expect(scaleOf(m)).toBeGreaterThan(0.01)

    // Walk the far body in: the latched zero clears on the first near write.
    const rec = world.bodies.get(world.entities.get(far)!.partIds.get('body')!)!
    rec.rb.setTranslation({ x: NEAR[0], y: NEAR[1], z: NEAR[2] }, true)
    for (let t = 0; t < 4; t++) {
      world.step()
      rig.frame(world, 1, DT, center)
    }
    expect(rig.lodBandOf(far)).toBe(0)
    expect(pools.matrixOf(rig.vidOf(far, 'eyeL')!, m)).toBe(true)
    expect(scaleOf(m)).toBeGreaterThan(0.01)
  })
})

/**
 * THE FAR BAND'S MOTION CADENCE (ADR 0126).
 *
 * A skipped frame GLIDES — the body's rigid delta is applied to every bone so
 * a strided body still moves (ADR 0088) — and the far band was exempt from
 * that only while the load governor was idle. Which meant the far field, where
 * the bodies are, started gliding the moment the machine was struggling:
 * measured live at `?mode=sandbox&horde=400` under shed 2, `glide` ran 359
 * times a frame for 2.79 ms against `pose`'s 35 calls and 2.03.
 *
 * The rule now is one line and the whole of it: **the shed may stretch how
 * often a far body is POSED, but not how often it MOVES.** Its silhouette
 * advances every `RIG_LOD_STRIDE_FAR` frames at every shed level — which at
 * shed 0 falls out as no glide at all (the pose stride already IS the far
 * stride, so the unshed path is untouched), and under shed 2 as three glides
 * per sixteen frames where it was fifteen.
 */
describe('the far band moves on the far stride, whatever the shed', () => {
  const cadence = async (loadShed: number): Promise<number> => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const rig = new RigRenderer(pools, { pawn: pawnView() })

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const me = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: me, client: 1, seat: '' })
    const far = seq.spawn('pawn', FAR, qIdent(), 0)
    world.step(seq.drain())

    const center: V3 = [0, 0, 0]
    // Settle: `inst.posed` has to be true before the stride can skip anything.
    for (let t = 0; t < 12; t++) {
      world.step()
      rig.frame(world, 1, DT, center)
    }
    expect(rig.lodBandOf(far)).toBe(2)
    rig.loadShed = loadShed

    // Walk it sideways by hand, a tenth of a metre a frame, and count how
    // often the DRAWN pelvis actually moves. Writing the sampled pose rather
    // than driving physics keeps the question to the rig: the body moves every
    // frame by construction, so anything less than every frame is the LOD.
    const rec = world.bodies.get(world.entities.get(far)!.partIds.get('body')!)!
    const m = new THREE.Matrix4()
    const vid = rig.vidOf(far, 'pelvis')!
    pools.matrixOf(vid, m)
    let last = m.elements[12]!
    let moved = 0
    for (let t = 0; t < 16; t++) {
      rec.prevPos[0] += 0.1
      rec.currPos[0] += 0.1
      rig.frame(world, 1, DT, center)
      pools.matrixOf(vid, m)
      const x = m.elements[12]!
      if (Math.abs(x - last) > 1e-6) moved++
      last = x
    }
    return moved
  }

  it('advances four times in sixteen frames at every shed level', async () => {
    // 16 / RIG_LOD_STRIDE_FAR. At shed 0 every one of those is a POSE and no
    // glide runs at all — the number that made this cheap. At shed 2 the pose
    // lands once and the glide fills the other three, which is the whole
    // change: same motion, a fifth of the work.
    expect(await cadence(0), 'unshed').toBe(4)
    expect(await cadence(1), 'shed 1').toBe(4)
    expect(await cadence(2), 'shed 2 — was every frame').toBe(4)
  })
})
