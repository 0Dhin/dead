import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BANNED, codeLines, isViewFile } from '../det-guard.ts'

/**
 * `npm run check` — the content determinism guard, the entity
 * copy-portability guard, and the CONTENT stamp gate. Runs under plain
 * node (explicit .ts imports, erasable syntax only) so the kit needs no
 * loader for its own linter.
 *
 * Domain rule (by filename): everything non-view under content/ plus
 * site/manifest.sim.ts is SIM (determinism) domain; view.ts and *.view.ts
 * are render domain. Enforced as an IMPORT-GRAPH rule, not just a per-file
 * regex: a sim file importing a view-exempt helper would otherwise smuggle
 * banned math into the tick unseen (the hole a filename-only scan leaves).
 *
 * Portability rule (schizo ADR 0018): an entity folder (a directory under
 * content/ that contains entity.ts) is a COPY-PORTABLE UNIT — "copy the
 * folder into another site and it works". So no file may import from
 * inside an entity folder except that folder's own files, and no content
 * file may relatively import outside content/. Shared content lives
 * BESIDE the folders (a category kit.ts, props.ts) where a copy can name
 * it, or graduates to a package. Binds view files too — a view reaching
 * into a sibling entity couples the copy exactly like sim code would.
 * Escape: `// portable-ok: <reason>` on the import line (same idiom as
 * det-ok; expect to almost never need it).
 *
 * CONTENT gate: site/config.ts carries the world content stamp the hello
 * door compares (a hub and client running different sim code refuse each
 * other AT THE DOOR instead of desyncing later). This script recomputes
 * the digest over the sim-domain sources — the content closure PLUS the
 * packages' determinism-domain code (the same set the engine's
 * determinism-guard test claims) — and fails with the paste-ready value
 * when the constant is stale, so the stamp cannot rot.
 *
 * What counts as banned (BANNED/codeLines/isViewFile) lives in
 * `../det-guard.ts` — ONE home shared with the engine's determinism-guard
 * test, so the two enforcers cannot drift.
 */

// Repo root, from packages/engine/src/check/<this file>.
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const CONTENT_DIR = join(ROOT, 'content')
const SIM_MANIFEST = join(ROOT, 'site/manifest.sim.ts')
/** The content-altitude guard's temporary off switch (see the note at the end). */
const GUARD_OFF = join(ROOT, '.claude/guard-off')
const CONFIG = join(ROOT, 'site/config.ts')

/** The packages' determinism-domain sources — mirrors the engine
 *  determinism-guard test's SIM_PATHS (minus test fixtures, which are
 *  frozen test content, not shipped behavior). */
const PACKAGE_SIM_PATHS = [
  'packages/engine/src/sim',
  'packages/engine/src/entity',
  'packages/engine/src/body.ts',
  'packages/engine/src/math.ts',
  'packages/body/src',
]

const ASSET_EXT = /\.(glb|gltf|vrm|ogg|mp3|wav|png|jpg|jpeg|webp|hdr|bin)$/

/** Import specifiers, with line numbers. Regex is enough for our own code
 *  style (static imports/exports at line starts). */
const importsOf = (src: string): Array<{ spec: string; line: number }> => {
  const out: Array<{ spec: string; line: number }> = []
  src.split('\n').forEach((l, i) => {
    const m = l.match(/^\s*(?:import|export)\b[^'"]*['"]([^'"]+)['"]/)
    if (m) out.push({ spec: m[1], line: i + 1 })
    // Dynamic imports too: `await import('three/tsl')` mid-function is the
    // standard lazy-load idiom (the render layer itself uses it), so without
    // this a sim file could pull a banned package past the static matcher.
    for (const d of l.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)) {
      if (!m || d[1] !== m[1]) out.push({ spec: d[1], line: i + 1 })
    }
  })
  return out
}

const resolveRelative = (from: string, spec: string): string | null => {
  const base = resolve(dirname(from), spec)
  for (const cand of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand
  }
  return existsSync(base) ? base : null // asset files resolve exactly
}

