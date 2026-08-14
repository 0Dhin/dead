import { describe, expect, it } from 'vitest'
import {
  LocalSequencer,
  Registry,
  SimWorld,
  box,
  defineEntity,
  num,
  qAxisAngle,
  qMul,
  qRel,
  spherical,
  type Q4,
} from '../src/index'

/**
 * The muscle primitive (schizo ADR 0026): MotorCap.trackRotation drives a spherical
 * joint's three angular axes through the RAW per-axis position motors —
 * capability the typed Rapier wrapper does not expose at all.
 *
 * This file began as the R0 SPIKE: rapier's per-axis motor semantics for
 * spherical joints (how targets compose off-axis, whether motor state
 * survives our snapshot path) were unverified, and the fallback (explicit
 * torque-PD) was ready if they disappointed. The assertions below are the
 * spike's findings, kept as the permanent spec.
 */

/** A motorized pendulum: fixed base, one arm on a spherical joint. The target
 *  + gains ride spawn params so each test spawns its own configuration. */
const pendulum = defineEntity({
  parts: {
    base: { geometry: box(0.4, 0.2, 0.4), fixed: true },
    // 3 kg arm — heavy enough that a weak motor visibly sags under gravity.
    arm: { geometry: box(0.1, 0.6, 0.1), pos: [0, -0.5, 0], density: 500 },
  },
  joints: {
    j: spherical('base', 'arm', [0, -0.1, 0], [0, 0.3, 0]),
  },
  onTick(ctx) {
    const q: Q4 = [num(ctx.params, 'qx', 0), num(ctx.params, 'qy', 0), num(ctx.params, 'qz', 0), num(ctx.params, 'qw', 1)]
    ctx.motor('j').trackRotation(q, num(ctx.params, 'k', 3000), num(ctx.params, 'c', 150))
  },
})

/** The R0 done-criterion rig: three segments chained on spherical joints,
 *  every muscle holding a different bend, under gravity. */
const chain = defineEntity({
  parts: {
    base: { geometry: box(0.4, 0.2, 0.4), fixed: true },
    a1: { geometry: box(0.1, 0.5, 0.1), pos: [0, -0.45, 0], density: 400 },
    a2: { geometry: box(0.09, 0.5, 0.09), pos: [0, -0.95, 0], density: 400 },
    a3: { geometry: box(0.08, 0.5, 0.08), pos: [0, -1.45, 0], density: 400 },
  },
  joints: {
    j1: spherical('base', 'a1', [0, -0.1, 0], [0, 0.25, 0]),
    j2: spherical('a1', 'a2', [0, -0.25, 0], [0, 0.25, 0]),
    j3: spherical('a2', 'a3', [0, -0.25, 0], [0, 0.25, 0]),
  },
  onTick(ctx) {
    // Root muscle carries the whole chain's weight — measured sag at 4000
    // was 0.108 rad, so a load-bearing muscle wants ~2× the gain. Real
    // per-joint gain profiles are exactly this observation, tabled (R1).
    ctx.motor('j1').trackRotation(qAxisAngle([1, 0, 0], 0.5), 9000, 270)
    ctx.motor('j2').trackRotation(qAxisAngle([1, 0, 0], 0.8), 6000, 220)
    ctx.motor('j3').trackRotation(qAxisAngle([1, 0, 0], -0.6), 4000, 180)
  },
})

/** A cone-limited free joint: no motor, hard z-limits — the anatomical
 *  backstop the muscles rely on however far tone drops. */
const limited = defineEntity({
  parts: {
    base: { geometry: box(0.4, 0.2, 0.4), fixed: true },
    arm: { geometry: box(0.1, 0.6, 0.1), pos: [0.3, -0.35, 0], density: 500 },
  },
  joints: {
    // Gravity pulls the offset arm to swing about z; the limit must stop it.
    j: spherical('base', 'arm', [0.3, -0.1, 0], [0, 0.3, 0], { z: [-0.3, 0.3] }),
  },
})

const REG = (): Registry => {
  const reg = new Registry()
  reg.register('pendulum', pendulum)
  reg.register('chain', chain)
  reg.register('limited', limited)
  return reg
}

const qIdentity: Q4 = [0, 0, 0, 1]

