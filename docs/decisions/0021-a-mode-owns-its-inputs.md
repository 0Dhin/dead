# 0021 — A mode owns its inputs; an action declares how it reaches the frame

**Status:** accepted · 2026-08-15

## Context

[ADR 0018](0018-bindings-are-client-side-and-contextual.md) replaced eleven
hardcoded `if (this.keys.has('KeyF'))` lines with a rebindable table, and the
argument it made was that *a table can be asserted; a run of `if`s can only be
read.* It was right, and within one release the `if`s had grown back — three
times, in three different files, for every verb the table could not express:

- `createApp.ts` owned **unhitch (`KeyH`)** and the recover hint (`KeyX`) as
  raw `keydown` handlers gated on `input.locked`. A pad player is `engaged` but
  never `locked`, so hitching a trailer with a controller meant owning it for
  the rest of the session.
- `ToolController.handleKey` claimed **Digit1–3 unconditionally** — a
  creative-mode affordance holding the three most valuable keys on a desktop
  keyboard during play.
- `defaultHelpText` and the world's help line named keys as **string
  literals**, a second copy of the scheme that lied after any rebind and told
  controller players to press E.

None of these were laziness. Each was a verb the table had no shape for, and
the table had no shape for them because **an action could only ever emit a
`Buttons` bit.** Anything carrying a magnitude (movement, reach) or a value
(which slot) had to be special-cased in `sample()` or handled somewhere else
entirely.

The same gap made a second play mode impossible. `vehicle` had been declared
in the context stack since the day it was written and **was never pushed by
anything**, and every stock action listed both contexts, so pushing it would
have changed nothing. Driving therefore reinterpreted the pawn's own verbs:
throttle was `-move[2]` (the wish vector), the handbrake was `Buttons.JUMP`,
flip-upright was the dev-only `FLY_TOGGLE`. The consequences were all silent —
the rebinding screen offered "Jump / ascend" as the only way to move the
handbrake, flip-upright was unreachable on a pad, and on a controller **you
accelerated and steered with the same stick**, because `move` was the only
channel a vehicle had.

## Decision

**Two sentences, both mechanical.**

### A mode is a context, and a context owns its inputs

`vehicle` and `build` join `menu` as EXCLUSIVE: while one is on the stack,
only the actions that name it are read. That exclusivity is not a detail, it
is the enabling condition — `Bindings.conflicts()` reports any two verbs that
share an input in a shared context, and it is right to, so **RT can only be
the trigger on foot and the accelerator in a car if driving genuinely mutes
the pawn.** A mode that merely added verbs would have both live at once.

Verbs that must survive any mode (the menu, the dev panel, the camera) list
every context they belong to, once, in the table.

Two consequences worth writing down because both were bugs:

- `live()` must search the stack from the TOP. It read `stack.find(…)` — the
  bottom-most exclusive — which was indistinguishable while `menu` was the
  only one and wrong the instant there were two: `['gameplay','vehicle','menu']`
  resolved against `vehicle`, leaving the menu inoperable and the throttle live
  underneath it.
- **A context switch manufactures edges.** An action that was shadowed last
  frame and is live now reads as down-and-not-previously-down, which is the
  definition of a press — so boarding a vehicle with E still held fires
  `exitVehicle` on the first driving frame and puts you straight back on the
  tarmac. Nothing was pressed; the stack moved underneath a finger that never
  lifted. `ContextStack.rev` marks the frame, and `ActionMap.update()` seeds
  `was` from `now` across it. The sim has carried a patch of this exact shape
  since seats existed (`justSeated` syncing `prevButtons` on possess); the
  client had never had a second play context to need one.

### An action declares how it reaches the frame

`InputFrame` has exactly three shapes, so the payload vocabulary is closed at
three and a fourth would have to be a new frame field rather than a new idea:

| Shape | Field | Declared as |
|---|---|---|
| bitmask | `buttons` | `bit` |
| axis vector | `move[0..2]` | `axis: { index, sign, rate? }` |
| scalar | `reach`, `slot` | `scalar: { field, value }` |

`sample()` sums whatever is live and **never asks which mode it is in** —
there is no branch on a context name anywhere in the input layer. On foot
`moveForward` claims `move[2]`; in a car `throttle` claims it; only one is ever
live. That is what makes the next mode a table entry instead of an `if`.

