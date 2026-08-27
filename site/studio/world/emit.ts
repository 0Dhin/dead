import { LAYOUT, type Placement } from '../../../content/world/layout'

/**
 * THE WRITE-BACK — a placement as one line of TypeScript, and what changed.
 *
 * The tool does NOT regenerate `content/world/layout.ts`. It replaces the
 * LINES of the placements you actually edited, and that is the whole design:
 * the file carries named constants (`DECK_TOP + STAGE_LIFT`), section
 * comments, and prose about why each thing is where it is, and a generator
 * that rewrote the array would flatten every one of them on the first save.
 *
 * A line-by-index replacement leaves all of it byte-identical. What it costs
 * is that an edited entry arrives as pure literals — `3.3` where the author
 * wrote `DECK_TOP + STAGE_LIFT` — and that is the right trade in both
 * directions: only the entry you moved loses its arithmetic, and a gun you
 * have dragged off the deck is genuinely no longer at deck height.
 *
 * The contract that makes this safe is stated in `layout.ts` and pinned by
 * `site/test/layout.test.ts`: **one placement per line**, opening `  { def:`
 * and closing `},`. Break it by hand and the test goes red before a save can
 * mangle anything.
 */

/**
 * Decimal places a written coordinate keeps.
 *
 * Three, so a centimetre is representable and a float's tail is not. The
 * gizmo snaps to 0.25 m by default, which needs two — the third is for a
 * value typed into the inspector by hand, and for the exit signs, which sit
 * at 2.75 and 4.55 and 24.72 because that is where a lintel is.
 */
const PLACES = 3

/** Trim a float to `PLACES` without leaving `3.300` or `-0`. */
const n = (v: number): string => {
  const r = Number(v.toFixed(PLACES))
  return Object.is(r, -0) ? '0' : String(r)
}

/** A string as a TS single-quoted literal. Notes are author prose and may
 *  contain an apostrophe — `world.ts`'s own comments do. */
const q = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/**
 * One placement, as the single line the file wants.
 *
 * Field ORDER is fixed and matches the hand-authored entries: def, pos, yaw,
 * exclude, params, note. A generator that emitted them in object-key order
 * would reorder whichever entry it touched, and a diff full of reordered keys
 * is a diff nobody reads.
 */
function lineFor(p: Placement): string {
  const bits = [`def: ${q(p.def)}`, `pos: [${p.pos.map(n).join(', ')}]`]
  if (p.yaw !== undefined && p.yaw !== 0) bits.push(`yaw: ${n(p.yaw)}`)
  if (p.exclude) bits.push(`exclude: [${p.exclude.map(n).join(', ')}]`)
  if (p.params !== undefined) bits.push(`params: ${JSON.stringify(p.params)}`)
  if (p.note !== undefined && p.note !== '') bits.push(`note: ${q(p.note)}`)
  return `  { ${bits.join(', ')} },`
}

export type ChangeKind = 'moved' | 'turned' | 'edited' | 'added' | 'removed'

export interface Change {
  kind: ChangeKind
  /** Index in the WORKING layout for everything but `removed`, where it is the
   *  index in the ORIGINAL. */
  index: number
  def: string
  /** Human-readable, for the change list: `[40, 0, 36] → [42, 0, 34]`. */
  detail: string
}

const samePos = (a: Placement, b: Placement): boolean =>
  a.pos[0] === b.pos[0] && a.pos[1] === b.pos[1] && a.pos[2] === b.pos[2]

/**
 * Whether two placements are the same in every field the file records.
 *
 * ONE definition, because three callers ask it and they must not disagree:
 * `planFor` decides whether to rewrite a line, `changesIn` decides whether to
 * list a change, and the tool decides whether to re-spawn an entity while
 * carrying edits across a world rebuild. A caller with its own idea of "same"
 * either writes a line nothing changed in or drops an edit on the floor.
 */
export const samePlacement = (a: Placement, b: Placement): boolean =>
  a.def === b.def &&
  samePos(a, b) &&
  (a.yaw ?? 0) === (b.yaw ?? 0) &&
  a.note === b.note &&
  JSON.stringify(a.params) === JSON.stringify(b.params) &&
  JSON.stringify(a.exclude) === JSON.stringify(b.exclude)

/**
 * What the working layout has that the file does not.
 *
 * Compared against the IMPORTED `LAYOUT`, which is the file as it was when the
 * page loaded — so after a save, vite reloads the module and the list empties
 * on its own rather than being cleared by hand. The one case that misleads is
 * an external edit to the file while the tool is open, and vite reloads for
 * that too.
 *
 * Matched by ORIGIN, not by index — `origins[i]` is the file line entry `i`
 * came from, or `null` for one the tool added. Index-aligning them instead
 * (the first cut) means a deletion re-describes everything after it: removing
 * the sixth of twenty-two placements reported SEVENTEEN changes, because entry
 * 6 was being compared against file line 5. Worse than noisy — `planFor` would
 * then rewrite seventeen lines, flattening arithmetic and notes on entries
 * nobody touched, to express one removal.
 */
