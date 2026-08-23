import { DEFAULT_MODE, MODE_IDS, MODE_KEY, MODE_PARAM, type ModeId } from './kit'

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
 * A barrel is an import surface, not an inventory. These four are what the
 * settings row needs; `ModeId` is used inside this file and deliberately not
 * offered, because nothing outside needs the type to read a label.
 */
export { DEFAULT_MODE, MODE_IDS, MODE_KEY, MODE_PARAM }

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