async function run(def: string, ticks: number, params?: Record<string, number>): Promise<SimWorld> {
  const world = await SimWorld.create({ registry: REG(), seed: 11, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn(def, [0, 3, 0], qIdentity, 0, params)
  world.step(seq.drain())
  for (let t = 1; t < ticks; t++) world.step()
  return world
}

/** Angle (rad) between the ACHIEVED relative rotation of two parts and the
 *  commanded target. Test-side math — acos is fine outside the sim domain. */
function errAngle(world: SimWorld, entId: number, a: string, b: string, target: Q4): number {
  const ent = world.entities.get(entId)!
  const ra = world.bodies.get(ent.partIds.get(a)!)!.currRot
  const rb = world.bodies.get(ent.partIds.get(b)!)!.currRot
  const rel = qRel(ra, rb)
  const d = qMul([-target[0], -target[1], -target[2], target[3]], rel)
  return 2 * Math.acos(Math.min(1, Math.abs(d[3])))
}

describe('trackRotation (spherical muscles)', () => {
  it('settles at a single-axis target under gravity', async () => {
    const t = qAxisAngle([1, 0, 0], 0.6)
    const world = await run('pendulum', 480, { qx: t[0], qy: t[1], qz: t[2], qw: t[3] })
    expect(errAngle(world, 1, 'base', 'arm', t)).toBeLessThan(0.06)
  })

  it('settles at a COMPOSED off-axis target — the per-axis semantics probe', async () => {
    // The spike's core question: do three independent axis motors, fed the
    // rotation-vector decomposition, land on the composed rotation? (If
    // rapier measured per-axis error in a different decomposition, this
    // would limit-cycle or settle wide.)
    const t = qMul(qAxisAngle([1, 0, 0], 0.5), qAxisAngle([0, 0, 1], 0.4))
    const world = await run('pendulum', 600, { qx: t[0], qy: t[1], qz: t[2], qw: t[3] })
    expect(errAngle(world, 1, 'base', 'arm', t)).toBeLessThan(0.12)
  })

  it('a 3-link chain holds a bent pose under gravity for 20 s (R0 done)', async () => {
    const world = await run('chain', 1200)
    expect(errAngle(world, 1, 'base', 'a1', qAxisAngle([1, 0, 0], 0.5))).toBeLessThan(0.1)
    expect(errAngle(world, 1, 'a1', 'a2', qAxisAngle([1, 0, 0], 0.8))).toBeLessThan(0.1)
    expect(errAngle(world, 1, 'a2', 'a3', qAxisAngle([1, 0, 0], -0.6))).toBeLessThan(0.1)
    // And nothing exploded: the chain tip is still near the base.
    const tip = world.bodies.get(world.entities.get(1)!.partIds.get('a3')!)!.currPos
    expect(Math.abs(tip[0]) + Math.abs(tip[2])).toBeLessThan(2)
    expect(tip[1]).toBeGreaterThan(0)
  })

  it('stiffness 0 RELAXES the muscle — never an infinite brake', async () => {
    // Command a raised pose with zero stiffness: gravity must win. (A zeroed
    // position motor is still a motor in this build; the epsilon relax is
    // what keeps "muscle off" meaning limp — the `velocity(0,0)` gotcha.)
    const t = qAxisAngle([1, 0, 0], 1.2)
    const world = await run('pendulum', 300, { qx: t[0], qy: t[1], qz: t[2], qw: t[3], k: 0, c: 0 })
    expect(errAngle(world, 1, 'base', 'arm', t)).toBeGreaterThan(0.8)
  })

  it('per-axis spherical limits hold an unmotored joint (the anatomical cone)', async () => {
    const world = await run('limited', 480)
    // The offset arm would swing far past 0.3 rad about z unconstrained;
    // the raw-API limit must catch it at the cone edge (solver softness
    // allows a small overshoot).
    expect(errAngle(world, 1, 'base', 'arm', qIdentity)).toBeLessThan(0.45)
  })

  it('is deterministic: two worlds, same muscles ⇒ identical hashes', async () => {
    const t = qMul(qAxisAngle([1, 0, 0], 0.5), qAxisAngle([0, 1, 0], 0.3))
    const p = { qx: t[0], qy: t[1], qz: t[2], qw: t[3] }
    const [a, b] = await Promise.all([run('pendulum', 500, p), run('pendulum', 500, p)])
    expect(a.hash()).toEqual(b.hash())
  })

  it('survives a snapshot round-trip mid-motion', async () => {
    const t = qMul(qAxisAngle([1, 0, 0], 0.9), qAxisAngle([0, 0, 1], -0.4))
    const p = { qx: t[0], qy: t[1], qz: t[2], qw: t[3] }
    const uninterrupted = await run('pendulum', 400, p)

    const world = await run('pendulum', 150, p)
    const snap = world.exportState()
    const resumed = await SimWorld.create({ registry: REG(), seed: 11, localClient: 1 })
    resumed.importState(snap)
    for (let i = 150; i < 400; i++) resumed.step()
    expect(resumed.hash()).toEqual(uninterrupted.hash())
  })
})
