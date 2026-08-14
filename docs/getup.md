# Getting up — the design

**Status: BUILT, 2026-08-09.** §1 is the diagnosis as measured before the
work; §3 is the research; §4 is the design as proposed. **§5 is what shipped
and what it measures now** — read that for the current state. Two of the
plan's assumptions turned out to be wrong and are corrected in place.

A knocked-down body ends up in a genuinely arbitrary pose, and standing back
up from it is the moment every player watches end to end. `docs/ragdoll.md`
§6 already says so — *"Get-up is a first-class feature, staged and
orientation-aware — it's the moment every player watches end to end"* — and
the shipped get-up is neither staged in the way that sentence means nor
orientation-aware at all.

---

> **Reading order.** This doc is kept as a record, so it runs chronologically:
> §§1–4 are the diagnosis and the design that came out of it, §§5–7 are the
> first implementation and its feel pass, and **§§8 onward are the system as
> it stands.** Where the early sections describe the roll, `PRONE_GETUP`, or a
> `GATHER → RISE → STAND` staging, they are describing code that no longer
> exists — §10 replaced it with five per-orientation clips. Nothing before §8
> should be used as a guide to the current shape.
>
> **Section numbers are stable IDs, not an ordering.** They are cited from
> code and tests, so a number is never reused or renumbered once it is out
> there — which is why §11b sits between §13 and §14 (it was written later
> than its neighbours and could not take a free number without moving an
> existing citation). The same convention runs in `ragdoll.md` (§8a/§8b).

## Contents

