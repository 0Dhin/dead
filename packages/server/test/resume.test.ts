import { describe, expect, it } from 'vitest'
import { TICK_RATE } from '@schizo/engine'
import { ENGINE_VERSION, PROTOCOL_VERSION, decodeServerMsg, encodeMsg, type ServerMsg } from '@schizo/engine/net'
import { entities } from '../../engine/test/fixtures'
import { createHub, type Hub } from '../src/hub'

/**
 * RESUME (protocol v12): a socket that dies is a hiccup, not a leave. The
 * client keeps its id, its pawn and its seat for the grace window and gets
 * them back by presenting the welcome's token; past the window, or with no
 * token, it is a stranger again. Phones drop sockets constantly — a screen
 * lock, a Wi-Fi→cellular hop — and every one of those used to cost the
 * player their body and a page reload.
 */

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

const hubOf = (): Promise<Hub> =>
  createHub({
    defs: entities,
    pawnDef: 'player',
    bootstrap: (s) => s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0),
    log: () => {},
  })

/** A raw socket into the hub: what it was sent, and whether it was closed. */
const sock = (hub: Hub, resume?: string) => {
  const got: ServerMsg[] = []
  let closed = false
  const conn = hub.connection(
    (d) => {
      if (typeof d === 'string') got.push(decodeServerMsg(d))
    },
    () => {
      closed = true
    },
  )
  conn.message(encodeMsg({ t: 'hello', version: PROTOCOL_VERSION, engine: ENGINE_VERSION, resume }))
  const welcome = () => got.find((m): m is Extract<ServerMsg, { t: 'welcome' }> => m.t === 'welcome')!
  return { conn, got, welcome, isClosed: () => closed }
}

describe('resume', () => {
  it('gives a dropped client back its id and pawn, and the pawn never left', async () => {
    const hub = await hubOf()
    hub.pump(0)
    const a = sock(hub)
    const w1 = a.welcome()
    expect(w1.resume, 'the welcome carries a token').toMatch(/^[0-9a-f]{32}$/)
    let t = 0
    for (; t < 30; t++) hub.pump(msForTick(t))
    expect(hub.world.entities.has(w1.pawnId)).toBe(true)

    a.conn.closed() // the socket died
    for (let i = 0; i < 120; i++, t++) hub.pump(msForTick(t)) // 2 s later
    expect(hub.world.entities.has(w1.pawnId), 'pawn held through the grace').toBe(true)
    expect(hub.clientCount()).toBe(1)

    const b = sock(hub, w1.resume)
    const w2 = b.welcome()
    expect(w2.clientId).toBe(w1.clientId)
    expect(w2.pawnId).toBe(w1.pawnId)
    expect(b.got.some((m) => m.t === 'join'), 'a resume is not a join').toBe(false)
    expect(hub.clientCount()).toBe(1)
  })

  it("a stale socket's late close cannot drop the client it used to carry", async () => {
    const hub = await hubOf()
    hub.pump(0)
    const a = sock(hub)
    const w1 = a.welcome()
    // Half-open: the hub never noticed the first socket die, and the client
    // resumes on a second one…
    const b = sock(hub, w1.resume)
    expect(b.welcome().clientId).toBe(w1.clientId)
    expect(a.isClosed(), 'the old socket is shut by the resume').toBe(true)
    // …then the old one's close finally arrives.
    a.conn.closed()
    let t = 0
    for (; t < 30; t++) hub.pump(msForTick(t))
    // Still connected: going away would have neutralised its input and
    // started a grace clock on a player who is right here.
    b.conn.message(encodeMsg({ t: 'ping', sent: 0 }))
    expect(b.got.some((m) => m.t === 'pong')).toBe(true)
    expect(hub.world.entities.has(w1.pawnId)).toBe(true)
  })

  it('past the grace window the seat is gone, and the token buys a new one', async () => {
    const hub = await hubOf()
    hub.pump(0)
    const a = sock(hub)
    const w1 = a.welcome()
    a.conn.closed()
    let t = 0
    for (; t < TICK_RATE * 45; t++) hub.pump(msForTick(t)) // 45 s
    expect(hub.clientCount()).toBe(0)
    for (let i = 0; i < 10; i++, t++) hub.pump(msForTick(t))
    expect(hub.world.entities.has(w1.pawnId), 'the pawn went with the seat').toBe(false)
    const b = sock(hub, w1.resume)
    expect(b.welcome().pawnId).not.toBe(w1.pawnId)
  })

  it('a deliberate bye drops at once — no ghost through the grace', async () => {
    const hub = await hubOf()
    hub.pump(0)
    const a = sock(hub)
    a.conn.message(encodeMsg({ t: 'bye' }))
    expect(hub.clientCount()).toBe(0)
  })
})
