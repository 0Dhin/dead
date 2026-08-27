# 0063 — A hanging body hangs

**Status: ACCEPTED** (2026-08-27). The leg slack + the mantle's take-back in
`packages/body/src/moves/hang.ts`; `Keep.DOLL` in
`packages/client/src/render/rig/moves.ts`, declared by the hang module in
`stock-moves.ts` and read by the driver; the derived shimmy and the
hand-over-hand in `render/rig/states/hang.ts`. Pinned by
`site/test/hang.test.ts` and `packages/client/test/moves.test.ts`.

## The report

"Improve how our wall hang looks… can we use our ragdoll physics with this
wall hang somehow too? We want it to look real and natural. Also… when we move
left or right when wall hanging, currently that doesn't even have an animation
for it."

Both halves measured, on the studio's own `hang shimmy` scenario with the
shipped pawn:

| | |
|---|---|
| tone lanes while hanging | **legL 1.00 · legR 1.00 · spine 1.00 · armL 1.00** |
| drawn foot travel, relative to the body, over 384 hanging ticks | 88 mm |
| …of which the idle sine accounts for | 88 mm |
| drawn foot travel while SHIMMYING 2.38 m | **x 88 mm · y 5 mm · z 1 mm** |

A tone lane at 1 means "the rig owns this bone entirely". So the sim was
actively muscling the legs into the standing drive pose while the capsule
dangled, the renderer was gating the doll blend off for any move that owns the
body, and every drawn bone came from one static table plus a 2.9° sine. A body
crossed two metres of ledge as a statue on rails.

## Decision 1 — the legs are gravity's

**The sim drops the LEG lanes to 0.25 while `st.hang` is live**, capped the way
every other regime caps a lane: `doll.ts` recovers each toward 1 by
`1/DOLL_RECOVER_TICKS` a tick, so a cap re-applied each tick holds and simply
stops holding when the hang ends. Nothing has to remember to put it back.

**The renderer stops overriding that.** `Suppress.BODY` read the lanes as fully
toned, which is right for a rig-driven SEQUENCE — a mantle, a vault — where a
doll trailing behind the pose would fight it. A hang is not that. The hang
module declares **`Keep.DOLL`** and the driver reads the flag; it does not
learn the state's name, which `moves.test.ts` guards and ADR 0005 exists for.

**No per-lane switch was needed**, and that is the part worth keeping: the SIM
decides which parts are physical by what it does to the tone, and a lane left
at 1 has a blend weight of exactly 0. The arms are IK'd onto the real lip and
stay the rig's for free. The mantle takes its legs straight back on the tick it
starts, because its beats are shorter than the recovery ramp.

Not zero, either: a dead leg reads as unconscious. 0.25 keeps the knee from
fully collapsing and gives gravity the rest.

| drawn foot, relative to the body | before | after |
|---|---|---|
| while shimmying | 88 / 5 / 1 mm | **419 / 66 / 225 mm** |
| per-frame step | — | mean 11.9 mm, p99 40.2 |
| per-frame jerk | — | mean 1.9 mm |

A pendulum, not a solver fight — and the swing when the body traverses is
secondary motion nobody authored.

## Decision 2 — the shimmy is derived, and hand over hand

**Nothing about the traverse is streamed, and nothing needed to be.**
`driveHang` pins the capsule and calls `setAnim(HANG, 0, pitch)` with no flags
at all, and `AnimFlags` has no bit left — ADR 0040 spent the last one. But the
body's POSITION is streamed to every replica, and a shimmy is exactly a body
moving along a wall. So the renderer derives the signed speed from the body's
own travel along its right axis: the same argument ADR 0040 makes for the
corpse dissolve, and it works on a replica by construction.

A derived signal gets a **noise floor** (`SHIMMY_MIN`, 0.1 m/s). Without it the
catch's own sub-millimetre settle leaked into the lean and the hand phase, at a
magnitude too small to see and large enough to move a golden digest — exactly
the "nothing changed but the bytes did" the suite refuses.

