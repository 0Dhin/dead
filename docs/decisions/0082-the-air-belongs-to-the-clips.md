# 0082 — The air belongs to the clips: a jump's legs are authored at every speed

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** the air-clip policy in `content/pawn/pose-clips.view.ts` and
applies [0078](0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md)'s FALL
leg-pass pattern to the jump itself. The framework's `airTargets` is untouched
(golden-pinned).

**Where:** `content/pawn/pose-clips.view.ts` only.
**Pinned by:** `site/test/pawn-landing.test.ts` — the launch flash survives,
legs stay authored through rise/apex/fall, leg authority ≥ 0.85 at sprint and
strafe pace, the brace releases them before touchdown, and the torso authority
sweep is unchanged.

## The problem

Reported directly: *"we don't like our forward jump and side jumps where we
are moving our legs like that at all"*, plus *"our weak spot is the intro to
the jumping and our body positions."*

"Like that" is the framework's stride leap: above ~4.5 m/s, `airTargets`
splits the legs along travel — lead thigh +0.95 rad, trail −0.6, arms
scissored — and the content layer's old policy *fed* it: clip legs faded OUT
with ground speed ("full legs for a standing hop, gone by a sprint"), so every
moving jump was handed entirely to the scissor. A strafe jump posed as a
sideways vault, which is exactly what was rejected.

The old policy was not careless — its comment predicted that "a symmetric clip
over that mushes it into pantomime." The user looked at both and chose the
pantomime risk. That is the kind of call only an owner can make, and the code
now records it as a decision rather than re-arguing it.

## The decision

**One authored leg arc for the whole flight, at every speed.**

- Launch: `jumpStart`'s crouch-flash → extension, the same phase the spine
  already rides (`vy` mapped against `JUMP_VELOCITY`). The flash is the
  anticipation beat — the sim applies velocity instantly, so the gather plays
  just *after* leaving the ground, and the eye reads the sequence, not the
  physics. This is the takeoff intro, and it now plays at speed too.
- Rise → apex: the extension gathers into the clip's tuck; across the apex it
  crossfades (compensated, the torso's own trick) into `jumpLoop`'s tucked
  hold — a ~25° ease, no reversal.
- Fall: the hold, until the **brace** — the dive's own seconds-to-impact
  clock — releases the legs into the procedural landing reach. The one unfold
  of the flight, and it feeds the landing clip a body already reaching.

Mechanically it is the FALL leg-pass pattern: dedicated `applyClipToRig`
passes with `armW/spineW/headW: 0` at `JUMP_LEG_AUTHORITY` 0.9, layered after
the torso passes. The stride leap is still computed underneath and ~a tenth
reads through — the directional flavour without the scissor. The torso path is
byte-identical, which is what kept `pawn-landing`'s authority sweep green
without edits.

**This retires the "leg pump" concern at its root** rather than working around
it. The pump was the apex *handoff* — clip legs → procedural curve → fall
refold, three reversals. With the clip owning the legs continuously there is
no mid-air handoff to pump across.

## Five tests pinned the rejected policy, and were rewritten

"The fall never touches the legs", "legs yield to the stride leap", "hands the
apex to the procedural tuck" — each asserted the old design, correctly, and
each failed the moment the design reversed. They were rewritten to pin the new
contract (including an influence probe showing the scissor cannot read through
past 15%), not loosened until they passed. A test is a record of a decision;
when the decision reverses, the test goes with it, explicitly.

The dive tests needed a new probe: the legs were their clean signal (nothing
else wrote a thigh during a fall) and now the hold does. The dive's sole
remaining private bone group is the **forearms** (spine passes zero `armW`,
leg passes zero everything else, the arm temper rewrites upper arms only), so
its weight is now read as influence on `foreArmL` — exactly proportional to
weight × brace, restoring the original arithmetic.

## Watched

Scrubbed in the studio (`?scenario=jump arc&t=N&speed=0`, the running-jump
scenario): t+3 legs mid-gather out of the run stride, no snap; apex a
symmetric tuck with mild natural asymmetry; four ticks before touchdown the
brace has the legs down and reaching. The tap-jump arc is short (release
gravity 2.1×), so the tuck barely blooms on a tap and fully blooms on a held
jump — correct on both.

**Not watched: motion at full speed in a real hand.** Stills at 5-tick
intervals read as one continuous motion; feel is owed eyes. The knobs are
`JUMP_LEG_AUTHORITY` (how much scissor survives) and the brace pair it shares
with the dive.
