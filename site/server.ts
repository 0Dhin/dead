import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { createHub, type SaveFile } from '@schizo/server'
import { matchHubConfig } from './hub-config'
import { PERSIST, WS_PORT } from './config'

/**
 * The Node WebSocket entry — run with `npm run dev:server` (tsx). This file
 * is deliberately the ONLY place `node:`/`ws` appear: the hub itself is
 * runtime-agnostic, so matches in a Durable Object were this file's ~90-line
 * equivalent against DO sockets and nothing else (site/match-do.ts, ADR 0029).
 *
 * WHAT THIS FILE IS NOW: transport, clock, and a save file. The world's own
 * policy moved to site/hub-config.ts the day there were two entries, because
 * the failure mode of a second copy is that dev and production quietly become
 * different games.
 *
 * It stays the LOCAL loop — vite on 5173 plus this on 8787 is the fast
 * iteration path, and it keeps a save, which a match deliberately does not.
 * `wrangler dev` is the other one: the same world on workerd, and the only
 * place the DO's own shape is real.
 *
 * After editing sim code: restart this process and reload every tab — the
 * hello door refuses stale builds by CONTENT stamp, on purpose. (Deployed,
 * that cannot happen: the client and the DO ship in the same deploy.)
 */

const SAVE_PATH = fileURLToPath(new URL(`../${PERSIST}`, import.meta.url))

const persist = {
  autosaveSec: 30,
  load(): SaveFile | null {
    if (!existsSync(SAVE_PATH)) return null
    // An EXISTING save that can't be parsed throws — booting fresh over it
    // would let the next autosave silently overwrite the old world.
    const parsed = JSON.parse(readFileSync(SAVE_PATH, 'utf8')) as SaveFile
    if (parsed.version !== 1 || !parsed.state || !parsed.counters) {
      throw new Error(`save at ${SAVE_PATH} has an unknown shape — start fresh (FRESH=1) or delete it`)
    }
    return parsed
  },
  write(save: SaveFile): void {
    try {
      mkdirSync(dirname(SAVE_PATH), { recursive: true })
      writeFileSync(`${SAVE_PATH}.tmp`, JSON.stringify(save))
      renameSync(`${SAVE_PATH}.tmp`, SAVE_PATH) // atomic on POSIX — no torn saves
    } catch (err) {
      console.error(`failed to write save at ${SAVE_PATH}:`, err)
    }
  },
}

/** `PAWN_RATE=2 npm run dev:server` halves ADR 0031's contact lane (30 Hz
 *  instead of 60); `PAWN_RATE=off` reverts it to the 20 Hz state lane
 *  entirely. The dial exists because the lane's bandwidth is measured
 *  (site/test/contact-lane-bench.test.ts: 232 KiB/s per client at six
 *  players, ×2.7 over off) but its FEEL is not — and a weak link cannot be
 *  A/B-ed by editing a config and restarting a hub every time. */
const pawnRate =
  process.env.PAWN_RATE === undefined
    ? undefined
    : process.env.PAWN_RATE === 'off'
      ? (false as const)
      : Number(process.env.PAWN_RATE)

/** `POSE_TRIM=1 npm run dev:server` stops streaming the standing doll while
 *  nothing can read it (ADR 0032) — 742 B → ~32 B per pawn. Watch a flinch
 *  taken by somebody else: that edge is what the trim risks. */
const trimPose = process.env.POSE_TRIM === '1'

const hub = await createHub(
  matchHubConfig({
    persist,
    fresh: process.env.FRESH === '1',
    ...(pawnRate === undefined ? {} : { pawnRate }),
    ...(trimPose ? { trimPose } : {}),
  }),
)

const wss = new WebSocketServer({ port: WS_PORT })
wss.on('connection', (ws) => {
  const conn = hub.connection(
    (data) => {
      if (ws.readyState === ws.OPEN) ws.send(data)
    },
    () => ws.close(),
  )
  ws.on('message', (data, isBinary) => {
    conn.message(isBinary ? new Uint8Array(data as Buffer) : (data as Buffer).toString())
  })
  ws.on('close', () => conn.closed())
  ws.on('error', () => conn.closed())
})

const loop = setInterval(() => hub.pump(performance.now()), 4)

const shutdown = (): void => {
  clearInterval(loop)
  hub.stop()
  wss.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

console.log(`dead hub on ws://0.0.0.0:${WS_PORT} — tabs join at ?net=match`)
