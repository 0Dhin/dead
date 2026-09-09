import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { DT, LocalSequencer, Registry, SimWorld, qIdent, type V3 } from '@schizo/engine'
import { PrimPools, RigRenderer } from '@schizo/client'
import { pawnView } from '@schizo/body'
import { registerAll } from './fixtures'

/**
 * A skipped frame GLIDES (ADR 0088). The LOD stride re-poses a body every 2nd
 * frame past 25 m and every 4th past 50 m, and the governor doubles that for
 * every non-possessed body under load; between poses the body used to hold
 * its frame and then jump. Now the last pose is carried to wherever the root
 * body has moved. Pinned here because the goldens never see a skipped frame:
 * without a LOD centre every body is band 0 and the governor is never set.
 */

const ORIGIN: V3 = [0, 0, 0]
const STEP = 0.02 // m per tick — a plausible walk, far below the teleport snap

async function stage(): Promise<{
  world: SimWorld
  pools: PrimPools
  rig: RigRenderer
  mid: number
  near: number
}> {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 11, localClient: 1 })
  const pools = new PrimPools(new THREE.Scene())
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, { pawn: pawnView() })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const me = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: me, client: 1, seat: '' })
  const mid = seq.spawn('pawn', [0, 0.9, 35], qIdent(), 0) // band 1: every 2nd frame
  const near = seq.spawn('pawn', [3, 0.9, 5], qIdent(), 0) // band 0: strided only under the governor
  world.step(seq.drain())
  return { world, pools, rig, mid, near }
}

const IDENTITY = new THREE.Matrix4()

/** Walk a parked body along +x by placement and record, per frame, where its
 *  pelvis is drawn, how far that sits from the sim capsule, and whether the
 *  frame was a glide (the cumulative glide is non-identity) or a full pose. */
function walk(
  world: SimWorld, pools: PrimPools, rig: RigRenderer, id: number, frames: number,
): { xs: number[]; offsets: number[]; glided: boolean[] } {
  const rec = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!
  const m = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const xs: number[] = []
  const offsets: number[] = []
  const glided: boolean[] = []
  for (let t = 0; t < frames; t++) {
    const c = rec.rb.translation()
    rec.rb.setTranslation({ x: c.x + STEP, y: c.y, z: c.z }, true)
    world.step()
    rig.frame(world, 1, DT, ORIGIN)
    pools.matrixOf(rig.vidOf(id, 'pelvis')!, m)
    p.setFromMatrixPosition(m)
    xs.push(p.x)
    offsets.push(p.x - rec.currPos[0])
    glided.push(!rig.glideCumOf(id)!.equals(IDENTITY))
  }
  return { xs, offsets, glided }
}

/** The two promises, asserted after a warm-up: no frame holds the body still
 *  (the old behaviour was an exact zero on every skipped frame), and a glided
 *  frame is a RIGID carry — the drawn pelvis keeps exactly the offset from
 *  the capsule it had the frame before. Posed frames may move that offset:
 *  the gait's pelvis roll updates on the stride, and that is the pose, not
 *  the glide. */
function assertGlides(r: { xs: number[]; offsets: number[]; glided: boolean[] }, from: number): void {
  let glides = 0
  for (let i = from; i < r.xs.length; i++) {
    expect(r.xs[i]! - r.xs[i - 1]!, `frame ${i} held`).toBeGreaterThan(0.001)
    if (r.glided[i]) {
      glides++
      expect(Math.abs(r.offsets[i]! - r.offsets[i - 1]!), `frame ${i} not a rigid carry`).toBeLessThan(1e-6)
    }
  }
  expect(glides, 'some frames glided').toBeGreaterThan(0)
}

