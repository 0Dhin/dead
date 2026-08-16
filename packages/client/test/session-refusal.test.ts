import { afterEach, describe, expect, it } from 'vitest'
import { Registry } from '@schizo/engine'
import { encodeMsg } from '@schizo/engine/net'
import { entities } from '../../engine/test/fixtures'
import { connectOnline } from '../src/net/session'

/**
 * A REFUSAL MUST REACH THE PLAYER.
 *
 * The hub's hello door refuses with a sentence written to be read by a person
 * — "match full (6/6)", "world content mismatch …" — and for the whole life of
 * this code the session dropped every one of them, because the welcome handler
 * ignored any message that was not a welcome. The app then reported the close
 * that followed as "MATCH SERVER UNREACHABLE — start the hub", which is advice
 * that would only confuse somebody whose hub is running fine and simply has no
 * seat for them.
 *
 * It went unnoticed because until capacity existed, every refusal was a
 * developer's own stale tab. A full match is the first one an ordinary player
 * can hit, and the first one where the wrong words cost something.
 *
 * A stubbed socket rather than a live hub on purpose: what is under test is
 * the four lines of plumbing between the wire and the caller, and the hub's
 * half of the contract is already pinned by `server/test/capacity.test.ts`
 * and `door.test.ts`.
 */

class StubSocket {
  static last: StubSocket | null = null
  binaryType = ''
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string | ArrayBuffer }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  closed = false
  readonly sent: string[] = []

  constructor(readonly url: string) {
    StubSocket.last = this
  }
  send(data: string): void {
    this.sent.push(data)
  }
  close(): void {
    this.closed = true
  }
}

const realWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket
afterEach(() => {
  ;(globalThis as { WebSocket?: unknown }).WebSocket = realWebSocket
  StubSocket.last = null
})

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

/** Start a connect, then wait for the stub socket to actually be constructed —
 *  `connectOnline` boots a whole SimWorld (and rapier) before it dials. */
async function dial(opts: Parameters<typeof connectOnline>[6]) {
  ;(globalThis as { WebSocket?: unknown }).WebSocket = StubSocket
  const pending = connectOnline(
    'ws://stub/match/TEST',
    registry(),
    { lagMs: 0, jitterMs: 0, lossPct: 0 },
    () => {},
    undefined,
    'stamp',
    opts,
  )
  for (let i = 0; i < 200 && !StubSocket.last; i++) await new Promise((r) => setTimeout(r, 5))
  if (!StubSocket.last) throw new Error('the session never opened a socket')
  return { pending, ws: StubSocket.last }
}

describe('a hub refusal', () => {
  it('reaches the caller with its reason, and still resolves null', async () => {
    const reasons: string[] = []
    const { pending, ws } = await dial({ timeoutMs: 1500, onRefused: (r) => reasons.push(r) })

    ws.onopen?.()
    // The door's shape: the reason, then the close.
    ws.onmessage?.({ data: encodeMsg({ t: 'error', message: 'match full (6/6)' }) })
    ws.onclose?.()

    expect(await pending).toBeNull()
    // The exact string the hub wrote — not a paraphrase, not a category.
    expect(reasons).toEqual(['match full (6/6)'])
  })

  it('is distinguishable from an unreachable hub, which reports nothing', async () => {
    const reasons: string[] = []
    const { pending, ws } = await dial({ timeoutMs: 1500, onRefused: (r) => reasons.push(r) })

    // No welcome, no error — just a dead connection.
    ws.onerror?.()

    expect(await pending).toBeNull()
    // The absence is the signal the app branches its banner on.
    expect(reasons).toEqual([])
  })

  it('says hello before it can be refused', async () => {
    const { pending, ws } = await dial({ timeoutMs: 1500 })
    ws.onopen?.()
    expect(ws.sent).toHaveLength(1)
    expect(ws.sent[0]).toContain('hello')
    // The stamp rides the hello, which is what the content door reads.
    expect(ws.sent[0]).toContain('stamp')
    ws.onclose?.()
    await pending
  })
})
