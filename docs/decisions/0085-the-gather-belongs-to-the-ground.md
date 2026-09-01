# 0085 — The gather belongs to the ground, and a fall never took off

**Status:** accepted, 2026-09-01 (branch `dhin`)
**Completes** [0078](0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md) on the
half it did not reach, and holds the line
[0083](0083-a-jump-winds-up-on-the-ground.md) drew.

**Where:** `applyAir` in `content/pawn/pose-clips.view.ts` — two lines, both in
content.

**Pinned by:** `site/test/pawn-air.test.ts`.

## The problem

Reported as *"once we let go we are in the air and our legs do this weird
double pump… a quick hop looks fine, but a bigger jetpack hold double-kicks."*

The airborne painter maps the ascent clip's phase off `vy` against the pawn's
own `JUMP_VELOCITY`:

```ts
const rise = Math.min(1, 1 - c.vy / JUMP_VY)   // 0 at launch, 1 at the apex
const p = ASCENT_CLIP_P0 + rise * (ASCENT_CLIP_P1 - ASCENT_CLIP_P0)
```

That is exact for a body that left the ground by jumping, and **only** for one.
Thrust cuts at up to `THRUST_MAX_UP` — 11 m/s against a jump's 5.6 — so `rise`
went NEGATIVE, `p` fell below `ASCENT_CLIP_P0`, and the sampler clamped it to
`jumpStart`'s p0. p0 is the anticipation crouch, which [0083](0083-a-jump-winds-up-on-the-ground.md)
moved to the GROUND: the legs re-gathered in mid-air, held the crouch for the
0.4 s the pack's overspeed took to bleed off, then kicked out of it and folded
again into the tuck. Measured at the knee: **−97° → −42° → −125° → −89° → −42°**,
four direction changes in one arc. A quick hop never exceeded 5.6, which is why
only the long holds pumped.

The same file already names this exact failure one paragraph up — *"entering at
p0 here would crouch a second time, in the air, which was the whole reported
defect"* — and closed it for the jump by entering at `ASCENT_CLIP_P0`. The clamp
in the sampler quietly re-opened it for anything faster.

## The decisions

### 1. A declared FALL never draws the ascent, rising or not

0078 taught the pose to tell a fall from a leap and applied it to the DESCENT
(the fall-dive legs). The ascent is the same argument and was missed because,
until a jetpack, no fall was ever still going up. A thrust cut is: it coasts on
thrust already spent, and drawing a takeoff over that draws a push-off that
never happened. So `toFall` is 1 outright in `mode: 'fall'` — the falling hold
owns the whole arc, and the legs make **one** motion from the cut to the dive.

### 2. The ascent phase is FLOORED at the clip's airborne entry

Everything below `ASCENT_CLIP_P0` is ground pose. The air painter must be
structurally unable to reach it, at any launch speed, from any launcher —
because the *next* one will not be a jetpack. The floor costs a `Math.max`, and
above `JUMP_VELOCITY` it holds the kick: legs extended, freshly launched, which
is what a body thrown upward faster than it can jump actually looks like.

Two guards rather than one on purpose. The gate is the honest answer for the
only over-speed launcher in the game today; the floor is the invariant, and it
holds for the pad, the blast or the lift that has not been written yet.

## The alternative, rejected for now

Give `PoseClipCtx` a `launchVy` — the speed the current ballistic arc actually
began at, latched by the rig — and scale the phase by it instead of by
`JUMP_VELOCITY`. That maps the authored arc across a fast launch properly rather
than holding its first frame, and it would be the honest fix if an over-speed
launch ever needs the full gather→tuck read.

Declined because it does not remove the failure — a launcher the rig never sees
the start of, or one that re-thrusts mid-arc, lands right back on a phase off
the front of the clip, so the floor is needed either way — and because it is a
framework field (`client/src/def.ts`, `rig/types.ts`, `rig.ts`) bought for a
polish gain on one item. The floor is content, and it is the invariant.

## Consequences

- The goldens do NOT move, and did not need re-baselining: below
  `JUMP_VELOCITY` the floor is arithmetically a no-op, and the stage's fixture
  pawn publishes no FALL (0078's own note, for the same reason).
- Any future item that throws the pawn upward faster than a jump gets the kick
  pose held, never the ground gather. If it also declares FALL — which the
  jetpack's rule in `content/pawn/entity.ts` does — it gets the falling hold.
- A fall declared near the apex (stepping off a ledge) now takes the falling
  hold outright instead of crossfading out of a gather it never played. The two
  poses are 0.08 rad apart at that seam, so this is not visible; it is the same
  answer arrived at honestly.
- **Watched only as numbers.** The arc was measured frame by frame and the
  reversals counted, and the test pins that. Nobody has looked at it on real
  hardware yet — the category tests are worst at.
