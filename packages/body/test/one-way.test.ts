import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope } from '@schizo/engine'
import { DOLL_GROUP, DOLL_STAGGER_FILTER, PAWN_FILTER, PAWN_GROUP } from '../src/muscle'
import { dollStagger } from '../src/doll'
import type { DollState, PlayerState } from '../src'

/**
 * THE one-way coupling: a doll reads its carrier and never pushes back — not
 * its own capsule, and not anybody else's.
 *
 * This is the invariant the whole standing-doll design rests on (it is what
 * keeps the golden digests byte-identical at tone 1), and until now nothing
 * tested it. No test referenced `DOLL_GROUP`, `PAWN_GROUP`, `PAWN_FILTER` or
 * `DOLL_STAGGER_FILTER` at all — deleting `& ~PAWN_GROUP` from the stagger
 * filter shipped completely green. It is also the one gap here with a
 * desync-shaped failure mode: a doll that can shove a capsule makes one
 * replica's movement depend on another replica's ragdoll.
 *
 * It matters most during STAGGER, because that is the one upright regime
 * where the doll genuinely collides with the world — and two pawns had never
 * coexisted in any test in this package.
 *
 * The guard is deliberately TWO-SIDED: the doll's filter excludes capsules
 * and the capsule's filter excludes dolls, and Rapier needs both sides to
 * agree before a pair interacts. So the functional cases below only fail if
 * BOTH are broken (verified: they then report ~50 m of shove), while the
 * cheap first case fails on either. Keep both kinds — the first is the one
 * that catches a single careless edit, the second proves the belt and the
 * braces are actually load-bearing rather than just present.
 */

const A = 2
const B = 3

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 23, localClient: 1 })
  world.setInput(1, neutralInput())
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: A, def: 'player', pos: [0, 0.9, 0], rot: qIdent(), owner: 1 } },
    // Far enough that the CAPSULES never touch (r 0.32 each), close enough
    // that a staggering doll is right next to one.
    { seq: 3, op: { t: 'spawn', id: B, def: 'player', pos: [1.1, 0.9, 0], rot: qIdent(), owner: 2 } },
    { seq: 4, op: { t: 'possess', id: A, client: 1, seat: 'pilot' } },
  ]
  world.step(ops)
  for (let t = 0; t < 70; t++) world.step()
  return world
}

const rec = (world: SimWorld, id: number, part: string) =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!
const doll = (world: SimWorld, id: number): DollState =>
  (world.entities.get(id)!.state as { doll: DollState }).doll

describe('the doll never pushes a capsule (one-way coupling)', () => {
  it('the filters exclude capsules by construction', () => {
    // The literal deletion this suite exists to catch. Group semantics match
    // on ANY shared bit, so the capsule's membership has to be EXCLUSIVE for
    // a doll's filter to be able to exclude it — hence PAWN_GROUP is its own
    // bit rather than the 0xffff default.
    expect(DOLL_STAGGER_FILTER & PAWN_GROUP).toBe(0)
    expect(PAWN_FILTER & DOLL_GROUP).toBe(0)
    // …and both sides must agree, or the pair still interacts.
    expect(PAWN_GROUP & DOLL_GROUP).toBe(0)
  })

  it('a staggering doll driven INTO another pawn does not move it', async () => {
    const world = await mk()
    const entA = world.entities.get(A)!
    const stA = entA.state as unknown as PlayerState

    // Open a real stagger window: this is the regime where A's upper body
    // stops being ghosted and starts colliding with the world.
    dollStagger(stA.doll, 90, [1, 0, 0])
    world.step()
    expect(doll(world, A).stagger).toBeGreaterThan(0)
    expect(rec(world, A, 'torso').ghosted).toBe(false) // …genuinely solid now

    const before = [...rec(world, B, 'body').currPos]
    // Force the contact rather than hoping for it: park A's colliding torso
    // and arm right inside B's capsule, every tick, at speed. If the filter
    // is wrong this is a shove that cannot be missed.
    for (let t = 0; t < 60; t++) {
      const bp = rec(world, B, 'body').rb.translation()
      for (const p of ['torso', 'armL'] as const) {
        entA.ctx.part(p).setPosition([bp.x, bp.y + (p === 'torso' ? 0.1 : -0.1), bp.z])
        entA.ctx.part(p).setVelocity([6, 0, 0])
      }
      world.step()
    }

    const after = rec(world, B, 'body').currPos
    const moved = Math.hypot(after[0] - before[0], after[2] - before[2])
    expect(moved).toBeLessThan(0.02)
  }, 30_000)

  it('a staggering doll does not shove its OWN carrier', async () => {
    const world = await mk()
    const entA = world.entities.get(A)!
    const stA = entA.state as unknown as PlayerState
    dollStagger(stA.doll, 90, [1, 0, 0])
    world.step()

    const before = [...rec(world, A, 'body').currPos]
    // Fling the colliding torso hard, straight through where the capsule is.
    for (let t = 0; t < 60; t++) {
      const cp = rec(world, A, 'body').rb.translation()
      entA.ctx.part('torso').setPosition([cp.x, cp.y, cp.z])
      entA.ctx.part('torso').setVelocity([9, 0, 3])
      world.step()
    }
    const after = rec(world, A, 'body').currPos
    // The pawn is neutral-input and standing still; any horizontal travel is
    // its own doll pushing it, which must never happen.
    expect(Math.hypot(after[0] - before[0], after[2] - before[2])).toBeLessThan(0.02)
  }, 30_000)
})
