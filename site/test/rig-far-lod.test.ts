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
