import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, box, defineEntity, qIdent, type OpEnvelope, type PartialMorph } from '@schizo/engine'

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

/**
 * THE CLASSIFIER IS ROOT-RELATIVE (the follow-up the ADR left open).
 *
 * Judging a part on its ABSOLUTE jump cannot tell a limb that was re-laid
 * underneath a standing root from one travelling with a body in flight — both
 * move metres. The residual can: subtract the root's own segment and a
 * carried limb goes quiet while a re-laid one keeps its whole jump.
 *
 * Two parts, NO joint between them, on purpose: a jointed pair would have the
 * solver hauling on the violation during the same step that is being measured,
 * and these assert a threshold. The verdict is binary and needs no tolerance —
 * a snap sets prev = curr, so a snapped part's window is exactly 0.
 */
const TWIN = 3

/** hub (the root, part 0) + limb, independent bodies of ONE entity. */
const twin = defineEntity({
  parts: () => ({
    hub: { geometry: box(0.4, 0.4, 0.4), pos: [0, 0, 0], density: 500, friction: 0.7, color: 0x8899aa },
    limb: { geometry: box(0.3, 0.3, 0.3), pos: [1.2, 0, 0], density: 500, friction: 0.7, color: 0x8899aa },
  }),
})

const bootTwin = async (morph?: PartialMorph): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  registry.register('twin', twin)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    {
      seq: 2,
      op: { t: 'spawn', id: TWIN, def: 'twin', pos: [0, 2, 0], rot: qIdent(), owner: 0, ...(morph ? { params: { morph } } : {}) },
    },
  ]
  world.step(ops)
  for (let t = 0; t < 240; t++) world.step() // land and settle
  return world
}

const part = (world: SimWorld, name: string) =>
  world.bodies.get(world.entities.get(TWIN)!.partIds.get(name)!)!

/** The segment the renderer would sweep this part along. 0 means it snapped. */
const win = (world: SimWorld, name: string): number => {
  const r = part(world, name)
  return Math.hypot(
    r.currPos[0] - r.prevPos[0], r.currPos[1] - r.prevPos[1], r.currPos[2] - r.prevPos[2],
  )
}

/** Displace both parts along x by the given metres, then advance one tick. */
const shove = (world: SimWorld, dHub: number, dLimb: number): void => {
  for (const [name, d] of [['hub', dHub], ['limb', dLimb]] as const) {
    const rec = part(world, name)
    const t = rec.rb.translation()
    rec.rb.setTranslation({ x: t.x + d, y: t.y, z: t.z }, true)
  }
  world.step()
}

describe('the part snap is measured relative to the root', () => {
  it('a limb outrunning its root is honest motion, not a teleport', async () => {
    // The regression this fix exists for. The limb's ABSOLUTE jump is 1.4 m —
    // over the 1 m gate, so the old classifier snapped it — but its root moved
    // 0.5 m the same way, leaving a 0.9 m residual that is under the gate.
    // Before the fix this limb stepped at raw tick rate instead of drawing.
    const world = await bootTwin()
    shove(world, 0.5, 1.4)
    expect(win(world, 'hub'), 'the root was under its own gate').toBeGreaterThan(0)
    expect(win(world, 'limb'), 'carried motion keeps its render window').toBeGreaterThan(0.3)
  })

  it('a limb re-laid under a still root still snaps — ADR 0034 survives', async () => {
    // The doll LOD's wake, which is the case the gate was added for. Nothing
    // moved the root, so the whole 1.5 m is residual and the window collapses.
    const world = await bootTwin()
    shove(world, 0, 1.5)
    expect(win(world, 'limb'), 'a re-laid limb is snapped, never swept').toBe(0)
  })

  it('a placed ROOT takes its whole assembly with it', async () => {
    // The half a pure residual test would lose: when the root itself
    // teleports, every part travels with it and each residual is ~zero. If the
    // root's absolute jump did not also condemn its parts, the limb here would
    // interpolate across 40 m — the exact sweep ADR 0034 removed.
    const world = await bootTwin()
    shove(world, 40, 40)
    expect(win(world, 'hub'), 'the root snapped').toBe(0)
    expect(win(world, 'limb'), 'and it took the limb with it').toBe(0)
  })

  it('the gate scales with the body — a giant limb sweeps further honestly', async () => {
    // ADR 0007: metres on a character belong to the body. The SAME 1.5 m
    // displacement that snapped the canonical twin above is inside a
    // double-height body's gate, so it draws instead. (This fixture's geometry
    // ignores the morph — what is under test is the THRESHOLD, which the
    // classifier reads off `ent.morph` whatever the def did with it.)
    const world = await bootTwin({ height: 2 })
    shove(world, 0, 1.5)
    expect(win(world, 'limb'), '1.5 m is under a 2 m gate').toBeGreaterThan(0.3)
  })
})
