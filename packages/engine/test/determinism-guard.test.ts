import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BANNED, codeLines, isViewFile } from '../src/det-guard'

// Repo root, from packages/engine/test/<this file>.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

// Code in these paths runs INSIDE the determinism domain — the sim tick and
// def/part evaluation, replayed bit-for-bit on every replica. A single
// implementation-defined float there desyncs clients (see docs/determinism.md).
// World-project content is scanned by `schizo check` (import-graph rule,
// sharing this file's BANNED/codeLines via src/det-guard.ts); this guard
// covers everything CLAUDE.md invariant 1 claims for the packages:
//   - the engine's own sim code, plus the shared det-domain homes body.ts
//     and math.ts (imported by sim code; a Math.pow there desyncs the same)
//   - @schizo/body machinery + its test fixtures (sim scripts)
//   - the engine's frozen fy fixtures, which execute inside the determinism
//     domain during the mechanism tests
// Entries may be files or directories; view.ts / *.view.ts are render domain
// and exempt (the same filename rule `schizo check` applies).
const SIM_PATHS = [
  'packages/engine/src/sim',
  'packages/engine/src/entity',
  'packages/engine/src/body.ts',
  'packages/engine/src/math.ts',
  'packages/engine/test/fixtures',
  'packages/body/src',
  'packages/body/test/fixtures',
]

const walk = (path: string): string[] => {
  let stat
  try {
    stat = statSync(path)
  } catch {
    return [] // a SIM_PATHS entry that vanished should fail loudly, below
  }
  if (stat.isFile()) return path.endsWith('.ts') && !isViewFile(path) ? [path] : []
  let out: string[] = []
  for (const e of readdirSync(path)) out = out.concat(walk(`${path}/${e}`))
  return out
}

describe('determinism guard', () => {
  it('scans every claimed path (a rename must update SIM_PATHS, not skip it)', () => {
    const empty = SIM_PATHS.filter((rel) => walk(`${ROOT}${rel}`).length === 0)
    expect(empty, `\nSIM_PATHS entries that matched no files:\n${empty.join('\n')}\n`).toEqual([])
  })

  it('sim/def code uses only IEEE-exact math (dSin/dCos for trig)', () => {
    const violations: string[] = []
    for (const rel of SIM_PATHS) {
      for (const file of walk(`${ROOT}${rel}`)) {
        codeLines(readFileSync(file, 'utf8')).forEach((line, i) => {
          const m = line.match(BANNED)
          if (m) violations.push(`${file.slice(ROOT.length)}:${i + 1}  ${m[0]}`)
        })
      }
    }
    expect(
      violations,
      `\nBanned math in the determinism domain — use dSin/dCos or justify with "// det-ok: <reason>":\n${violations.join('\n')}\n`,
    ).toEqual([])
  })
})
