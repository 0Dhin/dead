import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { AnimFlags, Registry, SimWorld, box, defineEntity, qIdent, type Op } from '../src/index'

/**
 * `wieldPairs()` is THE wielder↔weapon pairing: one rule consumed
 * by the sim derive-pin pass, the wielded-stream-drop guard, AND the render
 * rig's arm maps. "Gun pinned to the hand but arms hanging" was exactly a
 * disagreement between two hand-rolled copies of this predicate — this file
 * pins the single rule across the full state matrix so the copies can never
 * come back.
 */

const gun = defineEntity({
  parts: { body: { geometry: box(0.08, 0.12, 0.24), density: 100 } },
  wieldable: { muzzle: [0, 0, -0.15] },
  onDerivePlacement: (_ctx, w) => ({
    pos: [w.bodyPos[0] + 0.3, w.bodyPos[1] + 0.2, w.bodyPos[2] - 0.3],
    rot: w.yaw,
  }),
})

async function world(localClient: number): Promise<{ b: SimWorld; step: (op?: Op) => void }> {
  const registry = new Registry()
  registerAll(registry)
  registry.register('gun', gun)
  const b = await SimWorld.create({ registry, seed: 5, localClient })
  let seq = 0
  const step = (op?: Op): void => b.step(op ? ([{ seq: seq++, op }] as never) : undefined)
  step({ t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 })
  step({ t: 'spawn', id: 2, def: 'player', pos: [0, 3, 0], rot: qIdent(), owner: 1 })
  step({ t: 'possess', id: 2, client: 1, seat: 'pilot' })
  step({ t: 'spawn', id: 3, def: 'gun', pos: [2, 1, 0], rot: qIdent(), owner: 1 })
  return { b, step }
}

describe('wieldPairs — the one pairing rule (NCP-10)', () => {
  it('pairs a confirmed-held weapon with its wielding pawn', async () => {
    const { b, step } = await world(2)
    step({ t: 'claim', id: 3, holder: 1, seq: 1 })
    b.entities.get(2)!.animFlags = AnimFlags.WIELD
    step()
    const pair = b.wieldPairs().get(1)
    expect(pair?.weapon.id).toBe(3)
    expect(pair?.pawn.id).toBe(2)
  })

  it('no pair without a confirmed holder (the stuck-claim window)', async () => {
    const { b, step } = await world(2)
    // WIELD flag streams in ahead of any claim confirmation.
    b.entities.get(2)!.animFlags = AnimFlags.WIELD
    step()
    expect(b.wieldPairs().size).toBe(0)
  })

  it('the holder’s OWN optimistic take pairs locally (arms work during the claim round trip)', async () => {
    const { b } = await world(1)
    b.takeAuthority(3)
    // No step: on the possessor's replica the pawn script RUNS and owns
    // animFlags each tick — set the flag and query the pure pairing rule.
    b.entities.get(2)!.animFlags = AnimFlags.WIELD
    expect(b.wieldPairs().get(1)?.weapon.id).toBe(3)
  })

  it('no pair while merely carried (held, WIELD flag down)', async () => {
    const { b, step } = await world(2)
    step({ t: 'claim', id: 3, holder: 1, seq: 1 })
    step()
    expect(b.wieldPairs().size).toBe(0)
  })

  it('a WORN weapon never pairs (it rides a gear slot, not a hand)', async () => {
    const { b, step } = await world(2)
    step({ t: 'claim', id: 3, holder: 1, seq: 1 })
    step({ t: 'gear', id: 2, slot: 'hipR', item: 3 })
    b.entities.get(2)!.animFlags = AnimFlags.WIELD
    step()
    expect(b.wieldPairs().size).toBe(0)
  })

  it('a HOLSTERING wielder’s weapon never pairs (mid-stow, the hand lets go)', async () => {
    const { b, step } = await world(2)
    step({ t: 'claim', id: 3, holder: 1, seq: 1 })
    b.entities.get(2)!.animFlags = AnimFlags.WIELD | AnimFlags.HOLSTER
    step()
    expect(b.wieldPairs().size).toBe(0)
  })

  it('seats-def entities never contribute wield flags (their bits are lamp namespaces)', async () => {
    const { b, step } = await world(2)
    step({ t: 'spawn', id: 4, def: 'truck', pos: [8, 1, 0], rot: qIdent(), owner: 1 })
    step({ t: 'claim', id: 3, holder: 1, seq: 1 })
    // The truck's animFlags happen to carry the WIELD bit (a per-def lamp
    // namespace collision) — it must NOT stand in as client 1's "pawn".
    b.entities.get(4)!.animFlags = AnimFlags.WIELD
    step()
    expect(b.wieldPairs().size).toBe(0)
  })

  it('two held wieldables: first in entity order wins on every replica (the swap window)', async () => {
    const { b, step } = await world(2)
    step({ t: 'spawn', id: 5, def: 'gun', pos: [3, 1, 0], rot: qIdent(), owner: 1 })
    step({ t: 'claim', id: 3, holder: 1, seq: 1 })
    step({ t: 'claim', id: 5, holder: 1, seq: 1 })
    b.entities.get(2)!.animFlags = AnimFlags.WIELD
    step()
    expect(b.wieldPairs().get(1)?.weapon.id).toBe(3)
  })
})
