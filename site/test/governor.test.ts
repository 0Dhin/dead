import { describe, expect, it } from 'vitest'
import {
  GOV_COOL_PENALTY,
  GOV_DOWN_FRAMES,
  GOV_MAX_LEVEL,
  GOV_UP_FRAMES,
  PrimPools,
  RigRenderer,
  governorStep,
  mkGovernor,
} from '@schizo/client'
import { LocalAuthority } from '../../packages/client/src/net/authority'
import { DT, LocalSequencer, PILOT_SEAT, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import * as THREE from 'three'
import { registerAll } from './fixtures'
import { pawnView } from '@schizo/body'

/**
 * Phase 1 of the 120-fps campaign: the spiral clamp and the load governor.
 *
 * The live capture that motivated both (2026-08-25, staged 80-zombie press):
 * SIM 117.9 ms ×15 at 29 fps — the accumulator repaying fifteen 7.9 ms ticks
 * inside one frame, forever. The clamp caps the repayment; the governor
 * sheds render quality while the load lasts. Neither may touch the sim's
 * own behaviour — a tick is a tick, however many of them a frame steps.
 */

describe('the catch-up clamp', () => {
  const mkAuth = async () => {
    const registry = new Registry()
    registerAll(registry)
    return LocalAuthority.create({ registry })
  }

  it('steps at most twice per frame and SHEDS the refused debt', async () => {
    const auth = await mkAuth()
    const t0 = auth.world.tick
    // Half a second of debt — fifteen ticks under the old loop, the live ×15.
    const alpha = auth.step(0.5, neutralInput)
    expect(auth.world.tick - t0, 'capped at two ticks').toBe(2)
    // The debt is gone, not deferred: the next normal frame owes ~one tick,
    // not the thirteen the clamp refused.
    const t1 = auth.world.tick
    auth.step(DT * 1.001, neutralInput)
    expect(auth.world.tick - t1, 'a normal frame after the shed steps once').toBe(1)
    // The sub-tick remainder survives as the render alpha — shedding must
    // never pop the interpolation.
    expect(alpha).toBeGreaterThanOrEqual(0)
    expect(alpha).toBeLessThan(1)
  })

  it('an ordinary frame cadence is untouched', async () => {
    const auth = await mkAuth()
    const t0 = auth.world.tick
    for (let i = 0; i < 12; i++) auth.step(1 / 60, neutralInput)
    // 12 × 1/60 s owes exactly 12 ticks (floating slop at most reorders WHEN
    // within the window, never HOW MANY).
    expect(Math.abs(auth.world.tick - t0 - 12)).toBeLessThanOrEqual(1)
  })
})

describe('the load governor decision', () => {
  it('a single hitch never sheds; sustained overload does, one level at a time', () => {
    const g = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES - 1; i++) governorStep(g, true, false)
    expect(g.level, 'one frame short of the threshold').toBe(0)
    governorStep(g, true, false)
    expect(g.level, 'the threshold frame engages level 1').toBe(1)
    for (let i = 0; i < GOV_UP_FRAMES * 5; i++) governorStep(g, true, false)
    expect(g.level, 'clamped at the max').toBe(GOV_MAX_LEVEL)
  })

  it('recovery takes sustained calm, and a hot frame costs it a penalty rather than a restart', () => {
    const g = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES; i++) governorStep(g, true, false)
    expect(g.level).toBe(1)
    for (let i = 0; i < GOV_DOWN_FRAMES - 1; i++) governorStep(g, false, true)
    expect(g.level, 'one calm frame short holds the shed').toBe(1)
    governorStep(g, true, false) // the press flares again
    // A restart here would cost another GOV_DOWN_FRAMES of calm, and a machine
    // that hitches every few seconds would never release — measured as a
    // desktop stuck at L2 with the frame at a third of its budget. A flare
    // costs GOV_COOL_PENALTY frames, a half-second, and not one more.
    for (let i = 0; i < GOV_COOL_PENALTY; i++) governorStep(g, false, true)
    expect(g.level, 'the flare cost the recovery GOV_COOL_PENALTY frames').toBe(1)
    governorStep(g, false, true)
    expect(g.level, 'and not one frame more').toBe(0)
  })

  it('a load flickering across the threshold still accumulates', () => {
    // Two hot frames per calm one: hot climbs 2, bleeds 1 — a strict
    // consecutive counter would never fire, and a press is exactly this
    // ragged at its onset.
    const g = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES * 3; i++) {
      governorStep(g, true, false)
      governorStep(g, true, false)
      governorStep(g, false, false)
    }
    expect(g.level).toBeGreaterThanOrEqual(1)
  })
})

describe('the rig under shed', () => {
  const setup = async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: pawnView() }
    const rig = new RigRenderer(pools, views)
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const shed = seq.spawn('pawn', [1, 1.2, 0], qIdent(), 0)
    const mine = seq.spawn('pawn', [-1, 1.2, 0], qIdent(), 0)
    seq.submit({ t: 'possess', id: mine, client: 1, seat: PILOT_SEAT })
    world.step(seq.drain())
    return { world, rig, shed, mine }
  }
  /** How many of `frames` re-POSED the body. A posed frame changes the head's
   *  transform RELATIVE to the pelvis (the settle eases every joint, the idle
   *  breathes); a frame that only GLIDED the last pose (ADR 0088) carries both
   *  bones rigidly, so the relative transform holds to float precision. The
   *  head's world matrix alone stopped being the tell once skipped frames
   *  started moving the body. */
  const posedCount = (rig: RigRenderer, world: SimWorld, id: number, frames: number): number => {
    let n = 0
    let prev: number[] | null = null
    const rel = new THREE.Matrix4()
    const inv = new THREE.Matrix4()
    for (let t = 0; t < frames; t++) {
      world.step()
      rig.frame(world, 1, DT, [0, 1, 0])
      const bones = rig.boneWorldOf(id)
      const head = bones?.get('head')
      const pelvis = bones?.get('pelvis')
      if (!head || !pelvis) continue
      rel.multiplyMatrices(inv.copy(pelvis).invert(), head)
      const now = [...rel.elements]
      if (prev !== null && now.some((v, i) => Math.abs(v - prev![i]!) > 1e-9)) n++
      prev = now
    }
    return n
  }

  it('level 1 halves an unpossessed body’s pose rate — and never the player’s', async () => {
    const a = await setup()
    a.rig.loadShed = 1
    // Settling from the spawn drop, so a POSED frame always moves the bone.
    expect(posedCount(a.rig, a.world, a.shed, 10), 'shed body poses every other frame').toBeLessThanOrEqual(5)
    const b = await setup()
    b.rig.loadShed = 1
    expect(posedCount(b.rig, b.world, b.mine, 10), 'possessed body poses every frame').toBeGreaterThanOrEqual(9)
    // And at level 0 the same body is full-rate — the golden path's shape.
    const c = await setup()
    expect(posedCount(c.rig, c.world, c.shed, 10), 'no shed, no stride at band 0').toBeGreaterThanOrEqual(9)
  })
})
