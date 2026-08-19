# 0035 — A thumb is the left stick

**Status:** accepted · 2026-08-18 · branch `akuma` · extends
[ADR 0018](0018-bindings-are-client-side-and-contextual.md) (a third way to be
engaged) and honours [ADR 0021](0021-a-mode-owns-its-inputs.md) (one path into
`move`)

## Context

The site now opens fullscreen and landscape on a handheld (`site/display.ts`),
and doing that made the real gap visible: **there was no touch input at all.**
`Engagement` answered `locked || pad`, and a phone has neither — no pointer to
capture, no click that means "capture it", no controller. So a phone rendered
the world perfectly and the pawn could not be moved. Exactly the failure ADR
0018's addendum records for the gamepad, arriving a second time on a new device.

The ask was narrow and worth keeping narrow: **left thumb walks, right thumb
looks, and no on-screen buttons** — the buttons are an unsettled UI question,
and shipping a guess at them is worse than shipping neither.

## The decision

**Touch is not a new binding device. The left thumb IS the left stick.**

`TouchSticks` (`input/touch.ts`) reads two fingers and exposes a stick vector
and a look delta. The vector is handed to `GamepadReader.stick(0)` through a
`virtual` hook; the look delta is added to the same accumulator the mouse and
the right stick write.

## Why not a `'touch'` entry in `BindDevice`

It is the obvious shape, sitting right there beside `key`/`mouse`/`pad`/`stick`,
and it is wrong twice.

1. **It would put a thumb in the rebinding screen.** Settings → Controls is
   split by device (ADR 0022) and lists, for each verb, the physical input that
   fires it. There is nothing to rebind a thumb *to*: the left half of a screen
   is not a key someone might prefer elsewhere. The page would grow a device
   that offers no choices.
2. **It would give movement a second path into `InputFrame.move`.** ADR 0021
   deleted precisely that: movement used to be three hardcoded `ax(pos, neg)`
   pairs *plus the left stick added in by hand*, which is why a vehicle could
   not redefine it and had to reinterpret the pawn's wish vector as throttle.
   The action table replaced it with one path. A touch axis added alongside
   would rebuild the thing that was removed, one device later.

Routing through the stick avoids both, and pays a dividend that is the real
argument for it: **every `stick` binding already in the scheme reaches a thumb
with nothing declared.** `moveForward`/`moveBack`/`moveLeft`/`moveRight` on
foot, and `steerLeft`/`steerRight` in a vehicle, are all already bound to LX/LY.
A mode that owns its movement gets touch support by existing — which is what
ADR 0021 promised and is here collected.

## Where the merge happens, and why there

Inside `GamepadReader.stick()`, above the deadzone and the response curve.

- **Inside `stick()`** rather than at the call sites, because there is exactly
  one reader of a stick binding and putting it anywhere else means every future
  consumer has to remember the thumb exists.
- **Above the deadzone and curve**, because a finger's vector is already clean
  and already radial. A stick is shaped to undo hardware — noise at rest, a
  square-cornered raw read, a centre that drifts — and a touch has none of
  those. Shaping it a second time would eat the small deflections that walking
  slowly is made of.
- **`touched` stays false.** It is the pad's "a controller is in my hands" flag
  and it drives aim assist, rumble, and the settings strip flipping to the
  Gamepad page. A thumb is none of those things, and the gate stays structural
  rather than a device check somebody could forget.
- **The hook yields when the thumb is centred**, so a pad plugged in beside a
  touchscreen is never shouted down by a resting finger.

## Engagement: a third latch

`engaged` becomes `focused && (lock || pad || touch)`, with `noteTouch()` a
latch for the same reason `notePad()` is one — it must survive the frames
between one thumb lifting and the next landing, and a read of the active device
would flicker. Taking pointer lock clears it alongside the pad latch: a hybrid
laptop tapped once must not stay engaged behind the mouse's back.

## The numbers, and where they come from

Copied from the Axe Engine shell (axe.schizod.io), which is the feel this is
matching, rather than chosen here:

