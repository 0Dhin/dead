import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qAxisAngle, qIdent, unseatOps, type OpEnvelope } from '@schizo/engine'

/**
 * A RAGDOLLING BODY LETS GO OF ITS SEAT.
 *
 * The bug this pins was found in a wheelchair and was never the wheelchair's.
 * `driveDoll` and the pawn's tick BOTH return long before the seat pin when
 * the doll is in mode 1, so a rider that ragdolled simply stopped being
 * pinned — while the thing it was riding carried on, and the seat stayed
 * marked occupied by a body that was no longer in it. Measured on the shipped
 * vehicles: a player killed at speed left their corpse 11.7 m behind the truck
 * and 6.5 m behind the wheelchair, and then RESPAWNED back into the seat it
 * had never let go of.
 *
 * It is pinned HERE, on a bench, rather than beside either vehicle, because
 * the rule is the body package's: a seat is a seat, and the two vehicles in
 * one game are only its current customers.
 *
 * The second half is `SeatDef.ejectImpulse` — a seat with no seatbelt. The
 * `bench` fixture declares one and the `cab` fixture does not, which is the
 * whole difference between an open chair and a closed cab, and the only thing
 * that knows which is the def that drew it.
 */

const PAWN = 2
const MOUNT = 3
/** `content/creatures/superzombie` swings 70 N·s; the walker swings 48. The
 *  bench's shelf sits at 65, between them. */
const SUPER_SWIPE = 70
const WALKER_SWIPE = 48

const boarded = async (mountDef: 'bench' | 'cab') => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 11, localClient: 1 })
  const pending: OpEnvelope[] = []
  let seq = 10
  const submit = (op: OpEnvelope['op']): void => {
    pending.push({ seq: seq++, op } as OpEnvelope)
  }
  // The app's Authority turns these REQUESTS into ops; a bare world drops them
  // on the floor, and a suite that forgets to wire them proves nothing.
  world.reconfigure({
    onLocalHitRequest: (req) => {
      const target = world.entities.get(req.target)
      if (target?.def.onHit) submit({ t: 'hit', ...req })
    },
    onLocalUnseat: () => {
      for (const ent of world.entities.values())
        for (const [seatName, who] of Object.entries(ent.occupants)) {
          if (who !== 1) continue
          const sd = ent.def.seats?.[seatName]
          for (const op of unseatOps({
            pawnId: PAWN,
            targetId: ent.id,
            seatName,
            client: 1,
            drives: sd?.drives === true,
            despawnOnExit: sd?.despawnOnExit === true,
          }))
            submit(op)
          return
        }
    },
  })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [3, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'spawn', id: MOUNT, def: mountDef, pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 4, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ] as OpEnvelope[])
  for (let t = 0; t < 90; t++) world.step()
  // Board it, the way the app's seat flow does.
  world.step([
    { seq: 5, op: { t: 'possess', id: PAWN, client: null, seat: '' } },
    { seq: 6, op: { t: 'ghost', id: PAWN, on: true } },
    { seq: 7, op: { t: 'possess', id: MOUNT, client: 1, seat: 'rider' } },
  ] as OpEnvelope[])
  const pawn = world.entities.get(PAWN)!
  const mount = world.entities.get(MOUNT)!
  const step = (n: number): void => {
    for (let t = 0; t < n; t++) {
      world.setInput(1, neutralInput())
      world.step(pending.splice(0, pending.length))
    }
  }
  step(30)
  const hit = (impulse: number, amount = 12): void => {
    const p = pawn.ctx.part('body').position()
    pawn.def.onHit!(pawn.ctx, {
      part: 'body',
      point: [p[0], p[1], p[2]],
      dir: [1, 0, 0],
      amount,
      impulse,
      kind: 'swipe',
      source: 99,
    })
  }
  /** Roll the mount over, the way a slam does. It is a FIXED part, so this
   *  is the only way to tip it — which is the point: the test is about what
   *  the seat's orientation means to its rider, not about the physics that
   *  got it there. */
  const tipOver = (): void => {
    mount.ctx.part('slab').setRotation(qAxisAngle([0, 0, 1], Math.PI * 0.75))
  }
  return {
    world,
    step,
    hit,
    tipOver,
    occupant: () => mount.ctx.seatOccupant('rider'),
    doll: () => (pawn.ctx.state as { doll: { mode: number } }).doll.mode,
    seated: () => world.ownerSeatOf(pawn) !== null,
  }
}