const walkTs = (path: string, out: string[]): void => {
  if (!existsSync(path)) return
  const stat = statSync(path)
  if (stat.isFile()) {
    if (path.endsWith('.ts') && !isViewFile(path)) out.push(path)
    return
  }
  for (const e of readdirSync(path)) walkTs(join(path, e), out)
}

/**
 * The sim-domain file set: site/manifest.sim.ts + non-view `.ts` under
 * content/, plus their transitive relative `.ts` imports (view files and
 * assets never enter the closure). ONE definition, two consumers: the
 * determinism checker scans exactly this set, and the CONTENT stamp
 * hashes exactly this set — so "what the guard scans" and "what the hello
 * door gates" cannot drift apart. Sorted for stable iteration.
 */
export function simDomainFiles(): string[] {
  const seeds: string[] = []
  if (existsSync(SIM_MANIFEST)) seeds.push(SIM_MANIFEST)
  walkTs(CONTENT_DIR, seeds)

  const visited = new Set<string>()
  const queue = [...seeds]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (visited.has(file)) continue
    visited.add(file)
    for (const { spec } of importsOf(readFileSync(file, 'utf8'))) {
      if (!spec.startsWith('.')) continue
      const target = resolveRelative(file, spec)
      if (target !== null && target.endsWith('.ts') && !isViewFile(target)) queue.push(target)
    }
  }
  return [...visited].sort()
}

/** Every .ts under content/ — sim AND view files; the portability rule
 *  binds both. */
const allContentFiles = (): string[] => {
  const out: string[] = []
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir)) {
      const p = join(dir, e)
      if (statSync(p).isDirectory()) walk(p)
      else if (e.endsWith('.ts')) out.push(p)
    }
  }
  walk(CONTENT_DIR)
  return out.sort()
}

/** The entity folder owning a path: the OUTERMOST directory under
 *  content/ that contains entity.ts (outermost because that is the unit
 *  you'd copy), or null for shared content modules. */
const entityFolderOf = (p: string): string | null => {
  let dir = statSync(p, { throwIfNoEntry: false })?.isDirectory() ? p : dirname(p)
  let found: string | null = null
  while (dir.startsWith(CONTENT_DIR + sep)) {
    if (existsSync(join(dir, 'entity.ts'))) found = dir
    dir = dirname(dir)
  }
  return found
}

/** The schizo ADR 0018 copy-portability pass — see the header comment. */
export function checkEntityIsolation(): string[] {
  const errors: string[] = []
  for (const file of allContentFiles()) {
    const src = readFileSync(file, 'utf8')
    const lines = src.split('\n')
    const home = entityFolderOf(file)
    const relFile = relative(ROOT, file)
    for (const { spec, line } of importsOf(src)) {
      if (!spec.startsWith('.')) continue
      if (/\/\/ portable-ok:/.test(lines[line - 1] ?? '')) continue
      const target = resolveRelative(file, spec)
      if (target === null) continue // tsc reports unresolved imports
      const relTarget = relative(ROOT, target)
      if (!target.startsWith(CONTENT_DIR + sep)) {
        errors.push(
          `${relFile}:${line}  content file imports outside content/ (${relTarget}) — content must be self-contained: the site may read content, never the reverse (schizo ADR 0018)`,
        )
        continue
      }
      const targetHome = entityFolderOf(target)
      if (targetHome !== null && targetHome !== home) {
        errors.push(
          `${relFile}:${line}  reaches inside another entity folder (${relTarget}) — entity folders are copy-portable units (schizo ADR 0018): share via a module beside the folders (a category kit.ts) or a package, never from inside ${relative(ROOT, targetHome)}/`,
        )
      }
    }
  }
  return errors
}

