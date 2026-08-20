import { afterEach, describe, expect, it } from 'vitest'
import { Buttons, Registry, neutralInput, type V3 } from '@schizo/engine'
import { decodeServerMsg } from '@schizo/engine/net'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * ONE TRIGGER PULL IS ONE HIT (ADR 0037), pinned through the REAL route — a
 * pawn wielding the shipped deagle, an input frame's GRAB edge, the whole
 * lane — because the bug this catches shipped through every other suite: the
 * hub runs the shooter's weapon script (authoritative) AND the shooter's
 * replica runs the same script and sends reqHit, so every connecting shot
 * became TWO hit ops and double damage. hit.test.ts is solo (one world, one
 * resolution — can't see it); match-world.test.ts posts a raw reqHit (never
 * pulls the trigger); reload-remote presses GRAB but asserts the reload
 * pose. This is the missing assertion: pull the trigger in a MATCH, count
 * the damage.
 *
 * It also pins ADR 0037's second half: a hit on a HUB-HELD target (the
 * zombie) is applied hub-locally and never broadcast — it is provably inert
 * on every client, so an op for it was pure op-margin latency (217–400 ms
 * measured) — while a hit on a possessed pawn still rides the broadcast
 * lane, margin and all, because the victim's replica genuinely runs onHit.
 */

const MS = 1000 / 60

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

/** Every op the hub broadcasts (to the first admitted client), by kind.
 *  Installed BEFORE anyone connects. A tap CLIENT would not do: the door
 *  spawns a pawn for anything that says hello, and a pawn standing on the
 *  spawn ring catches bullets (this suite's first draft found that live). */
const tapOps = (hub: Hub): Array<{ t: string; amount?: number }> => {
  const seen: Array<{ t: string; amount?: number }> = []
  let lane = 0
  const orig = hub.connection.bind(hub)
  ;(hub as { connection: Hub['connection'] }).connection = (send, close) => {
    const mine = lane++
    return orig((data) => {
      if (mine === 0 && typeof data === 'string') {
        const m = decodeServerMsg(data)
        if (m.t === 'op') seen.push(m.op.op as { t: string; amount?: number })
      }
      send(data)
    }, close)
  }
  return seen
}

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
})

const boot = async (opts: { zombie: boolean }) => {
  const hub = await createHub({
    defs,
    pawnDef: 'pawn',
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      if (opts.zombie) s.spawn('zombie', [0, 1, -8], [0, 0, 0, 1], 0)
    },
    // A on the origin, B behind A's spawn-facing (-z is the nose): the PvP
    // case turns A around with a yaw'd input frame instead.
    spawnPoint: (id: number): V3 => (id % 2 === 0 ? [0, 1, 0] : [0, 1, 5]),
    log: () => {},
  })
  hubs.push(hub)
  const ops = tapOps(hub)
  const a = await Mirror.connect(hub, registry())
  const b = await Mirror.connect(hub, registry())
  expect(a.welcomed && b.welcomed, 'both joined').toBe(true)
  hub.pump(0)
  let tick = 0
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      tick++
      a.step(1)
      b.step(1)
      hub.pump(tick * MS)
    }
  }
  step(150)
  // A deagle at A's feet — empty hands auto-take it (ADR 0026).
  const rec = hub.world.bodies.get(hub.world.entities.get(a.pawnId)!.partIds.values().next().value!)!
  a.send({ t: 'reqSpawn', def: 'deagle', pos: [rec.currPos[0], rec.currPos[1] + 0.3, rec.currPos[2]], rot: [0, 0, 0, 1] })
  step(150)
  const gun = [...hub.world.entities.values()].find((e) => e.defName === 'deagle')
  expect(gun, 'the deagle spawned and is in play').toBeDefined()
  return { hub, a, b, step, ops }
}

const hp = (hub: Hub, id: number): number => (hub.world.entities.get(id)!.state as { health: number }).health

