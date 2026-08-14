# 0004 — No learned motion in the sim domain; bake offline or not at all

**Status:** accepted · 2026-08-09
**Context:** researching NVIDIA's MotionBricks / GR00T-WBC while finishing the
per-orientation get-up ([getup.md](../getup.md) §10)

## What was looked at

[MotionBricks](https://github.com/NVlabs/GR00T-WholeBodyControl/tree/main/motionbricks)
is the motion-*generation* layer of NVIDIA's GR00T Whole-Body Control stack: a
real-time generative model that synthesises humanoid motion from high-level
commands. Three trained pieces — a **VQVAE** tokenising motion into discrete
latents, a **pose model** generating joint configuration from those tokens,
and a **root model** generating trajectory and heading *independently, with no
VQVAE dependency*. ~350k production mocap clips, a claimed 15,000 FPS at 2 ms.

Its control surface is "smart primitives": Smart Locomotion (velocity +
heading + style, blendable without retraining) and Smart Objects (place proxy
keyframes, the backbone "fills in the approach, contact, and follow-through").
The pitch is *"no foot-locking, no blending, no collision detection, no
hand-authored transitions"* — i.e. exactly the pile of hand-authored machinery
this repo just spent a day building.

Below it sits [SONIC](https://nvlabs.github.io/GEAR-SONIC/), a 42M-parameter
policy that makes a physical robot track those kinematic references. The
stack's seam is: **generate a reference motion kinematically → have a
controller physically track it.**

## Decision

**No learned model runs inside the sim domain. Ever.** The only sanctioned
path for ML-generated motion is offline, at author time: generate, bake to
the key tables (`body/src/getup.ts` for the rise, the gait/air/idle
generators in `client/src/render/rig/poses.ts`), ship the tables, and check
the bake in the studio. The runtime does not change.

## Why

Not preference — the determinism gate. `npm run check` bans `Math.sin` because
IEEE differences between two clients desync multiplayer silently (D1–D3). A
neural network doing GPU float math is not bit-reproducible across machines:
different vendor, different driver, different reduction order, different
answer. Inference inside `ragdollBehavior` would break the one invariant the
entire netcode rests on, and would break it in the way this project has
repeatedly found to be the worst — quietly, with no error, in a way only a
replay canary catches.

Secondary, but each independently disqualifying for a drop-in: the model
targets the Unitree G1's 34-joint skeleton against our 13 parts / 12 joints /
24 DOF; it needs CUDA where we need a browser and a Durable Object; and the
weights are under the NVIDIA Open Model License (revocable) rather than the
Apache 2.0 that covers the code.

## What we took anyway

**The root/pose split — which turns out to be convergent evolution.** Their
root model is deliberately independent of the pose tokeniser. Our `getup.ts`
has the same seam: `root`/`rootUp`/`rootFwd`/`chestUp`/`chestFwd` carry the
trunk along a path, `pose` is a separate joint table. We arrived there because
acceleration-based motors cannot carry weight; they arrived there because root
and local pose have different statistics. Same seam, different reasons, which
is about the best evidence available that a seam is real. **Nothing to
change** — this is a confirmation, recorded so the next person does not
"simplify" the two back together.

**Explicit contact as a first-class channel.** Their feature vector carries
`foot_contacts` as 4 binary dims (left ankle, left toe, right ankle, right
toe) alongside positions, rotations and velocities. Ours had contact only
*implicitly*, as `stepState` returning `u = −1` for planted — which can only
ever talk about feet. A hands-and-knees pose has four contacts and we could
name none of them. **Adopted**: `grip` is an authored bitmask per key.

The first justification given for it was wrong, and is corrected here because
the wrong version is more persuasive than the right one. The claim was that
the hands and knees *slid* and that friction would fix it. Measured: raising
gripping contacts to the soles' 1.1 moved floor-contact travel by under 4 cm
and in the **wrong** direction, and the knees register no floor contact at
all. A limb held by a positional pin is not held by friction — the pin
overrules the coefficient. The friction application was removed.

What `grip` actually earns its place with is smaller and real: it chooses
**plant vs reach** for the hands (a planted limb stops being commanded toward
a target that moves — also measured as no-op, kept because the alternative is
wrong on its face), and it is **checkable against the step windows**, which
caught two keys that declared a foot load-bearing while its own step window
still had it in the air.

**Their toe joints.** Two *dummy, non-actuated* joints exist in their skeleton
purely to give contact points. Noted for later: our feet are single boxes, so
the prone press-up pivots flat-footed where it should roll over the balls of
the feet.

## What we deliberately did NOT take

**Velocity-integrated root encoding.** Their local representation stores root
motion as *deltas* — angular velocity about Y, translational velocity in the
heading-aligned XZ frame, plus absolute height — and converts losslessly to
and from a global one. It is a better encoding for a learned model, and it
initially looked like the fix for a bug we had just paid for (`KNEES_TO_STAND`
anchored at the feet, telling a foot already at the anchor to start 0.45 m
behind it).

It is the wrong fix here. An integrated target is **open-loop**: if the body
wedges against something, the target keeps running and the pin drags the body
after it. Our latched anchors are self-limiting, and more importantly the
feet-anchored rises are *self-correcting* — they reference where the feet
actually ended up, so a sit-up that leaves the heels 6 cm short still stands
over its own feet. Swapping that for open-loop deltas would trade a loud
authoring bug for a quiet runtime one.

The real defect was that the anchor contract was **unwritten and unchecked**,
not that it was absolute. So it is now checked: a clip anchored at `feet` must
have every step start at ≈ 0, because that is where the feet are when the
anchor is latched. That single assertion is the bug, and it fails loudly.

## Consequences

- The `grip` bitmask is authored data, so it is in the CONTENT stamp and the
  goldens. Changing it is a behaviour change, as it should be.
- If we ever want mocap-quality motion, the work is a **bake pipeline**, not a
  runtime integration — a script that emits key tables, plus the studio to
  judge them. That is a content-side tool and stays out of the sim.
- Fall recovery specifically is *not* something to expect a foundation model
  to hand us. It has its own literature — Stubborn, and
  [Unified Humanoid Fall-Safety Policy from a Few Demonstrations](https://arxiv.org/pdf/2511.07407),
  which uses a two-phase protective-fall-then-get-up structure with
  orientation-conditioned strategies. That is the architecture we shipped in
  [getup.md](../getup.md) §10, arrived at independently.
