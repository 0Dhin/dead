# 0018 — Bindings are client-side and contextual

**Status:** accepted · 2026-08-14

## Context

The key→verb mapping lived as eleven hardcoded lines in
`InputController.sample()`:

```ts
if (this.keys.has('KeyF')) b |= Buttons.LIGHT
if (this.keys.has('KeyG')) b |= Buttons.THROW
…
```

What that spelling cost was not only rebindability. It made a control scheme
unreadable *as a whole*, so nothing could check that every verb was reachable,
that two verbs had not been given the same key, or that a gamepad could reach
any of it — and there was no gamepad code in the repo at all. A table can be
asserted; a run of `if`s can only be read.

## Rebinding cannot desync, and that is structural

The first question any change near the input layer has to answer here is
whether it enters the determinism domain. It does not, and not by care — by
construction.

`InputFrame` is the only channel from a player into the sim, and the engine
carries `Buttons` bits **opaquely**: it never branches on a specific verb, and
`Buttons`' own docblock already says a world may reuse the same bits under its
own names. A binding decides *which physical input sets which bit* and nothing
else. Two players with completely different layouts therefore produce
bit-identical simulations, and no binding change can require a CONTENT
re-stamp. (`npm run check` agreeing is the proof, not the claim.)

## Two action domains

- **Sim actions** carry a `bit`. They are the eleven verbs, and they cross the
  wire.
- **UI actions** carry none — open, back, confirm, navigate, cycle tab.

The separation is enforcement rather than convention: an action with no bit has
no path into `InputFrame`, so **opening the menu cannot make the pawn jump**
however it is bound. `ActionMap.bits()` simply cannot see it.

## Contexts, because a pad has sixteen buttons

dead has more verbs than a gamepad has inputs. The keyboard answer is a
modifier; a pad has none, so any scheme needing one is keyboard-only by
construction.

Bindings resolve through a **context stack** — `gameplay` · `vehicle` ·
`menu`, topmost wins — so `Q` holsters while playing and cycles tabs in the
menu, and `B` crouches on a pad and backs out of a screen, without either being
a special case. `menu` is additionally **exclusive**: while it is pushed, no
sim verb fires however it is bound, which is what stops a click that confirms a
settings row also firing the weapon.

Conflict detection follows from this: two verbs may share an input freely as
long as no context makes them live together. Only an overlap is a conflict.

## The gamepad, and what it turned out to cost

Three findings, and the order they came in is the useful part.

- **Analog movement already worked.** `pawn.ts` builds its wish with
  `vClampLen(v, 1)` — which *clamps* rather than normalises — so a stick at 0.4
  magnitude produces 0.4 × speed with no sim change at all. This was the
  largest anticipated cost of controller support and it was already paid for.
- **A radial deadzone, rescaled.** Per-axis carves a square hole out of a round
  stick, so a diagonal push registers while a cardinal one of the same
  magnitude does not and the stick feels like it has corners. Rescaling past
  the threshold matters as much: without it the value jumps from 0 to
  `deadzone` the instant the stick crosses, which is a visible lurch at the
  start of every movement — the exact thing the deadzone was added to remove.
- **`mapping === 'standard'` is a required filter.** Browsers report wheels and
  flight sticks through the same API, and every button label assumes the
  standard layout.

**Still open, and named rather than guessed at:** `hang.ts` and `vault.ts`
threshold `move[0]`/`move[2]` at `> 0.5`. On a keyboard every push is 1.0, so
this has never mattered; on a stick a hesitant push will silently fail to
mantle. It is a feel call for real hardware.

## Focus is a layout concern, not a UI feature

A pointer picks a control by pointing at it. **A gamepad cannot**, and neither
can a keyboard — both move focus between controls. So a layout that returns
only rectangles is unusable on a pad however good it looks, and this had to
land at the bottom of the UI package rather than arrive later: retrofitting a
focus model after the panels exist means rewriting every one of them.

Neighbours are derived GEOMETRICALLY from the rectangles rather than
hand-authored. Hand-wiring four ids per control is four more fields to keep in
step with a layout that already moves, and the failure it produces — one
unreachable control — is invisible to a mouse user and therefore never found by
looking.

**Alignment is decisive, not weighted**, and a test found that the hard way.
The first version scored aligned and diagonal candidates together with a
penalty on sideways offset; on the settings layout, `right` from a category in
the left rail chose a tab 85 px away and 70 px *up* over the control row 380 px
away and perfectly level with it. No penalty factor fixes that in general,
because a wide panel can always out-distance it. Partitioning the candidates —
anything sharing your row wins outright — removes the tuning problem instead of
retuning it.

The contract, asserted at every window size: `next()` never dead-ends, never
returns a disabled id, and **every enabled node reaches every other**.

## Addendum — pointer lock is a mouse affordance, not a definition of focus

The original cut gated the sim frame on pointer lock: `sample()` returned a
neutral frame whenever `!locked`. That was correct for as long as the mouse was
the only way to play, and it made the gamepad **unusable on its own** — which
the first draft of this ADR did not notice, because nothing about the gamepad
code is wrong.

Lock is granted by *clicking the canvas*. There is no way to request it from a
controller. So a player holding only a pad could look around perfectly — the
look accumulator is written in `pump()`, which runs outside the gate — while
the pawn never moved. Everything pointed at the pad path, and the pad path was
fine. **The whole feature was one boolean away from working and the boolean was
somewhere else.**

