# 0023 — One path into the hands, one path out

**Status:** accepted · 2026-08-15
**Amends:** the "a holstered lit gun keeps its lens" rule in `gun-flashlight.test.ts`

## Context

Weapon handling had grown four ways to put something away and three ways to
take something up, each written where it was needed and none of them agreeing:

| | stows by | pins the item at the slot | tells the item |
|---|---|---|---|
| `Q` (`runWield`) | gear op | yes | no |
| slot digit (`runSlots`) | gear op | **no** | no |
| pick-up (`runInteract`) | **nothing at all** | — | — |
| traversal / boarding (`autoStow`) | gear op | **no** | no |

The pick-up row is the one that cost a player something. `runInteract`
assigned `st.weapon = hit.ref` and stopped — no gear op, no pin — and a wielded
weapon is not worn, it is **pinned to the hand every tick by the pawn script**.
So the gun already in your hands simply stopped being pinned and fell on the
floor behind you. **Walking over a rifle while carrying a pistol cost you the
pistol**, silently, and the only way to find out was to go looking for it.

The others were quieter: an unpinned stow flight sags under gravity for the
round trip, and the confirm tick snaps it back.

And nothing told the ITEM anything, which is why a lit flashlight survived
being holstered. The beam is gated on being wielded (`LampSync` forces worn
beams dark), so the switch staying on was invisible — right up until you drew
the gun again and it came out lit, with its lens glowing on your hip in the
meantime.

## Decision

**Two shared functions, and every path goes through one of them.**

`beginStow(ctx, st, slot, frame)` — the ONE place a stow begins. It asks the
hub to gear the item, tells the item it is being put away, and pins it at the
target slot for the flight. `autoStow`, `Q`, a slot press and a swap all call
it, so they cannot drift again.

`takeIntoHands(ctx, st, ref, frame)` — the ONE path for "this is my weapon
now". It stows what you are already holding first, and **refuses** when that
has nowhere to go. Refusing beats swapping there, because the alternative to
"you keep what you have" is "your weapon is on the ground behind you". E, a
slot digit and a draw all use it.

### `WielderCtx.stow` — telling the item it is being put away

A notification, not a drive: the pose fields carry the wielder's last frame,
every input field is false, and an item reacts by settling itself and
returning. A deagle turns its flashlight off.

**It is optional, and the order that follows from that is load-bearing.**
`beginStow` notifies FIRST and pins LAST, because an item that ignores `stow`
runs its ordinary drive on that tick — which for a weapon means pinning itself
at its CARRY pose. Pinning before the notice let that undo the slot pin, so the
gun spent the whole stow flight at the hip instead of the holster.

**Golden parity caught that**, fifty ticks later, as a two-rounding-step bone
drift in `wield + fire` — because a weapon in the wrong place is a contact in
the wrong place, and the frozen fixture weapons do not implement `stow`. The
test's own docblock calls the contact-heavy scenarios noise-prone and allows
one rounding step; two was real. It is the clearest case yet for keeping a
parity test that mostly measures solver noise.

### A slot press works in both directions

`InputFrame.slot` named a slot, and a press only ever meant "bring that out".
Pressing an EMPTY slot with something in your hands now **puts it there** —
which is also what "press the slot you are already holding" means, since the
item came out of that slot and left it empty, so the toggle needs no branch of
its own. A slot that does not take the item **refuses and says so** rather than
quietly choosing another: the player named a slot.

## Consequences

- **A holstered gun is dark.** This amends the rule
  `gun-flashlight.test.ts` recorded as *"a HOLSTERED lit gun keeps its lens but
  stops throwing the beam"*. The render half stands and is still tested — a gun
  worn by any other route (a world gearing one onto an NPC, a restored save)
  throws no beam — but it is the second line now rather than the statement of
  intent.
- **`lastGearSlot` is set on a draw**, not only on a stow. It was the record of
  "where this came from" and half the writers were missing.
- **Nothing new crosses the wire.** `stow` rides the existing `useWielded`
  call, which the engine passes through without reading; the gear op was always
  the truth. CONTENT moves because `WielderCtx`, the pawn and the weapons are
  all sim-domain, not because the protocol changed.
- **Still one hole, deliberately:** a SWAP cannot track its stow flight
  (`st.stowing` already belongs to the incoming item), so the outgoing gear op
  is fire-and-forget and has no timeout. The slot was checked free and fitting
  a moment earlier, so a reject is a hub-level anomaly rather than an expected
  path — but if one ever happens, the weapon is on the floor and nothing
  retries.