export function changesIn(working: readonly Placement[], origins: ReadonlyArray<number | null>): Change[] {
  const out: Change[] = []
  for (let i = 0; i < working.length; i++) {
    const from = origins[i] ?? null
    const now = working[i]!
    if (from === null) {
      out.push({ kind: 'added', index: i, def: now.def, detail: vec(now) })
      continue
    }
    const was = LAYOUT[from]!
    if (now.def !== was.def) {
      out.push({ kind: 'edited', index: i, def: now.def, detail: `${was.def} → ${now.def}` })
      continue
    }
    // EVERY difference, not the first one found. The first cut returned on the
    // earliest match, so an entry that was both moved and re-parameterised
    // reported only the move — and the change list is the thing a reader
    // checks before saving, so a change it does not mention is a change that
    // goes in unread.
    const parts: string[] = []
    if (!samePos(was, now)) parts.push(`${vec(was)} → ${vec(now)}`)
    if ((was.yaw ?? 0) !== (now.yaw ?? 0)) parts.push(`${deg(was)} → ${deg(now)}`)
    if (JSON.stringify(was.params) !== JSON.stringify(now.params)) {
      parts.push(`params ${JSON.stringify(now.params ?? {})}`)
    }
    if (JSON.stringify(was.exclude) !== JSON.stringify(now.exclude)) parts.push('no-spawn box')
    if (was.note !== now.note) parts.push('note')
    if (parts.length === 0) continue
    // A single-difference entry keeps its specific verb, because "moved" and
    // "turned" are what a reader is scanning for; anything compound is
    // "edited", which is honest rather than picking a winner.
    const kind: ChangeKind =
      parts.length > 1
        ? 'edited'
        : !samePos(was, now)
          ? 'moved'
          : (was.yaw ?? 0) !== (now.yaw ?? 0)
            ? 'turned'
            : 'edited'
    out.push({ kind, index: i, def: now.def, detail: parts.join(', ') })
  }
  for (const line of goneFrom(origins)) {
    out.push({ kind: 'removed', index: line, def: LAYOUT[line]!.def, detail: vec(LAYOUT[line]!) })
  }
  return out
}

/** File lines no working entry claims any more — the removals, ascending. */
function goneFrom(origins: ReadonlyArray<number | null>): number[] {
  const kept = new Set(origins.filter((o): o is number => o !== null))
  const out: number[] = []
  for (let line = 0; line < LAYOUT.length; line++) if (!kept.has(line)) out.push(line)
  return out
}

const vec = (p: Placement): string => `[${p.pos.map(n).join(', ')}]`
const deg = (p: Placement): string => `${Math.round(((p.yaw ?? 0) * 180) / Math.PI)}°`

/**
 * The payload the dev-server endpoint applies: whole lines, by placement
 * index.
 *
 * Deliberately NOT the file's text. The tool never sees `layout.ts` and never
 * has to agree with it about anything except the one-per-line contract — so a
 * save can never lose an edit somebody else made to a different entry, and a
 * stale tab cannot overwrite the file with a copy of what it loaded.
 */
export interface WritePlan {
  /** `index → the line to put there`. */
  replace: Record<number, string>
  /** Appended, in order, before the array's closing bracket. */
  append: string[]
  /** Indices to drop, ascending. */
  remove: number[]
  /** How many entries the tool believes the file has. The server refuses a
   *  plan that disagrees, which is the cheapest possible guard against
   *  applying an edit to a file that has changed underneath. */
  count: number
}

export function planFor(
  working: readonly Placement[],
  origins: ReadonlyArray<number | null>,
): WritePlan {
  const plan: WritePlan = { replace: {}, append: [], remove: [], count: LAYOUT.length }
  for (let i = 0; i < working.length; i++) {
    const from = origins[i] ?? null
    const now = working[i]!
    if (from === null) {
      plan.append.push(lineFor(now))
      continue
    }
    // Only what actually differs. An untouched entry keeps its authored line,
    // arithmetic and all, which is the entire point — and keying by `from`
    // rather than by `i` is what keeps that true after a deletion.
    if (samePlacement(LAYOUT[from]!, now)) continue
    plan.replace[from] = lineFor(now)
  }
  plan.remove = goneFrom(origins)
  return plan
}

/** The change list as pasteable TypeScript, for when the endpoint is not
 *  available (a build, someone else's dev server) or a human would rather
 *  paste than trust. Every changed entry, in file order. */
export function asSource(
  working: readonly Placement[],
  origins: ReadonlyArray<number | null>,
): string {
  const plan = planFor(working, origins)
  const lines: string[] = []
  for (const [i, line] of Object.entries(plan.replace)) lines.push(`${line}  // was entry ${i}`)
  for (const line of plan.append) lines.push(line)
  return lines.join('\n')
}
