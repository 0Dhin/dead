/**
 * The standard mapping's button vocabulary — ONE definition (ADR 0018).
 *
 * `GamepadReader` filters on `mapping === 'standard'`, which is what makes a
 * button index mean the same thing on every pad and in every browser. This file
 * is that promise written down.
 *
 * It used to be written down three times: an index→name array for labels, a
 * name→index object for the stock bindings, and a third copy in the test
 * fixture. Three spellings of one ordering, and the failure mode if they drift
 * is silent and awful — a binding that fires the wrong verb, or a prompt that
 * names a button the player did not press. Neither looks like a bug in the
 * table.
 */

/**
 * Index order IS the standard mapping. Do not reorder — the position in this
 * array is the `Gamepad.buttons` index, and every default binding depends on
 * it.
 */
const NAMES = [
  'A', 'B', 'X', 'Y',
  'LB', 'RB', 'LT', 'RT',
  'VIEW', 'MENU', 'L3', 'R3',
  'DUP', 'DDOWN', 'DLEFT', 'DRIGHT',
  'GUIDE',
] as const

export type PadButton = (typeof NAMES)[number]

/** Name → `Gamepad.buttons` index. What a binding table is written against. */
export const PAD = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<PadButton, number>

/**
 * What a prompt prints. Keyed by NAME rather than by index, so the ordering
 * above stays the only place order is expressed — and TypeScript requires this
 * to be exhaustive, so a new button cannot arrive without a label.
 *
 * Xbox-flavoured because that is what the standard mapping is modelled on. A
 * DualSense reports `mapping: 'standard'` too and is told to press A; fixing
 * that means per-brand tables chosen by `Gamepad.id`, which is tracked in
 * PLAN.md rather than guessed at here.
 */
const LABELS: Record<PadButton, string> = {
  A: 'A', B: 'B', X: 'X', Y: 'Y',
  LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT',
  VIEW: 'View', MENU: 'Menu', L3: 'L3', R3: 'R3',
  DUP: 'D-Up', DDOWN: 'D-Down', DLEFT: 'D-Left', DRIGHT: 'D-Right',
  GUIDE: 'Guide',
}

/** How many buttons the standard mapping defines — the range worth scanning
 *  when capturing a press. */
export const PAD_BUTTON_COUNT = NAMES.length

export const padLabel = (index: number): string => {
  const name = NAMES[index]
  return name ? LABELS[name] : `Pad ${index}`
}
