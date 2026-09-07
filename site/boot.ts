import { deriveBodyDims, normalizeMorph, type PartialMorph } from '@schizo/engine'
import { HORDE_PARAM, MODE_PARAM } from '../content/modes/kit'
import { DECK_TOP } from '../content/world/layout'
import { MATCH_PARAM } from '../content/ui/menu/multiplayer.view'

/**
 * WHEN THE GAME OPENS ON THE TITLE, and when it goes straight in (ADR 0119).
 *
 * The title screen is for a plain solo URL — somebody opening the game. Any
 * parameter that names WHICH WORLD to play is an ask for that world and
 * skips it: a `?mode=` or `?horde=` sweep (`docs/performance.md`, and the
 * probe golden, which measures a frame and must not measure a menu), a
 * `?match=` invite or `?net=` (a match is the hub's world and cannot be
 * seeded from a title), a `?solver=` experiment, and `?play` for its own
 * sake. Parameters that only say how to DRAW the world — `?gfx`, `?fps`,
 * `?avatar`, `?morph`, `?mood` — keep the title, because a shared link that
 * carries a preset is still somebody opening the game.
 *
 * Its own file, apart from `main.ts`, for one reason: `main.ts` boots on
 * import, and this rule wants a test.
 */
export const WORLD_PARAMS: readonly string[] = [MODE_PARAM, HORDE_PARAM, MATCH_PARAM, 'net', 'solver', 'play']

export function titleWanted(search: string, net: string): boolean {
  if (net !== 'solo') return false
  const q = new URLSearchParams(search)
  return !WORLD_PARAMS.some((p) => q.has(p))
}

/**
 * The y a body of this morph STANDS at on the platform deck (ADR 0119).
 *
 * Its own capsule half above the deck, plus a couple of centimetres so it
 * settles ONTO the surface rather than starting a hair inside it — the solver
 * pushes a penetration out over a frame or two, which is a twitch rather than
 * a fall, but a twitch is still the first thing a title screen would show.
 *
 * This replaced a flat `y 5`, which had to clear the deck by the capsule half
 * of the TALLEST body (1.75 at `MORPH_RANGE`'s ceiling, ADR 0007) and so
 * dropped the canonical body the 1.1 m difference. Invisible behind a loading
 * cover; the whole picture on a title screen.
 *
 * Here rather than in `main.ts` for the reason `titleWanted` is: `main.ts`
 * boots the game on import, and this is arithmetic that wants a test.
 */
export const DECK_CLEARANCE = 0.02

export const deckStandY = (morph?: PartialMorph): number =>
  DECK_TOP + deriveBodyDims(normalizeMorph(morph)).capsuleHalf + DECK_CLEARANCE