describe('a skipped frame glides', () => {
  it('a mid-band body moves every frame, and a glided frame is a rigid carry of the last pose', async () => {
    const { world, pools, rig, mid } = await stage()
    const r = walk(world, pools, rig, mid, 40)
    expect(rig.lodBandOf(mid)).toBe(1)
    assertGlides(r, 21)
  })

  it('a near body under the governor glides too, and the cumulative glide is what the skinned tiers read', async () => {
    const { world, pools, rig, near } = await stage()
    rig.loadShed = 2 // stride 4 on every non-possessed body, band 0 included
    const r = walk(world, pools, rig, near, 40)
    expect(rig.lodBandOf(near)).toBe(0)
    assertGlides(r, 21)
    // Over four consecutive frames one is a full pose (cumulative glide reset
    // to identity) and three glide (it accumulates the body's motion).
    let identities = 0
    let moved = 0
    const rec = world.bodies.get(world.entities.get(near)!.partIds.get('body')!)!
    for (let t = 0; t < 4; t++) {
      const c = rec.rb.translation()
      rec.rb.setTranslation({ x: c.x + STEP, y: c.y, z: c.z }, true)
      world.step()
      rig.frame(world, 1, DT, ORIGIN)
      const cum = rig.glideCumOf(near)!
      if (cum.equals(new THREE.Matrix4())) identities++
      else if (Math.abs(cum.elements[12]!) > STEP * 0.5) moved++
    }
    expect(identities).toBe(1)
    expect(moved).toBe(3)
  })

  it('the far band moves on the far stride, at every shed level (ADR 0126)', async () => {
    // Past 50 m a jump between poses is about a pixel and the bodies are
    // many; the carry costs there and shows nothing. It used to be switched
    // ON by the shed, on the reasoning that a stride of 8 or 16 makes the
    // held jump grow — and that turned the far field, which is where the
    // bodies are, into the biggest row in `rig.frame` exactly when the
    // machine was already behind: 359 glides a frame for 2.79 ms at
    // `horde=400`, against 35 poses and 2.03 (ADR 0126).
    //
    // The rule now: the shed stretches how often a far body is POSED, never
    // how often it MOVES. Its silhouette advances every RIG_LOD_STRIDE_FAR
    // frames whatever the level — which at shed 0 is the pose itself, so
    // nothing glides and the unshed path is untouched.
    const { world, pools, rig, mid } = await stage()
    const rec = world.bodies.get(world.entities.get(mid)!.partIds.get('body')!)!
    rec.rb.setTranslation({ x: 0, y: 0.9, z: 70 }, true)
    const unshed = walk(world, pools, rig, mid, 40)
    expect(rig.lodBandOf(mid)).toBe(2)
    expect(unshed.glided.slice(21).some((g) => g), 'no glide in the far band unshed').toBe(false)
    // Four advances in sixteen frames — 16 / RIG_LOD_STRIDE_FAR — and the
    // frames between them hold, which is what makes it a quarter of the cost.
    const moves = (r: { xs: number[] }): number => {
      let n = 0
      for (let i = 24; i < 40; i++) if (r.xs[i]! - r.xs[i - 1]! > 0.001) n++
      return n
    }
    expect(moves(unshed), 'unshed: the pose stride IS the far stride').toBe(4)
    let carries = 0
    for (const level of [1, 2]) {
      rig.loadShed = level
      const shed = walk(world, pools, rig, mid, 40)
      expect(moves(shed), `shed ${level}`).toBe(4)
      // …and a frame that DID glide is still a rigid carry of the last pose,
      // which is the ADR 0088 promise this change must not touch. Compared
      // between successive UPDATES rather than successive frames: the frames
      // in between hold the drawn body while the capsule walks on, so the
      // offset drifts by a step each time and snaps back — which is the carry
      // working, not failing. Only glide→glide pairs are checked; a POSE may
      // legitimately move the offset, because the gait's pelvis roll is part
      // of the pose.
      const updates: number[] = []
      for (let i = 24; i < 40; i++) if (shed.xs[i]! - shed.xs[i - 1]! > 0.001) updates.push(i)
      for (let k = 1; k < updates.length; k++) {
        const a = updates[k - 1]!
        const b = updates[k]!
        if (!shed.glided[a] || !shed.glided[b]) continue
        carries++
        expect(Math.abs(shed.offsets[b]! - shed.offsets[a]!), `frame ${b} not a rigid carry`).toBeLessThan(1e-6)
      }
    }
    // Across the two levels: at shed 1 the updates alternate pose, glide (the
    // stride is 8 and the cadence 4); at shed 2 the stride is 16 and three
    // glides run between poses, which is where consecutive carries live.
    expect(carries, 'the shed does still glide, just not every frame').toBeGreaterThan(0)
  })

  it('a resting body never glides: one compare, and the cumulative glide stays identity', async () => {
    const { world, rig, mid } = await stage()
    for (let t = 0; t < 30; t++) {
      world.step()
      rig.frame(world, 1, DT, ORIGIN)
    }
    for (let t = 0; t < 12; t++) {
      world.step()
      rig.frame(world, 1, DT, ORIGIN)
      expect(rig.glideCumOf(mid)!.equals(IDENTITY), `frame ${t}`).toBe(true)
    }
  })
})