**The hands take turns**, phased on DISTANCE — one cycle per `SHIMMY_STRIDE` of
lip — for the reason every gait here is: the hands advance because the body
did, so they cannot skate when the speed changes. Each hand's life relative to
the body is a sawtooth: planted, it slides backward as the body travels past
it; in flight (36 % of a cycle, so both hands are set most of the time) it
swings forward to the next hold, lifting clear of the lip and opening its
fingers on the way.

**The reach amplitude is DERIVED, not tuned**, and that is what stops the
skating: a planted hand must be still in the world, so relative to the body it
has to drift back at exactly the body's speed — which makes the amplitude
`STRIDE · (1 − FLIGHT) / 2` and nothing else. The first cut had it as a free
0.9 multiplied by `inst.body.radius`, which is a FACTOR and not a length, so
the reach was ±0.9 m and the drawn hand crossed 513 mm in a frame.

Measured mid-traverse, body travelling 21.7 mm/frame:

| | |
|---|---|
| drawn hand, world speed, median | **4.1 mm/frame** |
| frames under 5 mm (planted) | 58 % |
| the cycle's own planted fraction | 64 % |
| hand travel relative to the body | 341 mm |
| worst single-frame hand step inside the traverse | 52 mm |

**And the torso leans** into the direction of travel — on the SPINE, because a
hang holds it at tone 1 so the rig owns it outright, where an authored leg
would be blended three-quarters away by the doll. ±8° through the traverse,
with the head leading and the hips trailing the shoulders.

## The conscious casualty

`golden-parity.test.ts` compares the shipped pawn against the frozen fixture,
and the fixture has no doll at all — it cannot dangle, and its legs will always
be the static `HANG_POSE`. The two hang scenarios therefore diverge on purpose.
Re-scoped rather than loosened, which is what that file's own header
prescribes: "re-scope it to the still-shared scenarios or retire it with an ADR
line — never loosen digests." Sixteen scenarios still compare. The arms and
spine would still have matched — they stay at tone 1 through a hang — so it is
the four leg bones that diverge, and `site/test/hang.test.ts` pins the new
behaviour directly.

`golden-scenarios` is untouched and byte-identical: it stages the fixture pawn,
and the noise floor keeps a still hang exactly still.

## Alternatives rejected

- **Authoring a dangle.** A sine on the thighs is what was already there, and
  it is what "88 mm whatever the body is doing" looks like. The doll is a
  thirteen-part ragdoll hanging off a pinned pelvis with a knee cone; the
  honest dangle was one `Math.min` away.
- **A per-lane render gate.** Considered and unnecessary — see Decision 1. The
  tone IS the per-lane gate.
- **Naming `AnimState.HANG` in the driver.** What the first cut did, and
  `moves.test.ts` failed it within the minute: "someone added a fifth insertion
  back into `pose()`. The fix is a declared capability on the module."
- **A new `AnimFlags` bit for the shimmy direction.** There is none free, and a
  wire-format change for a fact the position stream already carries.

## Follow-up, same day — what the first cut got wrong

Three things came back from looking at it, and one of them was this ADR's own
regression.

**A hit put the arms through the wall.** `Keep.DOLL` lets a hang's tone lanes
reach the blend, and `dollImpact` drops the struck region's lane on any hit — a
zombie swipe took the SPINE to 0.09. The drawn chest followed it toward a
physical torso swinging on the end of a pin, and the arm chain, whose bones are
positioned by their parent (ADR 0061), went with it: **the drawn hand reached
246 mm inside the crate it was gripping.** Isolated by removing `Keep.DOLL` and
watching it go to zero, so the cause is not in doubt.

The fix is a statement about what a hanging body IS. It carries its whole
weight through two hands, a pair of arms and a braced torso; that chain is
under maximal tension and is exactly the part that does not go slack when
something hits you — if it did you would not be hanging. So the move PINS the
arm and spine lanes at 1 rather than merely leaving them alone, and only the
legs stay free. The head is left free too: it is a leaf, nothing hangs off it,
and a flinch there is the reaction worth keeping.

