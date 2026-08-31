# 0075 — The studio poses with constants, overlays, and a cheap scrub

**Status:** accepted, 2026-08-30
**Related:** [0055](0055-the-studio-wears-the-games-ink.md) (studio chrome),
[0074](0074-a-swing-is-a-window-the-body-fills.md) (the arc is the hitbox)

## Context

The anim tool's Pose tab could drag a weapon, an elbow, or a bone and emit a
block to paste. That loop is the right *kind* of thing — look, copy, paste —
and it is how the axe's last pose session ran.

It was the wrong *unit*. A 3D drag at `STRIKE t=13` recorded a snapshot delta.
The motion is a composition of envelope-shaped constants (`SWING_ACROSS`,
`windPull`, `leadPitch`, charge lift/cock/roll) over a baked clip. An agent
had to fold the snapshot back into whichever envelope was live, and three of
the last session's asks were correctly refused because the arm cannot pay
them. The tool let you drag them anyway.

Scrubbing fought the same work: a seek is reset-and-replay of `0..t`, fired
once per pointermove. On the 1200-tick `axe swing` scenario the tab hitchs, so
the frame under the cursor is never the frame on screen — the thing the
un-coalesced path was defending. After any seek the axe lost its cylinder
haft (stale WebGPU pipeline keyed on a seeded uuid).

## Decision

Four things, one altitude.

**A. The Pose tab is a constant board.** Named knobs, drag-the-label to sweep,
type a number, live pose. Mutates an exported bag (`AXE_TUNE` in
`content/weapons/axe/tune.ts`, plus `STRIKE_*` fields and `REST_REACH`) the
way `keys.ts` mutates get-up `CLIPS`. The copy block emits the new *value*
with its file, not a delta that has to be folded. `strikePose` / `restLocal`
read the bag every call.

**B. A seek that is ahead of the current tick steps forward.** The scenario's
`input`/`at` are already pure in `t`, so the worlds match. Backward seeks and
constant-edit re-seeks still reset-and-replay. Timeline drags coalesce to one
seek per animation frame; the playhead tracks the cursor immediately.
`[` / `]` mark a loop range so a 25-tick strike can loop without replaying
1200 ticks. Shift-drag is fine (8 px/tick). Shift+←/→ jumps beats. The
loop-wrap race (`advance` stepping while `seek(0)` is in flight) is refused
on `busy`. After a full replay, cylinder pools get a fresh cel material
with the native `Math.random` restored around the uuid so the seeded stream
the goldens ride is untouched.

**C. Handles are honest.** A grip drag is clamped to the palm at
`ARM_TO_WRIST`. Pulling the lead arm moves the pin (the IK follows); Turn
rotates the bone after IK. The readout shows reach, arm fraction, off-haft,
wrist against the cone, in threat ink when they fail. Arc handles at
wind-up, `hitFrom`, mid-window, and finish bind to `windPull`, overlay keys,
and `SWING_ACROSS` respectively — still not a free spline.

**D. A small overlay key table dresses a stroke.** `{ t, dp, dr }` in the yaw
frame. Identity is implied at 0 and at `ticks` unless a key was authored
there, so a mid-stroke key is a hump that cannot pull either join off the
clip, and a drag on the one-tap beat (t=0) can still pose the opening.
Empty is a no-op by construction; the goldens do not move. Sampled last in
`strikePose`, so it is sim-true (the arc is still the hitbox). The copy
block emits the table.

The write path stays copy-and-paste. The studio does not rewrite TypeScript.

## Consequences

- A paused Pose session that sweeps `SWING_ACROSS` is looking at the pose the
  sim would write on the next tick. The hitbox catches up on the coalesced
  re-seek.
- Overlay keys are weapon identity, not a second clip. They live next to the
  constants they dress.
- Incremental seek is studio-only (`stepTo`); goldens still `stepOne` in a
  loop and cannot see it.
- The cylinder repair is the known fix from docs/melee.md, done without
  shifting the seeded PRNG. If three's WebGPU backend ever keys pipelines
  on something other than uuid, this is the comment to re-read.
- The live pin write is melee-only (`WieldSpec.swingFlag`). Writing
  `axeLocal` onto any wieldable posed guns as axes: a gun's `animFlags`
  word uses the same bits as `MeleeFlags` (`LIGHT` = `SWING`, `RELOAD` =
  `GUARD`), so `meleeSlot` on a deagle is a coin flip. The Pose tab hides
  its board and handles when the pawn is not holding a swung weapon, and
  leftover `POSE_TRIM` does not dress a gun pawn (`PoseClipCtx.melee`).