/** The determinism-domain pass over the content closure. */
export function checkSimDomain(): string[] {
  const errors: string[] = []
  // Bare (package) imports are not walked, but client imports are policed:
  // only the three-free subpaths (def types, config) are legal from the
  // sim domain.
  for (const file of simDomainFiles()) {
    const src = readFileSync(file, 'utf8')
    const relFile = relative(ROOT, file)

    codeLines(src).forEach((line, i) => {
      const m = line.match(BANNED)
      if (m)
        errors.push(
          `${relFile}:${i + 1}  banned in the determinism domain: ${m[0].trim()} — use dSin/dCos or justify with "// det-ok: <reason>"`,
        )
    })

    for (const { spec, line } of importsOf(src)) {
      if (spec.startsWith('.')) {
        const target = resolveRelative(file, spec)
        if (target === null) continue // tsc reports unresolved imports
        const relTarget = relative(ROOT, target)
        if (ASSET_EXT.test(target)) {
          errors.push(`${relFile}:${line}  sim-domain file imports an asset (${relTarget}) — assets belong to view files`)
        } else if (isViewFile(target)) {
          errors.push(`${relFile}:${line}  sim-domain file imports a VIEW file (${relTarget}) — the sim must never depend on render data`)
        }
      } else if (spec === '@schizo/client' || spec.startsWith('@schizo/client/')) {
        if (spec !== '@schizo/client/def' && spec !== '@schizo/client/config') {
          errors.push(
            `${relFile}:${line}  sim-domain file imports '${spec}' — only the three-free '@schizo/client/def' and '@schizo/client/config' are legal here`,
          )
        }
      } else if (spec === 'three' || spec.startsWith('three/')) {
        // Covers 'three/webgpu' and 'three/tsl' too (schizo ADR 0016): render code
        // belongs in view files; the sim must stay three-free.
        errors.push(
          `${relFile}:${line}  sim-domain file imports '${spec}' — three (incl. three/webgpu, three/tsl) is render-domain only; move this to a view file`,
        )
      }
    }
  }
  return errors
}

/**
 * The CONTENT stamp: sha256 over the sim-domain closure + the packages'
 * determinism-domain sources, path-stable and sorted. Behavior, not
 * structure — the server's runtime contentStamp covers structure.
 */
export function contentStamp(): string {
  const files = [...simDomainFiles()]
  for (const rel of PACKAGE_SIM_PATHS) walkTs(join(ROOT, rel), files)
  const h = createHash('sha256')
  for (const f of [...new Set(files)].sort()) {
    h.update(relative(ROOT, f).split('\\').join('/')) // path-separator-stable
    h.update('\0')
    h.update(readFileSync(f))
    h.update('\0')
  }
  return h.digest('hex').slice(0, 16)
}

function main(): number {
  const errors = [...checkSimDomain(), ...checkEntityIsolation()]
  if (errors.length > 0) {
    console.error(`check: ${errors.length} violation(s)\n`)
    for (const e of errors) console.error(`  ${e}`)
    return 1
  }
  console.log('check: determinism domain + entity isolation clean')

  const stamp = contentStamp()
  const config = existsSync(CONFIG) ? readFileSync(CONFIG, 'utf8') : ''
  const m = config.match(/export const CONTENT = '([0-9a-f]{16})'/)
  if (!m) {
    console.error(`check: site/config.ts has no CONTENT constant — add:\n\n  export const CONTENT = '${stamp}'\n`)
    return 1
  }
  if (m[1] !== stamp) {
    console.error(
      `check: CONTENT is stale (sim-domain sources changed).\n` +
        `  site/config.ts has : '${m[1]}'\n` +
        `  sources hash to    : '${stamp}'\n` +
        `Paste the new value — the hello door gates on it, so a stale stamp\n` +
        `would let a hub and client running different sim code join and desync.`,
    )
    return 1
  }
  console.log(`check: CONTENT stamp current ('${stamp}')`)

  // The content-altitude guard has a temporary off switch (`npm run guard:off`,
  // .claude/hooks/content-guard.mjs). Say so on every run while it is thrown —
  // the failure mode of a switch like that is nobody remembering it is, and
  // this is the command already run before every commit. NOT an error: it is a
  // deliberate mode, and a check that failed on it would just get bypassed too.
  if (existsSync(GUARD_OFF)) {
    console.log(
      'check: NOTE — the content-altitude guard is OFF (.claude/guard-off).\n' +
        '  Framework writes are not asking for approval. `npm run guard:on` restores it.',
    )
  }
  return 0
}

process.exit(main())