| | | |
|---|---|---|
| `SPLIT` | `0.45` | Not 0.5 — the look half wants the room, and a look drag starting near the middle must not read as a walk |
| `RADIUS_PX` | `55` | What the reference's pad actually gives: a 128 px base with a 52 px thumb, capped at `width/2 - halfThumb*0.35` |
| `LOOK_SENSITIVITY` | `0.005` | The reference's `CAM_SENSITIVITY`. More than twice the mouse's `0.0023`, because a mouse can be lifted and re-placed and a thumb cannot |

**The relative origin is the load-bearing one.** Where the finger lands is
centre, and deflection is measured from there. The reference calls this out as
the fix for mounts bolting off on the slightest touch; without it a tap is
instant full throttle in whatever direction that point happened to be from a
pad's middle.

## Addendum — a tap is a shot, because the phantom mouse is not a fire path

**Reported on hardware: "I have to be standing still to shoot."** It was true,
and the cause is worth recording because nothing in the touch code was wrong.

`fire` is bound to mouse 0. A phone has no mouse — but a browser SYNTHESIZES
`mousedown`/`mouseup`/`click` after a tap, and `InputController` sets a
one-frame `mousePulse` from it. So tapping fired a shot, by accident, through a
path nobody wrote for touch. **Compatibility mouse events are only synthesized
for the PRIMARY touch.** The moment a thumb is down walking, a tap with the
other hand is a secondary touch and produces no mouse event at all — so firing
worked only with one finger on the glass, which is to say only while standing
still.

The fix is a real gesture rather than a borrowed side effect: **a tap on the
LOOK half is a shot**, delivered as mouse 0 so it lands on the binding `fire`
already has. Same trick as the thumb arriving as the left stick, and the same
reason — one declared path per verb.

Three details it turns on:

- **The look half only.** A walking thumb is lifted and re-planted constantly
  to re-centre the stick, and each of those is a short, still touch that a tap
  test cannot tell from a deliberate one. Firing off them would empty a
  magazine into the floor while crossing a room.
- **Tap, not press.** Chosen, not copied, because the reference has a dedicated
  attack button and no tap gesture to take numbers from. Beyond either bound it
  is a look drag, and a look drag must never end in a shot.

  **Landed at 250 ms / 12 px; SHIPPED at 400 ms / 16 px** (`TAP_MS`,
  `TAP_SLOP_PX` in `packages/client/src/input/touch.ts`, which carries the
  reasoning). 250 ms was too tight in a hand, and a thumb pressed hard rolls a
  few pixels before it lifts. The numbers moved in `4a52811` and this bullet
  did not follow them — recorded here because an ADR quoting a number the code
  disagrees with is worse than one quoting none.
- **The phantom mouse has to stand down.** For 700 ms after a touch, the mouse
  path is ignored — otherwise the synthesized `mousedown` arrives just after
  the tap already fired and one tap is two shots. A window rather than "any
  touch ever", so a hybrid laptop keeps its real mouse.

This does not change the no-buttons position: a tap is the gesture a player
already had, made to work with two thumbs down.

## Addendum — the same tap INTERACTS when the crosshair says so

A phone has one gesture and more than one verb to spend it on. Rather than
invent a second gesture, the tap asks what it is pointing at: **on something
that answers to interact, the tap interacts; otherwise it shoots.**

`AimSystem` already probed this for the prompt — it has been drawing brackets
on exactly these targets all along — so the question is one getter,
`aim.interactable`, over the four states the prompt already uses: `equip`,
`wear`, `board`, `interact`. `board` is the car door. `InputController` asks
through a `tapInteracts` hook, the same shape as `onWheel` and `onPointer`: the
input layer owns the gesture, the app owns what it means, because the app is the
only thing that probed the crosshair.

**Creatures are excluded by construction, not by a rule.** `interactable`
requires the target's def to carry `onInteract` or `wieldable`; a zombie has
neither, so a tap with one under the crosshair is a shot. Nothing anywhere names
zombies, which is why this cannot drift when a creature is added.

