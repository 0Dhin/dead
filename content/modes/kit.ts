import type { SpawnSubmitter } from '@schizo/engine'
import { seedSandbox } from './sandbox'
import { seedSurvival } from './survival'

/**
 * GAME MODES — who owns the population, declared rather than named
 * (ADR 0042; the pattern is ADR 0005's, one altitude up).
 *
 * A CATEGORY MODULE, beside the folders rather than inside one, for the reason
 * `creatures/waves.ts` gives about itself: a round is a fact about the match,
 * and a mode is a fact about the RUN — one altitude above that, and
 * cross-category (it reaches creatures, ui and world at once). P3 says shared
 * content machinery lives beside the folders, and P1 makes the wrong place
 * fail.
 *
 * THE SPLIT THIS FILE EXISTS TO HOLD. `content/world/world.ts` owns the
 * GROUND — ground, platform, buildings, guns, loot, truck. Every mode plays on
 * the same map, so none of that may live in a mode. A mode owns exactly the
 * POPULATION layer: who is out there, and who decides how many.
 *
 * MUTUALLY EXCLUSIVE, and that is the whole safety property. Exactly one mode
 * seeds, and a mode is either director-driven or hand-placed, never both.
 * `ffcd6ea` deleted the hand-placed field because running it UNDER a director
 * "inflated census counts and hid wave progress" — two authorities over one
 * population. The field is back (`sandbox.ts`) with the director switched off
 * instead of fought, which is the arrangement that removal was really asking
 * for. `site/test/modes.test.ts` pins it.
 *
 * NOBODY DOWNSTREAM LEARNS A MODE'S NAME. `bootstrap` calls `seed`; the HUD
 * reads a declared policy (`kit.view.ts`). Adding a third mode is a file and a
 * registry line — never an `if` in the world, the site, or the HUD. That is
 * ADR 0005's lesson: the driver that names its states grows a dozen scattered
 * exclusion predicates and the feature stops being droppable.
 */

/**
 * The URL parameter that means "seed this mode".
 *
 * Defined HERE, in content, and imported by `site/main.ts` rather than the
 * other way round: content must never depend on the site (P2), and one
 * definition beats two that agree until they do not. `MATCH_PARAM`
 * (`content/ui/menu/multiplayer.view.ts`) travels the same direction for the
 * same reason.
 */
export const MODE_PARAM = 'mode'

/**
 * The persisted key behind the Settings → Gameplay row. A bare name here and
 * the `schizo.setting.` namespace is added by the framework's `writeSetting`,
 * exactly as the graphics preset's key works.
 */
export const MODE_KEY = 'gameplay.mode'

/** Every mode there is. The order is the order the settings row offers them,
 *  so the default sits first. */
export const MODE_IDS = ['survival', 'sandbox'] as const

export type ModeId = (typeof MODE_IDS)[number]

/**
 * What a fresh tab plays with no parameter and nothing remembered — and what a
 * MATCH always plays, because the hub seeds the world there and `?mode` is
 * refused rather than half-applied (`site/main.ts`, the rule `?horde` already
 * follows).
 */
export const DEFAULT_MODE: ModeId = 'survival'

/**
 * How many bodies the world is asked for when nobody says.
 *
 * It lives here rather than in either mode because both read it and it is the
 * one number that means the same thing to both — 100 is what the shipped game
 * is tuned and measured at. What the two modes DO with it differs, and that
 * difference is documented at each `seed`.
 */
export const HORDE_DEFAULT = 100

/**
 * A mode is one function. It gets the world's submitter and a resolved body
 * count, and it spawns whatever owns the population — a director, a field, or
 * (later) a generator and the things that besiege it.
 *
 * `total` arrives already defaulted and rounded so neither mode repeats the
 * arithmetic, and so `?horde=0` means the same thing in both.
 */
export interface GameMode {
  seed(s: SpawnSubmitter, total: number): void
}

export const MODES: Record<ModeId, GameMode> = {
  survival: { seed: seedSurvival },
  sandbox: { seed: seedSandbox },
}

/** Whether a string names a mode — the guard `site/main.ts` and the settings
 *  row both read a remembered or typed value through. */
export const isModeId = (v: unknown): v is ModeId =>
  typeof v === 'string' && (MODE_IDS as readonly string[]).includes(v)

/**
 * A mode id from anything at all. An unknown value is the DEFAULT rather than
 * a throw: this reads a URL and a localStorage value, both of which a player
 * can edit and a stale link can carry, and a typo that black-screens the game
 * would be a worse answer than a typo that plays the normal one.
 */
export const modeOf = (v: unknown): ModeId => (isModeId(v) ? v : DEFAULT_MODE)

/**
 * Seed the population layer. The one call `bootstrap` makes, and the ONLY
 * place either default is applied — a caller that had to remember
 * `?? DEFAULT_MODE` itself would be a second copy of the rule, and the second
 * copy is the one that disagrees later.
 */
export const seedMode = (s: SpawnSubmitter, mode?: ModeId, horde?: number): void => {
  // Through `modeOf`, not a bare `??`. The type says this is a `ModeId`, but
  // the value reaches here from a URL and a save file by way of the site, and
  // the rule this module states is that an unknown mode plays the default
  // rather than throwing. `MODES[bad]` would be `undefined.seed(...)`.
  MODES[modeOf(mode)].seed(s, Math.max(0, Math.round(horde ?? HORDE_DEFAULT)))
}
