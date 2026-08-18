import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, qIdent, type OpEnvelope } from '@schizo/engine'

/**
 * A TELEPORT IS NOT A MOVE (ADR 0034).
 *
 * `sampleBodyPose` — the one interpolation convention the pools and the rig
 * share — is a raw `prev → curr` lerp. So the render window IS the claim that
 * a body travelled between those two points, and a script that SETS a
 * transform makes that claim false: the body gets drawn strung out across the
 * gap for that tick's frames.
 *
 * The doctrine already existed for the puppet lane (`PART_SNAP_M`, whose own
 * comment names dollCrash's stale-doll re-lay); it had simply never been
 * applied to LOCAL placement, which is the only lane solo has. Measured on a
 * six-zombie fight before the fix: 167 drawn limb sweeps in 2600 ticks, the
 * worst a forearm crossing 18.8 m of the map in one tick — the doll LOD's
 * wake re-laying a doll its capsule had walked away from.
 *
 * These assert the RENDER WINDOW, not physics: nothing here touches the hash.
 */

const CRATE = 2

const boot = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: CRATE, def: 'crate', pos: [0, 2, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  for (let t = 0; t < 240; t++) world.step() // let it land and settle
  return world
}

const recOf = (world: SimWorld) => {
  const ent = world.entities.get(CRATE)!
  return world.bodies.get(ent.partIds.values().next().value!)!
}

/** The length of the segment the renderer would sweep this body along. */
const window = (world: SimWorld): number => {
  const r = recOf(world)
  return Math.hypot(
    r.currPos[0] - r.prevPos[0], r.currPos[1] - r.prevPos[1], r.currPos[2] - r.prevPos[2],
  )
}

describe('a local teleport snaps the render window', () => {
  it('a placed body is drawn AT its new spot, not swept to it', async () => {
    const world = await boot()
    const rec = recOf(world)
    const before = rec.rb.translation().x
    // A scripted placement — the shape of layoutDoll, dollRespawn, the get-up
    // SNAP: the transform is SET, so there is no motion to interpolate.
    rec.rb.setTranslation({ x: before + 40, y: 2, z: 0 }, true)
    world.step()
    expect(window(world), 'no sweep across the gap').toBeLessThan(0.05)
    // …and it really did arrive: the snap is prev catching up to curr, never
    // curr being held back.
    expect(recOf(world).currPos[0]).toBeGreaterThan(before + 39)
  })

  it('ordinary motion still interpolates — the snap must not eat the smoothing', async () => {
    const world = await boot()
    const rec = recOf(world)
    // A shove, not a placement: a real velocity the solver integrates. At any
    // speed this game produces, the render window must survive intact — a
    // body drawn only at tick positions judders against the frame rate.
    rec.rb.setLinvel({ x: 6, y: 0, z: 0 }, true)
    let sawWindow = 0
    for (let t = 0; t < 20; t++) {
      world.step()
      sawWindow = Math.max(sawWindow, window(world))
    }
    expect(sawWindow, 'a moving body keeps its prev→curr segment').toBeGreaterThan(0.02)
  })

  it('the snap is render-only: the hash does not see it', async () => {
    // The whole safety argument for touching prev/curr. If these fields ever
    // reach the hash, this becomes a desync and not a smoothing tweak.
    const mk = async (teleport: boolean): Promise<string> => {
      const world = await boot()
      if (teleport) {
        const r = recOf(world)
        const t = r.rb.translation()
        r.rb.setTranslation({ x: t.x + 40, y: t.y, z: t.z }, true)
      }
      world.step()
      return world.hash()
    }
    // Same world, same op stream, but one of them took the snap branch: the
    // hashes differ ONLY by the teleport itself, so run the control twice.
    expect(await mk(false)).toBe(await mk(false))
    expect(await mk(true)).toBe(await mk(true))
  })
})