**The tap presses the verb's OWN binding**, found through `Bindings.for(id)`,
rather than a hardcoded key. `interact` is `KeyE` today and is rebindable, and a
thumb that synthesized a literal `'KeyE'` would quietly stop working for anyone
who moved it. One frame, because `runInteract` and the vehicle's board check
both test a rising edge — so one press is exactly one press.

Still no button for jump, reload or the menu.

## Consequences

- A phone can walk, turn, and drive. It cannot jump, shoot, interact, open the
  menu or anything else that is a button — **deliberately**, pending a UI
  decision. This ADR does not settle it.
- `lookSens`/`padSens` do not apply to a thumb; `sensScale` and `invertY` do.
  Per-instrument sensitivity is a settings-page concern (ADR 0022) and a third
  device wants a third slider, which is UI. Until then a thumb runs at the stock
  rate.
- Nothing in the sim, the wire or the determinism domain changed: a thumb
  produces an ordinary `InputFrame`, and the CONTENT stamp did not move.
- **Unwatched on hardware.** The arithmetic is pinned in
  `packages/client/test/touch.test.ts`; whether it *feels* right is a phone job,
  and no phone has held it.

---

## Addendum — a finger that lands on the interface belongs to the interface

*The consequence above said a phone "cannot open the menu — deliberately,
pending a UI decision." This is that decision, and it is narrower than the one
it was waiting for.*

**No touch furniture was added.** No on-screen pad, no fire button, no jump
button; the two halves of the screen are still the two sticks. What changed is
that the controls the game ALREADY DRAWS became reachable by a finger.

The bug underneath is the same one this ADR records for firing, one layer up.
The in-scene UI (ADR 0017) is routed by POSITION, through `input.onPointer`,
which rides the DOM's `click` — and the compatibility mouse events a tap
synthesizes are primary-touch-only, gesture-dependent, and never fired for the
second finger. So the menu button was a control a phone could not press, and the
menu was a room with no door on the touch side. Every other explanation for
"tapping it does nothing" — the target size, the fullscreen transition on the
first release — sits on top of that one, and all of them are answered by not
routing a control through an event the browser only sometimes sends.

**`TouchSticks` therefore offers each finger to the UI before it gives it to a
stick** (`TouchUi`: `claim` / `drag` / `release`). Three things follow, and each
is a rule rather than a tweak:

- **A claimed finger drives nothing else** — no stick, no look, no tap-to-fire.
  The menu button sits in the top-left corner, which is the WALKING half; without
  the claim, pressing it anchors the move stick and reading a settings page
  walks the player into the sea.
- **The menu is modal to touch.** While it is open every finger belongs to it,
  including one that lands beside the panel. A thumb turning a camera behind a
  screen the player is reading is not a thing anyone asked for.
- **The UI's tap test is TRAVEL only.** `TAP_MS` exists so a slow look drag is
  not read as a trigger pull. A menu has no such confusion, and a player reading
  a row before committing holds for longer than any gesture window — a button
  that ignores a deliberate press does nothing for the most careful person in
  the room.

And the phantom click stands down for the same 700 ms `mousedown` already did:
the tap has been routed by position already, so honouring the synthesized click
as well is one press doing the thing twice — which on a toggle is a control that
visibly does nothing.

**The mark also got bigger and moved up.** 46 px is a comfortable mouse target
and a poor fingertip one, and a fixed 28 px inset reads as further down the
screen the shorter the screen is. On a handheld the button is 56 px inset 12
(`menuButtonBox`); the desktop pair is untouched.

**Still open, and still deliberate:** jump and reload have no touch route.
Those need a button that does not exist, which is the UI decision this addendum
does not make.

**Unwatched on hardware, again.** The claim, the tap test and the geometry are
pinned in `packages/client/test/touch.test.ts` and `site/test/ui-layout.test.ts`;
whether a 56 px mark is comfortable under a thumb, and whether a dragged list
tracks the finger the way a phone has taught everyone to expect, is a phone job.

---

## Addendum — the thumb is the trigger, and it is HELD

*The body of this ADR makes the tap the shot. That is the pistol's cadence and
only the pistol's: reported from a phone as "I can't auto fire the machine gun,
it only allows me one click per shot."*