`Engagement` (`input/engagement.ts`) replaces it: `engaged = locked || pad`.
Lock is now *one* way to have the player's input, not the meaning of it. Only
`engaged` gates sim-facing behaviour; the genuinely mouse-shaped concerns —
raw look deltas, the wheel, click-to-place tools — still ask `locked`, because
for those it remains the right question.

Three things this turned up that were not obvious going in:

- **It has to be a latch, not a read of the active device.** The obvious
  spelling is `locked || device.kind === 'pad'`, and it fails nastily:
  `DeviceTracker` flips to `kbm` on *any* keydown, so a pad player who bumped a
  key would have the pawn freeze under them until they touched the stick again.
  Unreproducible by whoever reports it.
- **Taking the lock must clear the pad latch.** Otherwise a session that ever
  touched a pad stays engaged forever, and releasing the lock later leaves the
  game accepting input with no cursor and no capture — clicks going to the page
  while the pawn still walks.
- **Focus loss needed handling that nothing previously needed.** Pointer lock
  did that job by accident: the browser releases it on blur and the gate hung
  off it. A pad engagement has no such reflex, and an unfocused-but-visible
  window keeps animating — so alt-tabbing with the stick pushed left the pawn
  walking, and tabbing away to type drove it with the sentence. That second one
  exists only because keys are deliberately tracked while unlocked so the
  in-scene menu is operable, which is the kind of interaction between two
  correct decisions that no amount of reading either one finds.

**Correction, same day, found on hardware.** The focus handling above was
right to exist and wrong in its mechanism: `dropFocus` originally *cleared*
the pad latch. Getting it back then required a fresh `notePad()` — which
requires the browser to be READING the gamepad, and **a browser does not update
gamepad state for an unfocused document.** So the one event that dropped
engagement also removed the only route back. The game went dead and stayed
dead, with the controller still lit and still working in any other page.

Under a focus-follows-mouse compositor this needs nothing more than the mouse
pointer resting over another window — which is the normal state of affairs for
somebody playing with a controller, because they are not touching the mouse.
Hyprland defaults to `follow_mouse = 1`, so it reproduced within a minute of
real play and not once in any test.

Focus is therefore a **separate multiplicand**, not something that clears the
latch: `engaged = focused && (locked || pad)`. Regaining focus restores
engagement by itself, with no new input required. The general lesson is worth
more than the fix: *a state that can only be re-entered through a channel the
state itself disables is a trap*, and it is invisible to any test that does not
model the channel.

The readout gained `UNFOCUSED` alongside `NONE` for the same reason. On screen
the two are identical — the pawn does not move — and the causes are in
different layers entirely. Reporting them as one thing sent the search to the
controller, which was fine.

The state machine is five transitions and is asserted in
`packages/client/test/engagement.test.ts` rather than exercised through a DOM.
That is why it is a class of its own and not four lines inside the event
handlers: the rule was previously smeared across `pointerlockchange`, `keydown`,
`pump` and the sample gate, where it could not be stated in one place, let alone
tested.

The dev readout now reports `input: locked | pad | NONE` where it used to say
`pointer: locked | UNLOCKED`. It was a bug detector, and after this change the
old field would have read `UNLOCKED` at a controller player who was walking
around perfectly well.

## Consequences

- **The framework ships a working scheme** (`STOCK_SCHEME`), for the same
  reason it ships a `DefaultHud`: an input layer with no bindings is not a
  default, it is a broken one. Its keyboard half is a faithful copy of the
  eleven `if`s, down to `KeyG` for throw and both crouch keys — moving them
  into a table must not change what a single key does, and the golden,
  `gun-pose` and `headlights` suites are what prove it.
- **A world replaces it wholesale** through `SchizoAppOptions.bindings`, as it
  replaces the HUD. dead's lives in `content/ui/bindings.view.ts`, spreading
  the stock lists rather than copying them — a duplicated table is a second
  definition of the common verbs, free to drift from the one the kit tests.
- **Overrides persist SPARSELY**, only the actions a player actually rebound. A
  fully-resolved saved table would permanently shadow any later improvement to
  a default, for everybody who had ever opened the controls screen.
- **Menu navigation is not rebindable.** Unbinding "move focus down" from
  inside the menu leaves no way to reach the row that would put it back.
- **A new consume hook**, `InputController.onPointer`, mirroring the `onWheel`
  two lines above it. The UI is drawn in the scene, so every click on a
  settings toggle lands on the same canvas that requests pointer lock on click
  — without the hook, opening the menu and pressing a button recaptures the
  pointer and shuts the menu behind itself. The old DOM sidebar dodged this by
  living outside the canvas; an in-scene panel cannot.
- **A suspended frame is NEUTRAL, never silence.** The hub applies each
  client's freshest frame every substep and a lost frame just holds the
  previous one, so a menu that merely stopped sending while W was held would
  leave the pawn walking until it closed. Invisible in single player, which is
  what makes it worth a line here.
- **Keys are tracked while the pointer is unlocked**, where they used to be
  dropped. A modal screen is operated with the pointer free, so gating key
  state on the lock would make the whole UI keyboard-dead. Nothing leaks:
  `sample()` returns neutral while unlocked, which is exactly what clearing the
  set used to achieve.
- **Not tested on real hardware.** No gamepad has been plugged into this. The
  keyboard path is exercised by the suite and the pad path is not.
