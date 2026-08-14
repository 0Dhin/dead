// The content-altitude guard (docs/RULES.md, A-rules): content/ is the safe
// creation zone — writes there flow through normal permissions. A write
// anywhere else in the repo is FRAMEWORK/SITE machinery, so this PreToolUse
// hook forces an explicit human approval ("ask") and hands the agent a
// warning to raise its altitude. Docs and markdown stay frictionless too —
// writing things down is always safe.
//
// Also safe (no prompt): the three files the add-a-thing recipe touches —
// site/manifest.sim.ts, site/manifest.client.ts (registration lines), and
// site/config.ts (the CONTENT re-stamp).
//
// TEMPORARY OFF SWITCH: `npm run guard:off` drops a `.claude/guard-off` file
// and this hook stands down; `npm run guard:on` deletes it. For stretches of
// deliberate framework work, where approving every write one at a time is
// friction with no signal left in it.
//
// It is a FILE rather than a settings edit so that turning it back on is one
// command and cannot half-happen, and it is gitignored so the guard is always
// ON for a fresh clone — off is a local, temporary state someone chose, never
// something that travels. `npm run check` says so on every run while it lasts,
// because the failure mode of a switch like this is forgetting it is thrown.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolved from THIS file, not the cwd: the hook's working directory is not
// its business, and the sentinel must mean the same thing wherever it runs.
const OFF = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'guard-off')
if (existsSync(OFF)) process.exit(0)

let raw = ''
process.stdin.on('data', (d) => (raw += d))
process.stdin.on('end', () => {
  let file = ''
  try {
    const input = JSON.parse(raw)
    file = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path ?? ''
  } catch {
    process.exit(0) // unparseable input — stay out of the way
  }
  if (!file) process.exit(0)

  const rel = path.relative(process.cwd(), path.resolve(file)).split(path.sep).join('/')

  const safe =
    rel.startsWith('..') || // outside this repo — not ours to police
    rel.startsWith('content/') ||
    rel.startsWith('docs/') ||
    rel.endsWith('.md') ||
    rel === 'site/manifest.sim.ts' ||
    rel === 'site/manifest.client.ts' ||
    rel === 'site/config.ts'

  if (safe) process.exit(0)

  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason:
          `OUTSIDE content/ — ${rel} is framework/site machinery, not content. ` +
          `content/ is the safe zone to create things; a change here alters the kit ` +
          `for everything built on it. Think at the framework altitude first ` +
          `(docs/RULES.md, docs/architecture.md — which seam does this hang off?), ` +
          `and a human must approve it.`,
      },
    }),
  )
})
