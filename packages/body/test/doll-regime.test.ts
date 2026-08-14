import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope } from '@schizo/engine'
import type { DollState, PlayerState } from '../src'

/**
 * The doll's PHYSICS REGIME — collision groups and root locks — must be
 * DERIVED every tick, never remembered (the `setCollisionGroups` /
 * `setLockedMotion` contract in entity/ctx.ts). Review 2026-08 H1/H2.
 *
 * Why this needs its own suite: regime state rides the Rapier snapshot, but
 * `st.doll` rides the entity layer and a locally-held pawn KEEPS its own
 * script state across an import. So the two can arrive disagreeing, and only
 * a per-tick derive reconciles them. The upright regime used to be written
 * on the ragdoll-EXIT edge alone, which meant a resync landing on
 * ragdoll-configured physics left the capsule ghosted — falling through the
 * floor — with nothing that would ever put it back.
 *
 * These tests corrupt the regime directly (the shape an import leaves) and
 * assert the next tick repairs it. They are about self-repair, not about any
 * particular filter value.
 */

const PAWN = 2

const mk = async (possess = true): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 11, localClient: 1 })
  world.setInput(1, neutralInput())
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 0.9, 0], rot: qIdent(), owner: 1 } },
  ]
  if (possess) ops.push({ seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } })
  world.step(ops)
  for (let t = 0; t < 70; t++) world.step()
  return world
}

const rec = (world: SimWorld, part: string) =>
  world.bodies.get(world.entities.get(PAWN)!.partIds.get(part)!)!
const doll = (world: SimWorld): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll

describe('doll regime is derived, not remembered (H1)', () => {
  it('a capsule ghosted behind the script\'s back is re-solidified, and does not fall through the floor', async () => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const y0 = rec(world, 'body').currPos[1]
    expect(rec(world, 'body').ghosted).toBe(false)

    // The exact shape a resync leaves when the hub had this pawn mid-tumble:
    // ragdoll-configured physics under upright script state.
    ent.ctx.part('body').setCollisionGroups(0x0004, 0)
    ent.ctx.part('pelvis').setLockedMotion(false, false)
    expect(rec(world, 'body').ghosted).toBe(true)
    expect(doll(world).mode).toBe(0) // …and the script thinks it is upright

    world.step()
    expect(rec(world, 'body').ghosted).toBe(false) // one tick repairs it

    // The functional consequence, which is the point: an unrepaired capsule
    // has nothing to stand on, because the walk branch needs contacts.
    for (let t = 0; t < 90; t++) world.step()
    expect(rec(world, 'body').currPos[1]).toBeGreaterThan(y0 - 0.1)
  }, 30_000)

  it('doll parts re-ghost after being left colliding', async () => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    for (const p of ['torso', 'head', 'armL', 'thighL', 'shinL', 'pelvis']) {
      ent.ctx.part(p).setCollisionGroups(0x0002, 0xffff)
      expect(rec(world, p).ghosted).toBe(false)
    }
    world.step()
    for (const p of ['torso', 'head', 'armL', 'thighL', 'shinL', 'pelvis']) {
      expect(rec(world, p).ghosted).toBe(true)
    }
  }, 30_000)
})

describe('a crash never starts from a stale doll (H2)', () => {
  it('a parked pawn whose capsule moved while the doll slept ragdolls AT the capsule', async () => {
    // Parked pawns go pin-silent after their settle window so the island can
    // sleep. The capsule keeps moving (script gravity, contacts) while the
    // locked pelvis stays put — so without a re-lay, a long-parked NPC nudged
    // off a ledge tumbles in mid-air where it used to stand.
    const world = await mk(false)
    for (let t = 0; t < 140; t++) world.step() // outlast SETTLE_TICKS (90)
    const ent = world.entities.get(PAWN)!
    const st = ent.state as unknown as PlayerState

    // Move the carrier well away from the sleeping doll.
    const pelvisBefore = [...rec(world, 'pelvis').currPos]
    ent.ctx.part('body').setPosition([6, 0.9, -4])
    world.step()
    const drift = Math.hypot(
      rec(world, 'pelvis').currPos[0] - rec(world, 'body').currPos[0],
      rec(world, 'pelvis').currPos[2] - rec(world, 'body').currPos[2],
    )
    expect(drift).toBeGreaterThan(1) // the doll really is stale (the premise)
    expect(rec(world, 'pelvis').currPos[0]).toBeCloseTo(pelvisBefore[0], 1)

    const { dollCrash } = await import('../src/doll')
    dollCrash(ent.ctx, st)
    // Read the LIVE bodies: `currPos` is the render cache and only refreshes
    // on a step, and stepping would already have started the tumble.
    const lp = rec(world, 'pelvis').rb.translation()
    const lb = rec(world, 'body').rb.translation()
    // The tumble must begin on the body, not where the body used to be.
    expect(Math.hypot(lp.x - lb.x, lp.z - lb.z)).toBeLessThan(0.2)
    expect(doll(world).mode).toBe(1)
  }, 30_000)

  it('an ordinary crash is untouched — a tracking doll is never re-laid', async () => {
    // The control: with the pin live, the doll is already on the carrier, so
    // the stale path must not fire and must not flatten the tumble's pose.
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const st = ent.state as unknown as PlayerState
    const { dollCrash } = await import('../src/doll')
    ent.ctx.part('body').setVelocity([5, 2, -3])
    dollCrash(ent.ctx, st)
    expect(doll(world).mode).toBe(1)
    // Momentum still reaches the doll (damage.ts's death path depends on it:
    // it kicks the capsule, THEN crashes, both after the tick's pin).
    for (let t = 0; t < 8; t++) world.step()
    const v = rec(world, 'pelvis').rb.linvel()
    expect(Math.hypot(v.x, v.z)).toBeGreaterThan(1)
  }, 30_000)
})
