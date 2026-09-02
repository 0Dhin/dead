import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

/**
 * THE STUDIO'S ONE WRITE — `/studio/world/` saving `content/world/layout.ts`.
 *
 * ⚠ DEV ONLY, and structurally so: `apply: 'serve'` means vite never includes
 * this in a build, and the build has no server to include it in anyway
 * (`site/dist` is static files). Nothing in the game entry reaches
 * `site/studio/`, so the tool that calls this is not in the bundle either.
 *
 * ── WHY THIS EXISTS AT ALL ──
 *
 * `docs/studio.md` has carried "the model bench's write-back" under *what is
 * still owed* since the bench was built: the *tune live, copy TS* idiom is the
 * one thing the studio never grew, so nudging a pivot still means editing a
 * file by hand while looking at the number you wanted. The world tool is where
 * that stops, because a map is the case where copying by hand is worst — you
 * do not move one thing, you move nine, and each is three coordinates.
 *
 * ── IT REPLACES LINES, IT DOES NOT WRITE A FILE ──
 *
 * The payload is `{ replace: {index: line}, append: [...], remove: [...] }`,
 * not source text. Three consequences, all of them the reason it is shaped
 * this way:
 *
 *  1. **The author's file survives.** `layout.ts` carries named constants,
 *     section comments and a note per entry. A tool that regenerated the array
 *     would flatten all of it on the first save; replacing only edited lines
 *     leaves every other byte identical.
 *  2. **A stale tab cannot clobber.** The plan carries the entry `count` the
 *     tool believes the file has, and a mismatch is refused — so a tab left
 *     open across an external edit fails loudly instead of writing back the
 *     map it loaded an hour ago.
 *  3. **No TypeScript parser.** Entries are matched by the one-per-line
 *     contract `layout.ts` states and `site/test/layout.test.ts` pins.
 *
 * ── THE LINTER IS THE AUTHORITY, AND IT IS RUN, NOT REIMPLEMENTED ──
 *
 * A layout edit is a SIM edit — `content/world/` is the determinism domain —
 * so it moves the CONTENT stamp, exactly as editing `world.ts` by hand always
 * did. After writing, this shells out to `npm run check` and returns what it
 * printed, so the tool can show the paste-ready value beside a `stamp · stale`
 * readout.
 *
 * Shelled out rather than imported on purpose. `packages/engine/src/check/
 * main.ts` ends in `process.exit(main())` — importing it to call
 * `contentStamp()` would take the dev server down with it — and a second
 * implementation of the digest is precisely the drift the stamp exists to
 * prevent. Running the real checker also means a save that introduces a
 * determinism or portability violation is caught HERE, at the moment it is
 * made, by the same command CI runs.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/**
 * THE TWO FILES THE STUDIO WRITES, and the line each one's entries start
 * with. The terrain joined the map on 2026-09-02 (ADR 0094): its recipe is
 * `content/world/terrain.ts`, whose stamps are one-per-line like placements
 * and whose dials are one keyed line each — `applyTerrain` below.
 */
const TARGETS = {
  layout: { path: 'content/world/layout.ts', entry: '  { def:' },
  terrain: { path: 'content/world/terrain.ts', entry: '  { kind:' },
} as const

export interface WritePlan {
  replace: Record<string, string>
  append: string[]
  remove: number[]
  count: number
}

/** The terrain's plan: keyed dial lines plus a stamp plan of the map's shape. */
export interface TerrainWritePlan {
  dials: Record<string, string>
  stamps: WritePlan
}

/** Read a JSON body with a hard cap — a dev server should not be a place a
 *  runaway loop can exhaust memory. A map is a few kilobytes. */
async function body(req: { on: (e: string, f: (c: unknown) => void) => void }): Promise<unknown> {
  const LIMIT = 1 << 20
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (c) => {
      raw += String(c)
      if (raw.length > LIMIT) reject(new Error('payload too large'))
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('body is not JSON'))
      }
    })
  })
}

