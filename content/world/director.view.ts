import type { EnvFrame } from '@schizo/client'

/**
 * READING THE DIRECTOR, from the render side.
 *
 * Three systems in this folder want the pacing entity's script state — the
 * look (`environment.view.ts`), the soundscape, and through a different layer
 * the HUD — and each had written the same twelve lines: cache the id, take the
 * Map hit, re-scan every entity when it goes missing. This is that, once.
 *
 * It is a FACTORY rather than a function because the cache is the point: each
 * caller keeps its own id slot, so two readers in the same frame never
 * invalidate each other's.
 *
 * `site/manifest.client.ts` deliberately keeps its own copy and should: it is
 * a different layer, it takes a `SimWorld` rather than an `EnvFrame`, and its
 * own note argues the scan belongs there because the def name does.
 */

const DIRECTOR_DEF = 'director'

/** The fields of the Director's state the render side reads. `unknown`
 *  because this is another folder's state crossing a read-only contract — a
 *  sandbox has no Director at all, and a match hands over a frozen copy. */
export interface DirectorLook {
  intensity?: unknown
  wave?: unknown
  pauseCd?: unknown
}

/** A number off that state, or `fallback` when the Director is absent, frozen
 *  before it ever ran, or holding something that is not a number. */
export const directorNum = (v: unknown, fallback = 0): number => (typeof v === 'number' ? v : fallback)

/**
 * A reader with its own id cache. Call once per frame and share the result:
 * finding the Director is a Map hit while the id holds, but a world without
 * one (a sandbox) falls through to a scan of every entity, so two callers
 * asking independently pay for that scan twice to answer the same question.
 */
export function directorReader(): (f: EnvFrame) => DirectorLook | undefined {
  let id: number | null = null
  return (f) => {
    let ent = id === null ? undefined : f.world.entities.get(id)
    if (ent === undefined || ent.defName !== DIRECTOR_DEF) {
      id = null
      for (const [eid, e] of f.world.entities) {
        if (e.defName === DIRECTOR_DEF) {
          id = eid
          ent = e
          break
        }
      }
    }
    return ent?.state as DirectorLook | undefined
  }
}
