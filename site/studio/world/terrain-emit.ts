import { STAMPS, TERRAIN } from '../../../content/world/terrain'
import { POOL_DEPTH_DEFAULT, type TerrainRecipe, type TerrainStamp } from '../../../content/terrain/kit'

/**
 * THE TERRAIN'S WRITE-BACK — `content/world/terrain.ts` as lines, and what
 * changed (ADR 0094).
 *
 * The same contract `emit.ts` keeps for the map: the file is never
 * regenerated, only the LINES that differ are replaced. A dial is one line
 * keyed by its leading name (`  field:`), a stamp is one line matched by
 * index among the `  { kind:` lines, and `site/test/terrain-emit.test.ts` pins
 * that this emitter reproduces the hand-authored file byte for byte — which is
 * what makes "nothing changed" write nothing.
 */

/** Up to six significant digits — `0.0045` survives, `1.11440348` does not,
 *  and a noise scale is exactly the kind of number three decimals would
 *  round to zero. */
const n = (v: number): string => {
  const r = Number(v.toPrecision(6))
  return Object.is(r, -0) ? '0' : String(r)
}
const q = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

export const DIALS = ['seed', 'size', 'cell', 'field', 'rim'] as const
export type Dial = (typeof DIALS)[number]

/** One dial, as the line the file wants. Field ORDER inside `field` and `rim`
 *  is fixed to the authored one so a diff shows a value moving, not keys. */
export function dialLine(key: Dial, r: TerrainRecipe): string {
  switch (key) {
    case 'seed': return `  seed: ${n(r.seed)},`
    case 'size': return `  size: ${n(r.size)},`
    case 'cell': return `  cell: ${n(r.cell)},`
    case 'field': {
      const f = r.field
      return `  field: { y: ${n(f.y)}, amp: ${n(f.amp)}, scale: ${n(f.scale)}, octaves: ${n(f.octaves)}, hills: ${n(f.hills)}, hillScale: ${n(f.hillScale)} },`
    }
    case 'rim': {
      const m = r.rim
      return `  rim: { r0: ${n(m.r0)}, r1: ${n(m.r1)}, height: ${n(m.height)}, amp: ${n(m.amp)}, scale: ${n(m.scale)}, climb: ${n(m.climb)} },`
    }
  }
}

export function stampLine(s: TerrainStamp): string {
  const bits = [`kind: ${q(s.kind)}`, `shape: ${q(s.shape)}`, `x: ${n(s.x)}`, `z: ${n(s.z)}`]
  if (s.shape === 'disc') bits.push(`r: ${n(s.r ?? 0)}`)
  else bits.push(`hx: ${n(s.hx ?? 0)}`, `hz: ${n(s.hz ?? 0)}`)
  bits.push(`h: ${n(s.h)}`)
  if (s.kind === 'pool') {
    bits.push(`depth: ${n(s.depth ?? POOL_DEPTH_DEFAULT)}`)
    if ((s.wobble ?? 0) > 0) bits.push(`wobble: ${n(s.wobble ?? 0)}`)
    if ((s.lilies ?? 0) > 0) bits.push(`lilies: ${n(s.lilies ?? 0)}`)
  }
  bits.push(`skirt: ${n(s.skirt)}`)
  if (s.paved) bits.push('paved: true')
  if (s.note !== undefined && s.note !== '') bits.push(`note: ${q(s.note)}`)
  return `  { ${bits.join(', ')} },`
}

/** Same in every field the file records — by the line it would write, which
 *  is the one definition of "same" a write-back can have. */
const sameStamp = (a: TerrainStamp, b: TerrainStamp): boolean => stampLine(a) === stampLine(b)

export interface TerrainPlan {
  /** `dial → the line to put there`. */
  dials: Partial<Record<Dial, string>>
  stamps: { replace: Record<number, string>; append: string[]; remove: number[]; count: number }
}

export function terrainPlanFor(working: TerrainRecipe, origins: ReadonlyArray<number | null>): TerrainPlan {
  const plan: TerrainPlan = { dials: {}, stamps: { replace: {}, append: [], remove: [], count: STAMPS.length } }
  for (const key of DIALS) {
    const line = dialLine(key, working)
    if (line !== dialLine(key, TERRAIN)) plan.dials[key] = line
  }
  for (let i = 0; i < working.stamps.length; i++) {
    const from = origins[i] ?? null
    const now = working.stamps[i]!
    if (from === null) {
      plan.stamps.append.push(stampLine(now))
      continue
    }
    if (sameStamp(STAMPS[from]!, now)) continue
    plan.stamps.replace[from] = stampLine(now)
  }
  const kept = new Set(origins.filter((o): o is number => o !== null))
  for (let line = 0; line < STAMPS.length; line++) if (!kept.has(line)) plan.stamps.remove.push(line)
  return plan
}

export const planIsEmpty = (p: TerrainPlan): boolean =>
  Object.keys(p.dials).length === 0 &&
  Object.keys(p.stamps.replace).length === 0 &&
  p.stamps.append.length === 0 &&
  p.stamps.remove.length === 0

/** The change list, human-readable, in file order. */
export function terrainChanges(working: TerrainRecipe, origins: ReadonlyArray<number | null>): string[] {
  const plan = terrainPlanFor(working, origins)
  const out: string[] = []
  for (const key of Object.keys(plan.dials)) out.push(`${key} changed`)
  for (const i of Object.keys(plan.stamps.replace)) out.push(`stamp ${i} edited`)
  for (let k = 0; k < plan.stamps.append.length; k++) out.push('stamp added')
  for (const i of plan.stamps.remove) out.push(`stamp ${i} removed`)
  return out
}

/** Pasteable TypeScript for the changed lines, for when the endpoint is not there. */
export function terrainAsSource(working: TerrainRecipe, origins: ReadonlyArray<number | null>): string {
  const plan = terrainPlanFor(working, origins)
  const lines: string[] = []
  for (const line of Object.values(plan.dials)) lines.push(line)
  for (const [i, line] of Object.entries(plan.stamps.replace)) lines.push(`${line}  // was stamp ${i}`)
  for (const line of plan.stamps.append) lines.push(line)
  return lines.join('\n')
}
