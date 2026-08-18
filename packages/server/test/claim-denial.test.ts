import { describe, expect, it } from 'vitest'
import { Registry, TICK_RATE } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { createHub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * A refused claim must never be refused SILENTLY.
 *
 * takeAuthority's optimistic latch is one-shot: a replica that takes an
 * entity stops applying its stream on the spot and waits for the hub's
 * verdict. The spawn race got its verdict path fixed (the hub schedules the
 * claim behind the pending spawn); the POSSESSION guard still dropped the
 * request on the floor. The reachable race is the mirror image: a client
 * running ahead has already applied a pending release, its script
 * legitimately takes the now-neutral entity, and the hub — a few ticks
 * behind — still sees the grip. The requester then held a phantom forever:
 * frozen replica, stream rejected, nothing ever clearing it.
 *
 * The verdict is a LOSING claim (stale seq, naming the requester), targeted
 * at them alone: their replica's existing losing-claim branch clears the
 * latch, every other replica would treat it as a no-op by definition, and
 * the requester's next take simply retries once the release lands hub-side.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

describe('the claim verdict', () => {
  it('a possession-blocked claim clears the requester latch instead of stranding it', async () => {
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const a = await Mirror.connect(h, registry())
    const b = await Mirror.connect(h, registry())
    h.pump(0)
    let tick = 0
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        tick++
        a.step(1)
        b.step(1)
        h.pump(msForTick(tick))
      }
    }
    advance(30)

    // Manufacture the race deterministically: B's replica believes A's pawn
    // is released (the pending-unpossess window), so its take is legal
    // LOCALLY and latches; the hub still holds the grip.
    const pawnOnB = b.world.entities.get(a.pawnId)!
    expect(pawnOnB.possessedBy, 'A possesses their own pawn on B').toBe(a.clientId)
    pawnOnB.possessedBy = null
    pawnOnB.possessedSeat = ''
    b.world.takeAuthority(a.pawnId)
    expect(pawnOnB.optimisticMine, 'B latched the take').toBe(true)
    b.send({ t: 'reqClaim', id: a.pawnId })

    // One round trip + the op margin.
    advance(30)

    expect(pawnOnB.optimisticMine, 'the losing verdict cleared the latch').toBe(false)
    const pawnOnHub = h.world.entities.get(a.pawnId)!
    expect(pawnOnHub.possessedBy, 'the grip on the hub never moved').toBe(a.clientId)
    expect(pawnOnHub.authHolder, 'authority on the hub never moved').toBe(a.clientId)
    // And A never saw a thing: the verdict was targeted.
    const pawnOnA = a.world.entities.get(a.pawnId)!
    expect(pawnOnA.possessedBy, "A's own possession is untouched").toBe(a.clientId)
    h.stop()
  })
})
