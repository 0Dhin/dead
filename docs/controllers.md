# Controllers — how they work here, and what to do when one doesn't

Gamepad support is complete enough to play the whole game on: every sim verb,
the whole menu, rebinding, haptics. This is the working guide. For *why* the
input layer is shaped this way read
[ADR 0018](decisions/0018-bindings-are-client-side-and-contextual.md), whose two
addenda are corrections made against real hardware and are the faster read
before changing anything near engagement.

The bindings half — adding a verb, adding a setting, what the menu does — is in
[ui.md](ui.md). This doc is the **device**: reading it, diagnosing it, and the
traps that only appear with one in your hands.

**Where a player finds all of this:** Settings → Controls → **Gamepad**. Every
pad setting and every pad binding is on that one page, and the strip opens on it
by itself when a controller is what you are holding
([ADR 0022](decisions/0022-controls-are-split-by-device.md)). Its keyboard twin
holds the mouse half; the two share nothing but Invert Y.

---

## The shape

| File | Owns |
|---|---|
| `input/pad-layout.ts` | The standard mapping's button order and names. **One definition** — everything else derives. |
| `input/gamepad.ts` | Reading a pad: the `standard` filter, deadzone, response curve, stick centring, connect/disconnect. |
| `input/engagement.ts` | Whether input reaches the sim at all. Four transitions, and every one of them was a bug first. |
| `input/capture.ts` | Reading the next button press so it can be bound. |
| `input/rumble.ts` | Haptics, and the scheduling problem they hide. |
| `input/aim-assist.ts` | ([ADR 0019](decisions/0019-aim-assist-moves-the-crosshair.md)) Making a stick accurate: friction near a target, and a pull GATED on the stick moving. |
| `input/touch.ts` | ([ADR 0033](decisions/0033-a-thumb-is-the-left-stick.md)) Two thumbs on a handheld: left walks, right looks. Not a binding device — the left thumb IS the left stick, merged in `gamepad.ts`'s `virtual` hook. |
| `input/input.ts` | Assembles all of it into one `InputFrame` per tick. |
| `input/actions.ts` | ([ADR 0021](decisions/0021-a-mode-owns-its-inputs.md)) Contexts, and the three payload shapes an action can carry. |

`stock.ts` holds the default scheme; `content/ui/bindings.view.ts` is where
**this game** would override it.

---

## Touch — the third device

On a phone or tablet the two halves of the screen are the two sticks: **left
thumb walks, right thumb looks — and the right thumb is also the TRIGGER, held
down for as long as it is on the glass.** So the rifle hoses while you hold and
the deagle fires once per press, exactly as they do under a mouse button: what a
held trigger means is the weapon's business, not the input layer's. The one
exception is a press that BEGINS with the crosshair on something usable, which
is a hand rather than a trigger — walk up to a car, look at the door until it
brackets, tap: you are driving, and nothing was shot at it on the way.

There is no on-screen furniture *of the touch layer's own* — no pad graphic, no
fire button — so a thumb still cannot jump or reload, which remains a pending UI
decision ([ADR 0033](decisions/0033-a-thumb-is-the-left-stick.md)).

**The cost of a held trigger, stated once:** the looking thumb is the aiming
thumb, so turning while armed fires. That is the trade every phone shooter
without a fire button makes — cancelling the shot the moment the finger slides
means you cannot track a target while shooting it, which is worse in a game
about a crowd walking at you.

**What it CAN do now is press the interface.** The menu button, the tabs, the
rows, the sliders and the scrollbars are drawn controls with positions
(ADR 0017), and a finger reaches them the way a cursor does — by landing on
them. See "A finger is not a click" below; it is the one part of this file that
is not about a stick.

Five things to know before changing anything here:

- **It is not a binding device.** The left thumb is fed to
  `GamepadReader.stick(0)` through its `virtual` hook, so every `stick` binding
  in the scheme reaches it with nothing declared. Adding a `'touch'` entry to
  `BindDevice` would put a thumb in the rebinding screen and give movement a
  second path into `move` — the one ADR 0021 removed.
- **`pad.touched` stays false for a thumb.** Aim assist, rumble and the
  settings strip's flip to the Gamepad page all hang off it, and none of them
  should fire for a finger. If you find yourself wanting `touched` to be true,
  what you actually want is a fourth thing.
