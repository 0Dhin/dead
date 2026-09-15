import { describe, expect, it } from 'vitest'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { pickupDisplaySource } from '../../content/pickup-display'

/**
 * THE MISSING STEP OF THE ADD-A-THING RECIPE.
 *
 * `docs/RECIPES.md` is four steps: make the folder, register it in the
 * manifests, re-stamp, go green. Steps 3 and 4 have enforcers — `npm run check`
 * refuses a stale CONTENT stamp, and the suite is the suite. **Step 2 had
 * none.** Write `content/foo/entity.ts`, forget the manifest line, and all
 * three gates stay green while the def simply does not exist: the checker walks
 * the folder for determinism and folds it into the stamp, so it is scanned but
 * never registered.
 *
 * That is a silent failure with a long fuse — the folder looks finished, the
 * tests pass, and the thing is missing from the game.
 *
 * The TREE is the source here, deliberately. A test that listed the expected
 * folders would be a third copy of the manifest, and it would fail on the day
 * somebody adds a thing correctly.
 */

/** Eager, and by glob rather than by a dynamic `import()`: vite resolves a
 *  variable import only one directory deep, and half these folders are two
 *  (`creatures/powerup/`). Same mechanism `studio/shared/catalog.ts` uses. */
const ENTITIES = import.meta.glob('../../content/**/entity.ts', { eager: true }) as Record<
  string,
  { default?: unknown }
>
const VIEWS = import.meta.glob('../../content/**/view.ts', { eager: true }) as Record<
  string,
  { default?: unknown }
>

/** `…/content/creatures/zombie/entity.ts` → `creatures/zombie`. */
const folderOf = (p: string): string => p.split('/content/')[1]!.split('/').slice(0, -1).join('/')

describe('every entity folder is registered', () => {
  const folders = Object.keys(ENTITIES).map(folderOf).sort()

  it('finds the folders at all — a scan that found none would pass vacuously', () => {
    expect(folders.length).toBeGreaterThan(15)
  })

  it('each one has a def in the sim manifest', () => {
    // Matched by IDENTITY, not by name: a folder is not its def name
    // (`creatures/superzombie` registers as `zombie-super`), and a name-based
    // check would either fail on that or quietly accept a folder whose def was
    // registered under someone else's key.
    // Staged pickups retain their source identity through the composition
    // helper; a missing or unrelated definition still fails this check.
    const registered = new Set(Object.values(defs).map(pickupDisplaySource))
    const missing = Object.entries(ENTITIES)
      .filter(([, m]) => !m.default || !registered.has(m.default as never))
      .map(([p]) => folderOf(p))
    expect(missing, 'content folders with no line in site/manifest.sim.ts').toEqual([])
  })

  it('each one that has a view.ts registers it too', () => {
    // The half that fails LOUDER when forgotten — an unregistered view is a
    // thing that spawns and draws as bare collider prims — but it is the same
    // omission and belongs in the same place.
    const registered = new Set(Object.values(views))
    const missing = Object.entries(VIEWS)
      .filter(([p]) => folders.includes(folderOf(p)))
      .filter(([, m]) => m.default && !registered.has(m.default as never))
      .map(([p]) => folderOf(p))
    expect(missing, 'folders with a view.ts and no line in site/manifest.client.ts').toEqual([])
  })

  it('every entity folder sits inside a category, or is a deliberate root singular', () => {
    // The tree's shape, pinned so it stays uniform. `pawn` is the one thing at
    // the root and it earns that: `content/pawn/view.ts` makes the point that
    // copying the folder brings the character with it, and it is the PLAYER
    // rather than one of a kind. A second root folder appearing here is the
    // prompt to give it a category — which is what `content/scenery/` was.
    expect(
      folders.filter((f) => !f.includes('/')),
      'entity folders directly under content/',
    ).toEqual(['pawn'])
  })
})