The left stick is bound through the table too (`Binding.device: 'stick'`, read
via `GamepadReader.stick()` so the radial deadzone and curve survive). There
was a `padAxis` device once, removed as unreachable and correctly: on a VERB it
could only bind a stick direction, so walking forward would fire it. On an
**axis action** a stick direction is precisely the intent — the same door,
opened for the one case that was never the objection.

`GamepadReader.analog()` exposes a button's travel, and only an `axis` action
reads it: a half-pulled trigger is 0.35 of a throttle and is not a trigger
pull. Firing at 35 % means nothing; accelerating at 35 % is the whole feature.

### An item is a slot, and a slot has one verb

The item verbs were four inconsistent sets — a gun could be equipped and
stowed, a hat could be worn and never removed, a crate could be carried and
dropped by letting go, and nothing could be chosen or put down deliberately.

A slot press means **"that slot ↔ my hands"**, and every case falls out of one
rule: hands empty draws it, holding that slot's item puts it back, holding
something else swaps, and a worn item comes off into your hands the same way.
`InputFrame.slot` carries `1..n` for a named slot and `-1` for "the next
occupied one" — a scalar rather than a bit per slot for the reason `reach` is
one: N slots would cost N bits and still not reach the N+1th. `-1` is resolved
in the sim because only the sim knows what is actually worn.

`Buttons.DROP` is a new bit and a `longPress`, and the long press is a GUARD
rather than a way to save a button: dropping is the one item verb you cannot
take back in a hurry, so it costs a deliberate beat, exactly as the settings
screen's destructive rows arm before they fire.

**It is not the long half of `holster`**, which is where the design started and
is worth recording because the reason is structural. `bits()` sends a LEVEL,
not an event, so a tap already contributes its bit from the first frame —
holding Q would stow AND then drop. Making the stow fire on RELEASE instead
would fix that and put ~60 ms in front of every weapon draw, which is not a
trade a shooter gets to make.

### The prompt says which

`CursorState` splits `interact` into `equip` / `wear` / `board`. One verb
covering "pick up the rifle", "put on the pack" and "get in the truck" is good
design and completely opaque on screen — the HUD could draw the glyph and never
the word. The kit names the states; `content/ui` names them in English, the
same line ADR 0017 draws everywhere else.

## Consequences

- **Driving is GTA's** on a pad — RT/LT analog, steering on the stick's X
  only, handbrake on RB, horn on L3, headlights on D-Right — and the on-foot
  layout is untouched, because GTA's on-foot scheme is the odd one out and
  every other shooter's muscle memory is worth more.
- **No new engine surface for driving.** The vehicle verbs reuse the pawn's
  bits (handbrake is still `JUMP`, the horn is `THROW`), which is precisely
  what carrying `Buttons` opaquely is for: a bit means whatever the possessed
  thing says it means. Only the two genuinely new payloads — `slot` and
  `DROP` — cost engine fields.
- **Boarding stows instead of dropping.** `resetForSeat` set `st.weapon = null`
  with no gear op, and a wielded weapon is not worn — the pawn pins it to the
  hand every tick — so nulling it left a loose body in mid-air. Getting into a
  truck dropped your rifle in the road. It holsters now, and because a stowed
  light stops throwing its beam on its own, that is also the whole of "turn the
  torch off when you get in".
- **`build` is a mode**, so the tool switcher stops holding the digit row
  during play. The tools' own keys stay raw — a tool's palette is its private
  business and does not belong in the player's rebinding screen — but gated,
  which is the honest version of what they were.
- **Keybinds is grouped by mode.** The same glyph legitimately appears twice
  (RT fires on foot, accelerates in a car); one flat list of thirty rows shows
  that as a bug and invites the player to "fix" it.
- **What is NOT here:** the driving physics. Top speed is 14 m/s (~50 km/h)
  against GTA's 3–4×, and `content/vehicles/truck/entity.ts` records that above
  ~76 km/h boosted the vehicles suite trips real stability guards. That is
  suspension and solver work with a golden re-baseline, and it wants its own
  pass measured against the analog input this one lands.
