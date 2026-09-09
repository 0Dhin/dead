import { describe, expect, it } from 'vitest'
import {
  GOV_COOL_PENALTY,
  GOV_DOWN_FRAMES,
  GOV_HI_MS,
  GOV_LO_MS,
  GOV_MAX_LEVEL,
  GOV_UP_FRAMES,
  PrimPools,
  RigRenderer,
  governorSignals,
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

/**
 * WHAT THE GOVERNOR IS ALLOWED TO READ (ADR 0126).
 *
 * Its two signals used to take `ticks >= 2` — the sim catching up — as
 * overload on its own, and its absence as the precondition for relaxing. At a
 * 60 Hz sim that predicate is very nearly "the frame rate is under 60", and a
 * frame can be over 16.7 ms for reasons this governor owns no lever for: the
 * render submit is the biggest row in the frame here (8–10 ms at LOW against
 * 3–7 for the sim). So a machine held under 60 by its renderer sheds pose
 * quality it did not need to lose, and — because the shed re-enables the far
 * band's glide — spends more than the shed saves.
 *
 * Measured live at `?mode=sandbox&horde=100` on a discrete desktop: level 2
 * for 287 consecutive frames while sim + rig + avatars ran at 5.8 ms of a
 * 15 ms allowance, with 4 % of frames stepping twice.
 */
describe('the governor reads only the work it can shed', () => {
  const CALM = GOV_LO_MS - 1 // 5.8 ms was the measurement; anything under the floor
  const BUSY = GOV_HI_MS + 1

  it('a machine slow for reasons it cannot fix is RELAXED, catch-up steps and all', () => {
    const s = governorSignals(2, CALM)
    expect(s.overloaded, 'nothing worth shedding').toBe(false)
    expect(s.relaxed, 'and so: release').toBe(true)
  })

  it('never sheds on that machine, and lets go of a level it already took', () => {
    const g = mkGovernor()
    // The live cadence: one frame in twenty-five steps twice, for ever.
    for (let i = 0; i < 5000; i++) {
      const sig = governorSignals(i % 25 === 0 ? 2 : 1, CALM)
      governorStep(g, sig.overloaded, sig.relaxed)
    }
    expect(g.level, 'a 39 %-of-budget machine is not degraded').toBe(0)

    // …and starting from a level it took during a real press, it comes back.
    const h = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES * 2 + 2; i++) governorStep(h, true, false)
    expect(h.level).toBe(GOV_MAX_LEVEL)
    for (let i = 0; i < GOV_DOWN_FRAMES * GOV_MAX_LEVEL + 100; i++) {
      const sig = governorSignals(i % 25 === 0 ? 2 : 1, CALM)
      governorStep(h, sig.overloaded, sig.relaxed)
    }
    expect(h.level, 'the release is reachable once the load is gone').toBe(0)
  })

  it('still sheds when the sheddable half is what is overrunning', () => {
    // Over the hard ceiling: overloaded whatever the tick count.
    expect(governorSignals(1, BUSY).overloaded).toBe(true)
    expect(governorSignals(1, BUSY).relaxed).toBe(false)
    // …and in the hysteresis band, a catch-up step is evidence again, because
    // now there IS something worth shedding.
    const mid = (GOV_LO_MS + GOV_HI_MS) / 2
    expect(governorSignals(2, mid).overloaded, 'behind, with work to shed').toBe(true)
    expect(governorSignals(1, mid).overloaded, 'keeping up: hold, do not shed').toBe(false)
    expect(governorSignals(1, mid).relaxed, 'and do not release either').toBe(false)

    const g = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES + 1; i++) {
      const sig = governorSignals(2, mid)
      governorStep(g, sig.overloaded, sig.relaxed)
    }
    expect(g.level, 'a real press still degrades on purpose').toBeGreaterThan(0)
  })

  it('the cool penalty still bites a genuinely hitchy machine', () => {
    // The property GOV_COOL_PENALTY exists for, restated against the signals:
    // a machine whose sheddable work is real and jittery holds its level.
    const g = mkGovernor()
    for (let i = 0; i < GOV_UP_FRAMES + 1; i++) governorStep(g, true, false)
    const level = g.level
    for (let i = 0; i < GOV_DOWN_FRAMES * 4; i++) {
      const busy = i % (GOV_COOL_PENALTY - 5) === 0
      const sig = governorSignals(busy ? 2 : 1, busy ? BUSY : GOV_LO_MS + 1)
      governorStep(g, sig.overloaded, sig.relaxed)
    }
    expect(g.level, 'never relaxed, so never released').toBe(level)
  })
})
