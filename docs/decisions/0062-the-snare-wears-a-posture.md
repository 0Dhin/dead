# 0062 — The snare wears a posture

**Status: ACCEPTED** (2026-08-27). The clip in `content/clips/table.ts`
(`VRM|Tired@32`, listed in `clip-bake.test.ts`'s `WANTED`); the blend axis
`PoseClipCtx.stagger` (`packages/client/src/def.ts`), eased in
`render/rig.ts` off `STAGGER_POSE_IN`/`OUT`; the application in
`content/pawn/pose-clips.view.ts`. Pinned by `site/test/pawn-hurt.test.ts`.

## The gap

A zombie swipe (15 damage, 48 N·s) puts the pawn in a stagger window of **89
ticks — 1.48 s — at 0.55× ground speed with no sprint**. It is a good
mechanic and the report was about liking it. What it did not have was a way
to know you were in it.

Measured, the whole of what said so:

| | |
|---|---|
| drawn eye displacement, peak (t+6) | **137 mm** |
| …at t+20 | 36 mm |
| …at t+50 | 13 mm |
| …t+60 to t+89 | 8–11 mm — the 5.9 mm standing wander |

Plus the aim punch, the rumble, the HUD octant pulse and a 0.45 s vignette
spike — **all of them impact signals**. The last third of the window had
nothing at all: you were slowed, and the game had stopped mentioning it.

Two things worth recording about why:

- **The body was already labouring, on exactly the right clock.** The sim
  ramps the tone lanes back across precisely this window — spine 0.06 → 1.00,
  arms 0.41 → 1.00 — reaching 1 the tick the stagger ends. Nothing needed
  adding to the sim; the signal existed and was replicated.
- **Nobody could see it.** The orbit opened at distance 0, so the camera was
  inside the player's own head. That is fixed separately (`b98fc87`), and it
  is what makes everything below worth doing.

## Decision

**A posture, not a one-shot.** A window cannot be covered by an action-lane
clip: a one-shot plays and ends, and the thing being signalled is a state
with a duration. So it rides the pose-clip lane, weighted by the window's own
replicated flag.

**`VRM|Tired`, baked.** An idle stance from the bank, and the fold is what
earns it — measured against the neutral `idleLoop`, **17° more spine pitch
and 14° more head drop**, held flat across its 1.67 s while it breathes
±1.4°. A posture with a little life in it, which is what a body walking off a
clubbing is doing. 23 KB on the table.

**`PoseClipCtx.stagger`** — an eased 0..1 on `AnimFlags.STAGGER`, which the
pawn has published for the whole stumble since R3 and for this exact reason
("the flinch envelope alone is too short for a 1.25 s stagger"). This is
`crouch`'s argument verbatim: the flag is replicated intent, the ease is the
renderer's, and content can derive neither.

**The ease is asymmetric**, and that is the transition quality: **in over
0.13 s**, inside the window where the impact's own flinch and camera kick are
still landing, so the two read as one event; **out over 0.37 s**, trailing the
tick the sim gives the legs their speed back, so the body straightens up
rather than snapping upright.

**Spine and head only.** The legs are carrying the slowed locomotion — that
is the mechanic itself, and a stance clip's standing legs written over it
would erase the thing the posture exists to announce. The arms are holding a
weapon; an authored arm fights the wield IK for the grip. The torso fold does
move the drawn gun with it, because a weapon seats in the chest frame (ADR
0024) — that is wanted, and is the first-person half of this signal.

**Sampled on the wall clock**, because the clip closes its own loop to
**0.1°** (measured; tighter than `idleLoop`'s 0.2–0.4°). So it can be entered
and left at any phase with no seam, and the breathing runs continuously
instead of restarting on every hit. No time-since-the-hit clock is needed,
and none was added.

## What it composes into

Measured on a moving pawn against an unhurt one running the same gait —
degrees of extra fold in the drawn back line:

| tick | snare left | extra fold |
|---|---|---|
| 0 | 89 | −5.3° |
| 20 | 69 | −0.4° |
| 40 | 49 | 3.2° |
| 60 | 29 | 6.1° |
| 80 | 9 | 10.0° |
| 90 | 0 | 11.8° |
| 110 | — | 2.2° |

**The two halves hand over.** Early, physics owns the torso (the doll blend
is at 0.94 while spine tone is 0.06) and the impulse snaps it *backward* —
that is the hit. As the tone recovers the doll's authority fades and the
authored fold takes over, carrying the posture through exactly the stretch
where the eye signal had died. The crossing at t≈22 is where a reaction
becomes a state.

The peak lands at the release rather than mid-window, which is a known
consequence of the visible fold being `clipWeight × tone`: the tone gating it
is the same tone recovering. Accepted rather than engineered around — the
alternative is the sim publishing a remaining-fraction, which is a wire field
for a shape the 0.37 s ease-out already reads as effort → recovery.

## Alternatives rejected

- **The action lane (`bakedAction`).** One-shots end; windows do not. It is
  the right lane for the yell and the wrong one for a state.
- **The additive lane (`addClipToRig`).** It reads a clip's delta from its own
  frame 0, which is right for the reload's head turn and useless here: the
  hunch IS the stance, so frame 0 already has it and the delta is only the
  breathing. The absolute blend, region-restricted, is the shape that carries
  a posture.
- **`VRM|TiredHunched` / `VRM|KneelingTired`.** Kneeling is out — the whole
  point is that you are still moving. `TiredHunched` is a live alternative and
  a one-line swap if the feel pass prefers it.
- **HUD or post-process only.** Cheap, and it shares a channel with damage —
  it would read as "hurt", not as "slowed".

## Not yet answered

`TIRED_AUTHORITY` is 0.55, giving ~12° of peak fold. Whether that is the
right depth, whether the 0.37 s straighten-up tracks the speed return closely
enough, and whether a torso fold is welcome while aiming down sights, are all
feel questions no test can settle.
