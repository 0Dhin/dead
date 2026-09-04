import {
  DEFAULT_MODE,
  HORDE_DEFAULT,
  HORDE_KEY,
  HORDE_PARAM,
  HORDE_SIZES,
  MODE_IDS,
  MODE_KEY,
  MODE_PARAM,
  hordeIndexOf,
  hordeOf,
  modeOf,
  type ModeId,
} from './kit'

/**
 * THE MODES' RENDER HALF — what a mode is CALLED, and which HUD it wants —
 * and the category door: the one file a sibling category may reach
 * (`content/ui/kit.view.ts` explains the pattern).
 *
 * The ids come from `./kit`, the sim half, and are not restated here: one
 * definition for anything both halves read, because two lists agree right up
 * until somebody adds a mode to one of them. A view file may import a sim
 * file; the reverse is S1.
 *
 * A barrel is an import surface, not an inventory. What is re-exported is what
 * the settings row needs to draw the Gameplay page and reload into a choice —
 * the two keys, the two URL parameters, the two id lists and the two coercions.
 * `ModeId` is used inside this file and deliberately not offered, because
 * nothing outside needs the type to read a label.
 */
export {
  DEFAULT_MODE,
  HORDE_DEFAULT,
  HORDE_KEY,
  HORDE_PARAM,
  HORDE_SIZES,
  MODE_IDS,
  MODE_KEY,
  MODE_PARAM,
  hordeIndexOf,
  hordeOf,
  modeOf,
}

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

export const MODE_UI: Record<ModeId, ModeUi> = {
  survival: { wave: true },
  // Nothing here counts rounds. It costs no code to hide — with no Director,
  // `hudExtra` already nulls the card — and declaring it makes that intended
  // rather than incidental.
  sandbox: { wave: false },
}

/** The settings row's options, in declared order. Built from `MODE_IDS` so a
 *  new mode appears in the menu the moment it is registered. */
export const MODE_OPTIONS: readonly string[] = MODE_IDS.map((id) => MODE_LABEL[id])

/**
 * Which modes offer a horde-size row, and it is a DECLARATION for the reason
 * `MODE_UI` is one: the settings schema composes from what a mode says about
 * itself and never learns a mode's name (ADR 0042).
 *
 * Survival is false because the number means something else there — a
 * population CEILING the wave quota never reaches, so a player who moved it
 * from 100 to 800 would see nothing happen and correctly conclude the setting
 * was broken. `?horde=` still reaches it, because that is the debug kitchen
 * and a sweeper knows what they are asking for.
 */
export const MODE_HORDE: Record<ModeId, boolean> = {
  survival: false,
  sandbox: true,
}

/** The row's labels, built from the rungs so the two cannot drift. Zero is
 *  the empty map rather than "0 bodies", which is a count nobody says. */
export const HORDE_OPTIONS: readonly string[] = HORDE_SIZES.map((n) => (n === 0 ? 'None' : String(n)))
