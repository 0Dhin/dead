import type { SpawnSubmitter } from '@schizo/engine'
import type { Shell } from '../world/layout'
import { seedSandbox } from './sandbox'
import { seedSurvival } from './survival'

/**
 * GAME MODES — who owns the population, declared rather than named
 * (ADR 0042). A category module beside the folders, not inside one, for the
 * reason `creatures/waves.ts` gives about itself (P3).
 *
 * THE SPLIT THIS FILE HOLDS: `content/world/world.ts` owns the GROUND, which
 * is the same under every mode. A mode owns exactly the POPULATION layer —
 * who is out there, and who decides how many.
 *
 * EXACTLY ONE MODE SEEDS, and a mode is either director-driven or hand-placed,
 * never both. Two authorities over one population is what the old bootstrap
 * horde was deleted for; `site/test/modes.test.ts` pins it.
 *
 * NOBODY DOWNSTREAM LEARNS A MODE'S NAME. `bootstrap` calls `seed`, the HUD
 * reads a declared policy (`kit.view.ts`), so a third mode is a file and a
 * registry line rather than an `if` in three places.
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
 * The URL parameter that says how many. Defined here and imported by
 * `site/main.ts`, the direction `MODE_PARAM` above travels and for the same
 * reason: content must never depend on the site (P2).
 */
export const HORDE_PARAM = 'horde'

/**
 * The persisted count, in `MODE_KEY`'s namespace and with the framework's
 * `schizo.setting.` prefix added by `writeSetting`.
 *
 * READ-ONLY at the boot today, and that is deliberate. It was written by the
 * Settings → Gameplay row, which went when the title took over the mode pick
 * (ADR 0119), and by any `?horde=` that landed on a rung — which left a
 * one-way trapdoor, because `0` is a legal value here and nothing in the game
 * could undo it: one landscape-looking `?horde=0` and every later bare URL
 * seeded an empty world, in survival too, where the number is the Director's
 * ceiling. `site/main.ts` therefore treats a swept `?horde=` as belonging to
 * its tab (the rule `?solver=` already follows) and still reads this key, so
 * the day the count returns to the title's Play list (PLAN §2.5) its row
 * persists exactly as it would have.
 */
export const HORDE_KEY = 'gameplay.horde'

/**
 * The rungs the settings row offers, low to high, and `HORDE_DEFAULT` must be
 * one of them (`site/test/modes.test.ts` checks that rather than trusting this
 * sentence).
 *
 * ZERO IS A RUNG, and it is not a joke: an empty map is how you look at the
 * landscape, the moods and the grass without three hundred bodies in the way,
 * and `?horde=0` has always been legal — "so `?horde=0` means the same thing
 * in both", as the `seed` contract puts it. Offering it in the menu is just
 * saying so out loud.
 *
 * IT STOPS AT 800 while `?horde=` still takes anything up to 2000. 800 is the
 * number `docs/horde.md` gates a phase on, so it is the top of the range
 * anybody has a claim about; past it you are taking a measurement, and a
 * measurement belongs in the address bar next to the rest of the sweep.
 */
export const HORDE_SIZES = [0, 50, 100, 200, 400, 800] as const

/** A rung index from anything at all — the same shape `modeOf` has, and for
 *  the same reason: this reads a URL and a localStorage value, and a typo
 *  should play the default rather than black-screen the tab. */
export const hordeOf = (i: unknown): number =>
  typeof i === 'number' && HORDE_SIZES[i] !== undefined ? HORDE_SIZES[i]! : HORDE_DEFAULT

/** Which rung a body count sits on, or the default's index when it sits on
 *  none — a swept `?horde=137` is a deliberate override and leaves the row
 *  showing what was remembered, exactly as `?morph` beats the height band. */
export const hordeIndexOf = (n: number): number => {
  const i = HORDE_SIZES.indexOf(n as (typeof HORDE_SIZES)[number])
  return i >= 0 ? i : HORDE_SIZES.indexOf(HORDE_DEFAULT as (typeof HORDE_SIZES)[number])
}

/**
 * A mode is one function. It gets the world's submitter, a resolved body count
 * and the map's no-spawn boxes, and it spawns whatever owns the population — a
 * director, a field, or (later) a generator and the things that besiege it.
 *
 * `total` arrives already defaulted and rounded so neither mode repeats the
 * arithmetic, and so `?horde=0` means the same thing in both.
 *
 * `shells` arrives because a mode may not go and LOOK. Where the buildings are
 * is the world's fact (`content/world/layout.ts`), and a mode that imported the
 * layout to find out would be a mode with an opinion about the map — which is
 * the half of ADR 0042's split that is not a mode's to have. It used to be
 * worse than an opinion: both authorities carried a hand-typed copy of the
 * warehouse's box, and nothing anywhere could notice the warehouse moving.
 */
/** The ground under a world (x, z) — what a mode adds a capsule's half-height
 *  to when it stands a body somewhere (ADR 0094). */
export type GroundAt = (x: number, z: number) => number

/**
 * m — how far from the origin a mode may place, handed over for the same
 * reason `shells` and `groundAt` are: a mode may not go and LOOK at the map.
 * Where the world ENDS is the world's fact, and a mode that imported
 * `TERRAIN` to find out would be a mode with an opinion about the map, which
 * is the half of ADR 0042's split that is not a mode's to have.
 *
 * It arrived when sandbox stopped being a ring at the origin and became a
 * field over the whole bowl (ADR 0102). Survival ignores it — its bodies
 * arrive in a band around a PLAYER, so the map's edge is not a number it ever
 * needs.
 */
export const HORDE_REACH_DEFAULT = 95

/** The water's surface over a world (x, z), or `-Infinity` where there is
 *  none (ADR 0105) — handed over beside `groundAt`, for the same reason: a
 *  mode stands nobody in a pool, and may not go and look where the pools are. */
export type WaterAt = (x: number, z: number) => number

export interface GameMode {
  seed(
    s: SpawnSubmitter,
    total: number,
    shells: readonly Shell[],
    groundAt: GroundAt,
    reach: number,
    waterAt: WaterAt,
  ): void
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
export const seedMode = (
  s: SpawnSubmitter,
  mode?: ModeId,
  horde?: number,
  shells: readonly Shell[] = [],
  groundAt: GroundAt = () => 0,
  reach: number = HORDE_REACH_DEFAULT,
  waterAt: WaterAt = () => -Infinity,
): void => {
  // Through `modeOf`, not a bare `??`. The type says this is a `ModeId`, but
  // the value reaches here from a URL and a save file by way of the site, and
  // the rule this module states is that an unknown mode plays the default
  // rather than throwing. `MODES[bad]` would be `undefined.seed(...)`.
  // `shells` defaults to none rather than being required, so a test that
  // stands a mode up on bare ground still can. A world that HAS closed shells
  // and forgets to pass them spawns bodies inside its buildings, which is
  // exactly what `site/test/modes.test.ts` looks for through the real
  // bootstrap — the default is a convenience for synthetic callers, not a
  // licence for the real one.
  // `groundAt` defaults to the flat slab for the same reason `shells` does,
  // and `reach` to the retirement floor — a mode nobody told how big the world
  // is places within the radius a body would live in anyway, which is the one
  // default that cannot make a field the bodies immediately retire out of.
  MODES[modeOf(mode)].seed(
    s,
    Math.max(0, Math.round(horde ?? HORDE_DEFAULT)),
    shells,
    groundAt,
    reach,
    waterAt,
  )
}
