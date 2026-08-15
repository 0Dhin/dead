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

import { PAD, STOCK_ACTIONS, STOCK_BINDINGS, type ControlScheme } from '@schizo/client'

/**
 * The first verb dead adds that the kit does not have, and it is the case the
 * file header predicted: camera DISTANCE on a controller.
 *
 * The kit gives the wheel three jobs — claim a tool, push a held object, zoom
 * the camera (`input.onWheel`'s priority chain) — and the pad was given the
 * middle one (`reachIn`/`reachOut` on LB/RB) and neither of the others. So a
 * pad player could play the whole game and never change the camera distance:
 * silent, like every other gap on this list has been, because the camera
 * simply stays where it starts and nothing says it could move.
 *
 * A pad does not get a ramp, it gets FRAMINGS (`FRAMINGS` in
 * menu/character.view.ts). Which framings, and how far apart, is the game's
 * decision and lives there; this file only says which button asks for the next
 * one.
 *
 * VIEW rather than R3, and the reason is worth keeping: R3 is a click on the
 * stick you are aiming with, so every press nudges the aim a little. In a game
 * where the crosshair is the truth (ADR 0014) that is a real cost for a button
 * pressed mid-fight. VIEW costs nothing, is free in every play context, and is
 * the button the convention already puts a camera on.
 *
 * Bound on the keyboard too. Reach is deliberately pad-only because the wheel
 * does the same job better there; a framing SNAP is not the wheel's job at all
 * — it is a different verb, and a mouse player who wants one press to get back
 * to the standard camera should have it.
 */
const CAMERA_FRAMING = {
  id: 'cameraFraming',
  label: 'Camera framing',
  contexts: ['gameplay', 'vehicle'],
  mode: 'tap',
} as const

export const DEAD_SCHEME: ControlScheme = {
  actions: [...STOCK_ACTIONS, CAMERA_FRAMING],
  defaults: {
    ...STOCK_BINDINGS,
    cameraFraming: [{ device: 'key', code: 'KeyZ' }, { device: 'pad', code: PAD.VIEW }],
    /**
     * ESCAPE CLOSES THE MENU, and the kit is right not to ship it that way.
     *
     * `stock.ts` says Esc "cannot usefully be" bound because the browser takes
     * it to exit pointer lock and never delivers the key — true during PLAY,
     * and it is why nothing here binds Esc to a sim verb. But `back` is live
     * only in the `menu` context, and opening the menu is the moment that
     * RELEASES the lock (`MenuShell.setOpen`). By the time this binding can
     * fire, the document is unlocked and Escape is an ordinary key.
     *
     * So the kit's rule holds and the exception is real: this is the one place
     * the general claim does not apply, and Escape-closes-a-menu is the single
     * most expected keyboard behaviour there is. Backspace stays — a player who
     * learned it keeps it, and it is the one that still works if a browser ever
     * surprises us here.
     */
    back: [...STOCK_BINDINGS.back, { device: 'key', code: 'Escape' }],
  },
}
