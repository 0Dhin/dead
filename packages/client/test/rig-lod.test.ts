import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { DT, LocalSequencer, Registry, SimWorld, neutralInput, qIdent, type V3 } from '@schizo/engine'
import { PrimPools } from '../src/render/pools'
import { RigRenderer } from '../src/render/rig'

/**
 * The rig's DISTANCE LOD (ADR 0009's render half): far bodies re-pose on a
 * stride and drop the raycast-backed passes. Two properties matter and both
 * are invisible in a screenshot, which is why they get a suite:
 *
 *  1. Passing NO lod center must change nothing — that is what keeps the
 *     golden poses byte-identical, so the LOD can never be blamed for a
 *     drifted digest.
 *  2. A strided pose must BANK the time it skipped. Every clock the driver
 *     integrates rides `dt`; hand it one frame's worth for four frames of
 *     travel and the gait runs at quarter speed under a body moving at full
 *     speed — the "far zombies' legs lag behind them" bug this pins.
 */

beforeAll(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

const boot = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const pools = new PrimPools(new THREE.Scene())
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, views)
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  // WALKING, because the gait phase is the clock these tests read and a
  // standing pawn never advances it.
  const walk = () => {
    const f = neutralInput()
    f.move = [0, 0, -1]
    world.setInput(1, f)
    world.step()
  }
  for (let t = 0; t < 90; t++) {
    walk()
    rig.frame(world, 1, DT)
  }
  return { world, rig, pawn, walk }
}

/** The gait phase is the clock the dt banking exists for. */
const phaseOf = (rig: RigRenderer, id: number): number =>
  (rig as unknown as { instances: Map<number, { phase: number }> }).instances.get(id)!.phase

describe('rig distance LOD', () => {
  it('is entirely OFF without a lod center — the golden contract', async () => {
    const { world, rig, pawn, walk } = await boot()
    const inst = (rig as unknown as { instances: Map<number, { far: boolean }> }).instances.get(pawn)!
    // A body parked 10 km away would be deep in the far band if the LOD were
    // consulted; with no center it must still pose at full detail every frame.
    for (let t = 0; t < 12; t++) {
      walk()
      rig.frame(world, 1, DT)
    }
    expect(inst.far, 'no center → never flagged far').toBe(false)
    const before = phaseOf(rig, pawn)
    rig.frame(world, 1, DT)
    expect(phaseOf(rig, pawn), 'and it poses every single call').not.toBe(before)
  }, 30_000)

  it('banks the dt it skips, so a strided gait keeps real time', async () => {
    const near: V3 = [0, 1.6, 2]
    // Two identical worlds, driven the same number of FRAMES over the same
    // wall time — one with the camera on top of the pawn (no striding), one
    // with it far away (strided). The gait phase must land in the same place:
    // the far one samples the pose coarsely, it does not run slow.
    const a = await boot()
    const b = await boot()
    const FRAMES = 48
    for (let t = 0; t < FRAMES; t++) {
      a.walk()
      a.rig.frame(a.world, 1, DT, near)
      b.walk()
      b.rig.frame(b.world, 1, DT, [0, 1.6, 400]) // deep in the far band
    }
    const phaseNear = phaseOf(a.rig, a.pawn)
    const phaseFar = phaseOf(b.rig, b.pawn)
    // Sampled coarsely, so not identical — but within one stride's worth of
    // travel, nowhere near the 4× shortfall dropping the dt produced.
    expect(phaseFar).toBeGreaterThan(phaseNear * 0.75)
    expect(phaseFar).toBeLessThan(phaseNear * 1.25)
  }, 30_000)

  it('drops the raycast-backed passes in the far band, and restores them near', async () => {
    const { world, rig, pawn, walk } = await boot()
    const inst = (rig as unknown as { instances: Map<number, { far: boolean }> }).instances.get(pawn)!
    let rays = 0
    const orig = world.raycast.bind(world)
    ;(world as unknown as { raycast: typeof world.raycast }).raycast = ((...args: Parameters<typeof world.raycast>) => {
      rays++
      return orig(...args)
    }) as typeof world.raycast

    // Count only the rays the RIG fires — the walking pawn's own sim script
    // raycasts every tick through the same world.raycast, and folding those
    // in once hid a 12-rays-per-pose rig cost behind sim noise.
    const rigFrame = (center: V3): number => {
      const before = rays
      rig.frame(world, 1, DT, center)
      return rays - before
    }

    // FAR: pose every frame it is offered (stride aside) and count rays.
    let farRays = 0
    for (let t = 0; t < 24; t++) {
      walk()
      farRays += rigFrame([0, 1.6, 400])
    }
    expect(inst.far, 'flagged far').toBe(true)

    let nearRays = 0
    for (let t = 0; t < 24; t++) {
      walk()
      nearRays += rigFrame([0, 1.6, 2])
    }
    expect(inst.far, 'back to near').toBe(false)
    // Near poses every frame AND probes every pose (ground + foot plants);
    // far poses a quarter as often and reuses its ground answer between.
    expect(farRays, `far ${farRays} rays vs near ${nearRays}`).toBeLessThan(nearRays / 2)
    // …and the far band drops the WALL probes too (ward + brace were 3 rays
    // per posed frame at any distance — the last per-frame rays a far body
    // paid). What survives far is the strided ground recheck alone, so the
    // bound is absolute, not relative: 24 far frames is 6 poses, one ground
    // recheck window, a couple of rays.
    expect(farRays, 'far band pays no wall probes').toBeLessThanOrEqual(3)
  }, 30_000)
})