describe('one trigger pull is one hit (ADR 0037)', () => {
  it('a shot at a zombie deals exactly one round, off the op lane entirely', async () => {
    const { hub, a, step, ops } = await boot({ zombie: true })
    const zid = [...hub.world.entities.values()].find((e) => e.defName === 'zombie')!.id
    // Plaza rest / smell-walk means they will not sit on the muzzle after
    // boot. Park them on A's nose so this pins the hit lane, not AI.
    const aRec = hub.world.bodies.get(hub.world.entities.get(a.pawnId)!.partIds.values().next().value!)!
    const zBody = hub.world.bodies.get(hub.world.entities.get(zid)!.partIds.get('body')!)!
    zBody.rb.setTranslation({ x: aRec.currPos[0], y: aRec.currPos[1], z: aRec.currPos[2] - 1.4 }, true)
    zBody.rb.setLinvel({ x: 0, y: 0, z: 0 }, true)
    // …and then WAIT FOR A TO SEE IT, which is the whole subtlety of this
    // suite. The teleport above pokes the HUB's rigid body, but ADR 0037 makes
    // the shooter's REPLICA the one resolver for a client-held gun — the ray
    // is cast in A's world, not this one, and A does not learn about the move
    // until the state lane carries it (20 Hz, so never within one tick).
    //
    // Stepping a fixed count would just be a differently-lucky guess. This
    // test passed for months on luck: the zombie had ALSO walked into the line
    // of fire under its own steam, so A's stale copy happened to be in front
    // of the muzzle too. The moment the chase was slowed the coincidence went
    // away, A's ray flew through empty air, and the round hit the pawn behind.
    const parked: V3 = [aRec.currPos[0], aRec.currPos[1], aRec.currPos[2] - 1.4]
    const seenByA = (): V3 | null => {
      const part = a.world.entities.get(zid)?.partIds.get('body')
      return part === undefined ? null : (a.world.bodies.get(part)?.currPos ?? null)
    }
    let waited = 0
    for (; waited < 60; waited++) {
      const p = seenByA()
      if (p !== null && Math.hypot(p[0] - parked[0], p[1] - parked[1], p[2] - parked[2]) < 0.5) break
      step(1)
    }
    expect(waited, "A's replica never saw the zombie move, so the shot would be cast at a stale position").toBeLessThan(60)
    expect(hp(hub, zid), 'zombie whole').toBe(100)

    ops.length = 0
    a.setInput({ ...neutralInput(), buttons: Buttons.GRAB })
    step(2)
    a.setInput(neutralInput())
    step(60)

    // Exactly ONE resolution. 100 remaining was a miss; two resolutions was
    // the shipped bug (100 damage on a 50-round). A close hip shot on a
    // normal can dump the bar (HEADSHOT_LETHAL through wave 6) — the pin is
    // that it landed once, not the zone.
    expect(hp(hub, zid), 'the round landed').toBeLessThan(100)
    // …and the op lane carried nothing FOR THE ZOMBIE: a hub-held target's
    // hit is applied hub-locally (inert on every client), not scheduled +
    // broadcast. Filtered by target because the zombie standing at reach
    // legitimately swipes back — an NPC's melee on a possessed PAWN is a
    // broadcast hit op by design (the victim's replica runs onHit).
    expect(
      ops.filter((o) => o.t === 'hit' && (o as { target?: number }).target === zid),
      'no hit op was broadcast for the hub-held target',
    ).toHaveLength(0)
  }, 120_000)

  it('a shot at another PLAYER is one broadcast hit op, one round of damage', async () => {
    const { hub, a, b, step, ops } = await boot({ zombie: false })
    expect(hp(hub, b.pawnId), 'B whole').toBe(100)

    // Face A at B by MEASURING, not by trusting the spawn ring's parity
    // (client ids shift with what else connected first — the first draft
    // aimed at empty ground). The nose is -z at yaw 0, as everywhere.
    const posOf = (id: number): V3 => {
      const r = hub.world.bodies.get(hub.world.entities.get(id)!.partIds.values().next().value!)!
      return [r.currPos[0], r.currPos[1], r.currPos[2]]
    }
    const ap = posOf(a.pawnId)
    const bp = posOf(b.pawnId)
    const yaw = Math.atan2(-(bp[0] - ap[0]), -(bp[2] - ap[2]))
    a.setInput({ ...neutralInput(), yaw })
    step(30)
    ops.length = 0
    a.setInput({ ...neutralInput(), yaw, buttons: Buttons.GRAB })
    step(2)
    a.setInput({ ...neutralInput(), yaw })
    step(60)

    // The resolution count IS the pin here (the shipped bug was two): a
    // level shot from A's eye lands on B's HEAD, and the pawn's zone
    // multiplier scales the applied damage — so assert the op, not the hp.
    const hits = ops.filter((o) => o.t === 'hit')
    expect(hits, 'exactly one hit op broadcast — one resolution').toHaveLength(1)
    expect(hits[0].amount, 'carrying one round').toBe(50)
    // A possessed target's onHit runs on the hub AND the victim's replica —
    // the exec tick must agree, so this one is still an op (unlike the
    // zombie's), and it landed.
    expect(hp(hub, b.pawnId), 'the round landed').toBeLessThan(100)
  }, 120_000)

  it('a reqHit naming a source the sender does not hold is dropped', async () => {
    const { hub, a, b, step } = await boot({ zombie: false })
    const bp = hub.world.bodies.get(hub.world.entities.get(b.pawnId)!.partIds.values().next().value!)!
    // A speaks for B's pawn — the binding ADR 0037 makes load-bearing (the
    // client is now the one resolver, so the source must be its own).
    a.send({
      t: 'reqHit',
      target: b.pawnId,
      part: 'body',
      point: [bp.currPos[0], bp.currPos[1], bp.currPos[2]],
      dir: [0, 0, 1],
      amount: 50,
      impulse: 10,
      kind: 'bullet',
      source: b.pawnId,
    })
    step(60)
    expect(hp(hub, b.pawnId), 'the spoofed hit was dropped').toBe(100)
  }, 120_000)
})