describe('a ragdoll lets go of its seat', () => {
  it('boards the bench in the first place', async () => {
    const r = await boarded('bench')
    expect(r.occupant()).toBe(1)
    expect(r.seated()).toBe(true)
  })

  it('DEATH in a seat vacates it on the same edge', async () => {
    const r = await boarded('cab')
    r.hit(20, 500) // lethal, in a seat with no eject shelf at all
    r.step(1)
    expect(r.doll()).toBe(1)
    // The edge, not a beat later: every tick it stays seated is a tick the
    // corpse is pinned to a mount it is no longer riding.
    expect(r.occupant()).toBeNull()
    expect(r.seated()).toBe(false)
  })

  it('…and the seat is free for somebody else', async () => {
    const r = await boarded('cab')
    r.hit(20, 500)
    r.step(60)
    expect(r.occupant()).toBeNull()
  })
})

describe('a seat with no seatbelt', () => {
  it('throws its rider out at the declared impulse', async () => {
    const r = await boarded('bench')
    r.hit(SUPER_SWIPE)
    r.step(1)
    expect(r.doll()).toBe(1)
    expect(r.occupant()).toBeNull()
  })

  it('keeps them for anything under it', async () => {
    const r = await boarded('bench')
    r.hit(WALKER_SWIPE)
    r.step(90)
    // A walker rocks you and you stay put. If this ever flips, the chair
    // becomes unusable in a horde — which is a feel decision, not a drift.
    expect(r.occupant()).toBe(1)
    expect(r.doll()).toBe(0)
  })

  it('a seat that declares NO shelf keeps its rider through the same hit', async () => {
    const r = await boarded('cab')
    r.hit(SUPER_SWIPE)
    r.step(90)
    // The closed cab. `ejectImpulse` is opt-in precisely so every seat that
    // existed before it behaves exactly as it always did.
    expect(r.occupant()).toBe(1)
    expect(r.doll()).toBe(0)
  })
})

describe('a no-seatbelt seat that goes over', () => {
  it('drops its rider once it STAYS over', async () => {
    const r = await boarded('bench')
    r.tipOver()
    r.step(30)
    // Nobody rides an upended chair. Before this, the rider stayed pinned to
    // it — seated, doll mode 0, upside down, with no way out but the
    // vehicle's own recover key.
    expect(r.doll()).toBe(1)
    expect(r.occupant()).toBeNull()
  })

  it('…but not on a single tick of it', async () => {
    const r = await boarded('bench')
    r.tipOver()
    r.step(4)
    // A bounce, a kerb drop and the far side of a wheelie all dip the seat's
    // up-axis for a moment. Only a seat that stays over spends the counter.
    expect(r.occupant()).toBe(1)
    r.world.entities.get(MOUNT)!.ctx.part('slab').setRotation(qIdent())
    r.step(60)
    expect(r.occupant()).toBe(1)
    expect(r.doll()).toBe(0)
  })

  it('a seat WITH a seatbelt holds its rider upside down', async () => {
    const r = await boarded('cab')
    r.tipOver()
    r.step(60)
    // The closed cab again: declaring no eject shelf declares a seatbelt, and
    // every seat that existed before this rule keeps behaving exactly as it did.
    expect(r.occupant()).toBe(1)
    expect(r.doll()).toBe(0)
  })
})