`content/weapons/rifle` is full-auto — no edge detect, a held `use` fires on
every 6-tick beat — and a one-frame pulse per release can never reach that. A
phone has no fire button to hold instead, so **the looking thumb is the trigger
for as long as it is on the glass.**

**What a held trigger MEANS is still the weapon's.** The rifle hoses at its own
cadence; the deagle edge-detects (`w.use && !st.prevUse`) and fires once per
press, exactly as it does under a mouse button. That boundary is why this is
four lines in `pump` and nothing at all in `content/weapons` — the input layer
holds a button down, and every weapon already has an opinion about what that is.

**The cost is that aiming and firing are one thumb.** Turning while armed fires.
The alternative — cancelling the shot the moment the finger slides — means you
cannot track a target while shooting it, which is worse in a game about a crowd
walking toward you. Every phone shooter without an on-screen fire button makes
this trade, and it is pinned by a test so it is not "fixed" by accident.

Two rules keep it honest, and one of them caught a real regression:

- **A hand is not a trigger.** With the crosshair on a car door the press means
  INTERACT, and holding a thumb there must not empty a magazine into it first.
  `ThumbTrigger` classifies the press ONCE, on the touchdown edge, and holds
  that answer for the whole gesture — so a press cannot change its mind halfway
  in either direction: one that began on a zombie keeps firing as the crosshair
  drifts off it.
- **A press the trigger never saw still fires.** One that begins and ends inside
  a single frame is invisible to a held-button path, and a phone dropping frames
  is exactly when that happens. The release keeps its one-frame shot for that
  case alone. *This is the rule that was missing first:* with the classification
  taken only on an observed down-edge, a fast tap on something usable fell
  through to `fire` and shot the door. Two existing wiring tests failed on it.
  An unobserved press is now classified against the crosshair as it is at the
  RELEASE — the one path where the answer may be a frame stale, which is the
  right price for never eating a shot.

**Mechanically it is the same trick as the left thumb.** `touchKeys` /
`touchButtons` ride the two `RawInput` readers the mouse and keyboard already
use rather than becoming a third device, and `hold` goes through
`Bindings.for(id)` exactly as `synthesize` does — a thumb reaches a verb by the
verb's OWN binding, so it survives the player rebinding it. Held per id (fire
and jump have to sit down together) and cleared on `blur`, because a held thumb
cannot lift itself once the document stops hearing its touches.

**Still open:** jump and reload. Unchanged by this — they have no drawn control
and no half of the screen, and they still want a button that does not exist.

**Not felt on a phone.** 43 tests across `touch.test.ts` and
`touch-wiring.test.ts` pin the behaviour; whether a held trigger under the
aiming thumb is pleasant, and whether the rifle's compounding recoil is
manageable when every turn is also a burst, is a hardware question.

---

## Addendum — four marks, so look is no longer the trigger

*The addendum above left jump (and reload) open, and accepted that turning
while armed fires. Reported from a phone as: there is no way to look around
without shooting, no way to aim, no flashlight, no jump.*

**On a handheld the HUD draws a combat pad** — a console face diamond
and two trigger circles just above the magazine — and the looking thumb
is a look again. The left stick is drawn under the walking thumb.
They are content (`content/ui/hud/pad.view.ts`): face letters, two
trigger circles, no chrome plates. Hold AIM to look while ADS; tap-to-toggle
lives on the HUD settings page. The well is drawn under the walking thumb.
The input layer still is not a binding device. `TouchUi.padAt` names the
action id under the finger; `hold` presses that verb's own binding; several
marks can be down at once.

`touch.usePad` is the latch. The HUD raises it when the marks are visible
(handheld, menu closed). Desktop tests and a laptop touchscreen keep the
looking-thumb trigger — that path is unchanged.

Reload is still undrawn. The cluster is compact on purpose; a fifth
mark waits.

**Not felt on a phone.** The arithmetic and the wiring are pinned; whether
a 36 px JUMP is comfortable under a walking thumb is a hardware question.
