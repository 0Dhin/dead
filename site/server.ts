import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { createHub, type SaveFile } from '@schizo/server'
import { humanoidIdentity } from '@schizo/body/identity'
import { bootstrap, defs } from './manifest.sim'
import { CONTENT, PERSIST, SEED, WS_PORT } from './config'

/**
 * The Node WebSocket entry — run with `npm run dev:server` (tsx). This file
 * is deliberately the ONLY place `node:`/`ws` appear: the hub itself is
 * runtime-agnostic, so moving matches into a Durable Object later means
 * writing this file's ~60-line equivalent against DO sockets/storage and
 * changing nothing else (docs/platform.md).
 *
 * After editing sim code: restart this process and reload every tab — the
 * hello door refuses stale builds by CONTENT stamp, on purpose.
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

const hub = await createHub({
  defs,
  bootstrap,
  pawnDef: 'pawn',
  protectedDefs: ['ground'],
  identity: humanoidIdentity,
  seed: SEED,
  worldHash: CONTENT,
  persist,
  fresh: process.env.FRESH === '1',
})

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
