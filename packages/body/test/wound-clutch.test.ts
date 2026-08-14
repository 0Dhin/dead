import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, qRotate, vAdd, type OpEnvelope, type V3 } from '@schizo/engine'
import type { PlayerState } from '../src'

/**
 * The wound clutch (combat-feel plan): after a solid hit, a hand goes to the
 * hurt while the body keeps balancing — and then LETS GO. Asserted as
 * geometry (the true hand point against the wound part) with physics-sized
 * tolerances, not byte-pins: these are motor-driven reaches and the exact
 * path is tuning, but "the hand gets there and releases" is the contract.
 *
 * Distances are hand-point to part CENTRE, so the floors differ per region
 * (a chest press bottoms out near 0.39 — half a torso + a wrist; a temple
 * hold near 0.16).
 */

const PAWN = 2

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 17, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ] as OpEnvelope[])
  for (let t = 0; t < 90; t++) world.step()
  return world
}

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

async function clutchRun(point: V3, expectPart: string): Promise<{ rest: number; best: number; end: number; side: string }> {
  const world = await mk()
  const ent = world.entities.get(PAWN)!
  const st = ent.state as unknown as PlayerState & { doll: { clutch: number; clutchPart: string; clutchRight: boolean } }
  const at = (n: string): V3 => {
    const rec = world.bodies.get(ent.partIds.get(n)!)!
    return [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
  }
  // The true hand point: the forearm box runs elbow→fingertip, so the hand
  // is its far end — half its length down its own −Y.
  const handAt = (side: string): V3 => {
    const rec = world.bodies.get(ent.partIds.get(`foreArm${side}`)!)!
    return vAdd(
      [rec.currPos[0], rec.currPos[1], rec.currPos[2]],
      qRotate([rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3]], [0, -0.17, 0]),
    )
  }
  const c = world.bodies.get(ent.partIds.get('body')!)!.currPos
  world.step([{ seq: 900, op: {
    t: 'hit', target: PAWN, part: 'body',
    point: [c[0] + point[0], c[1] + point[1], c[2] + point[2]], dir: [0, 0, -1],
    amount: 8, impulse: 12, kind: 'bullet', source: 99,
  } }])
  expect(st.doll.clutchPart, 'the hit latched the expected part').toBe(expectPart)
  const side = st.doll.clutchRight ? 'R' : 'L'
  const wound = st.doll.clutchPart
  const rest = dist(handAt(side), at(wound))
  let best = Infinity
  let end = 0
  for (let t = 0; t < 95; t++) {
    world.step()
    const d = dist(handAt(side), at(wound))
    if (t < 66) best = Math.min(best, d)
    end = d
  }
  return { rest, best, end, side }
}

describe('the wound clutch', () => {
  it('a chest hit brings the near hand to the chest, then releases', async () => {
    const r = await clutchRun([0.12, 0.35, 0.3], 'torso')
    expect(r.side, 'right-side hit → right hand').toBe('R')
    expect(r.best, `hand closed from ${r.rest.toFixed(2)} to ${r.best.toFixed(2)}`).toBeLessThan(0.45)
    expect(r.best).toBeLessThan(r.rest - 0.1) // a real reach, not rest-pose noise
    expect(r.end, 'the hand lets go after the window').toBeGreaterThan(r.best + 0.08)
  }, 60_000)

  it('a head hit brings a hand to the head — the long reach arrives', async () => {
    // (The SHIPPED game's HEADSHOT_LETHAL kills before a standing clutch can
    // play — content/pawn/tuning.ts; the framework default this world runs is
    // non-lethal, where the reach still earns its keep.)
    const r = await clutchRun([0, 0.75, 0.1], 'head')
    expect(r.rest).toBeGreaterThan(0.8) // hands hang nowhere near the head
    expect(r.best, 'the temple hold arrives').toBeLessThan(0.35)
    expect(r.end).toBeGreaterThan(0.6) // and releases back down
  }, 60_000)

  it('a thigh hit presses without the lift-away (the bug the probe caught)', async () => {
    // The hands already hang AT the thighs: a clutch that lifts the arm first
    // carried the hand 0.4 m AWAY from the wound before returning (measured,
    // pre-fix). The whole window must stay near the wound.
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const st = ent.state as unknown as PlayerState & { doll: { clutchPart: string; clutchRight: boolean } }
    const c = world.bodies.get(ent.partIds.get('body')!)!.currPos
    world.step([{ seq: 900, op: {
      t: 'hit', target: PAWN, part: 'body',
      point: [c[0] - 0.1, c[1] - 0.35, c[2] + 0.2], dir: [0, 0, -1],
      amount: 8, impulse: 12, kind: 'bullet', source: 99,
    } }])
    expect(st.doll.clutchPart).toBe('thighL')
    const at = (n: string): V3 => {
      const rec = world.bodies.get(ent.partIds.get(n)!)!
      return [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
    }
    const handAt = (): V3 => {
      const rec = world.bodies.get(ent.partIds.get('foreArmL')!)!
      return vAdd(
        [rec.currPos[0], rec.currPos[1], rec.currPos[2]],
        qRotate([rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3]], [0, -0.17, 0]),
      )
    }
    let worst = 0
    for (let t = 0; t < 66; t++) {
      world.step()
      worst = Math.max(worst, dist(handAt(), at('thighL')))
    }
    expect(worst, 'the hand never leaves the thigh region').toBeLessThan(0.45)
  }, 60_000)

  it('a thigh hit BUCKLES that knee — give, bottom out, find it again', async () => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const c = world.bodies.get(ent.partIds.get('body')!)!.currPos
    // Knee fold: the angle between thigh and shin long axes (both boxes run Y).
    const fold = (side: string): number => {
      const th = world.bodies.get(ent.partIds.get(`thigh${side}`)!)!
      const sh = world.bodies.get(ent.partIds.get(`shin${side}`)!)!
      const a = qRotate([th.currRot[0], th.currRot[1], th.currRot[2], th.currRot[3]], [0, 1, 0])
      const b = qRotate([sh.currRot[0], sh.currRot[1], sh.currRot[2], sh.currRot[3]], [0, 1, 0])
      return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])))
    }
    world.step([{ seq: 900, op: {
      t: 'hit', target: PAWN, part: 'body',
      point: [c[0] - 0.1, c[1] - 0.35, c[2] + 0.2], dir: [0, 0, -1],
      amount: 8, impulse: 12, kind: 'bullet', source: 99,
    } }])
    let peak = 0
    let peakOther = 0
    let end = 0
    for (let t = 0; t < 60; t++) {
      world.step()
      peak = Math.max(peak, fold('L'))
      peakOther = Math.max(peakOther, fold('R'))
      end = fold('L')
    }
    // Measured 1.37 @t16 → 0.01 by t30; tolerances are physics-sized.
    expect(peak, 'the struck knee gives way').toBeGreaterThan(0.9)
    expect(end, '…and finds itself again').toBeLessThan(0.25)
    expect(peakOther, 'the other leg holds').toBeLessThan(0.45)
  }, 60_000)
})