/** Run the repo's own checker. Never throws: a non-zero exit IS the answer
 *  when the stamp is stale, which is the expected case after a save. */
function runCheck(): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      'node',
      ['packages/engine/src/check/main.ts'],
      { cwd: ROOT, timeout: 60_000 },
      (_err, stdout, stderr) => resolve(`${stdout}${stderr}`.trim()),
    )
  })
}

/** The 16-hex value the checker prints when the stamp is stale. */
const stampFrom = (out: string): string | null =>
  out.match(/sources hash to\s+: '([0-9a-f]{16})'/)?.[1] ?? null

/** Replace, append and remove ENTRY lines — the lines starting `entry` — by
 *  index, leaving every other byte of `src` as authored. */
export function applyEntries(src: string, plan: WritePlan, entry: string, name: string): string {
  const lines = src.split('\n')
  const at: number[] = []
  lines.forEach((l, i) => {
    if (l.startsWith(entry)) at.push(i)
  })
  if (at.length !== plan.count) {
    throw new Error(
      `${name} has ${at.length} entries, the tool has ${plan.count} — ` +
        `the file changed underneath. Reload the tool and redo the edit.`,
    )
  }
  for (const [k, line] of Object.entries(plan.replace)) {
    const i = at[Number(k)]
    if (i === undefined) throw new Error(`no entry ${k}`)
    lines[i] = line
  }
  // Appends go after the LAST entry, so a new placement joins the end of the
  // table — which is also where the tool put it, and order is load-bearing.
  if (plan.append.length > 0) {
    const last = at[at.length - 1]
    if (last === undefined) throw new Error(`${name} has no entries to append after`)
    lines.splice(last + 1, 0, ...plan.append)
  }
  // Descending, so each splice leaves the earlier indices valid.
  for (const i of [...plan.remove].sort((a, b) => b - a)) {
    const line = at[i]
    if (line !== undefined) lines.splice(line, 1)
  }
  return lines.join('\n')
}

export const applyLayout = (src: string, plan: WritePlan): string =>
  applyEntries(src, plan, TARGETS.layout.entry, 'layout.ts')

/**
 * The terrain file: each dial is the ONE line starting `  <key>:`, replaced
 * whole; the stamps are entry lines like the map's. A dial that is not
 * exactly once in the file is refused rather than guessed at.
 */
export function applyTerrain(src: string, plan: TerrainWritePlan): string {
  const lines = src.split('\n')
  for (const [key, line] of Object.entries(plan.dials)) {
    const hits: number[] = []
    lines.forEach((l, i) => {
      if (l.startsWith(`  ${key}:`)) hits.push(i)
    })
    if (hits.length !== 1) throw new Error(`terrain.ts has ${hits.length} lines for '${key}', expected one`)
    lines[hits[0]!] = line
  }
  return applyEntries(lines.join('\n'), plan.stamps, TARGETS.terrain.entry, 'terrain.ts')
}

export function studioWrite(): Plugin {
  return {
    name: 'studio-write',
    // The half of this that makes it structurally dev-only.
    apply: 'serve',
    configureServer(server) {
      const route = (target: keyof typeof TARGETS, apply: (src: string, plan: never) => string): void => {
        server.middlewares.use(`/__studio/${target}`, (req, res) => {
          const send = (code: number, payload: unknown): void => {
            res.statusCode = code
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(payload))
          }
          if (req.method !== 'POST') return send(405, { error: 'POST only' })
          void (async () => {
            try {
              const plan = (await body(req)) as never
              const path = `${ROOT}${TARGETS[target].path}`
              const next = apply(readFileSync(path, 'utf8'), plan)
              writeFileSync(path, next)
              const out = await runCheck()
              send(200, { ok: true, stamp: stampFrom(out), check: out })
            } catch (e) {
              send(400, { error: e instanceof Error ? e.message : String(e) })
            }
          })()
        })
      }
      route('layout', applyLayout as (src: string, plan: never) => string)
      route('terrain', applyTerrain as (src: string, plan: never) => string)
    },
  }
}