**And it had to be published on the same tick.** `driveDoll` runs first in the
pawn's tick and had already sent whatever `onHit` left behind, so pinning alone
left one frame where the wire said the grip was slack — worth 124 mm of the
246, because the rig eases a tone change at 0.43 of the gap per frame and the
arm it eases toward is dangling. `driveHang` re-publishes the corrected word
itself.

**The legs scissored while travelling.** Measured, a still hang was already
right — hips splay −3°…−1°, feet 229–268 mm apart against hips 190 apart. The
SHIMMY was what came loose: the body translates and the slack legs pendulum
after it unopposed, from 86 mm (crossed) to 533 mm (spread). So the legs TENSE
to move and relax to hang (`HANG_LEG_TONE_MOVE`, eased), which is what a
climber does — foot gap 195–346 mm while traversing, and the still hang's
dangle untouched. 0.45 was tried and rejected: an 11 mm range is a mannequin.

**The torso now twists toward the reaching hand** (`SHIMMY_TWIST`), on the hand
cycle rather than the traverse. It does real work as well as reading: the arm
IK solves each hand from the shoulder it hangs off, so twisting the chest
carries the reaching shoulder toward the next hold and the arm extends less to
get there.

One thing measured and NOT fixed: the CATCH puts an arm bone 149 mm past the
wall face for about ten bone-frames as the hands snap onto the lip. It is
identical before and after everything here — a pre-existing property of the
grab's IK, not of the hang.

## Third pass — the world can stop the legs

"When we jump into a wall that is a solid wall sometimes our legs will go
through it… when there is no wall there to block our legs it makes sense to
swing how it currently does, but if there is something in the way it looks
bad."

Exactly right, and the cause is one line of the doll's own regime: a STANDING
doll is ghosted — `deriveUpright` gives every part `collidesWith: 0`, because
the capsule does the colliding and, in its own words, "legs never — footwork is
the capsule's". That is correct for a body standing on its legs. A hanging
body's legs do no footwork at all: the capsule is pinned in the air and they
are pure dangle, so nothing could ever stop them and the swing was free-space
physics with the world switched off.

Measured on the studio's crate, which stands the hang 179 mm off the face — the
mildest possible case:

| | before | after |
|---|---|---|
| drawn leg, deepest past the face, zombie swipe | −43 mm | **0** |
| …at 200 N·s | worse | **0** |

**`HANG_COLLIDERS` is the exact complement of `STAGGER_COLLIDERS`**: legs only,
where the stagger takes the upper body only. Requested per tick through
`DollState.legsSolid` and CONSUMED by `driveDoll` — the `hibernate`/`quiet`
shape, so a move cannot leave a body's legs solid behind it.

`PAWN_FILTER`, not `DOLL_STAGGER_FILTER`: the WORLD may stop these legs, other
bodies may not. A player hanging over a crowd should not have their dangle
shoved around by the horde underneath them, and a zombie should not be able to
climb a wall by walking into someone's boot.

The dangle is stopped, not stiffened — the free hang measures exactly as it did
and passes the same per-frame smoothness bound, so a contact that chattered
would fail it.

## Fourth pass — the feet look for a hold, and holding one costs

"We really like how when we try to wall hang on something that doesn't have a
wall in the way our feet and legs go up to try to find something… if there is
not much wall there and we have to lift our legs all the way up to what we are
hanging on, the legs get tired and go back to a regular hang… if there is a
wall still there we would use that as the rest point, sort of like how it
currently is."

**The brace was already there and had stopped reading.** The rig has posed a
climber-feet tuck since long before any of this; the legs going physical is
what muted it. At the hanging leg tone the doll blends three quarters of the
authored pose away, so the drawn thigh lifted **12°** where the pose asks for
53°. So a brace TENSES the legs, the same "act, then relax" rule the shimmy
uses — measured back to **46°**.

**Two braces, not one, and the difference is the whole mechanic.** A wall at
knee height is somewhere to STAND: the legs are nearly straight under the body,
it costs almost nothing, and it holds indefinitely. Something only up near the
lip is a knees-to-chest TUCK: the whole body working, and a few seconds is all
anyone has. So they are probed separately (rest first — a body with somewhere
to stand has no reason to fold up) and they carry different EFFORT:

| | effort | leg tone | tires? |
|---|---|---|---|
| nothing in reach | 0 | 0.25 | — |
| wall at knee height | 0.12 | ~0.32 | never, and it pays a tuck's debt down |
| only a hold by the lip | 1 | 0.80 | after `BRACE_TIRE_TICKS` (2.5 s) |

The restful figure is chosen so the free hang barely changes — "sort of like
how it currently is" is a requirement, not a coincidence, and the first cut got
this wrong: one brace at full effort killed the dangle on every ordinary wall,
which the existing tests caught immediately.

Giving up drops the legs for `BRACE_REST_TICKS` (3.7 s, longer than the hold —
recovering costs more than spending) and only then allows another attempt.

**What is tested where, and why it is split.** The RESTFUL branch runs
end-to-end on the studio's scenarios. The strenuous one cannot: a block the
pawn can catch reaches the ground, so it always has a knee-height face, and the
geometry that produces a tuck-only hold is a raised parapet no scenario stages.
Rather than fake it, `braceStep` is pure and exported and the clock is unit
tested — the hold, the release, the rest, and a wall paying the debt down.

## Fifth pass — the arms behind the head, on a pole

Reported with a screenshot: hanging on a thin beam, both arms thrown up and
back over the head.

**The lip IK overrides the arm bones on every frame it finds an edge, so what
was underneath went unseen.** `HANG_POSE` asked for `armL: { x: -2.75 }`, which
puts the hand 433 mm above the shoulder and **425 mm BEHIND the chest** —
against the IK grip's 424 above and 339 in FRONT. Overhead, and thrown back.
Any frame the probe missed drew that, and the mantle's own release pose already
carries a comment about this exact shape ("the old -2.75 start was the arms
thrown up behind him bug"): it was fixed there in passing and left standing
here.

Three things, and the first two are why a POLE in particular:

- **One probe height.** `driveLedgeCatch` uses three "to cover thin lips
  anywhere in the window"; this used one, at 0.85 arm above the body — for a
  canonical hang, 0.15 m under the lip, which is exactly the bottom edge of a
  thin hold. A rail fell straight through the gap. Six heights now, 0.1 of an
  arm apart.
- **The remembered edge was only reused while MANTLING.** During a plain hang a
  miss threw the grip away, even though the body is pinned to that lip and it
  cannot have moved. A hang always has a ledge; a miss is a fact about the
  raycast. Bounded by reach, or the memory becomes the same bug pointing the
  other way when a shimmy walks the body along the wall.
- **The fallback pose itself**, now `-4.2`: measured, not chosen — hand 429 mm
  above the shoulder and 338 mm in front, against the IK's own 424 and 339. So
  the pose the arms fall back to is the pose they were reaching for, and a miss
  costs millimetres instead of three quarters of a metre.

Measured by injecting the failure — the probe stops answering mid-hang:

| | `lipHit` | drawn upper arm | hand reach |
|---|---|---|---|
| before | 31/281 frames | −22° | 1.12 m |
| after | 281/281 | 66° | 1.05 m |

It also fired **once per catch** even on a good wall: the first hanging frame
resolved no lip and drew −43°, a one-frame 109° flick at every grab.

`golden-scenarios`' hang snapshot is re-baselined deliberately (G2) — the pose
change moves the arm bones in the fourth decimal at all five sampled ticks.

**Tested where it can be**: `resolveLip` takes its raycast as an argument, so
the pole and the mid-hang miss are tested directly rather than through geometry
no scenario stages — the same split `braceStep` uses. Both new cases were
verified to fail against the old single height and the old mantle-only memory.

## Not yet answered

Every number here is geometry. Whether the dangle reads as weight rather than
as noodle legs, whether `HANG_LEG_TONE` 0.25 is the right amount of muscle,
whether `SHIMMY_STRIDE` 0.62 m is the reach a hand looks like it makes, and
whether the ±8° lean is too much or too little are all feel questions, and the
studio's `hang shimmy` scenario is where they get answered.