- **Engagement has a third latch.** `engaged` is
  `focused && (lock || pad || touch)`. There is no pointer lock on a phone, so
  without `noteTouch()` the camera moves and the pawn does not — the identical
  symptom ADR 0018's addendum records for the pad, and it points at the touch
  code, which is fine.

- **The browser's compatibility mouse events are not a fire path.** A tap
  synthesizes `mousedown` — but only for the PRIMARY touch, so with a thumb
  already down walking, a second-finger tap produces nothing. That is why
  shooting once required standing still. The tap gesture replaces it, and the
  mouse path stands down for 700 ms after any touch so one tap is not two
  shots. If you ever see doubled input on a phone, this is the first suspect.

- **A finger is not a click, and the interface asks for it FIRST.** Every
  touch is offered to `InputController.onPointerPress` before it is given to a
  stick (`TouchUi` in `touch.ts`). A claimed finger belongs to the UI for the
  whole gesture — press, drag, release, and the tap, which is routed to the same
  `onPointer` a click is — and drives no stick, no look and no shot meanwhile.
  Two rules fall out of that and both have bitten: the UI's tap test is TRAVEL
  ONLY (a menu press held for two seconds is still a press, unlike a trigger
  pull), and the compatibility `click` stands down for 700 ms after a touch, or
  a tap opens the menu and the phantom click shuts it again inside two frames.

- **What a press means is decided by the app, not the input layer, and it is
  decided ONCE — on the way down.** `InputController.tapInteracts` is a hook
  (like `onWheel`/`onPointer`) that `createApp` points at
  `AimSystem.interactable` — the same four cursor states the interact prompt
  uses. Creatures never reach them, because `interactable` needs a def with
  `onInteract` or `wieldable`. `ThumbTrigger` asks it on the touchdown edge and
  holds the answer for the whole press, so a thumb that landed on a car door
  never becomes a trigger halfway through, and one that landed on a zombie
  keeps firing when the crosshair drifts off it. If a press ever does the wrong
  verb, that getter is the place to look, not `touch.ts`.
  *The exception, and it is a real one:* a press that begins and ends inside a
  single frame was never observed going down, so it is classified against the
  crosshair as it is at the release. That is the only path where the answer can
  be a frame stale, and it exists because a dropped frame must not eat a shot.

**Diagnosing it is the desktop ladder minus the bottom two rungs** — there is no
kernel and no driver, so start at the browser. `input/touch.ts` reads
`changedTouches` and nothing else, which means a fake with that one field
exercises the whole device headless (`packages/client/test/touch.test.ts`); what
no test can answer is whether the split, the radius and the sensitivity feel
right in a hand.

---

## When a controller "doesn't work"

**Four layers, and they fail differently.** Start at the bottom — three of the
four times this has come up, the problem was below the browser, and every hour
spent above it was wasted. The symptom is identical at every layer: the pawn
does not move.

### 1 — Does the kernel see it?

```bash
journalctl -kf | grep -iE 'usb|input|hid|xpad'   # then plug it in
```

Healthy looks like a single enumeration followed by `input: Generic X-Box pad`.

**A failing cable looks like this**, and it is worth recognising on sight
because it is the most common failure by a distance:

```
usb 1-4: can't read configurations, error -71
usb 1-4: can't set config #1, error -71
usb usb1-port4: disabled by hub (EMI?), re-enabling...
usb usb1-port4: Cannot enable. Maybe the USB cable is bad?
```

`-71` is `EPROTO`. **Check the device number**: a healthy pad enumerates once
and keeps one number all session. Climbing numbers mean it is re-enumerating —
we once saw it reach 89, with 21 disconnects and 43 protocol errors in an hour.
That was a charge-oriented cable, and no amount of code fixed it.

The tell that separates this from everything else: the pad works for a while,
then stops, and **replugging buys a few seconds**. Nothing in software behaves
that way.

### 2 — Is there a joystick node?

```bash
ls /dev/input/js*
```

**No `js0`, no Gamepad API** — Chromium reads joysticks through joydev, not
evdev, so a pad that works in `evtest` can still be invisible to the browser.
Needs the `joydev` module loaded and your user in the `input` group.

### 3 — Does the browser see it, and standard-map it?

Open a bare page with `navigator.getGamepads()` and **press a button** —
browsers withhold gamepads until the page has had a real gesture, so an empty
list before that is normal and means nothing.

