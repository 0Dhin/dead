import { DEFAULT_MODE, MODE_IDS, MODE_KEY, MODE_PARAM, type ModeId } from './kit'

/**
 * Re-exported HERE, at the category door, so a sibling category (the settings
 * schema) reaches this file and never `./kit` directly — the rule
 * `content/ui/kit.view.ts` states about itself. The folder is the unit
 * portability is defined over, and this is what a sibling may reach.
 *
 * A barrel is an import surface, not an inventory of everything the folder
 * happens to contain. These four are what the SETTINGS ROW needs from the sim
 * half; the labels and the HUD policy below are declared here and read by the
 * site. `ModeId` is used inside this file and deliberately not re-exported —
 * nothing outside needs to name the type to read a label.
 */
export { DEFAULT_MODE, MODE_IDS, MODE_KEY, MODE_PARAM }

/**
 * THE MODES' RENDER HALF — what a mode is CALLED, and which HUD it wants.
 *
 * The category door (`content/ui/kit.view.ts` explains the pattern): this is
 * the file a sibling category may reach, and the settings row in
 * `content/ui/settings/schema.view.ts` reaches exactly this and nothing else.
 * Reaching `./kit` from over there would work and would be wrong — the folder
 * is the unit portability is defined over.
 *
 * THE IDS COME FROM `./kit`, the sim half, and are not restated here. That is
 * the `content/creatures/speeds.ts` rule: one definition for anything both
 * halves read, because two lists agree right up until somebody adds a mode to
 * one of them. A view file may import a sim file; the reverse is S1 and is
 * what the check enforces.
 */

/**
 * What the HUD does under a mode.
 *
 * A mode DECLARES what it wants suppressed and the HUD composes — it never
 * learns a mode's name (ADR 0042, the shape ADR 0005 argues for). A third mode
 * adds a row here; it does not add an `if` to `hud.view.ts`.
 *
 * The fields are what a readout NEEDS, not what it is called, so a mode is
 * saying "there are no rounds here" rather than "hide that panel".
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

export const MODE_UI: Record<ModeId, ModeUi> = {
  survival: { wave: true },
  // Nothing here counts rounds, so a round card would be a panel drawing
  // zeroes. It costs no code to hide: with no Director in the world,
  // `hudExtra` already reads `wave === null` and nulls the card. This
  // declaration is what makes that intended rather than incidental.
  sandbox: { wave: false },
}

/** The settings row's options, in declared order. Built from `MODE_IDS` so a
 *  new mode appears in the menu the moment it is registered. */
export const MODE_OPTIONS: readonly string[] = MODE_IDS.map((id) => MODE_LABEL[id])
