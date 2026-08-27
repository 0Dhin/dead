import type { EntityDef } from '@schizo/engine'
import { defs } from '../../manifest.sim'

/**
 * WHAT KIND OF THING IS THIS? — answered from the TREE, not from a list.
 *
 * Both tools that show a list of defs want it grouped, and before this file
 * both did it their own way. The model bench matched def names against a
 * regex — `/rifle|deagle|pistol/ ? 'Weapons' : …` — a hand-kept second copy of
 * something the directory layout already states. It put `powerup` under
 * Characters, and anything new fell into `Props` in silence. The world tool
 * grouped by something else again.
 *
 * `content/weapons/rifle/entity.ts` already says a rifle is a weapon.
 *
 * ── THE JOIN, AND WHY IT IS BY IDENTITY ──
 *
 * A folder name is not a def name: `content/creatures/superzombie/` registers
 * as `zombie-super`. Only `site/manifest.sim.ts` knows that pairing, so the
 * category comes from the PATH and the name from the MANIFEST, joined by
 * comparing each module's default export against the manifest's values. No
 * guessing, and renaming a folder keeps working.
 *
 * Dev-only, like everything under `site/studio/`: `import.meta.glob` is vite's,
 * and the clip viewer's bank already uses it.
 */

/** Eager because `manifest.sim` imports every one of these anyway — this adds
 *  no module to the graph, only a path for each. */
const ENTITY_MODULES = import.meta.glob('../../../content/**/entity.ts', {
  eager: true,
}) as Record<string, { default?: EntityDef }>

/**
 * Where a category sits in a list, when we have an opinion.
 *
 * Not a definition of what the categories ARE — the tree decides that. This is
 * only the running order, and anything not named here sorts alphabetically
 * after these, so a category invented tomorrow appears without being added to
 * a list first. Weapons lead because they are what the studio gets opened for
 * most; scenery trails because it is the least often the subject.
 */
const ORDER = ['weapons', 'pawn', 'creatures', 'vehicles', 'props', 'scenery']

/**
 * The catch-all, and the one category with no folder: `content/props.ts` is a
 * single-file category (P3), so its defs have no path to read. They land here
 * by construction rather than by an accident nobody noticed.
 */
const UNFILED = 'props'

const paths = (): Map<string, string> => {
  const out = new Map<string, string>()
  for (const [path, mod] of Object.entries(ENTITY_MODULES)) {
    const def = mod.default
    if (!def) continue
    const parts = path.split('/content/')[1]?.split('/') ?? []
    // `content/<category>/<thing>/entity.ts` is categorised; a folder sitting
    // directly under `content/` with its own `entity.ts` IS its own category.
    // That is the pawn, and it is deliberate rather than untidy — `pawn/view.ts`
    // makes the point that copying that one folder brings the character with
    // it. A second root folder appearing here shows up as its own group, which
    // is a visible nudge to give it a category.
    const category = parts.length >= 3 ? parts[0]! : (parts[0] ?? UNFILED)
    for (const [name, registered] of Object.entries(defs)) {
      if (registered === def) out.set(name, category)
    }
  }
  return out
}

const CATEGORY_OF = paths()

/** A def's category — `props` for the single-file ones. */
export const categoryOf = (name: string): string => CATEGORY_OF.get(name) ?? UNFILED

/** Every category present, in `ORDER` and then alphabetically. */
export const categories = (): string[] => {
  const found = new Set<string>([...CATEGORY_OF.values(), UNFILED])
  return [...found].sort((a, b) => {
    const ia = ORDER.indexOf(a)
    const ib = ORDER.indexOf(b)
    if (ia !== ib) return (ia < 0 ? ORDER.length : ia) - (ib < 0 ? ORDER.length : ib)
    return a.localeCompare(b)
  })
}

/** Every registered def name, grouped and sorted, ready for a `pick`. */
export const catalog = (): Array<{ value: string; label: string; group: string }> =>
  categories().flatMap((group) =>
    Object.keys(defs)
      .filter((n) => categoryOf(n) === group)
      .sort()
      .map((n) => ({ value: n, label: n, group })),
  )
