/**
 * dead's control scheme (ADR 0018).
 *
 * The kit ships `STOCK_SCHEME`, which is a faithful copy of what the input
 * layer used to hardcode plus a pad layout. dead takes it whole today, and
 * this file exists anyway — because the moment this game gains a verb the
 * starter kit does not have (a shove, a reload, a ping), the binding for it
 * belongs HERE and not in `packages/`. Which key holsters a weapon is a game
 * design decision; the machinery that reads a table is not.
 *
 * Adding one looks like:
 *
 *   actions: [...STOCK_ACTIONS, { id: 'shove', label: 'Shove',
 *              bit: Buttons.SHOVE, contexts: ['gameplay'], mode: 'tap' }],
 *   defaults: { ...STOCK_BINDINGS,
 *              shove: [{ device: 'key', code: 'KeyR' },
 *                      { device: 'pad', code: 5 }] },
 *
 * — spread, don't copy. A duplicated table is a second definition of the
 * common verbs, free to drift from the one the kit tests.
 */

import { STOCK_ACTIONS, STOCK_BINDINGS, type ControlScheme } from '@schizo/client'

export const DEAD_SCHEME: ControlScheme = {
  actions: STOCK_ACTIONS,
  defaults: STOCK_BINDINGS,
}
