import { resolveFactory, type EntityDef, type SpawnParams, type V3 } from '@schizo/engine'
import type { Views } from '../def'
import { entityBounds } from './pools'

/**
 * WHAT CAN BE PLACED, AND HOW BIG IS ITS GHOST — derived from the registries
 * rather than listed by hand.
 *
 * A def is placeable iff its VIEW opts in through `paletteHints`, and the
 * footprint auto-derives from the SIM parts unless the hints override it. That
 * join-by-name is schizo ADR 0001's, and it is what makes adding a placeable
 * thing a content-only change: nothing anywhere keeps a list.
 *
 * ── WHY IT LIVES IN `render/` AND NOT IN A TOOL ──
 *
 * It used to be part of `tools/place.ts`, and the in-game place tool was its
 * only production caller. That tool is gone (ADR 0076 — the studio is the
 * level editor), and this outlived it because the STUDIO reads it: the world
 * tool marks which defs carry an authored ghost footprint, which is worth
 * knowing before you drop one. So the function is the same and its consumer
 * changed, which is exactly the case for moving a file rather than deleting
 * it.
 *
 * It sits beside `entityBounds` because that is the whole of the derivation —
 * this is the registry walk around it, and the pair is tested together
 * (`client/test/place-palette.test.ts`).
 */
export interface PaletteItem {
  def: string
  label: string
  /** Ghost footprint (w,h,d) and vertical offset of the entity origin. */
  size: V3
  lift: number
  params?: SpawnParams
}

export const buildPalette = (defs: Record<string, EntityDef>, views: Views): PaletteItem[] => {
  const out: PaletteItem[] = []
  for (const [name, def] of Object.entries(defs)) {
    const h = views[name]?.paletteHints
    if (!h) continue
    const b = entityBounds(resolveFactory(def.parts, h.params ?? {}))
    out.push({ def: name, label: h.label ?? name, size: h.size ?? b.size, lift: h.lift ?? b.lift, params: h.params })
  }
  return out
}
