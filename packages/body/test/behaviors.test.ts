import { describe, expect, it } from 'vitest'
import { riseIntent, registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, qRel, type OpEnvelope } from '@schizo/engine'
import { DEFAULT_PAWN_TUNING, pawnEntity, type PlayerState } from '../src/index'
import { Phase } from '../src/behaviors'
import { dollCrash } from '../src/doll'

/**
 * The ragdoll behaviors (schizo ADR 0026 R1 → 0027) — the Euphoria-shaped layer
 * that acts a crash out: brace falling, tumble, settle, staged get-up,
 * clutch the wound dying. Since schizo ADR 0027 they run ON THE PAWN'S OWN DOLL
 * (mode 1) — no crash-double entity, no swap ops — so these suites crash
 * the pawn itself and read the same motion facts as before: joints driven,
 * pelvis risen, phases advanced. Poses are feel, tuned at the wheel.
 */

const PAWN = 2

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  // The R4 register dial doubles as this suite's control group: a pawn with
  // no muscle strength shows what an UNDRIVEN body does in the same crash.
  registry.register('floppy', pawnEntity({ ...DEFAULT_PAWN_TUNING, DOLL_MUSCLE_SCALE: 1e-9 }, { wield: true }))
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  world.setInput(1, neutralInput())
  return world
}

/** Crash the pawn mid-air with a throw — the doll takes over in place. */
const crash = (
  world: SimWorld,
  vel: [number, number, number],
  pos: [number, number, number],
  def = 'player',
): void => {
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def, pos, rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ]
  world.step(ops)
  const ent = world.entities.get(PAWN)!
  const st = ent.state as unknown as PlayerState
  ent.ctx.part('body').setVelocity(vel)
  dollCrash(ent.ctx, st)
  world.step()
}

/** Angle (rad) of a joint's relative rotation away from its rest pose. */
const jointAngle = (world: SimWorld, a: string, b: string): number => {
  const ent = world.entities.get(PAWN)!
  const ra = world.bodies.get(ent.partIds.get(a)!)!.currRot
  const rb = world.bodies.get(ent.partIds.get(b)!)!.currRot
  const rel = qRel(ra, rb)
  return 2 * Math.acos(Math.min(1, Math.abs(rel[3])))
}

const st = (world: SimWorld): PlayerState => world.entities.get(PAWN)!.state as unknown as PlayerState