| § | What | State |
|---|---|---|
| [1](#1-what-we-have-measured) | The diagnosis, measured before any work | history |
| [2](#2-what-good-looks-like) | What good looks like | history |
| [3](#3-research) | Research | reference |
| [4](#4-the-proposed-design) | The design as proposed | history |
| [5](#5-what-shipped) | The first implementation | history |
| [6](#6-what-is-still-owed) | What was still owed after it | partly current |
| [7](#7-the-feel-pass-and-what-it-changed-2026-08-09-later) | The feel pass | history |
| [8](#8-per-orientation-sequences--the-plan-after-the-second-feel-pass) | Per-orientation sequences — the plan | **current** |
| [9](#9-the-studio-2026-08-09) | The studio | **current** |
| [10](#10-per-orientation-sequences--what-shipped-2026-08-09) | Per-orientation sequences — what shipped | **current** |
| [11](#11-contact-named-2026-08-09) | Contact, named | **current** |
| [12](#12-cleanup-pass-2026-08-09) | Cleanup pass | **current** |
| [13](#13-a-negative-result-recorded-2026-08-09) | A negative result, recorded (the `grip` friction experiment) | **current** |
| [11b](#11b-getting-up-at-any-size-2026-08-10) | Getting up at any size | **current** |
| [14](#14-the-quality-pass--measured-routes-the-stutter-loop-and-room-2026-08-10) | The quality pass — routes, the stutter-loop, room | **current** |
| [15](#15-getting-up-is-a-decision--and-every-path-in-plays-the-sequence-2026-08-10) | Getting up is a decision | **current** |
| [16](#16-re-timing-the-clip-keys--the-drive-carries-the-cut-2026-08-10) | Re-timing the clip keys | **current** |

## 1. What we have, measured

Five throws, five landings, one canned sequence for all of them:

| Throw | Settled as | Recovery |
|---|---|---|
| forward dive | face-down (pelvis up-vector −0.45) | 5.5 s |
| backward | on side (+0.35) | 5.6 s |
| sideways | on side (+0.20) | 5.5 s |
| spin + tumble | on side (−0.15) | 6.0 s |
| hard vertical | supine-ish (+0.68) | 4.9 s |

Every one runs the same `GATHER (40) → RISE (62) → STAND (≤70)` pose
sequence. Nothing reads the orientation it is starting from.

### 1a. The body never actually stands up

Tracking the pelvis up-vector through the stages (standing = +1.0, lying =
0, inverted = −1.0):

```
forward dive:  SETTLED −0.45 → GATHER 0.10 → RISE −0.43 → STAND −0.35 → END 0.13
backward:      SETTLED  0.35 → GATHER 0.03 → RISE  0.35 → STAND  0.17 → END 0.23
sideways:      SETTLED  0.20 → GATHER 0.03 → RISE  0.35 → STAND −0.02 → END 0.05
```

**The get-up ends with the body still horizontal.** What actually happens is
that the hoist assist lifts the pelvis to standing *height* while it is still
lying down, and then `dollRecover` teleports the capsule upright. In a
flat-on-the-floor test the body does briefly reach 0.93 mid-sequence — it
gets most of the way up — and then collapses back to −0.06 and hands back
anyway, because `STAND` exits on pelvis **height**, not on being upright.

### 1b. The feet are never under the body

Centre of mass against the midpoint of the two feet, through one get-up:

```
SETTLED  COM=(0.02, 0.23, −6.09)  feet=(0.03, 0.51, −5.41)  horizontal gap 0.68 m
GATHER   COM=(0.00, 0.13, −6.21)  feet=(0.03, 0.13, −5.24)  horizontal gap 0.97 m
RISE     COM=(0.05, 0.35, −6.17)  feet=(−0.08, 0.16, −5.33) horizontal gap 0.84 m
STAND    COM=(0.21, 0.71, −6.49)  feet=(0.04, 0.48, −5.59)  horizontal gap 0.92 m
```

A standing body has that gap near zero — the weight is over the feet. Here it
is **0.68–0.97 m for the entire sequence**, and the feet are 0.13–0.49 m off
the floor rather than planted. The legs are being asked to push from a metre
away from the body's weight, which is why they cannot, and why the hoist has
to carry 102 % of body weight. This is the root cause, not a symptom.

### 1c. The righting mechanism is broken three ways

`rightPelvis` (`behaviors.ts`) is the only thing that tries to turn the body
over, and:

1. **It is orientation-blind by construction.** It computes the pelvis
   up-vector's Y and then explicitly throws it away (`void upY`), so it
   cannot tell face-down from face-up and rolls the same way for both.
2. **It is singular exactly where it is needed.** The torque axis is
   `bodyUp × worldUp`, whose magnitude is `sin(angle)` — so a perfectly
   face-down body (180°) gets **zero righting torque**. The comment claims
   "fully toppled — same axis still rights it the short way"; the arithmetic
   says otherwise.
3. **It torques the pelvis alone** — 15 kg of a 78 kg body, joint-coupled to
   the rest and lying on friction-0.7 ground. It twists the waist rather than
   rolling the body.

### 1d. Everything is one shape, held for a fixed count

`GATHER`, `RISE` and `STAND` are single static pose tables, stepped between
on tick counts (40 / 62 / ≤70). Real get-ups are a sequence of weight
transfers with very different beats, and nothing here interpolates *into* a
stage, so each transition is a step change the muscles chase.

**Summary: the shipped get-up is a levitation followed by a teleport.** It
terminates reliably (that is what the tests pin) and it does not look like
standing up, because at no point is the body doing the thing.

---

## 2. What good looks like

The shape every shipped implementation of this converges on, in one line:

> **settle → classify the pose → funnel it into a canonical pose → play a
> staged, authored get-up for that canonical pose → hand back with the body
> already standing.**

The parts that make it read as *getting up* rather than *being moved*:

- **Nobody authors a get-up per landing pose.** Bodies land in a continuum;
  you cannot author a continuum. The move is to *funnel*: roll whatever you
  landed in into one of a small number of canonical poses (usually prone and
  supine, sometimes only prone), and author one get-up per canonical pose.
  The roll is itself the first beat of the animation, not a hidden fixup.
- **The feet come under the centre of mass before anything pushes.** A
  get-up is a sequence of weight transfers over a changing support polygon.
  Skip that and no amount of muscle strength lifts the body, which is exactly
  what §1b measures.
- **The hands take load.** Prone-to-stand is a push-up. Our arms only became
  capable of that with the 13-part anatomy — a single shoulder-to-wrist stick
  cannot plant a palm and press.
- **Every stage is interpolated INTO, from wherever the body actually is.**
  Stepping to a new pose target is what makes physical get-ups snap.
- **The exit is a state, not a timer.** "Upright, at height, not rotating"
  ends it; a tick count ends it whether or not the body made it.
- **Variation.** The same get-up twice in a row is noticed immediately.
- **Static stability** — the criterion from §3.2, and the one worth holding
  the design to: if a stage's pose could not be *held*, the body is falling
  through it rather than moving through it, and it will read as flailing.

---

## 3. Research

### 3.1 Production practice (the animation-driven pipeline)

Shipped games overwhelmingly do **not** get up with physics. They let the
ragdoll settle, classify the pose, pick a matching *authored* get-up
animation, and blend the physics body into its first frame. Engine support
is built around exactly that: Unreal's physics-blending nodes are
`Set All Bodies Below Simulate Physics` and
`Set All Bodies Below Physics Blend Weight` — a **per-bone blend weight**,
so the transition can be partial and staggered down the skeleton rather than
a single global switch ([Unreal physics-based animation
docs](https://docs.unrealengine.com/4.27/en-US/AnimatingObjects/SkeletalMeshAnimation/PhysicallyDrivenAnimation)).
Third-party plugins exist for nothing but this transition ([Physics Get Up
Blend](https://www.unrealengine.com/marketplace/en-US/product/dfe572bc6c9849059bb77c12e1b5dc1d)),
which is a fair signal for how fiddly the blend is in practice. Animation
vendors sell floor-recovery sets specifically because the *micro-adjustments
and weight shifts* are what make a get-up read, and are miserable to author
by hand ([MoCap Online on ragdoll
blending](https://mocaponline.com/blogs/mocap-news/ragdoll-physics-animation-guide)).

**What we take from this:** the *structure* (settle → classify → authored
sequence → blend out), and the per-bone/partial blend idea — which we already
have in a better form, since tone is per-region and continuous.

**What we cannot take:** the animations. This kit has no animation assets by
design (`docs/animation.md`) — poses are code and small data tables. So our
"authored get-up" is a keyframe table in git, and the body still has to be
driven there through muscles. That puts us closer to the research below than
to the production pipeline.

### 3.2 The physics-based research, and the one finding that changes the design

Two directly relevant papers, both 2022:

- **[Learning to Get Up](https://arxiv.org/abs/2205.00307)** (SIGGRAPH 2022)
  — RL, no motion capture, rising from *arbitrary* fallen poses.
- **[Synthesizing Get-Up Motions for Physics-based
  Characters](https://onlinelibrary.wiley.com/doi/abs/10.1111/cgf.14636)**
  (Frezzato et al., Computer Graphics Forum 2022) — get-ups "beginning from a
  **supine or prone** state", style-conditioned. Note the pose set: two
  canonical poses, which is the funnelling assumption arrived at
  independently in §2.

The load-bearing finding is from *Learning to Get Up*. Unconstrained
optimisation produces **"highly dynamic and erratic get-up motions"** — the
flailing you get when you simply ask physics to make the body vertical. Their
staged curriculum instead produces motion with

> **"significant static stability, meaning poses can be held throughout the
> motion sequence"**

and they report this is what makes it resemble actual human recovery. They
also observe that across runs some policies converge on a *common final
stand-up* regardless of where they started, while others keep prone and
supine distinct — i.e. funnelling and per-pose authoring are both viable
endings.

**This gives us a design criterion sharper than "make it look good":**

> **Static stability: every intermediate pose in the get-up must be one the
> body could hold indefinitely.**

That is testable headlessly — freeze the stage's targets, keep stepping, and
the body must not collapse — and it is precisely what the shipped sequence
fails: it reaches an up-vector of 0.93 and then falls back to −0.06 (§1a).
A sequence built of individually-stable poses cannot do that.

### 3.3 The survey, and the finding that settles the argument

**Nobody ships a physics-simulated stand-up.** Every system surveyed —
Euphoria, Havok, EA/Frostbite, Rockstar, Overgrowth, Star Citizen, TABS, and
a 2023 ML ragdoll — hands the *rising* back to authored motion. Physics owns
the fall, the flail and the impact; animation owns the stand.

The strongest single piece of evidence: the complete generated behaviour list
from GTA V's `behaviours.xml` is 83 Euphoria messages, and **there is no
`getUp` among them**. The only ground behaviour is `injuredOnGround` —
dwelling, not rising. Rockstar's `CTaskGetUp` is a separate, clip-playing
task. Corroborated by NaturalMotion's own patent (US20130222433A1), whose
named abilities are balance adjustment, hazard protection and wound response.

The production mechanism is one continuous idea, traceable from Mandel's GDC
2005 talk → Havok's `hkaPoseMatchingUtility` → EA's patents → Rockstar's
`CTaskNMControl::HandleDriveToGetup`:

> pose-match the LIVE ragdoll against a database of get-up start-poses →
> drive the ragdoll toward the winning clip's first frame with joint motors →
> then blend out.

Three specifics worth having:

- **The match happens before the body settles.** Rockstar gates on root speed
  < 0.75 and an uprightness ratio, not on physics sleep, and re-matches at
  most every 100 ms because "pose matching is expensive".
- **Blend-out durations cluster at 0.25–0.5 s.** Rockstar's
  `m_ragdollFrameBlendDuration` is 0.25 s; Havok's demo ease-out 0.3 s;
  Unity's `RagdollHelper` 0.5 s.
- **The assist is real and shipped.** EA's patent describes a *get-up
  supervisor* that monitors waist/hip/knee joint errors against pelvis height
  and applies "a little extra external force… to help the doll actually get
  up". TABS's standing handler applies upward force to **torso and head** off
  a distance-to-ground curve — "like marionette strings".

**Two things this repo's plan got wrong**, corrected below in §4:

1. **"Roll into a canonical pose" is not what anyone does** — the phrase
   appears in no source. The real pattern, visible in GTA V's shipped
   animation table, is *prone → knees or seated → directional stand*: a
   two-stage normalize-then-rise where the second stage is chosen by **where
   the character wants to go**, not by how it fell.
2. **The minimum clip set is 4, not 2.** `get_up@standard` is back / front /
   left / right, and Havok's demo assets are the same four. Two is the floor
   (Overgrowth, and both 2022 papers); four is the honest minimum. AAA scales
   by matrix — GTA V ships 256 human get-up clips, which is one small matrix
   of style × orientation × exit-direction × push-off side re-shot per
   persona.

**Variation comes from the matrix, and from physics.** EA/Frostbite's stated
goal for physics-driven ragdolls is that "players don't see the same
animation repeatedly": because the body settles differently every time, the
*entry* into a shared get-up differs every time.

---

## 4. The proposed design

### 4.1 The pipeline

```
   TUMBLE ─▶ SETTLED ─▶ CLASSIFY ─▶ ROLL ─▶ GETUP(canonical) ─▶ HANDBACK
   (superseded — see §10: CLASSIFY ─▶ ENTRY ─▶ RISE, no roll)
                          │                     │
                          └── already prone/supine, skip ROLL
```

Four of these exist in some form (`Phase.SETTLED`, `GATHER`, `RISE`,
`STAND`). What is missing is CLASSIFY, a roll that works, and the idea that
the get-up differs by where you started.

### 4.2 Classify (new)

Deterministic, from data we already have — no new engine capability:

| Signal | From |
|---|---|
| trunk up-vector `u = pelvisUp·worldUp`, and the chest's | `part.rotation()` |
| roll sign about the body's long axis | pelvis right-vector · worldUp |
| centre of mass | `part.mass()` + `part.position()` over the 13 parts |
| ground clearance per limb | `ctx.raycast` down from each foot/hand |
| propped-up (slumped on a wall/step) | COM height vs the floor probe |

Classes: `PRONE (u < −0.4)`, `SUPINE (u > +0.4)`, `SIDE_L / SIDE_R`
(|u| ≤ 0.4, by roll sign), and later `PROPPED`. Four is enough; the sides
funnel, so only two get-ups get authored.

### 4.3 The roll — replace `rightPelvis` entirely

The current torque is blind, singular at 180°, and applied to 15 kg of a
78 kg body (§1c). Replace it with a roll that is a *motion*:

- **Pick the roll direction from the classification**, not from a cross
  product that vanishes when you need it. A face-down body rolls toward
  whichever shoulder is lower; a supine body rolls toward the nearer side.
- **Drive it with the body, not with a magic torque.** The spine is spherical
  now: *twist the spine, throw the far arm across the chest, drive the near
  knee up.* That is how a person rolls over, and it produces the motion
  physically instead of rotating the pelvis by an invisible hand.
- **Keep a bounded assist torque as the backstop**, applied to the torso (the
  25 kg segment that has to come over) as well as the pelvis, and scaled by
  the trunk's inertia rather than a hand-tuned gain.

Done when: from any of the five §1 landings, the body reaches its canonical
pose (|u| > 0.75) within ~0.6 s, and the *direction* it rolls is the short
way round.

### 4.4 Foot pins — the fix that matters most

§1b is the root cause: the feet sit 0.68–0.97 m from the COM for the whole
sequence. Before the push, they have to come under it.

The clean way here is a **world-space position pin** on each foot — the
technique `ragdoll.md` §2 already cites from Unity practice ("a pin force —
world-space position assist — on top of muscle springs"). Each foot gets a
bounded force toward a target: under the COM, offset by half a stance width,
on the floor found by a downward probe.

Pins are the right primitive rather than IK because **the sim domain has no
inverse trig** — `acos`, `asin`, `atan2`, `pow` and `hypot` are all banned
(`det-guard.ts`); only `sqrt` and the deterministic `dSin`/`dCos` are
available. A two-bone analytic solve needs `acos` + `atan2` and would mean
adding deterministic polynomial versions to `math.ts` first (the pattern
exists — `dSin`, and the `asinOverX` series added this week). Worth doing
eventually for a shared sim-side IK; not worth blocking this on.

Done when: the COM↔feet horizontal gap is under 0.2 m before RISE begins,
against 0.68–0.97 m today.

### 4.5 The get-up as authored, interpolated stages

Two sequences — prone and supine — each a small keyframe table over the
existing `Pose` type plus a tone track, in the idiom `clips.ts` already
established render-side for emotes:

```
PRONE:   plant hands → press chest up → tuck the lead knee → rock weight
         back over that foot → drive up → settle
SUPINE:  tuck knees → roll a shoulder up onto an elbow → post the near hand
         → swing the legs under → drive up → settle
```

Two things the current tables do not do:

1. **Interpolate into each key from the pose the body is actually in**, so a
   stage change is a ramp rather than a step.
2. **Carry a tone track**, not one tone per stage — a press is high tone in
   the arms and low in the legs, and it inverts as the weight transfers.

### 4.6 Exit, and a hand-back with nothing to hide

Exit on **state, not ticks**: upright (`u > 0.8`), at height, and angular
velocity low — with the tick budget demoted to a backstop. Today `STAND`
exits on height alone, which is how a body that briefly reached 0.93 and then
toppled to −0.06 still handed back (§1a).

The hand-back then becomes free. The render eases `ragBlend` out over a ~0.2 s
time constant (`rig.ts:607`); if the doll is *already standing* there is
nothing for that blend to hide, and `dollRecover`'s capsule teleport shrinks
to nothing because the capsule has been following the pelvis all along.

### 4.7 Variation, interruption, and the awkward cases

- **Variation:** `ctx.rng` (already seeded per body for the settle beat)
  picks between 2–3 variants per canonical pose, and jitters stage lengths
  ±15 %. Deterministic and replicated, so every replica plays the same one.
- **Interruption:** a hit mid-get-up should put the body back down rather
  than finish the sequence. The escalation shelves already exist; the get-up
  needs to yield to them.
- **Walls, slopes, stairs:** the foot-pin target comes from a floor probe, so
  slopes fall out. Getting up with your head against a wall is the known hard
  case and is explicitly out of scope for the first pass.

### 4.8 Phasing

Each phase is independently shippable and independently measurable, using
exactly the metrics in §1 (they are already instrumented):

| # | Phase | Done when |
|---|---|---|
| G1 | Classify + a roll that works (§4.2, §4.3) | All five §1 landings reach a canonical pose, short way round, ≤0.6 s |
| G2 | Foot pins + COM management (§4.4) | COM↔feet gap < 0.2 m before the push; the hoist assist comes down off 102 % of body weight |
| G3 | Authored prone/supine stages, interpolated (§4.5) | The pelvis up-vector reaches > 0.8 **and holds** through hand-back; and every stage passes the static-stability test — freeze its targets, keep stepping, the body does not collapse (§3.2) |
| G4 | State-based exit, hand-back, variation (§4.6, §4.7) | No teleport at hand-back; two runs from the same landing differ visibly |

G1 and G2 are the ones that change whether it *works*. G3 is the one that
changes whether it looks *authored*. G4 is polish, and cheap once G1–G3 land.

### 4.9 Risks

1. **This is 80 % tuning.** `ragdoll.md` §5 says it about the whole system
   and it is most true here. Every phase needs the wheel, and the headless
   metrics above only prove it is not broken — never that it looks right.
2. **Physical get-ups have a quality ceiling.** Even Euphoria's are widely
   held to be the weakest part of an otherwise extraordinary system. If G1–G3
   land and it still reads poorly, the honest fallback is a heavier authored
   hand — more keys, tighter tone control, less physics in the middle of the
   sequence — not more gain.
3. **Determinism.** All of it is sim-domain: no `acos`/`atan2`, `ctx.rng`
   only, and the replay canary polices it. The foot-pin design is chosen
   partly because it stays inside that budget.
4. **Cost.** Two pins and a per-tick COM over 13 parts, during get-ups only.
   Negligible against the muscle writes already happening every tick.


---

## 5. What shipped

All four phases (G1–G4). `packages/body/src/getup.ts` is the new home;
`behaviors.ts` orchestrates the phases.

### The measurements, before and after

| | before | after |
|---|---|---|
| Pelvis up-vector at hand-back (standing = 1.0) | **0.05–0.23** | **0.90–0.98** |
| COM↔feet horizontal gap | 0.68–0.97 m | **0.23–0.40 m** |
| Rolls to a canonical pose | never | yes, and skipped when already prone |
| Exits on | pelvis height | upright **and** at height **and** not spinning |
| Get-up assist | 102 %-of-body-weight vertical hoist | a declared fraction on a 3-D path, tapering |

Every landing in the five-throw set now stands, and
`getup-quality.test.ts` fails all five if the weight support is removed.

### What was built

- **`classify`** — prone / supine / side / upright, from the pelvis's own
  axes. The signal that mattered is the *chest* vector, which the old
  righting torque computed and then threw away (`void upY`).
- **The roll** *(deleted in §10 — nobody rolls over to stand up, and a supine
  body has no lever arm to do it with)* — driven by the body (spine twist, the far arm thrown across,
  the far knee over) with a bounded assist torque about the body's own long
  axis, so it cannot go singular the way `bodyUp × worldUp` did at exactly
  face-down. Direction latched on entry so a body on the classifier's
  boundary cannot rock in place.
- **`PRONE_GETUP`** *(superseded by §10 — the roll and this single sequence
  are both gone; five per-orientation clips replaced them)* — an eight-key
  sequence in the `clips.ts` idiom: pose,
  per-region tone, hand/foot/root pin weights and targets per key.
  Interpolated *into* from `readPose` (the body's actual joint state), so no
  stage steps.
- **Pins** — bounded world-space assists, all placed relative to a single
  **anchor** latched when the sequence starts: hands plant ahead of it, feet
  converge on it, the pelvis rises over it. Pins rather than IK because the
  sim domain bans every inverse trig function.
- **The upright assist** — the pins are positional, so nothing was
  controlling the pelvis's ORIENTATION during the stand: the body reached
  standing height and settled 35° off vertical. A late-ramping trunk torque
  fixed that (0.80 → 0.90 up-vector, gap 0.52 → 0.40 on the worst landing).
  It uses `bodyUp × worldUp` and bails below horizontal — singular at exactly
  inverted, which is fine *here* because it only runs once the body is most
  of the way up, and the roll owns everything below that with a
  non-singular axis.
- **Variation** — a mirrored variant (the push-off-side axis, for free) and a
  ±15 % rate jitter, both seeded per body.
- **Interruption** — a jolt during the rise drops back to TUMBLE.
- **Hand-back** — the capsule stands on the *feet*, not under the pelvis, and
  leaves INTO motion: if the player is already holding a direction the body
  stands up already walking, rather than costing them a beat of dead time.
  (GTA V's get-ups terminate straight into `walk_starts`/`run_starts` for the
  same reason.)

### The two corrections the research forced

1. **The plan said "roll to prone, author one sequence".** The evidence says
   nobody rolls to a canonical pose; they go *prone → knees/seated →
   directional stand*. What shipped is still the roll-to-prone funnel,
   because it is one sequence and tuning is the budget — but that is now a
   **known simplification**, not the state of the art. The upgrade path is
   §6.
2. **The plan assumed physics could stand the body up.** It cannot, and
   nobody's does. Measured here: with the hands pinned and the elbow
   commanded to extend, the elbow sat on its 2.6 rad flexion limit for the
   entire sequence — Rapier's motors are acceleration-based (mass-independent
   by design, which is what lets one gain per region cover a 25 kg torso and
   a 1.2 kg foot), so a joint tracks a pose in free space and then fails
   completely to press a body off the floor. The root pin carries the body;
   that is the shipped answer everywhere, and EA's patent and TABS both
   describe their versions of it.

---

## 6. What is still owed

- **The feel pass.** Nothing here has been watched. The numbers say the body
  stands; only eyes can say whether it stands *well*.
- **The last of the lean.** The body reaches 0.90–0.98 and exits. The residual
  is the feet not being fully under the COM (gap 0.23–0.40 m) — the hardest
  landings finish standing with a slight forward lean. The most promising
  remaining lever is the `knees`/`seated` intermediate below, which is what
  shipped games use and would let the feet be placed from a supported pose
  rather than dragged under a piking body.
- **Four sequences, not one.** Supine and side get-ups exist in every shipped
  set for a reason: rolling a supine body all the way to prone is a beat the
  player pays for. `mirrorPose` already halves the cost of adding them.
- **The `knees`/`seated` intermediate** (§3.3) — the real production shape,
  and the thing most likely to close the gap above.
- **Getting up against a wall.** Rockstar ships a whole class for this
  (`CGetupProbeHelper`) and Respawn called it out as their hardest case.
  Explicitly out of scope so far.
- **The rise at SIZE has never been watched** (§11). It works — a 0.65× and a
  1.8× body both stand — but a big body's rise is measurably more violent than
  a proportional one, and that is the first thing to look at.


---

## 7. The feel pass, and what it changed (2026-08-09, later)

Watched at the wheel for the first time. Verdict: the rest of the system was
"a lot better"; **the get-up did not look good**. That is the only verdict
that counts, and it exposed the flaw in how §5 was measured.

**The numbers I chose measured the wrong thing.** "Up-vector 0.90" and "COM
over the feet" measure *is it standing*. Neither measures *does it look like
a person standing up* — and the mechanism I had built (carry the hips along a
spline, drag the feet to meet them) can score perfectly on both while reading
as a puppet on strings.

Instrumenting for motion quality instead of end state found it immediately:

| | first cut | after |
|---|---|---|
| **Foot skate during the rise** | **115 cm** | **5–50 cm** |
| Pelvis-height reversals (rocking) | — | 0–1 |
| Total | 5.2–7.0 s | 4.7–6.3 s |
| Up-vector at hand-back | 0.90–0.98 | 0.86–0.93 |
| COM↔feet gap | 0.23–0.40 m | 0.30–0.45 m |

**The anchor was in the wrong place.** Getting up from prone, a person's feet
stay where they are and the HIPS travel back over them. I had it backwards:
the anchor sat at the centre of mass and the sequence dragged the feet
*forward* 0.86 m to meet it. Moving the anchor to the feet turns a foot haul
into a hip journey the root pin was already making.

**Feet now plant or step, never drag.** A foot is either planted (full grip,
no pin, the body travels over it) or swinging (lifted along a parabolic arc,
pinned, slippery). There is no third state, and the first cut lived entirely
in the third state.

**A real bug: the hip trajectory was not monotone.** `rootUp` ran
0.72 → 0.70 → **0.60** → 0.82 — telling the hips to drop 12 cm mid-rise.

**A compose beat.** Bodies that land face-down skip the roll and arrive in
whatever tangle they fell in; the rolled ones were visibly better purely for
having been organised on the way round. Twenty-two ticks held at key 0 closed
most of that gap (0.82 → 0.87 on the worst landing).

**The trade accepted:** slightly more lean at hand-back (0.93 → 0.86 worst
case) in exchange for an 8–20× reduction in foot skating. Skating is the
thing the eye catches; a few degrees of lean is not.

**Still open, and the fallback is live.** The authored-rise option (§3.1 —
what every shipped game does) was offered and deferred in favour of fixing
the physical version first. If the physical rise still does not read well,
that is the next move, and the diagnosis above is the argument for it: this
is the ceiling of what a simulated rise gets you here.

---

## 8. Per-orientation sequences — the plan after the second feel pass

The feel pass said the movements do not read as real actions. Instrumenting
a back-landing says why, and it is not subtle:

```
SETTLED  chest= 0.94   (face UP)
ROLL     chest= 1.00   ← tries to roll over…
GETUP    chest= 0.97   ← …and fails. Still face up.
```

A fully supine body has no lever arm for the roll (`rollSign` degenerates to
a coin flip when `right ≈ 0`), so it spends its 70-tick budget failing and
then **plays the prone push-up sequence on a body lying on its back**.

But the deeper error is the funnel itself. §4.3 chose "roll everything to
prone, author one sequence" to halve the tuning. That was the wrong economy,
and §3.3 already had the evidence: **nobody rolls to a canonical pose.** A
person who falls on their back does not roll over — they sit up.

### 8.1 The shape: entries into intermediates, then shared exits

Not four independent full sequences. The structure GTA V's shipped animation
table actually uses is *transition into a canonical INTERMEDIATE, then rise
from it* — `prone_to_knees`, `prone_to_seated`, then `from_knees`,
`from_seated`. Two intermediates cover everything, each sequence is short,
and the expensive half (the rise) is shared:

```
   SUPINE ──sit up──────────▶ ┌─────────┐
   SIDE   ──post on elbow───▶ │ SEATED  │──▶ stand
                              └─────────┘
   PRONE  ──press up────────▶ ┌─────────┐
                              │ KNEELING│──▶ stand
                              └─────────┘
```

Three short entries + two exits = five sequences, all shorter than the one
we have, and the two exits carry most of the quality.

### 8.2 The beats, per sequence

**SUPINE → SEATED.** Chin tucks and the arms come in beside the ribs · the
abs curl the torso up, arms swinging forward past the knees, head leading ·
weight rocks onto the tailbone · knees draw up, heels sliding in toward the
seat, feet flat.

**PRONE → KNEELING.** Hands come under the shoulders, toes tuck · the press:
elbows extend, chest lifts, hips stay low · hips rise into the pike, weight
split between hands and toes · one knee draws forward under the chest onto
hands-and-knees.

**SIDE → SEATED.** Push up onto the underneath elbow · then onto that hand ·
swing the hips under into a side-sit · square up to seated. (This is what a
person does. A 180° roll is not.)

**SEATED → STAND.** Feet flat and close · **the torso pitches forward over
the knees so the centre of mass crosses from behind the feet to over them —
this is the beat that sells the whole thing** · hips leave the ground, knees
extend, torso follows up · arms swing forward then settle.

**KNEELING → STAND.** One foot steps through between the hands · weight
transfers over that front foot as the hands leave · the trailing foot comes
up · rise.

### 8.3 The thing that actually decides whether this looks good

Not the runtime — the runtime is now adequate. **The authoring loop.**

Five sequences at six or seven keys each is ~35 keyframes, each a dozen joint
angles: roughly 400 numbers. Every one of them is currently written blind,
validated by running a headless test and reading a scalar. That is why the
poses are mediocre, and no amount of runtime work fixes it. It is also why
the ancestors had an anim studio (`render/CLAUDE.md` notes this kit shipped
"minus fy's anim studio").

What is needed is small, because most of it already exists: the stage harness
(`client/test/stage.ts`) already boots a real sim with the real rig and
scrubs by reset-and-replay. The missing piece is a **dev route in the site**
that knocks a pawn into a chosen orientation and lets you pause, step and
scrub the sequence in the real renderer — with Vite HMR, editing a pose table
updates what you are looking at immediately.

That turns 400 blind numbers into 400 numbers you can see. Build it before
authoring the sequences, not after.

### 8.4 Order

1. **The scrubber** (§8.3) — a dev route, pause/step/scrub, orientation
   picker. Everything below is guesswork without it.
2. **Split the sequences** (§8.1) — the runtime change is small: `sampleGetup`
   already takes a key array, so this is picking one by classification and
   adding an intermediate phase. Retire the roll-to-prone funnel.
3. **Author the beats** (§8.2) against reference, watching them.
4. **Then** re-judge whether a physically-driven rise is good enough, or
   whether the authored-rise fallback (§3.1) is still wanted. With real
   per-orientation sequences the physical version has a much better chance —
   most of what looked wrong was one sequence played in the wrong situation.

---

## 9. The studio (2026-08-09)

`site/studio/` — dev only, at `localhost:5173/studio/anim/` while
`npm run dev` runs, and deliberately not an entry in the production build.

Scenario picker · play/pause · step ±1 · scrub · ¼ and ⅒ speed · loop ·
orbit camera · live readout (tick, anim state, pelvis up-vector, ragdoll
phase, get-up progress, region tones) · beat markers on the timeline.

Almost none of it is new. `client/test/stage.ts` already boots a real
offline sim with the real rig and scrubs by reset-and-replay, and
`scenarios.ts` was written for a tool that never shipped — it carries
`group`, a `tuning` context filter, and `beats` documented as "timeline
markers (▲, hover for the label, click to jump)". This is the missing
window onto data that was always studio-shaped.

**It found a bug in its first minute, in the harness itself.** The stage
never called `pools.frame()`, so instance matrices were written once at spawn
and never again: the pawn rendered as its bare physics capsule at its spawn
height, frozen, with the drawn skeleton nowhere near it. Nobody had noticed
because every user of the stage until now read bone transforms out of
`boneWorldOf` and never looked at a pixel — including the hide that
`rig.frame` requests for the capsule, which is consulted in `writeMatrix`
and nowhere else.

**And then it found the real one.** Loading `knockdown back` and scrubbing to
the middle of the rise shows the body on its back with its legs in the air —
a supine body attempting the prone push-up, folding itself into a backwards
shoulder stand. That is §8's diagnosis, visible in one glance instead of
three rounds of instrumentation.

New: a `Knockdown` scenario group (back / front / side / tumble / heavy) and
a `Scenario.at` hook — a deterministic per-tick side effect, because `input`
alone cannot express "and now get hit by a truck". Like `input` it must be
pure in `t`, or scrubbing backwards desynchronises.

Golden parity skips the Knockdown group: it compares the live pawn against
the frozen fixture, and the fixture has no doll to ragdoll.

---

## 10. Per-orientation sequences — what shipped (2026-08-09)

§8's plan, built. **Three entries and two exits**, replacing one sequence and
the roll that funnelled everything into it.

```
SUPINE ──sit up──────────▶ SEATED ──┐
SIDE   ──post on elbow───▶ SEATED ──┼─▶ stand
PRONE  ──press up────────▶ KNEES  ──┴─▶ stand
UPRIGHT ─────────────────▶ (already there)
```

Five clips, `routeFor(lie)` picks the pair, and `Phase.ENTRY` → `Phase.RISE`
plays them. Three entries and two exits rather than four full sequences is
the shape GTA V's shipped animation table uses, and it earns its keep: the
expensive half — the rise — is authored once.

**The roll is gone.** It existed so ONE authored sequence could serve every
landing, and it was wrong twice: nobody rolls over to stand up, and a fully
supine body has no lever arm to roll with, so it would fail and the push-up
would play with the body still on its back. That is the shoulder-stand the
studio caught in §9.

### What each clip needed that the single sequence could not express

| | why one table could not do it |
|---|---|
| `chestUp` per key | The torso rode a constant 0.28 m above the pelvis. A sit-up leaves the seat DOWN and brings the ribcage to it; a press takes both up together. |
| `chestFwd` per key | The torso pin was **Y-only**. "Fold forward over your knees" existed in the pose table and the pelvis path, but nothing carried the chest horizontally — so the body rose out of the sit leaning BACKWARD, feet out front, like being winched. |
| `handL`/`handR` | One shared hand weight pinned both palms to the floor either side of a body on its side. That does not sit it up, it presses it face-down: measured, the side route arrived at the rise fully prone. |
| Step windows on the clip | The sit-up draws both heels IN toward the seat; the prone press swings a foot OUT under a piked body. Opposite motions, and two module constants described both. |
| Anchor per clip | `feet` where the feet stay put and the hips travel over them; `pelvis` where the body folds around its own hips. The knee rise wants the pelvis — on all fours the feet are half a metre behind the body and a foot has to step to under it. Anchoring it at the feet put the finished stance half a metre from where the root pin was carrying the pelvis, and it simply never stood. |

### And one that was not a clip problem

The carry tapered to 0.3 of body weight at the top of each rise, "so the legs
finish". They do not — the muscles are acceleration-based motors that cannot
hold a body's weight. Both new rises reached within 12 cm of standing and
then **sagged 30 cm** over the next fifty ticks, handing back mid-collapse.
It holds 0.85 through the terminal now.

The mid-rise interrupt moved with it: it tested pelvis speed alone, and once
the torso pin gained horizontal axes it swallowed a 260 N·s shove to the
chest whole. It tests both.

### Measured, every landing

| landing | route | up at hand-back | pelvis |
|---|---|---|---|
| forward dive | prone → knees → stand | 0.91 | 0.95 |
| backward | supine → seated → stand | 1.00 | 0.97 |
| sideways | supine → seated → stand | 1.00 | 0.97 |
| spin + tumble | side → seated → stand | 0.91 | 0.94 |
| hard vertical | supine → seated → stand | 1.00 | 0.97 |

**Watched, not just measured** (studio, `knockdown back`): flat on the back
at t=128 (up −0.44) → curling at t=168 → seated at t=192, and the pelvis is
still at 0.16 through the whole sit-up, which is what makes it read as a
sit-up rather than a lift → hips leave at t=215 → stood at t=250.

### Owed

Feel tuning, which is now a studio job rather than a guessing job. The seated
rise still carries more of the body than it should late in the fold, and the
prone route reaches 0.91 where the seated ones reach 1.00.


---

## 11. Contact, named (2026-08-09)

Researching NVIDIA's MotionBricks while finishing §10 produced one adopted
idea and one recorded refusal — both in
[ADR 0004](decisions/0004-no-learned-motion-in-the-sim.md).

**Adopted: `grip`, an authored contact mask per key.** Contact used to be
implicit — a foot was planted when `stepState` returned `u = −1` — and that
vocabulary can only describe feet. The hands-and-knees intermediate stands on
*four* contacts and could name none of them. MotionBricks carries foot
contacts as explicit binary channels rather than deriving them; ours covers
hands and knees too.

**What it turned out NOT to be worth** (see §13, and ADR 0004, which is
corrected): the reason first given for adding it — that the hands and knees
were sliding and needed friction — did not survive measurement.

**Refused: velocity-integrated root motion.** Their local representation
stores root motion as deltas in a heading-aligned frame. It is the better
encoding for a learned model and it looked like the fix for the
`KNEES_TO_STAND` anchor bug — but an integrated target is open-loop, and our
feet-anchored rises are *self-correcting*: they reference where the feet
actually ended up, so a sit-up that leaves the heels 6 cm short still stands
over its own feet. The defect was never that the anchor was absolute; it was
that the contract was unwritten and unchecked.

So it is checked. A clip anchored at `feet` must start every step at ≈ 0,
because that is where the feet are when the anchor is latched — and
`KNEES_TO_STAND` told a foot already there to begin 0.45 m behind it.
Reintroducing the bug now fails with `expected 0.45 to be less than 0.06`.
Five new tests: the anchor contract, the hips-over-stance contract, contact
authored per key, mirroring as an involution, and pinned-hands-must-grip.


## 12. Cleanup pass (2026-08-09)

An audit after §11, because a retirement that leaves the corpse in the file is
not a retirement.

**Deleted: ~70 lines of roll machinery.** `rollSign`, `rollPose`, `rollAssist`
and seven `ROLL_*` tunables survived §10 with zero callers — the phase was
gone, the functions were not. `UPRIGHT_GAIN`/`UPRIGHT_DAMP`/`TRUNK_I` were
interleaved with them and are still live, which is presumably how the block
escaped notice.

**Deleted: an orphaned docblock** that still described `handFwd`/`footFwd` as
"metres from the centre of mass's floor point". `footFwd` no longer exists and
the anchor has not been the centre of mass since §5.

**Merged: two names for one number.** `CONTACT_GRIP` and `SOLE_GRIP_HI` were
both 1.1 in the same file, three lines of comment apart. One now, with the
reason it is restated rather than imported from doll.ts (that module imports
this one; the cycle is not worth the saving).

**Narrowed: `groundFrame` and `pinTo`** were exported and used only here.

**Fixed: the studio's `doll` button** was titled "draw the physics doll over
the character" and toggled camera follow. It is `follow` now, and says so.

**And the new tests earned their keep immediately.** The foot-contact seam
check — `Grip.FOOT_*` must agree with the step windows, because they are two
descriptions of one fact — failed on first run against two keys authored
hours earlier: `SUPINE_TO_SEATED` p=0.72 and `SIDE_TO_SEATED` p=0.75 both
declared the trail foot load-bearing while its own step window still had it in
the air. A foot with the grip turned up while a pin swings it is exactly the
skate the whole step/plant split exists to prevent.

The two descriptions are deliberately *not* merged: the window owns the arc,
the bit owns the load. The test is the seam between them.


## 13. A negative result, recorded (2026-08-09)

`grip` was introduced with a claim: the hands-and-knees intermediate slides
apart because three of its four contacts have no friction management. Two
fixes were built for it. **Both measured as no-ops, and the premise was
wrong.**

Floor-contact travel per limb across a full prone get-up:

| | foreArmL | foreArmR | shinL | shinR |
|---|---|---|---|---|
| grip friction at 1.1 | 0.150 | **0.291** | 0.037 | 0.061 |
| no friction change (0.7) | 0.142 | **0.250** | 0.034 | 0.047 |

Friction made it *worse*. The reason is obvious in hindsight and is worth
writing down, because the same trap is one line away in `step()`: **a limb
held by a positional pin is not held by friction.** `pinTo` is a PD controller
driving toward a target; it will move the part there whatever the coefficient
says. Raising friction just adds stick-slip, which is why the path length
went up.

The second attempt looked better founded — `handFwd` genuinely walks 12 cm
across a press-up, so a *planted* hand was being commanded toward a moving
target, which is the same defect the feet had before the plant/swing split.
Giving the hands the same two-state rule took floor-contact travel from
0.209 m to 0.206 m. Also a no-op.

Because most of that 0.2 m is not sliding. `foreArmL/R` is the forearm's
**centre**, and the forearm rotates from flat to vertical as the elbow extends
— its centre has to travel about 0.15 m even with the palm perfectly still.
The knees measure 0.000: they never come within 10 cm of the floor at all, so
there was nothing there to fix either.

**Kept:** `grip` itself, and the plant/reach split. Not for the reason first
given — `grip` earns its place by choosing plant-vs-reach at all, and by being
*checkable* against the step windows, which is what caught the two
mis-authored keys in §12. Plant/reach is kept because commanding a limb the
clip says is planted toward a target that moves is wrong on its face, and it
costs nothing.

**Removed:** the friction application, the `CONTACT_SLIP` constant, and the
`GRIP_PARTS` table. Inert runtime work justified by a false premise is worse
than no work, because the next person believes the comment.

---

## 11b. Getting up at any size (2026-08-10)

The body model gained a per-region morph ([ADR 0007](decisions/0007-bodies-come-in-sizes.md)).
The get-up is the richest consumer of a body's dimensions in the whole kit — a
path in metres, walked by pins, against gravity — so it is the best end-to-end
witness that the sizing is coherent, and it is where the size work found its
sharpest bugs.

**The clips are authored in metres** — where the palms plant, how high the hips
ride, how far the chest leads, how far a foot steps. They scale at
`sampleGetup`, which is the ONE funnel every consumer goes through, so a new
metric key cannot be added and forgotten. Weights, tones, `upright` and the
`grip` bitmask are fractions and masks and stay put: a doubled `root` would ask
the pin to carry twice the body's weight. A step's `fwd` scales but its `u`
does not — scaling the clock instead of the distance makes a big body's step
finish early rather than reach further.

**The pin GAINS fall as 1/len**; the accel CAPS do not (they are sized against
gravity, which is the same at every size), and the root pin's feed-forward hold
needed nothing at all, being already mass × g with the mass MEASURED off the
scaled parts.

**This is the one duration in the pawn that scales.** Everything else passes
through unchanged — `VAULT_TICKS` is pinned to the rig's `VAULT_DUR`, and
animations running at a different rate read as lag rather than as size. The
rise is the exception because it has to be: a 1.8× body has 1.8× the distance
to cover, and nothing is pinned to the get-up's clock (the rig reads its POSE,
never its timing).

### Two bugs, both of which looked like timing and were not

A 1.8×/1.6× body never stood up at all — it recovered only through the 600-tick
failsafe. The first test written for it was nearly worthless: it waited for
`mode` to clear, which the failsafe does anyway. Counting the ticks made it a
real test, and then:

1. **The upright assist was fifteen times too weak.** `TRUNK_I` is one number
   calibrated for an 80 kg trunk; that body has roughly fifteen times the
   moment. It now scales by mass × len².
2. **The rise tripped its own guard.** `GETUP_INTERRUPT` is a fixed SPEED that
   drops the body back to a tumble when something knocks it down mid-rise. A
   bigger body's rise is legitimately faster, so it interrupted itself and
   restarted, forever. The sequence was working; the check on it was not.

Both were found by tracing the phases rather than reading the code — the body
reached an up-vector of 0.78, toppled, and started over. It now rises to 0.98
at 1.8×, the best of the three sizes tested, at tick 354 against a 600 failsafe.

### And one thing that is still not right

**A big body's rise is more violent than a proportional one** — peak-to-average
speed roughly twice the canonical body's. At 1.8× that overlaps the scaled jolt
thresholds meant to interrupt it, leaving the interrupt guard 1.02× of margin
where the canonical body has 2.0×. Up there the guard cannot really tell a rise
from a shove. Fixing that means making the rise smoother, which is feel work on
real hardware; widening the threshold would only hide it. It belongs on §6's
list, and it is the first thing to look at when a sized get-up is watched.

---

## 14. The quality pass — measured routes, the stutter-loop, and room (2026-08-10)

A per-route quality harness (up at hand-back, pelvis peak speed, height
reversals, rise-phase foot skate, ENTRY/RISE segment count) over every
landing the throws produce, plus wall-adjacent cases. Where it stands:

| landing | route | up | peak (m/s) | rocks | rise skate |
|---|---|---|---|---|---|
| backward | supine → seated | 1.00 | 1.6 | 0 | 0.21 |
| forward / spins (×7 seeds) | side → seated | 1.00 | 1.7–1.8 | 0 | 0.6–0.9 |
| face-down (via wall) | prone → knees | 1.00 | 1.9 | — | steps (authored) |
| **into a wall (before)** | skip → collapse → re-run | 1.00 | **4.5** | 3 | 1.4 |
| **into a wall (after)** | prone route, once | 1.00 | **1.9** | — | 0.95 |

**The §10-era 0.91 finishes are gone** — every route now reaches 1.00 at
hand-back (the regime-change guard work landed in between).

**The stutter-loop, found and fixed.** A body knocked into a wall slumped
into a deep forward crouch — pelvis low, head axis 0.77 = "UPRIGHT" to the
classifier, chest −0.63 = facing the floor. The straight-to-rise skip fired,
the seated rise played against a body shaped nothing like its first key, the
pin fight spiked 4.5 m/s, the mid-rise interrupt tripped, and the whole
get-up re-ran: 390 ticks and a visible collapse-and-retry. **The skip is a
posture claim the head axis alone cannot make**: it now also requires the
chest to be roughly out (`SKIP_CHEST`), and a deep fold takes the full
organizing route for its facing — which is exactly how the accidental retry
was succeeding all along. One route, 298 ticks, peak 1.9.

Two supporting changes shipped with it:

- **Room-aware reach.** At each anchor latch the frame is probed fore and
  aft; every distance a clip asks for along the frame (hands, root, chest)
  is clamped into the space that exists. Steps stay unclamped — the swing
  path interpolates from where the foot physically IS, and clamping that
  origin yanked it (measured). Open field the clamps are the identity.
- **The mid-rise interrupt confirms over two ticks.** A real shove sustains
  its speed; a single-tick spike is the solver resolving a contact. Costs a
  genuine knockdown one tick.

**Classifier vindicated.** Forward throws land at chest −0.11…−0.30 across
every seed — genuinely quarter-turned, not face-down (a 13-part doll with an
arm under it does not settle flat), so SIDE dominating the route table is
physics being honest, not a threshold bug.

**Open, named: the side entry hands the shared rise a slightly worse stance.**
Supine → rise skates 0.2 total; side → rise skates 0.6–0.9, through the SAME
exit clip — so the difference is the state the entry leaves. Both entries
draw the heels to near-identical targets; the suspect is yaw drift during
the side swing placing the feet in the entry's frame while the rise
re-latches in the current one. Wants the studio's eyes before more numbers.

`getup-quality.test.ts` pins all of it with physics-sized ceilings, and the
wall test is verified to fail with the posture gate disabled.

---

## 15. Getting up is a decision — and every path in plays the sequence (2026-08-10)

The watch report, verbatim: "missing movements to stand up", "should be
faster and have force", "we should be laying down until we decide to stand
back up". All three landed, and the third explained the first.

**Every stand-up plays the full sequence now.** Pressing E while down used to
call `dollRecover` DIRECTLY — an instant capsule-stand with no animation at
all, which is exactly what "missing movements" was. E is intent now, like the
stick: the settled gate reads it, and entry + rise always play. The other
skip — the classifier's UPRIGHT shortcut — is posture-gated symmetrically
(chest folded forward OR pitched back takes the full organizing route for its
facing; both directions were found the same way, as a wall-side slump that
skipped the entry, fought, and re-ran).

**A POSSESSED body lies down until its player asks** (stick past 0.25 or any
button, after the settle beat). The writhe and the shot-while-down press keep
the wait alive; the failsafe measures from the last deliberate-rest tick so
choosing to lie there is never "rescued". NPCs rise on the beat as before.

**Force, within the frontier.** The speed levers were MEASURED against §7's
own metric and most of them fail it: hastening the rise clock drags the
planted feet (skate 0.2 → 0.9 at 1.35×), and shortening the settle beat rose
from a half-organized tangle at a 6.6 m/s pelvis spike — tried fixed-18-tick
AND stillness-gated, both spiked, both reverted. What shipped: the ENTRY runs
1.15× (organizing pace reads as intent and costs nothing), hand-back exit
momentum went 1.6 → 2.1 m/s, and the beat itself is untouched because its
length is what buys the clean rise. Faster than this means re-timing the clip
keys with eyes on the studio — the clock cannot do it alone.

**Air composure, loose-first.** Free fall held near-limp limbs (arm tone
0.05) that read as random flailing over any real airtime. The first 22 ticks
of a flight STAY that way — the violence is the crash read, and an always-on
spread raised the body's moment of inertia enough to kill the vehicle band's
over-the-bonnet pivot (measured: upMin −0.31 → +0.02) — then the limbs ease
toward a low-tone spread that bounds the flail without choreographing the
tumble. Bounces reset the clock.

Harness change with teeth: getting up now REQUIRES intent, so every test that
expects a knocked-down possessed pawn to stand presses the stick while it
lies (`riseIntent` / `withRiseIntent` in the fixtures — one line per tick
loop). Two bounds re-baselined for the composed flight's changed trajectories,
each with its story in the test.

## 16. Re-timing the clip keys — the drive carries the cut (2026-08-10)

§15 ended at the frontier: "faster than this means re-timing the clip keys
— the clock cannot do it alone." Done now, and the prerequisite that made it
safe is the more interesting half.

**The interrupt watches deviation, not speed.** The old mid-rise interrupt
compared raw pelvis speed to a threshold, and §11's size sweep left it 1.02×
of margin at 1.8× scale — a legitimately faster rise was nearly
indistinguishable from a shove, so the clips could never be quicker than the
threshold allowed. The interrupt now measures |v − commanded|, where the
commanded velocity is the root pin target's own per-tick delta
(`applyPins` returns it; `behaviors.ts` keeps this tick's and last tick's).
A body ON its authored path registers near-zero deviation at ANY clip speed;
a shove is deviation by definition. Two guards keep it honest: a raw-speed
floor (0.55 m/s) so a BLOCKED body — deviating at zero velocity against a
wall — retries on the clip's own schedule instead of collapsing, and §15's
two-tick confirmation so contact pops stay eaten.

**The retiming.** Both exits went 58 → 52 ticks with the drive key pulled
earlier (seated 0.86 → 0.80, knees 0.88 → 0.84), so the DRIVE segment—the
beat where speed reads as force—carries the whole cut: seated drive
13.9 → 9.4 ticks, knees 10.4 → 7.3, while the settle keeps its damping room.
Measured on the three reference routes: all fully upright (1.000), one entry
+ one rise each, and the wall knockdown — the §14 stutter case — went
394 → 232 ticks to hand-back with peak pelvis speed 3.4 → 1.68 m/s. Faster
AND calmer, because the deviation interrupt no longer needs a raw-speed
margin wide enough to excuse contact pops. Size sweep unchanged: the morph
suite passes at every scale.

**The sprawl, while we were down there.** The DEAD drain used to relax
toward the standing REST pose — a corpse ending in parade rest, arms
sometimes pointing at the sky — and the settle beat parked whatever the
tumble left. Both now drive toward SPRAWL (writhe-mirrored so no two lies
match), and the settle's first 16 ticks get real arm arrival (0.5 vs 0.08)
so the pose lands while the joints still move (§11: settled motors are
inert). Measured: every arm ≤ |0.21| skyward, supine, prone, and alive-
settled — pinned in `corpse-pose.test.ts`.

Content moved with it: the deagle hits 50 (two body shots), the rifle 18
(~0.6 s TTK), and THIS game's pawn sets `HEADSHOT_LETHAL` — a headshot
kills outright, whatever the round. The lethality switch is framework
(`PawnTuning`, default off, so the reaction suites keep their physics
observable); the policy is content (`content/pawn/tuning.ts`), pinned at
that altitude in `site/test/hit.test.ts`.