The field that decides everything is `mapping`. It must be `"standard"`:
`GamepadReader.poll()` filters on it, because browsers report wheels and flight
sticks through the same API and every button index in `stock.ts` assumes that
layout. A pad reporting `""` is visible to the browser and invisible to us —
**and that is the correct behaviour**, not a bug to work around by loosening the
filter.

### 4 — Does the game see it?

Press `` ` `` and read the `input` line:

| Reads | Means |
|---|---|
| `pad` | Playing on the controller. |
| `locked` | Playing on mouse + keyboard. |
| `UNFOCUSED` | Engaged, but the window lost OS focus. **The compositor, not the controller.** |
| `NONE` | Nothing is engaged. |

`UNFOCUSED` and `NONE` are separate entries for a reason: on screen they are
identical — the pawn does not move — and they live in completely different
layers. Collapsing them once sent a whole debugging session at a controller
that was fine.

### Modes, if the pad has them

Many third-party pads (GameSir, 8BitDo) switch modes with a button combo, and
**each mode enumerates as a different USB device**, so the ID names the mode
even when the LED colour convention is unknown:

| USB ID | Mode |
|---|---|
| `045e:028e`, or a vendor ID reporting `Xbox 360 for Windows Controller` | X-input — **what you want** |
| `054c:09cc` / `054c:05c4` | PS4 / D-input — usable |
| `057e:2009` | Switch Pro — usually usable |

A GameSir in X-input mode reports its own vendor (`3537:1014`) while presenting
as an Xbox 360 pad; the kernel binds `xpad` and Chrome standard-maps it anyway.
**Do not read a non-Microsoft vendor ID as "wrong mode"** — check the product
string and whether `xpad` bound.

---

## Driving

The layout is GTA's, because that is the one every player already has in their
thumbs ([ADR 0021](decisions/0021-a-mode-owns-its-inputs.md)):

| | Pad | Key |
|---|---|---|
| Accelerate | **RT** (analog) | W |
| Brake / reverse | **LT** (analog) | S |
| Steer | **L-stick X only** | A / D |
| Handbrake | RB | Space |
| Boost | A | Shift |
| Horn | L3 | H |
| Headlights | D-Right | F |
| Flip upright | D-Up | X |
| Unhitch | D-Down | T |
| Exit | X | E |

**The on-foot layout is untouched**, and that is a decision rather than an
oversight: GTA's on-foot scheme is the odd one out (X jumps, tapping A
sprints), and every other shooter's muscle memory is worth more than
consistency with one game.

**Analog throttle is the whole feature.** A trigger is the only analog pedal a
pad has, and `GamepadReader.analog()` is what reads it — a digital throttle is
the loudest tell that a game was built for a keyboard, and no tuning under it
helps, because the pedal is a switch. Only an `axis` action reads travel; a
verb still thresholds, so a half-pull is genuinely not a trigger pull.

**`vehicle` is EXCLUSIVE**, which is what frees the buttons: while driving, no
on-foot verb is read at all, so RT can be the trigger in one mode and the
accelerator in the other without `conflicts()` being wrong about it. Verbs that
survive every mode (menu, dev panel, camera) name each context in the table.

**Nothing about the vehicle costs engine surface.** The handbrake is still the
pawn's `JUMP` bit and the horn is `THROW`; a bit means whatever the possessed
thing says it means. Only `slot` and `DROP` — the two genuinely new payloads,
both for items — are new frame fields.

## Items, and what a pad does differently

A desktop gets the digit row: **1/2/3 is "that slot ↔ my hands"**, which covers
draw, put-back, swap and taking worn gear off. A pad has no digits and, after
this pass, **no free buttons at all during play** — so it answers the same
question with the affordances it has:

| | Pad | Key |
|---|---|---|
| Pick an item | **D-Down** cycles to the next occupied slot | 1 / 2 / 3 |
| Drop it | **hold R3** | hold R |
| Reload | **tap X** | R |
| Interact | **hold X** | E |

Two things worth knowing before moving either:

- **The cycle is resolved in the SIM**, not here. `InputFrame.slot` carries
  `-1` and the wearer works out what is actually occupied — a client that
  guessed would disagree with the hub the first time a pickup was in flight.
- **The drop is a long press on both devices**, and the hold is a GUARD rather
  than a way to save a button: it is the one item verb you cannot take back in
  a hurry. On R3 it earns its keep twice, since an accidental stick click then
  does nothing at all.
- **RELOAD took the tap of both of them**, which is the one place this scheme
  spends a collision deliberately. `R` and `X` are the genre's two reload
  inputs and a player presses them without deciding to, so the verb that has to
  be free of thought got them and the two verbs already there moved onto the
  HOLD of the same input (`ActionSpec.pair`). On the pad that also means
  interact is a hold — which is what every console shooter does, and which buys
  something back: you can no longer swap guns by mistake while reaching for a
  reload. **The tap half fires on the way to the hold**, so holding X to board
  a truck starts a reload first; it freezes when the weapon stows and resumes
  on the draw, which is why the pair is only ever safe with the recoverable
  verb on the tap.

**The digit row was not free** — `ToolController` held it unconditionally for
grab/place/delete. Building is a mode now (`build`, on `B`), so the digits
belong to whichever mode is up.

---

## What will bite you

**Pointer lock is not what decides whether input reaches the sim.** `engaged` is
`focused && (locked || pad in hand)`. Gating on `locked` alone is what made the
game unplayable on a pad while every line of gamepad code was correct — there is
no way to request pointer lock from a controller. Gate sim-facing behaviour on
`engaged`; keep `locked` for the genuinely mouse-shaped things (raw look deltas,
the wheel, click-to-place).

**Focus suspends engagement, it must never clear it.** An unfocused document
gets no gamepad updates from the browser, so clearing the latch on blur removes
the only route back — the game dies and stays dead. Under a focus-follows-mouse
compositor (Hyprland's default, which Omarchy ships) that needs nothing more
than the pointer resting over another window, which is the normal state for
someone playing with a pad. The general shape is worth more than the fix: **a
state that can only be re-entered through a channel the state itself disables is
a trap**, and no test that does not model the channel will find it.

**Engagement is a latch, not a read of the active device.** `DeviceTracker`
flips to `kbm` on *any* keydown, so a live read freezes the pawn under a pad
player who bumps a key — and keeps it frozen until they touch the stick again.

**A deadzone assumes the stick rests at (0,0), and worn sticks do not.** The
rest position is captured on connect (below `AUTO_CENTRE_LIMIT`, so a stick held
at connect is not adopted) and subtracted before the deadzone. `Centre sticks`
in Controls is the deliberate version, with no limit. The half that is easy to
miss: centring must apply to the **touched** test too, not just `stick()` — that
flag drives the active-device switch and the engagement latch, so an off-centre
stick otherwise reports "a human is holding this" every frame forever and steals
the game from a keyboard player.

**A capture must arm before it captures.** `A` confirms the rebind row and is
still held on the frame capture begins, so `PadCapture` waits for the pad to be
at rest. Without it the screen binds `A` to everything, every time, and reads as
"rebinding is broken" rather than as an edge-detection bug.

**`playEffect` replaces, it does not mix.** One effect slot per actuator, so a
burst of light taps erases a heavy one — and the heavier the moment, the more
likely something else is happening during it, which is backwards. `Rumble` gates
on strength; equal strength passes so a fast string still ticks.

**Anything that reaches `InputFrame` needs a pad binding, not just the
`Buttons` bits.** `reach` (push/pull a held object) is its own frame field, so it
slipped past every "is this pad-reachable" assertion while being just as much a
thing the player does — a pad could grab a crate and never move it.
`ui-controller.test.ts` now checks the wider net.

**And the net after that one: a verb that reaches NOTHING.** Camera distance
carries no bit and touches no `InputFrame` field — it is pure client state — so
even the widened check walked past it, and a pad player's camera sat wherever it
started forever. The useful generalisation is that **the wheel is a bundle, not
an input**: `input.onWheel` runs a priority chain of three jobs — claim a tool,
push a held object, zoom the camera — and porting a wheel to a pad means porting
all three, not the one that happened to have an action already. Two of the three
were missed for a full release of "controller support is complete".

**A wheel and a button want different VERBS, not different rates.** A wheel is
an impulse device, so it converges on a value by steps the player watches; a
button cannot be aimed that way and a held ramp is something you overshoot. The
pad gets framing PRESETS (`FRAMINGS`, `content/ui/menu/character.view.ts`) via
`CameraRig.zoomTo`, three of them on a ring — first person, shoulder, wide —
because three can be learned by muscle memory and a continuum cannot be aimed
blind. `reach` reached the same conclusion from the other side and chose a rate;
the shared rule is that the pad gets its own verb rather than emulating a wheel
badly.

**Aim assist moves the CROSSHAIR, never the bullet**
([ADR 0019](decisions/0019-aim-assist-moves-the-crosshair.md)). The industry
default — widening the hit test so a near-miss lands — is unavailable here:
ADR 0014's contract is that ballistics are aim-true, so a fat hit cone makes
the crosshair lie, and it is sim code besides. Friction plus an input-gated
pull do the job while staying client-side, which is also why they cannot
desync. **The pull is zero while the stick is at rest**, and that one property
is the difference between an accurate stick and a possessed camera.

**A writer with only one of its two consumers is invisible.** `sensScale` — the
aim-down-sights tighten — was set every frame by the app and read only by the
mousemove handler, so **ADS did nothing at all on a pad**, through every
session that called controller support finished. Exactly the shape of the four
settings that had a reader and no call site, and neither shape has a type that
can catch it. When you add a situational input scale, grep for every path that
should multiply by it.

**Camera framing sits on VIEW, not R3, and the reason is easy to tidy away.**
R3 is a click on the stick that aims, so a mid-fight press costs a little
accuracy in a game whose whole weapon story is that the crosshair is the truth
(ADR 0014). There is a test for it.

---

## Recipes

**A verb a pad can perform.** Add the action and give it *both* a keyboard and a
pad binding in the same table entry — `ui-controller.test.ts` fails on any
non-`fixed` sim verb no pad input reaches. Full recipe in [ui.md](ui.md).

**A button that is free during play.** Contexts make this less scarce than it
looks: `tabPrev`/`tabNext` own LB/RB but are live only in `menu`, so LB/RB are
free in `gameplay`. Two verbs may share an input freely as long as no context
makes them live together, and `conflicts()` is what confirms it.

**Testing without hardware.** `packages/client/test/fixture-pad.ts` feeds a
synthetic snapshot through `GamepadReader.snapshot()` and drives the **real**
`poll()` — connect detection, auto-centring, the mapping filter and the touched
test are all shipping code. Do not override `poll()` in a fake; an earlier
version did and quietly reimplemented the touched test without centring, which
made an auto-centre assertion pass vacuously.

---

## Owed to hands

Logic is covered headlessly. Feel is not, and no test will settle any of it:

- **The two rumble shapes** — brief-and-bright for a shot, heavy-and-longer for
  a hit — are guesses.
- **Deadzone weight and the response curve at fine aim.**
- **Nav repeat on a stick** (`DELAY`/`RATE` in `packages/ui/src/route/nav.ts`).
- **`hang.ts` / `vault.ts` threshold the stick at ±0.5**, so a hesitant push
  silently fails to mantle. Sim code: the fix moves the CONTENT stamp and wants
  the goldens checked rather than assumed.

- **Every aim-assist number** — the cone, the friction depth, the pull gain
  and above all `STICKY` — is a first guess with a defensible shape and no
  hand behind it. The selection problem this feature actually has only exists
  in a crowd, so the test is: stand in a horde, sweep across it, and see
  whether the reticle picks one body and holds it or tears between three.
- **The three framing distances** (`FRAMINGS`) are first guesses read off
  `camera.ts`'s own framing window, not off a screen. At the wide setting a
  canonical pawn is ~14 % of screen height at FOV 75 — legible, but small if
  what you want is to look at your character rather than at your situation.
  The honest range is 5–8.5 m.

- **The whole driving layout**, which is arithmetic off GTA's and has not been
  held. Analog throttle is the one to feel first: feather RT and confirm it is
  not a switch. Then whether the handbrake wants RB or A, and whether the horn
  earns L3.
- **Hold-to-drop at 320 ms** (`LONG_PRESS_MS`). Long enough not to fire on a
  deliberate tap, short enough that a player who means it does not think the
  button is broken — a guess, on both counts.

The remaining known gaps are in [PLAN.md](../PLAN.md) §2.5. Ranked by what
strands a player rather than by effort:

1. **A weapon wheel.** The pad cycles items on D-Down, which is the honest
   answer for three slots and stops being one at six.
2. Then: no outer deadzone, and the glyphs are hardcoded Xbox.