describe('ragdoll behaviors (on the pawn, schizo ADR 0027)', () => {
  it('braces for impact: falling arms are DRIVEN, a muscle-less body is limp', async () => {
    // Same throw twice — full muscles vs the floppy register dial at ~0 —
    // measured IN FREE FALL (before ground contact): gravity moves every
    // part equally, so relative joint motion up there is muscles or nothing.
    // (Post-impact both bodies show big angles — an undriven flail slams
    // the shoulder cones — which is why the window matters.)
    // Each fact in its own regime. BRACED: a low throw so the 3 m
    // impact-prediction lookahead (≈0.3 s of warning, the R1 tuning) is
    // live for most of the pre-impact window — the muscles must articulate
    // the arms IN FREE FALL. LIMP: a high throw's first beats, all free
    // fall, no contact — without muscles nothing articulates up there
    // (gravity moves every part equally).
    const armMax = async (def: string, vel: [number, number, number], y: number, ticks: number): Promise<number> => {
      const world = await mk()
      crash(world, vel, [0, y, 0], def)
      let max = 0
      for (let t = 0; t < ticks; t++) {
        world.step()
        max = Math.max(max, jointAngle(world, 'torso', 'armL'), jointAngle(world, 'torso', 'armR'))
      }
      return max
    }
    const braced = await armMax('player', [5, -8, 0], 4.5, 20)
    const limp = await armMax('floppy', [5, -8, 0], 7, 15)
    expect(braced).toBeGreaterThan(0.5) // catch-fall threw the arms at the impact
    expect(limp).toBeLessThan(0.35) // no muscles, no free-fall articulation
  }, 30_000)

  it('settles, gets itself up in stages, and HANDS THE BODY BACK standing', async () => {
    const world = await mk()
    crash(world, [4, 0, 1], [0, 1.4, 0])
    const phases = new Set<number>()
    let minY = Infinity
    for (let t = 0; t < 900 && st(world).doll.mode === 1; t++) {
      riseIntent(world, st(world) as never)
      world.step()
      const ph = st(world).doll.bh.phase
      phases.add(ph)
      const y = world.bodies.get(world.entities.get(PAWN)!.partIds.get('pelvis')!)!.currPos[1]
      // Anchored to the PHASES, not the wall clock: the asked-for rise starts
      // off a shorter beat now, and a fixed tick window caught the rise
      // instead of the lie.
      if (ph === 2 || ph === 3) minY = Math.min(minY, y)
    }
    // The arc: tumble/settle → gather → rise…
    expect(phases.has(Phase.SETTLED)).toBe(true)
    expect(phases.has(Phase.RISE)).toBe(true)
    expect(minY).toBeLessThan(0.35) // it was really down
    // …and the handback is REAL (schizo ADR 0027): mode 0, capsule solid and
    // standing at the crash site, doll re-ghosted and re-tracking.
    expect(st(world).doll.mode).toBe(0)
    const ent = world.entities.get(PAWN)!
    const body = world.bodies.get(ent.partIds.get('body')!)!
    expect(body.ghosted).toBe(false)
    expect(body.currPos[1]).toBeGreaterThan(0.7) // capsule center ≈ 0.875 standing
    expect(world.bodies.get(ent.partIds.get('torso')!)!.ghosted).toBe(true)
    for (let t = 0; t < 60; t++) world.step()
    expect(jointAngle(world, 'body', 'torso')).toBeLessThan(0.25) // muscles pulled it upright
  }, 30_000)

  it('a death drains instead: no get-up, the wound arm clutches, the timer respawns', async () => {
    const world = await mk()
    const ops: OpEnvelope[] = [
      { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
      { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
      { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
    ]
    world.step(ops)
    const ent = world.entities.get(PAWN)!
    ent.ctx.part('body').setVelocity([2, 0, 0])
    dollCrash(ent.ctx, st(world), { deadTicks: 400, wound: 1 })
    world.step()
    let clutchPeak = 0
    for (let t = 0; t < 360; t++) {
      world.step()
      if (t < 100) clutchPeak = Math.max(clutchPeak, jointAngle(world, 'torso', 'armR'))
      expect(st(world).doll.bh.phase).toBe(Phase.DEAD)
    }
    // The right hand pressed the chest wound while the body still could…
    expect(clutchPeak).toBeGreaterThan(0.6)
    // …and the corpse timer respawned it standing at full health.
    for (let t = 0; t < 60; t++) world.step()
    expect(st(world).doll.mode).toBe(0)
    expect(st(world).health).toBe(DEFAULT_PAWN_TUNING.MAX_HEALTH)
  }, 30_000)

  it('crash behaviors are bit-deterministic (rng variation included)', async () => {
    const run = async (): Promise<string> => {
      const world = await mk()
      crash(world, [5, 2, -3], [0, 4, 0])
      for (let t = 0; t < 500; t++) world.step()
      return world.hash()
    }
    const a = await run()
    const b = await run()
    expect(a).toEqual(b)
  }, 30_000)

  it('holds together through a violent tumble — no joint tears', async () => {
    const world = await mk()
    crash(world, [10, 3, -6], [0, 1.5, 0])
    for (let t = 0; t < 400; t++) world.step()
    const ent = world.entities.get(PAWN)!
    const pelvis = world.bodies.get(ent.partIds.get('pelvis')!)!.currPos
    for (const [name, bid] of ent.partIds) {
      if (name === 'body') continue
      const p = world.bodies.get(bid)!.currPos
      const d = Math.hypot(p[0] - pelvis[0], p[1] - pelvis[1], p[2] - pelvis[2])
      expect(d, `${name} flew off`).toBeLessThan(1.6) // anatomy max reach ~1.4
    }
  }, 30_000)
})
