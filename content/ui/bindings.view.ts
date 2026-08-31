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

import { Buttons } from '@schizo/engine'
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
  // Every play context, and it has to be spelled out because `vehicle` is
  // EXCLUSIVE (ADR 0021): an exclusive mode reads only the actions that name
  // it, so a verb which should survive every mode says so once here rather
  // than being special-cased in each. The camera is the clearest case — there
  // is no mode in which "let me see" should stop working. (`build` was the
  // third until ADR 0076 retired it.)
  contexts: ['gameplay', 'vehicle'],
  mode: 'tap',
} as const

/**
 * THE JETPACK'S VERB — and the second thing this file predicted.
 *
 * The kit used to bind `Buttons.FLY_TOGGLE` itself, as `flyToggle`, labelled
 * "Fly (dev)" and `fixed` so nobody could rebind it. That was a dev affordance
 * shipped as a player verb: every pawn in every game built on the kit could fly
 * by pressing X, in the middle of a fight, and nothing said so. ADR 0076 took
 * the binding out of the kit and left the CAPABILITY where it was
 * (`body/src/pawn.ts` still flies; `client/test/fly-intent.test.ts` still pins
 * the hover pose it draws).
 *
 * So flight is dead's to declare, and dead grants it through a thing you WEAR
 * (`content/gear/jetpack/`). The bit is the kit's, unchanged — this is ADR
 * 0021's "a bit means whatever the possessed thing says it means", one layer
 * out: `flipUpright` already reuses this exact bit from the driver's seat.
 *
 * NOT `fixed`, unlike the dev toggle it replaces: this is an ordinary verb a
 * player may move.
 *
 * `X` is the key the dev toggle used, which is worth keeping for the muscle
 * memory of everyone who has been flying this map for months.
 *
 * ── AND `RB` ON THE PAD, WHICH THIS CHANGE PAID FOR ──
 *
 * `site/test/ui-controller.test.ts` holds a rule worth more than it looks:
 * every non-`fixed` sim verb must be reachable on a pad. The old fly toggle
 * escaped it by being `fixed` — a dev affordance is allowed to be
 * keyboard-only — and a real verb is not, so declaring this one honestly
 * demanded a button on a pad `stock.ts` twice describes as full.
 *
 * The button came from the same deletion. `reachIn`/`reachOut` on RB/LB push
 * and pull a BEAMED object, and dead no longer has a beam (`grab: 'granted'`,
 * nothing granting) — so they were two rows in the Controls screen bound to
 * two verbs that could not fire. They are dropped below, and the jetpack takes
 * RB.
 *
 * WHEN THE BEAM COMES BACK, so does the problem: a gravity-gun item wants its
 * reach again and the pad is full again. The answer then is ADR 0021's
 * escalating pair rather than another eviction — reach is a hold by nature and
 * the tap half beside it would have to be the recoverable verb.
 */
const JETPACK = {
  id: 'jetpack',
  label: 'Jetpack',
  bit: Buttons.FLY_TOGGLE,
  contexts: ['gameplay'],
  mode: 'tap',
} as const

/** The beam's push/pull, dropped from dead's scheme — see the JETPACK note.
 *  Nothing in this game can hold a beamed object, so these bound two verbs
 *  that could not fire and spent the pad's last two inputs doing it. */
const BEAMLESS = new Set(['reachIn', 'reachOut'])

export const DEAD_SCHEME: ControlScheme = {
  actions: [...STOCK_ACTIONS.filter((a) => !BEAMLESS.has(a.id)), CAMERA_FRAMING, JETPACK],
  defaults: {
    ...STOCK_BINDINGS,
    jetpack: [{ device: 'key', code: 'KeyX' }, { device: 'pad', code: PAD.RB }],
    cameraFraming: [{ device: 'key', code: 'KeyZ' }, { device: 'pad', code: PAD.VIEW }],
    /**
     * Next-item needs a keyboard binding so the on-screen Y can hold it
     * (ADR 0035: a thumb presses the verb's own binding, never a hardcoded
     * key). The pad already has D-Down; N is free and reads as Next.
     */
    slotNext: [...STOCK_BINDINGS.slotNext, { device: 'key', code: 'KeyN' }],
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
    /**
     * CONFIRM IS NOT BOUND TO THE MOUSE HERE, and dropping it fixes a
     * double-activation the kit's own default cannot have.
     *
     * The kit ships `confirm: [Enter, mouse 0, pad A]`, which is right for a
     * DOM HUD: there, a click IS the DOM's own event on the DOM's own button.
     * dead's menu is drawn in the SCENE (ADR 0017), so a click is routed by
     * POSITION through `input.onPointer` → `MenuShell.pointer`, which finds
     * the control under the cursor and acts on it.
     *
     * Leaving mouse 0 on `confirm` as well gives one click TWO paths to the
     * same action: the positional one, and a second, blind one that fires
     * whatever happens to be focused on the next `pump`. On a toggle that is
     * off-then-on inside two frames — the crosshair setting visibly flicking
     * back — on a choice it steps twice, and on an action row it runs the
     * thing twice.
     *
     * The rule this is an instance of: **an in-scene UI routes pointer input
     * by position, so a positionless binding for the same verb is a second
     * path, and two paths to one action is a double-fire waiting for someone
     * to notice.** Enter and A stay; they have no position and are supposed to
     * act on the focus.
     */
    confirm: STOCK_BINDINGS.confirm.filter((b) => b.device !== 'mouse'),
  },
}
