import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimState, Registry } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * FLIGHT IS A PITCHED BODY (ADR 0106) — the rig's fly move tips the whole
 * skeleton into the travel as a worn pack drives it forward, and lets it back
 * down when the pack cuts. Driven through the studio's own `fly forward`
 * scenario: `/studio/anim/?scenario=fly%20forward&t=240`.
 */

const up = new THREE.Vector3()
const fwd = new THREE.Vector3()
const right = new THREE.Vector3()
const scratch = new THREE.Vector3()

const run = async (until: number, name = 'fly forward'): Promise<{
  states: number[]; pitch: number[]; roll: number[]; hs: number[]
  fwdFrac: number[]; latFrac: number[]; thighFwd: number[]; thighLat: number[]; stage: Stage
}> => {
  const scenario = SCENARIOS.find((s) => s.name === name)!
  const registry = new Registry()
  for (const [n, def] of Object.entries(defs)) registry.register(n, def)
  registry.register('player', defs.pawn)
  const stage = await buildStage(scenario, new THREE.Scene(), { registry, views: { ...views, player: views.pawn } })
  const states: number[] = []
  const pitch: number[] = []
  const roll: number[] = []
  const hs: number[] = []
  const fwdFrac: number[] = []
  const latFrac: number[] = []
  const thighFwd: number[] = []
  const thighLat: number[] = []
  for (let t = 0; t <= until; t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const rec = stage.world.bodies.get(ent.partIds.values().next().value!)!
    const v = rec.rb.linvel()
    states.push(ent.animState)
    const sp = Math.hypot(v.x, v.z)
    hs.push(sp)
    const bones = stage.rig.boneWorldOf(stage.pawnId)!
    const pel = bones.get('pelvis')!
    up.set(0, 1, 0).transformDirection(pel)
    fwd.set(0, 0, -1).transformDirection(pel)
    fwd.y = 0
    fwd.normalize()
    right.set(-fwd.z, 0, fwd.x) // the body's RIGHT
    pitch.push((Math.atan2(up.dot(fwd), up.y) * 180) / Math.PI)
    roll.push((Math.atan2(up.dot(right), up.y) * 180) / Math.PI)
    fwdFrac.push(sp > 0.01 ? (v.x * fwd.x + v.z * fwd.z) / sp : 1)
    latFrac.push(sp > 0.01 ? (v.x * right.x + v.z * right.z) / sp : 0)
    scratch.set(0, -1, 0).transformDirection(bones.get('thighL')!)
    thighFwd.push(scratch.dot(fwd))
    thighLat.push(scratch.dot(right))
  }
  return { states, pitch, roll, hs, fwdFrac, latFrac, thighFwd, thighLat, stage }
}

describe('the flight pitch (ADR 0106)', () => {
  it('hangs upright climbing straight up, pitches into a cruise, and eases back on the cut', async () => {
    const tr = await run(340)
    // Thrusting straight up (t 64–100): declared FLY, no horizontal speed, no pitch.
    expect(tr.states[90]).toBe(AnimState.FLY)
    expect(Math.abs(tr.pitch[90]!), 'a vertical climb hangs upright').toBeLessThan(3)
    // Driving forward (from t 100): the body tips into the travel as the
    // speed builds — a lean of a real size by the time it is cruising.
    expect(tr.states[260]).toBe(AnimState.FLY)
    expect(tr.hs[260]!, 'the pack is driving it forward').toBeGreaterThan(4)
    expect(tr.pitch[260]!, 'the body pitches into the travel').toBeGreaterThan(18)
    expect(tr.pitch[260]!, 'but is not a diver').toBeLessThan(40)
    // Committing gradually: more lean at 260 than at 160.
    expect(tr.pitch[160]!).toBeLessThan(tr.pitch[260]! - 5)
    // The cut (t 280): a FALL, and the pitch EASES out rather than snapping —
    // still most of the way over a few frames later, gone within a second.
    // (The body spawns airborne and is FALL for its first ticks, so the cut
    // is the first FALL after the cruise.)
    const cut = tr.states.findIndex((s, t) => t > 200 && s === AnimState.FALL)
    expect(cut, 'letting go is a fall').toBeGreaterThan(275)
    expect(tr.pitch[cut + 4]!).toBeGreaterThan(tr.pitch[cut]! * 0.6)
    expect(Math.abs(tr.pitch[cut + 55]!)).toBeLessThan(3)
    tr.stage.dispose()
  })
})

describe('the flight leans into the TRAVEL, not the facing (ADR 0111)', () => {
  /**
   * The pawn flies where it LOOKS — thrust steering is look-relative and the
   * body's yaw is the player's — so travel and facing are independent. The
   * `fly drift` scenario burns forward, right, back and left at one fixed
   * look, which is the only place in the game those two come apart this far.
   */
  it('pitches forward, banks into a drift, and arches back on a reverse burn', async () => {
    const tr = await run(430, 'fly drift')
    // Each leg of the scenario, sampled where the drift has settled.
    const leg = (t: number) => ({
      fwd: tr.fwdFrac[t]!, lat: tr.latFrac[t]!, pitch: tr.pitch[t]!, roll: tr.roll[t]!,
      thighF: tr.thighFwd[t]!, thighL: tr.thighLat[t]!,
    })
    const f = leg(175)
    const r = leg(262)
    const b = leg(348)
    const l = leg(425)
    // The scenario really does fly the four directions.
    expect(f.fwd, 'the forward leg goes forward').toBeGreaterThan(0.9)
    expect(r.lat, 'the second leg drifts right').toBeGreaterThan(0.9)
    expect(b.fwd, 'the third burns backward').toBeLessThan(-0.9)
    expect(l.lat, 'the fourth drifts left').toBeLessThan(-0.9)

    // FORWARD: pitched into it, upright in roll, legs trailing behind.
    expect(f.pitch, 'a forward burn pitches into it').toBeGreaterThan(8)
    expect(Math.abs(f.roll), 'and does not bank').toBeLessThan(4)
    expect(f.thighF, 'the legs trail behind').toBeLessThan(0.05)

    // BACKWARD: THE REGRESSION. A lean taken off scalar speed leans forward
    // for all four directions; this one arches BACK, with the legs streaming
    // out in front of the body.
    expect(b.pitch, 'a reverse burn arches back').toBeLessThan(-8)
    expect(b.thighF, 'and streams its legs forward').toBeGreaterThan(0.4)

    // SIDEWAYS: banked INTO the drift, both ways, with the legs trailing out
    // the other side — and barely pitched at all, because none of the travel
    // is forward.
    expect(r.roll, 'a right drift banks right').toBeGreaterThan(6)
    expect(l.roll, 'a left drift banks left').toBeLessThan(-6)
    expect(r.thighL, 'the legs trail left of a right drift').toBeLessThan(-0.15)
    expect(l.thighL, 'and right of a left one').toBeGreaterThan(0.15)
    expect(Math.abs(r.pitch), 'a pure drift is not a dive').toBeLessThan(10)
    tr.stage.dispose()
  })
})
