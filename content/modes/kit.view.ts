import { MODE_IDS, type ModeId } from './kit'

/**
 * THE MODES' RENDER HALF — what a mode is CALLED, what it is FOR, and which
 * HUD it wants — and the category door: the one file a sibling category may
 * reach (`content/ui/kit.view.ts` explains the pattern).
 *
 * The ids come from `./kit`, the sim half, and are not restated here: one
 * definition for anything both halves read, because two lists agree right up
 * until somebody adds a mode to one of them. A view file may import a sim
 * file; the reverse is S1.
 *
 * A barrel is an import surface, not an inventory. It used to re-export the
 * two keys, the two URL parameters and the two coercions, because the
 * settings menu's Gameplay page drew a mode picker and a horde row out of
 * them. That page is gone (ADR 0119 — the title screen picks the mode at the
 * one moment it is free, and `schema.view.ts` says so where it stood), so
 * what is left is what a reader of a mode still needs: its id, its label, its
 * blurb and its HUD policy. The rest comes back if a sibling category ever
 * wants it; `site/main.ts` reaches `./kit` directly, as the site may.
 */
export { MODE_IDS, type ModeId }

/**
 * What the HUD does under a mode. A mode DECLARES what it wants and the HUD
 * composes; it never learns a mode's name (ADR 0042). A third mode adds a row,
 * not an `if` in `hud.view.ts`.
 *
 * The fields say what a readout NEEDS, not what it is called — "there are no
 * rounds here" rather than "hide that panel".
 */
export interface ModeUi {
  /** Whether this mode has rounds at all. False nulls the round card and, with
   *  it, the buff line the notice strip composes from the same data. */
  readonly wave: boolean
}

/** Human names for the settings row, in `MODE_IDS` order. */
export const MODE_LABEL: Record<ModeId, string> = {
  survival: 'Survival',
  sandbox: 'Sandbox',
}

/**
 * One line under each mode on the title screen's Play list (ADR 0119) — what
 * a player is choosing between, in the game's voice. Declared here beside the
 * label for the reason `MODE_UI` is: the list composes from these, and a
 * third mode is a row here rather than a case in the title.
 */
export const MODE_BLURB: Record<ModeId, string> = {
  survival: 'Waves, paced by the director',
  sandbox: 'The whole map, no rounds',
}

export const MODE_UI: Record<ModeId, ModeUi> = {
  survival: { wave: true },
  // Nothing here counts rounds. It costs no code to hide — with no Director,
  // `hudExtra` already nulls the card — and declaring it makes that intended
  // rather than incidental.
  sandbox: { wave: false },
}

/** Whether choosing this mode adds visible entities immediately. Survival
 * only seeds its invisible director; the crowd is prepared at startup. */
export const MODE_WARM_AFTER_SEED: Record<ModeId, boolean> = {
  survival: false,
  sandbox: true,
}

/**
 * WHAT WENT WITH THE GAMEPLAY PAGE (ADR 0119): `MODE_OPTIONS` (the picker's
 * labels), `MODE_HORDE` (which modes offered a horde row) and `HORDE_OPTIONS`
 * (its rungs). All three existed to draw a settings page that no longer
 * exists — the title's Play list composes from `MODE_LABEL`/`MODE_BLURB`
 * instead, and the horde is `?horde=` until somebody puts it on that list.
 *
 * `MODE_HORDE` is the one worth naming: it was ADR 0042's declaration that a
 * mode says whether the number means anything to it (a count in sandbox, a
 * ceiling in survival). That distinction is still true and still documented
 * where it is spent, in `./kit`; it just has nothing reading it today.
 */
