# 0061 — The drawn body is one body

**Status: ACCEPTED** (2026-08-27). The blend in
`packages/client/src/render/rig.ts`; `TONE_EASE` in
`render/rig/tuning.ts`; the windup's release ease (`RELAX_EASE`) in
`content/creatures/zombie-brain.ts`. Pinned by
`site/test/doll-blend.test.ts`.

**Measured** (headless rig over a real zombie hunt — shamble, windup, swipe,
stagger; the probe is `doll-blend.test.ts`'s own harness):

| | before | after |
|---|---|---|
| shoulder gap, shambling | mean 38.1 mm, max 143.7 | **0.0** |
| elbow gap, shambling | mean 62.6 mm, max 235.3 | **0.0** |
| elbow gap, staggering | mean 27.1 mm, max 93.7 | **0.0** |
| worst 1-frame drawn hand step, shambling | **580 mm** | 94 mm |
| mean drawn hand jerk, shambling | 13.3 mm | 5.8 mm |
| the hit frame | 292 mm, one cut | 336 → 186 → 117 → 40 mm |

The upper arm is 330 mm long and the forearm 250.

## The report

"Sometimes the zombies' arms seem to be connected weird… we can see this
little disconnect on the arms when we have the prim model on, also the
animation there seems a little off when the zombies are flailing the arms
like it is jerky." Two defects, and they turned out to share a frame.

## Defect 1 — a per-bone world lerp cannot hold a chain

The standing-doll blend (ADR 0006) lerped each bone's **world transform**
toward its own tracked part, independently, at weight `f = 1 − tone`. Parents
run first, so a child starts attached to its blended parent — and is then
pulled `f` of the way to wherever its own part is. The gap that opens is
about `f·(1 − f)` times however far the rig's pose and the doll's disagree,
which peaks in the middle of the range.

**The middle of the range is where a zombie lives.** `SLACK_ARMS` is 0.55, so
a shambling zombie's arms sit at `f = 0.4` permanently, and the sim is holding
those arms out in front (`REACH_PITCH`) while the rig draws a walk swinging
them at the sides. Measured gap by weight: 6 mm at f = 0, 44 mm at 0.2, 61.5 mm
at 0.4 (the shipped shamble), 92 mm at 0.6.

`DOLL_ARM_BONES` already carried half of this finding — "blending a forearm
toward the doll while its upper arm stays on the IK solution tears the arm
open at the elbow" — but it was read as a fact about *busy* arms and patched
by excluding that one case.

**Decision: only the rotation blends. Position comes from the parent bone.**
The chain is then continuous at every weight by construction, and it is
continuous for the untracked bones too (shoulder caps, hands, fingers) which
ride it through FK. Three cases still take the part's own position, and all
three are the sim saying physics owns the bone *outright* rather than tinting
it:

- **the root of the tracked chain** — it has no blended parent to hang from,
  so it is the one anchor the whole body follows;
- **a RAGDOLL** — the drawn body IS the doll. Left bit-for-bit as it was:
  positioning a tumble off the skeleton instead put an avatar foot 59 mm under
  the floor through a crash (`avatar.test.ts` caught it);
- **a limb CUT OFF** — `SEVER_LANE` pins a severed limb's tone at 0 forever,
  precisely so the drawn bone ends up on the floor with the physical one. A
  zero lane is the sim's own way of saying "the physics is the truth here,
  entirely", so the escape hatch reads that rather than guessing from a
  distance. Everything below such a bone rides it through FK, so a severed
  upper arm carries its forearm and hand without either being named.

A distance threshold was tried for that last case first and **killed on its
own measurement**: at 0.35 m it fired 327 times on an *intact* body over 600
ticks, because the blend's own disagreement is the same size as the thing the
threshold was meant to detect.

## Defect 2 — the slack caps came back as a step

A windup lifts the arm and head slack caps outright, so the gather has a firm
arm. The tick the strike released, they reapplied as a hard `min` — arm tone
1.0 → 0.55 on one frame — and the rig took a tone DROP instantly by design.
The drawn hand moved **580 mm in one frame while its own physics forearm moved
27 mm**, on every swipe, of every zombie. That is the "jerky" half, and it is
also what opened the elbow gap from 1 mm to 140 mm on that same frame.

**Decision: the sim ramps it** (`RELAX_EASE`, 20 ticks), the same shape as the
hibernation-wake ease immediately above it. Muscles relaxing is a motion, not
an event. Edge-detected on the windup rather than set at the strike, because a
windup also ends by being interrupted and those releases pop just as hard.

## And the tone ease stopped being asymmetric

The rig took a tone dip instantly and eased the rise. That was right while the
blend moved positions — a weight step largely cancelled itself, because the
bone was dragged toward the very part it was meant to follow. With position
coming from the skeleton, a step turns entirely into rotation times a lever
arm: the same hit measured **614 mm** of drawn hand.

One rate both ways (`TONE_EASE`) reads 318 → 186 → 117 → 40 mm — a decaying
burst instead of a cut, at the same peak the positional blend used to produce,
with 43 % of the drop still landing on the frame the hit does. **One exception
remains**: a body that has just become a RAGDOLL is not flinching, it is being
handed to physics wholesale, and there is no standing pose left to ease from —
easing that dip left the rig's own launch pose showing at 57 % for a frame,
which is the avatar foot under the floor above.

## Why nothing caught it

The goldens sample full-tone poses, where the blend is weighted 0 and never
runs — which the blend's own comment states as a feature ("at tone 1 the
weight is exactly 0, so the write-out is untouched byte-for-byte"). Nothing
sampled a partial weight, so the entire blended range was untested. It still
is not *snapshotted* — `doll-blend.test.ts` asserts the invariant instead:
every bone's drawn origin IS its parent's transform of its own pivot, every
frame, at every weight a hunt reaches. That is exact rather than a tolerance,
and it fails at 210 mm against the old code.

## Alternatives rejected

- **Blend the doll pose in local/joint space.** The same thing this does, with
  a conversion in the middle. Composing the child's local matrix onto the
  already-blended parent and slerping the result in world space is the same
  answer with less arithmetic.
- **Make the untracked shoulder caps follow the arm.** Fixes the shoulder and
  not the elbow — the caps were only the most visible of the gaps.
- **Widen `LEASH_SLACK`, or lean on the leash.** The leash is a metres-scale
  backstop for a doll blown off its joints (doll.ts). This is centimetres, in
  ordinary play, with the joints holding perfectly.
