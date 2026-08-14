import { describe, expect, it } from 'vitest'
import { riseIntent, registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope } from '@schizo/engine'
import { Phase } from '../src/behaviors'
import { dollCrash } from '../src/doll'
import type { DollState, PlayerState } from '../src'

/**
 * The get-up, asserted so the FAILSAFE cannot pass for success.
 *
 * The existing suites observe a crash ending in `mode === 0` inside a
 * 900-tick budget — but `RAG_FAILSAFE` is 600, INSIDE that budget, so a body
 * that never got up and was simply rescued at t=600 looked identical to one
 * that stood. The R5 hoist bug (targeting absolute world-y, so a crash on a
 * roof "just lay there") would have shipped green through that.
 *
 * So: every case here records the ragdoll clock and requires the staged
 * get-up to have finished well inside the failsafe, on flat ground AND on an
 * elevated surface — the case that has never been tested at all.
 */

const PAWN = 2
const RAG_FAILSAFE = 600 // doll.ts — mirrored deliberately; see the assert

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 17, localClient: 1 })
  world.setInput(1, neutralInput())
  return world
}

interface Run {
  /** Highest ragTicks seen before the doll handed the body back. */
  ticks: number
  /** Did it stand at all? */
  recovered: boolean
  /** Phases visited — a staged get-up passes through GATHER and RISE. */
  phases: Set<number>
  /** Pelvis height at hand-back, and the floor it stood on. */
  pelvisY: number
  floorY: number
}

const crashAndRise = async (floorY: number): Promise<Run> => {
  const world = await mk()
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, floorY + 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ]
  // An ELEVATED crash needs something to land on. A wide fixed crate is the
  // roof/dock case the hoist's ground-relative fix exists for.
  if (floorY > 0) {
    ops.push({
      seq: 4,
      op: { t: 'spawn', id: 3, def: 'platform', pos: [0, floorY - 0.25, 0], rot: qIdent(), owner: 0 },
    })
  }
  world.step(ops)
  for (let t = 0; t < 30; t++) world.step()

  const ent = world.entities.get(PAWN)!
  const st = ent.state as unknown as PlayerState
  ent.ctx.part('body').setVelocity([4, 1, -3])
  dollCrash(ent.ctx, st)

  const d = (): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll
  const phases = new Set<number>()
  let ticks = 0
  for (let t = 0; t < 900 && d().mode === 1; t++) {
    riseIntent(world, world.entities.get(PAWN)!.state as never)
    world.step()
    phases.add(d().bh.phase)
    ticks = Math.max(ticks, d().ragTicks)
  }
  const pelvis = world.bodies.get(world.entities.get(PAWN)!.partIds.get('pelvis')!)!.currPos[1]
  return { ticks, recovered: d().mode === 0, phases, pelvisY: pelvis, floorY }
}

describe('the staged get-up completes on its own', () => {
  it('on flat ground, without the failsafe rescuing it', async () => {
    const r = await crashAndRise(0)
    expect(r.recovered).toBe(true)
    // THE assert the old suites were missing. Passing this by hitting the
    // failsafe means the body lay there for ten seconds and then teleported.
    expect(r.ticks).toBeLessThan(RAG_FAILSAFE)
    // …and it went through the stages rather than shortcutting.
    expect(r.phases.has(Phase.RISE)).toBe(true)
    // The authored sequence must run, and it must leave the body genuinely up.
    // The old three-stage version handed back from a crouch at a measured
    // 0.40 m pelvis and teleported the rest.
    
    expect(r.phases.has(Phase.RISE)).toBe(true)
    expect(r.pelvisY).toBeGreaterThan(0.6)
  }, 60_000)

  it('on an ELEVATED surface — the case the hoist fix exists for', async () => {
    // behaviors.ts records the R5 bug: the hoist first targeted absolute
    // world y, so a body that crashed on a roof or a dock never rose. Every
    // crash in the suite happened at y 0, so nothing could have caught a
    // regression back to it. This is that test.
    const r = await crashAndRise(3)
    expect(r.recovered).toBe(true)
    expect(r.ticks).toBeLessThan(RAG_FAILSAFE)
    expect(r.phases.has(Phase.RISE)).toBe(true)
    // It stood ON the platform, not beside it, through it, or at ground level
    // — and it stood UP, not merely into the RISE crouch.
    expect(r.pelvisY).toBeGreaterThan(r.floorY + 0.5)
  }, 60_000)

  it('a body left DRAPED over something still settles and rises', async () => {
    // `airborne` is a floor probe half a body length below the pelvis, so a
    // body resting on a crate or a railing reads as airborne forever: it
    // never reaches SETTLED, and RAG_FAILSAFE rescues it ten seconds later —
    // as a lie-down that still ends in mode 0, which is exactly why no test
    // caught it. Hold the pelvis up with nothing under it and require the
    // stack to notice it has stopped moving.
    const world = await mk()
    world.step([
      { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
      { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
      { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
    ])
    for (let t = 0; t < 30; t++) world.step()
    const ent = world.entities.get(PAWN)!
    const st = ent.state as unknown as PlayerState
    dollCrash(ent.ctx, st)

    const d = (): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll
    const phases = new Set<number>()
    let ticks = 0
    for (let t = 0; t < 900 && d().mode === 1; t++) {
      // Pin the pelvis high and still for the WHOLE run, with clear air
      // beneath it — the shape of a body slumped over a tall prop that never
      // slides off. Releasing it partway would let the normal landing path
      // reach SETTLED and the test would pass with or without the fix.
      ent.ctx.part('pelvis').setPosition([0, 2.4, 0])
      ent.ctx.part('pelvis').setVelocity([0, 0, 0])
      riseIntent(world, ent.state as never)
      world.step()
      phases.add(d().bh.phase)
      ticks = Math.max(ticks, d().ragTicks)
    }
    expect(phases.has(Phase.SETTLED)).toBe(true) // it noticed it had landed
    expect(d().mode).toBe(0)
    expect(ticks).toBeLessThan(RAG_FAILSAFE) // …and was not merely rescued
  }, 60_000)
})
