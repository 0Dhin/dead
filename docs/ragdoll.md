# Active ragdoll — the design, and the record of building it

**One pose pipeline: the procedural rig stays the author of intent; physics
becomes the medium the body acts through. Behaviors — brace, protect, stagger,
grab — modulate muscle tone and inject targets into that same pipeline.
Nothing forks.**

Status: ACCEPTED — the four open questions were answered (gameplay-true ·
grounded · all pawns · R1 first) and recorded in schizo ADR 0026. §8 below
is kept as the record of what was asked; implementation followed the R0–R4
phases, then **R5 (schizo ADR 0027) retired the crash-double swap**: the standing doll IS the ragdoll now — the
RAGDOLL/DEAD regimes run on the pawn itself (`AnimState.RAGDOLL`, capsule
ghosted and following the pelvis), one identity, zero ops, all pawns
including parked NPCs. Where this document says "the swap", read it as the
R1-era history it was.

---

> **Reading order.** §§1–7 are the design as proposed and still describe the
> architecture accurately. §§8a–11 are review passes appended as the thing was
> built, so they run in write order rather than numeric order — **§8b precedes
> §8a on the page and both precede §8**, because 8a/8b were reviews of the
> work §8's open questions set up. Section numbers are stable IDs cited from
> code, so none is ever renumbered; `getup.md` runs the same convention.
> **For what the doll does today, read §4 (architecture) then §§9–11.**

## Contents

| § | What | State |
|---|---|---|
| [1](#1-why-this-can-be-premium-here-specifically) | Why this can be premium here | reference |
| [2](#2-what-the-research-says-digest) | What the research says | reference |
| [3](#3-what-our-rapier-build-actually-supports-verified-not-assumed) | What our Rapier build supports, verified | reference |
| [4](#4-the-architecture) | **The architecture** — one pose pipeline | **current** |
| [5](#5-the-plan) | The R0–R4 plan | history |
| [6](#6-what-premium-means-here--the-considerations-checklist) | What premium means here — the checklist | reference |
| [7](#7-risks-honestly) | Risks, honestly | reference |
| [8b](#8b-2026-08-09--the-dof-pass-what-8as-successor-changed) | The DOF pass | **current** |
| [8a](#8a-2026-08-07-review-findings-post-port-post-protocol-v4) | Post-port review findings | history |
| [8](#8-open-questions-answers-shape-r2) | The four open questions (all answered) | history |
| [9](#9-the-doll-comes-in-sizes-2026-08-10) | The doll comes in sizes | **current** |
| [10](#10-regime-changes-and-the-one-that-was-ejecting-limbs-2026-08-10) | Regime changes, and the one ejecting limbs | **current** |
| [11](#11-behaviors-on-the-substrate--the-combat-feel-pass-2026-08-10) | Behaviors on the substrate — the combat-feel pass | **current** |

## 1. Why this can be premium here, specifically

Three assets most engines have to build first are already load-bearing in
schizo:

1. **A tuned procedural animation system** — the biped driver + states +
   overlays, pinned by golden byte-digests. Active ragdoll's hardest input is
   "what is the body *trying* to do each frame"; we already compute it.
2. **A deterministic sim with a replay canary.** Muscle controllers are sim
   code; every behavior we write is automatically reproducible, testable
   headless, and protected against silent drift by `replay.test.ts`.
3. **Honest mass** (schizo ADR 0016): an 80 kg pawn, a 2.16 t truck, a 20 kg crate.
   Impulse-scaled reactions only read right when the impulses themselves are
   right. Ours are — a truck strike carries truck momentum.

And the existing **crash-ragdoll swap flow** (hub-orchestrated spawn,
possession of the `meat` seat, settle detection, get-up, `despawnOnExit`,
`deadTicks`) is netcode-correct plumbing the active version inherits whole.

## 2. What the research says (digest)

**Unity practice** (ConfigurableJoint active ragdolls, PuppetMaster): drive a
physical skeleton toward an animated target skeleton with per-joint springs —
one quaternion **SLERP drive** per joint, not per-axis euler springs; a
**pin force** (world-space position assist) on top of muscle springs hides
tracking lag; the pelvis/root has **no** joint — it's driven or free;
stability lives in correct masses, conservative joint limits, and projection.
The universal knobs are *muscle spring, muscle damper, pin weight* — all
per-bone, all animated at runtime.

**Unreal practice** (Physical Animation Component): the premium hit-reaction
pattern is *partial-body, temporary, profile-driven* — "simulate below bone
X", drop that region's motor **strength multiplier** on impact, add the
impulse, then blend **physics weight** back to zero over ~half a second. The
insight worth stealing: *the reaction is a modulation of an always-present
system, not a mode switch.* Characters never "enter ragdoll" for a hit; a
region of them temporarily loses tone.

**Euphoria / GTA** (Dynamic Motion Synthesis): the layer above both — a
simulated body plus a **behavior stack**: balance, stagger-fall, brace for
impact, protect the head, clutch the wound, grab for support, catch-fall.
Behaviors are context-selected (impulse size, direction, what's nearby),
compose, and synthesize *different output every time* because they act
through physics rather than playing clips. Muscle strength is itself dramatic
state — dying is a tone drain, not a switch. That, plus grabbing the world
for support, is most of why it reads as alive.

**The synthesis for schizo:** Unity gives the actuator model (SLERP-style
tracking + pins), Unreal gives the integration model (per-region tone, always
present, never a mode), Euphoria gives the content model (behaviors as small
controllers modulating tone and injecting targets).

## 3. What our Rapier build actually supports (verified, not assumed)

Checked against `@dimforge/rapier3d-deterministic-compat`'s shipped `.d.ts` —
the pinned deterministic build, so these hold for us exactly:

| Capability | Status |
|---|---|
| Motors on revolute/prismatic (typed API) | ✅ already wrapped by `MotorCap` |
| Motors on **spherical** joints (typed API) | ❌ `SphericalImpulseJoint` is an **empty class** |
| Motors on spherical joints (**raw** API) | ✅ `raw.jointConfigureMotorPosition(handle, AngX/AngY/AngZ, target, stiffness, damping)` — per-axis, solver-integrated, plus `MotorModel` (acceleration/force based) |
| Per-axis joint **limits** (raw) | ✅ `raw.jointSetLimits(handle, axis, min, max)` — shoulder/hip cones |
| Free-body torque | ✅ `RigidBody.applyTorqueImpulse` / `addTorque` (not yet exposed on `BodyCap`) |
| Collision groups | ✅ `Collider.setCollisionGroups` / `setSolverGroups` (not yet exposed on `PartDef`) |

Reaching past the typed wrapper is already house precedent — `world.ts` sets
revolute limits on the live joint because the compat build's `JointData`
ignores them.

**R0 spike: RESOLVED** (`packages/engine/test/motor-track.test.ts` keeps the
findings as permanent spec). Per-axis position motors settle single-axis AND
composed off-axis targets (target = the angle in radians about each joint
axis); motor state survives snapshot round-trips bit-identically; per-axis
limits hold unmotored joints. Two traps found and encoded: this build's
`JointData.spherical` is a raw **Generic** joint (type 6 — a Spherical-only
type guard silently no-ops on every real joint), and the naive `2·v`
rotation-vector under-reads targets systematically (0.021 rad at a 0.8 rad
bend), fixed by the asin-series magnitude correction in `qToRotVec`. The
torque-PD fallback was never needed.

## 4. The architecture

### 4.1 Vocabulary

- **carrier** — the pawn's capsule. Stays the locomotion truth: crisp
  movement, all parkour moves, cheap and already tuned. Never deleted.
- **doll** — the jointed physical skeleton. This document was written
  against the 9-part layout (pelvis, torso, head, arms, thighs, shins); the
  2026-08 DOF pass took it to **13 parts**, adding forearms and feet — see
  §8b and `muscle.ts`.
- **muscle** — per joint: `{ stiffness, damping, maxTorque }`.
- **tone** — the 0..1 dial per body **region** (head/neck, spine, armL, armR,
  legL, legR) scaling that region's muscles. `1` = tracks the target pose
  exactly; `0` = dead weight. *This is Unreal's strength multiplier and
  Euphoria's muscle state in one number, and it is the system's core.*
- **target pose** — what the muscles chase. Sim-side, deterministic.
- **behavior** — a small controller that modulates tone and/or overrides
  region targets while a condition holds (brace, clutch, get-up stage…).

### 4.2 The cohesion contract (the part you asked for)

```
            AnimState / AnimFlags / AnimAction   (the existing intent lanes)
                     │                      │
             ┌───────▼────────┐    ┌────────▼─────────┐
   SIM       │  drive pose    │    │    behaviors      │  tone per region,
             │  (compact gait │◀───│ brace·clutch·     │  target overrides
             │  /pose tables) │    │ stagger·get-up    │
             └───────┬────────┘    └────────┬─────────┘
                     ▼                      ▼
             muscles track target · impulses land · limits catch
                     │  (the doll's bodies — replicated parts)
   ──────────────────┼──────────────────────────────────────────
   RENDER            ▼
             drawn ROTATION = slerp( rig pose , doll body pose , 1 − tone )
             drawn POSITION  = the parent bone's  (ADR 0061)
                     │
             prim bones / VRM draped over the SAME blended skeleton
```

- The **render rig keeps authorship** of how motion *looks*. At tone 1 the
  drawn pose is 100 % rig — the golden digests do not move. As tone drops,
  the drawn bones read the doll's actual bodies. One skeleton, one blend, no
  second animation system.
- **A move can keep the blend.** A traversal state normally takes its pose
  back from the doll wholesale, which is right for a rig-driven sequence (a
  mantle, a vault). A HANG declares `Keep.DOLL` instead and drops only its LEG
  tone lanes, so the legs dangle off the pinned pelvis under gravity while the
  arms stay IK'd to the lip ([ADR 0063](decisions/0063-a-hanging-body-hangs.md)).
  No per-lane switch is involved: the sim decides which parts are physical by
  what it does to the tone, and a lane left at 1 has a blend weight of 0.
- **Only the rotation blends** ([ADR 0061](decisions/0061-the-drawn-body-is-one-body.md)).
  Position comes from the parent bone, so the drawn skeleton is continuous at
  every weight. Blending positions too — which is what shipped first — pulls
  each bone toward its own part independently and opens the joints by roughly
  f·(1 − f) times however far the rig and the doll disagree; measured at 61.5 mm
  mean on a shambling zombie's elbow, which is what "the arms look
  disconnected" was. Three things still take the part's own position, and all
  three are the sim saying physics owns the bone outright: the root of the
  chain, a RAGDOLL, and a limb cut off (`SEVER_LANE` pins its tone at 0).
- The **sim drive pose is deliberately compact** — gait phase, air pose,
  AnimState-keyed tables; a few hundred lines, not a port of the client rig.
  It only has to be *roughly* right: muscle tracking smooths it, and wherever
  exactness matters (tone ≈ 1) the drawn pose is the rig anyway. This resolves
  the sim/render domain split without porting IK across it.
- **Hit reactions reuse the existing wire.** Combat already packs direction +
  zone into the flinch `AnimAction` (`flinchAction(zone, octant)`); today the
  rig decodes it into `flinchOverlay`. The active version decodes the *same
  lane* into: drop the struck region's tone, apply the hit impulse to the
  struck part, recover tone over ~0.4 s. Animation flinch becomes physical
  flinch with zero new protocol.
- **VRM avatars come along free** — they already retarget off posed bones,
  and posed bones are what the blend produces.

### 4.3 Regimes (tone patterns, not modes)

| Regime | Carrier | Doll vs world | What it is |
|---|---|---|---|
| UPRIGHT | drives | ghosted (props/dolls only) | tone ≈ 1 everywhere; doll invisibly tracks |
| IMPACTED | drives | ghosted | struck region's tone dips + recovers — the Unreal pattern, per hit |
| STAGGER | drives (slowed) | collides | tone 0.3–0.7, upright-assist torque on the chest, capsule still does footwork — balance is *cheated*, which is what keeps this shippable |
| RAGDOLL | gone (existing swap) | collides | behaviors own it: catch-fall → settle → get-up, or deadTicks |
| DEAD | gone | collides | tone *drains* over a second — Euphoria's dying, not a switch |

The full balance problem (real protective stepping) is the one Euphoria
capability we deliberately cheat around: the carrier plus the existing
locomotion/foot-IK fakes stepping convincingly, and true self-balance is the
single biggest cost/risk item in this genre. Revisit only if a game demands
bipeds with no capsule.

### 4.4 Behaviors (Phase 2's content, the premium list)

Each is a small deterministic controller (`ctx.rng` for variation, `dSin`/
`dCos`, raycasts through `ctx`), living in `packages/body/src/behaviors/`:

- **catchFall** — while airborne with impact predicted (velocity-directed
  raycast): arms extend toward the impact point, head tucks away, knees bend.
  The single highest-value Euphoria signature.
- **protectHead** — hands toward the threat direction on big incoming
  impulses; composes with everything.
- **clutchWound** — `HitEvent.part` is already delivered to `onHit`; the
  near hand presses the wound region, that arm's tone rises while others sag.
- **writhe / settle** — low-amplitude noisy tone on the ground before rest;
  the difference between a body and a mannequin.
- **getUp** — staged: roll toward prone/supine → push to crouch → stand,
  each stage a target-pose table + tone profile, blending back into the
  pawn possession flow that already exists. Get-up quality is where most
  games lose the illusion; it gets its own tuning table.
- **grabForSupport** *(Phase 4)* — Euphoria's pedestrian magic; needs hands
  + a grasp primitive; deliberately last.

## 5. The plan

Feel-tested at every phase — this system is 20 % code, 80 % tuning, and the
definition of done says tests don't feel.

| Phase | What | Done when |
|---|---|---|
| **R0 — engine capabilities** | `PartDef.group/collidesWith` (collision + solver groups); `BodyCap.applyTorqueImpulse`; `MotorCap.trackRotation(q, stiffness, damping)` on spherical joints via the raw per-axis API (+ per-axis limits for shoulder/hip cones); deterministic swing-twist / quat-log helpers in `math.ts`. **Spike first:** spherical motor semantics + snapshot survival. | A 3-link motored chain holds an arbitrary pose under gravity, deterministically, 10 k ticks, through a snapshot round-trip. |
| **R1 — the living crash ragdoll** | Muscles + tone on the *existing* swap doll; behaviors: catchFall, protectHead, clutchWound, writhe, staged getUp; DEAD = tone drain. No architecture change — the swap flow, seat, and get-up plumbing already exist. | Getting launched by the truck reads as a person: brace in the air, crumple, settle, push up, stand. Feel-tested at the wheel. |
| **R2 — the reactive standing body** ✅ | The doll rides the pawn entity (extra parts, ghosted vs world), tracking the sim drive pose; IMPACTED reactions replace `flinchOverlay` via the same flinch lane; the drawn-bone blend lands in the rig (`1 − tone` per region). Goldens: byte-identical at tone 1 (that's the test). | Gunshots produce directional, zone-true, physical flinches; idle/walk look EXACTLY as before. **Shipped** — see the R2 findings below; feel pass at the wheel still owed. |
| **R3 — stagger + handoffs** ✅ | STAGGER regime (tone drop + upright assist + slowed carrier), impulse-scaled escalation IMPACTED→STAGGER→RAGDOLL (swap), momentum carried through the swap both ways. | A shove staggers, a truck ragdolls, and the thresholds feel right rather than arbitrary. **Shipped** — see the R3 findings below; verified live (shove-stagger + recovery, escalation to the swap carrying the fresh jolt, tumble → get-up → pawn restored at the crash site). |
| **R4 — premium pass** ✅ | grabForSupport, head-look at threats, per-world tuning tables (SCREAMING_CASE, per conventions.md), impact audio/FX tie-ins through the existing derived-state systems, NPC pawns get the same system by construction (it's the kit). | The plaza pawns react like the player does; nothing about the system is player-special. **Shipped** — see the R4 findings below; verified live (parked pawn Δv-staggers and recovers, wall support floors the arms + halves the window, the head turns toward the shot). |

R1 before R2 is deliberate: it ships the most visible Euphoria payoff with the
least architectural risk, and everything it builds (muscles, tone, behaviors,
tuning) is exactly what R2 reuses on the standing body.

**R2 findings (what implementation taught us):**

1. **The pinned root must be fully locked.** A dynamic pelvis loses the
   fight with its own muscles: joint/motor corrections land on whichever
   side has less inertia — the pelvis — so the doll settled visibly tilted
   (0.42 rad) and sagging (~7 cm) between per-tick teleports. `lockRotations`
   + the new `PartDef.lockTranslations` make the root solver-immovable while
   the script pin still places it; every correction then goes into the limbs,
   which is what a carried root means. The crash double keeps its free root.
2. **Ghosting needed an engine rule: rays skip empty-filter colliders.**
   `collidesWith: 0` now means invisible to raycasts too (Rapier's own
   ray-vs-group semantics, which the predicate raycast path bypassed) — the
   doll must not eat shots and probes meant for the capsule.
3. **Bitwise cross-world parity has a floor.** Nine moving ghosted bodies
   near the capsule's long-lived contacts perturb Rapier's contact
   bookkeeping at the ULP level: 15/18 studio scenarios stayed bit-identical
   against the doll-less fixture; the contact-heavy three drifted up to
   exactly one 4-decimal rounding step over 9 s. The FIXTURE goldens
   (invariant 4) are untouched and stay byte-exact; `golden-parity` was
   re-scoped to the 4-decimal human contract per its own
   deliberate-divergence clause.
4. **A struck muscle must lose its damper, not just its spring.** Tone
   scales stiffness, and damping ≈ 2√(k·tone) is still critical — a dipped
   region merely leaned (3.5° for a chest hit). The standing doll's muscles
   pass `wobble`: damping additionally scales (0.35 + 0.65·tone), exactly 1
   at tone 1, so hits swing through and recover with a beat of overshoot.
   R1's crash tuning is untouched (it LIVES at low tone; underdamping it
   would bounce every settle).
5. **Parked pawns**: the doll goes muscle-silent after a settle window so a
   parked pawn's island can sleep; `dollImpact` restarts the window, so the
   plaza pawns still flinch and recover.

**R3 findings:**

1. **Walls you run into are not shoves.** The first Δv middle-shelf cut
   staggered the hang scenarios' run-up (sprint pressed into the crate
   face) — and the stagger gate then blocked the very ledge-catch the
   run-up was for. Golden-parity caught it. The carve-out: when the shelf
   fires, probe along the stopped travel direction; a STATIC face there is
   a wall press (keep the brace/absorb, keep parkour flow) — only a jolt a
   static wall can't explain staggers. Horizontal-only Δv already kept
   landings out.
2. **No explicit upright-assist torque needed.** The design (§4.3) assumed
   a freer doll; with the locked pelvis + the revolute-x spine + the
   anatomical cones, the spine muscle IS the upright assist — the STAGGER
   band's tone caps alone read as a stumble that always recovers.
3. **STAGGER collision = torso/head/arms only.** Legs never flip (the
   capsule does the footwork; colliding shins would fight the ground the
   drive-pose gait sweeps them through) and the locked pelvis never flips
   (solver-immovable — it would bulldoze whatever it touched).
4. **The stumble's momentum needs no injected impulse.** The pelvis pin
   itself carries the carrier's jolt into the doll — limbs whiplash
   exactly as hard as the hit, by construction.
5. **NPC Δv detection is R4 scope.** A parked pawn's onTick returns before
   the crash detector (and MUST keep the possessed-only guard on the swap —
   one crash op per parked pawn per replica otherwise). Parked pawns
   stagger today via the hit-impulse shelf (`STAGGER_IMPULSE`); wiring a
   neutral-safe Δv band is part of R4's "plaza pawns react like the
   player".
6. **Stagger visibility rides a flag, not the flinch envelope.** A 1.25 s
   stumble outlives the 0.38 s flinch decay, so the sim's window sets
   `AnimFlags.STAGGER` and the rig eases its own blend weight from it —
   replicated intent, zero new streams, exactly 0 when off.

**R4 findings:**

1. **grabForSupport without a grasp primitive.** No hands, no grasp joint —
   a chest-height probe along the stumble's jolt finds a static face within
   arm's reach; the near arm(s) firm to tone 0.95 with canned reach targets
   (front brace / side reach — the shoulder cones keep them anatomical) and
   the window drains 2×: a hand on the wall beats flailing. The render
   rig's wall-touch/brace passes plant the palm on the same face, which
   sells the contact. A real grasp joint remains future work.
2. **Head-look is a render overlay, not a doll ability.** The doll's neck
   is revolute-x (pitch only) — it cannot yaw; and the physical blend
   replaced the FK flinch whose head-turn carried "who did that?". The
   glance comes back as its own sin-bell envelope (1.3 s, peaking after
   the jerk) off the SAME flinch lane — leg hits glance DOWN at the wound.
3. **The register dials live on PawnTuning, exactly neutral at defaults.**
   DOLL_KICK / DOLL_RECOVER_TICKS / DOLL_MUSCLE_SCALE / DOLL_WOBBLE — the
   grounded↔comedic knob is MUSCLE_SCALE down + WOBBLE up. All four leave
   tone-1 byte-identity untouched by construction.
4. **A staggering doll must not go silent.** A parked pawn's jolt-scaled
   window (up to 2×) can outlive the settle beat; going quiet froze the
   stumble half-played with the upper body still colliding. The silence
   gate now waits for the window.
5. **NPC parity delivered as: flinch + both stagger shelves.** The parked
   path runs the Δv band (stagger only — crash-grade jolts fill the
   deepest window; the swap stays possessed-only because reqRagdoll
   carries no id). True NPC crash swaps arrive with the authoritative hub
   (M6), where the server owns NPCs. Audio/FX tie-ins needed no new
   machinery: `AudioEmitter.onAction` already accepts the flinch block —
   a world adds sounds as content.

## 6. What premium means here — the considerations checklist

- **Impulse honesty end-to-end.** Reaction *selection* scales with the real
  impulse (mass budget already honest); a pistol and a truck must never pick
  from the same shelf.
- **Per-region tone profiles, never global.** Neck/head softer than spine;
  a clutching arm stiffer than its neighbor. Binary ragdoll is the uncanny
  thing this whole design exists to avoid.
- **Critically-damped muscles.** Damping derived from stiffness (ζ ≈ 1) so
  tuning is one number per region, not two that fight; `maxTorque` caps so a
  bad target can never explode a limb (Unity's oldest lesson).
- **Joint limits as the safety net** — per-axis cones on shoulders/hips
  (raw API) so even zero-tone flailing stays anatomical.
- **Self-collision policy** via solver groups: adjacent segments never
  collide, non-adjacent do (arm vs torso) — the classic jitter source
  handled at the filter, not with tuning heroics.
- **Solver budget is a solo luxury** — we run 16 iterations already and one
  machine; spend iterations/substeps on quality before cleverness.
- **Camera isolation** — follow the carrier (or pelvis, smoothed, in
  RAGDOLL — the crash camera already does this); physics jitter must never
  reach the camera.
- **No vibration at rest** — motor deadzones + sleep gating; a standing
  character with an invisible tracking doll must be *silent*.
- **Get-up is a first-class feature**, staged and orientation-aware — it's
  the moment every player watches end to end.
- **Determinism discipline is free but mandatory** — behaviors use `ctx.rng`
  (per-entity, replicated) so variation is reproducible; the replay canary
  keeps all of it honest forever.
- **The goldens are the regression net for cohesion**: tone 1 ⇒ drawn pose
  is pure rig ⇒ digests byte-identical. Any golden movement during R2 means
  the blend leaked — the exact failure the contract exists to catch.
  **Correction (2026-08-10):** they are the net for the tone-1 half only, and
  weakly even then — the golden fixture is a frozen PRE-DOLL pawn with no
  `doll` tracks at all, so no golden scenario has ever exercised the blend in
  either direction. (`golden-scenarios`' flinch case injects the action lane
  without a hit op, so it now pins the threat-glance overlay and nothing
  physical.) The actual net is `body/test/doll-render.test.ts`, which stages
  the LIVE pawn and asserts drawn bones part by centimetres under a real hit
  op and converge again after — plus, since ADR 0006, that the blend's
  duration follows the sim's recovery dial.

## 7. Risks, honestly

1. **Spherical motor semantics** (frame composition far from the rest pose)
   — the R0 spike; torque-PD fallback is ready and engine-local.
2. **Tuning is the real budget.** Every reference implementation ships with
   months of feel work; phases are sequenced so each one is playable and
   tunable on its own.
3. **The sim drive pose diverging from the render rig** would make low-tone
   blends pop. Mitigation: a parity test asserting drive-pose joint angles
   stay within tolerance of the rig's for the locomotion states, plus the
   fact that visible blends only happen at low tone where physics dominates.
4. **Perf on 13-part × N pawns** — fine for solo (the sneks lesson: sim cost
   is rarely the wall); ghosted-vs-world colliders keep the broadphase cheap
   in UPRIGHT. Match games later revisit with the snapshot work they already
   need.
5. **`foldCollider`/crouch interplay** — the capsule folds today; the doll
   must track the crouched drive pose rather than fighting the fold. Known,
   handled in R2.

## 8b. 2026-08-09 — the DOF pass (what §8a's successor changed)

A second full-stack review of the doll + rig, and the implementation that
followed the same day. §8a's items were re-verified: **1, 2, 3,
5 and 6 were still open**, item **2's recommended fix was wrong as written**
(`remoteHoldJoints` no-ops on spherical joints — it would have frozen the
spine, neck and knees while leaving both shoulders and both hips flopping),
item **3 was mis-described** (it self-heals in ~4 s and is currently
unreachable, because a seated pawn is sensor-ghosted and unshootable), and
item **4 is now closed** (the `qToRotVec` clamp it asked for turned out to
already exist — as an accident of a numerical guard, now explicit and tested).

**The doll is 13 parts / 12 joints / 24 DOF**, up from 9 / 8 / 16 — the count
§7 risk 4 anticipated. What that bought, and why each was not cosmetic:

1. **Feet and ankles.** The shin used to run knee-to-floor with the foot
   folded into it, so the body had nothing to stand, push or catch on. §4.1's
   part list and the "shin+foot 4.5 ea" mass line are superseded.
2. **Forearms and elbows.** §4.4's `protectHead` was faked by over-pitching
   the shoulder to 2.35 rad, past where Rapier's three per-axis motors still
   compose (46° of settled error). The fold now happens at a joint that folds.
3. **Spherical spine and neck.** With one pitch axis each, the body could only
   move in the sagittal plane — the real reason a tumble read stiff at every
   tone setting. R4 finding 2 ("the doll's neck is revolute-x — it cannot
   yaw") no longer holds; the render glance overlay stays as styling rather
   than as the only way to turn a head.
4. **`Phase.STAND`.** §4.4's staged get-up shipped as two stages ending in a
   crouch: the body handed back at a measured 0.40 m pelvis against a standing
   0.96 and `dollRecover` teleported the rest. STAND extends the legs and
   exits on height. Hand-back is now 0.795 m, so the teleport fell from 0.56 m
   to 0.165 m.

**Still true, and now measured:** the hoist assist (§4.4 get-up) remains a
near-hover at 102 % of body weight. Feet and a STAND stage moved the number a
long way but a sweep says the legs still cannot stand the body alone (0.187 m
at hoist 0). Real self-righting needs the feet planted under the centre of
mass before the push — a behaviour, not a gain. **That is the single clearest
target for the feel pass, which is still owed.**

> **Superseded (2026-08-10).** The get-up was rebuilt after this was written
> ([getup.md](getup.md) §10): there is no hoist any more. The body is carried
> by a root PIN along an authored path — up, back over the feet, then up, with
> the weight tapering so the legs finish (`ROOT_ACCEL_CAP` in `getup.ts`). It
> is still a declared cheat, for the reason the paragraph above gives — the
> muscles are acceleration-based, so a joint tracks a pose in free space and
> then cannot press a body off the floor. What is owed is the feel pass, and
> getting up against a wall.

**Corrections to this document's own claims:**

- §4.2's cohesion contract says `drawn bone = slerp(rig, doll, 1 − tone)`.
  ~~The renderer has never read `tone`~~ — **fixed 2026-08-10, ADR 0006**: tone
  is replicated (three bytes, six 4-bit lanes) and the weight is read rather
  than guessed. The flinch and stagger weight tables are deleted. What the
  drift had cost, measured before the fix: a shot arm was still 7.6° deviated
  (13 % of its 56.9° peak) when the render envelope hit zero, and a world that
  tripled `DOLL_RECOVER_TICKS` saw *no* change in the drawn reaction at all.
- §6's "no vibration at rest" and the one-way coupling are now *tested*
  (`one-way.test.ts`) rather than assumed. Nothing had referenced the
  collision-group constants at all; deleting the capsule exclusion shipped
  green.

## 8a. 2026-08-07 review findings (post-port, post-protocol-v4)

A full-stack review (muscle/drive/behaviors/doll/damage, the pawn
integration, the view track map, the rig blend, the engine motor layer,
tests) after the kit port and the authoritative-netcode rewrite. The core
is set up correctly — anatomy, damping model, cones, one-way coupling,
determinism, sleep gating, escalation carve-outs, and test coverage all
check out. The gaps are v4-integration debt (the doll predates the
netcode rewrite by one milestone) and unused headroom, in priority order:

1. **Predictor vs the doll (do first).** `client/src/net/predict.ts`
   reconciles all 10 pawn parts with tight thresholds (2 cm / 1 m/s). A
   whipping limb during any flinch exceeds 1 m/s of divergence under real
   latency → whole-pawn corrections mid-reaction. The doll never needs
   reconciling — the pelvis pin re-trues it from the capsule within a
   tick. Fix: reconcile the CAPSULE (part 0) only.
2. **Remote dolls have no muscles between snapshots.** Non-holder
   replicas never run the script, so doll motors are never configured —
   limbs free-swing for the 3 ticks between 20 Hz snapshots wherever the
   doll is visible. Fix: declare the 8 doll joints in the pawn def's
   `remoteHoldJoints` (the mechanism vehicles already use), then
   feel-verify a remote flinch in two tabs.
3. **Dying while seated dangles the seat.** `dollCrash` has no seat
   guard and mode 1 makes the pawn's seat branch unreachable — a
   passenger shot to 0 health tumbles out while the vehicle's occupancy
   stays set forever. Fix: unseat first (the authoritative hub can
   sequence it now) or defer the corpse to seat exit.
4. **§6's "maxTorque caps" are impossible as written** — the Rapier JS
   bindings expose no motor max-force (verified against the shipped
   d.ts). Actual mitigations (acceleration-based gains, cones,
   SNAP_DIST) are sound; a cheap extra belt is clamping `qToRotVec`
   magnitude in `trackRotation` so no target commands >π in a tick.
5. **The live feel pass in THIS repo is still owed** (tests + goldens
   proved the port; nobody has shoved a plaza pawn here).
6. **Give players a shove.** STAGGER_IMPULSE (40 N·s) is reachable only
   by vehicles/scripted hits. A melee/shove verb (~50 N·s, no damage)
   makes the doll a player-facing multiplayer feature with zero netcode
   work — hits already ride the sequenced lane.
7. **Snapshot cost:** a 10-part pawn is ~530 B/snapshot ≈ 10.6 KB/s per
   pawn per client raw — quantize (10-bit quats, 16-bit pos ≈ 4×) before
   the 8-player target; the field-table codec contains the change.
8. **Per-part damage is now cheap if wanted** (weapon rays optionally
   test doll parts for zone refinement; capsule stays authoritative) —
   a design choice deserving an ADR either way.
9. **Forearms + a grasp joint** remain the biggest visual ceiling
   (protect/catch/grab quality) — the deferred design still fits.
10. **The register dials sit at neutral** — DOLL_MUSCLE_SCALE/WOBBLE are
    a one-line personality change per site; advertise in RECIPES.md.

Benign, no action: pelvis `setVelocity` on the locked root (kept for
unlock moments), `rightPelvis` at perfect inversion — deleted in getup.md §10 — (writhe noise breaks
it), remote capsules staying solid mid-tumble (snapshots heal the
transient prop nudges).

## 8. Open questions (answers shape R2+)

1. **Gameplay-true or cosmetic standing doll?** Recommended: gameplay-true
   (sim-side, as designed above) — solo pays no bandwidth for it, and it
   opens shove/melee/crowd play. The alternative (a render-domain cosmetic
   doll) halves R2's cost but can never touch the world. This is the one
   fork that changes the architecture.
2. **Feel target:** grounded/GTA (recommended, and what this doc tunes for)
   vs comedic/floppy (Gang Beasts) — same system, very different tone
   defaults; worth declaring before tuning starts.
3. **Who gets it:** all pawns via the kit (recommended — the plaza NPCs
   reacting like the player is half the premium impression) or player-only?
4. **Ordering confirmation:** R1 (living crash ragdoll) before R2 (standing
   body)?

---

## 9. The doll comes in sizes (2026-08-10)

The body model gained a per-region morph ([ADR 0007](decisions/0007-bodies-come-in-sizes.md)),
and the doll scales with it. This section is the doll-specific half of that.

**What scales, and by what.** `dollParts(morph)` and `dollJoints(morph)` scale
every segment box, joint anchor and part centre by its region's axes. Positions
are RE-DERIVED by walking the joint chain (`parent + anchorA − anchorB`, which
reproduces every authored centre exactly) rather than multiplied, because a
per-region morph moves joints relative to each other — long legs raise the
pelvis without moving the head down.

Three things deliberately do NOT scale, and each is a decision rather than an
omission:

- **Joint cones.** An angle is an angle at every size, and the cones are the
  safety net that keeps a slack body's flail anatomical. A "scaled" cone would
  let a big shoulder bend somewhere a shoulder does not go.
- **Segment density.** Mass = density × volume and the boxes already carry the
  volume, so a 2× body is 8× heavy for free. Scaling density too would cube the
  cube.
- **The identity morph.** It short-circuits to the authored table, and that is
  load-bearing rather than an optimisation: re-deriving the chain at identity
  lands `foreArm` and `thigh` 7e-18 and 3e-17 off their authored centres —
  measured — which is enough to move contact bit-patterns and the goldens.

**Muscle gains scale as 1/height**, and this is physics rather than taste.
Holding a limb against gravity needs torque ∝ m·g·L ∝ s⁴ against inertia
m·L² ∝ s⁵, so the required angular acceleration falls as 1/s (Froude agrees:
times scale by √s, so 1/s² scales by 1/s). Left alone, a big body's
acceleration-based muscles are proportionally far too strong — it snaps to its
drive pose like a puppet and no tone dip reads as a hit.

**The upright assist needed the same treatment for the opposite reason.**
`TRUNK_I` is a single number calibrated for an 80 kg, 1.75 m trunk; a 1.8×/1.6×
body has roughly fifteen times the moment, so its righting torque was a
fifteenth of what it needed. It scales by mass × len², with the mass MEASURED
off the body's own parts.

### What §7's risk 4 actually cost

That risk asked about perf on 13 parts × N pawns. The real cost of the doll
being 13 parts turned out to be elsewhere: **thirteen more places a body
dimension can be left at canonical size.** Every bug found in the size work was
that, and none of them were in the arithmetic — they were a probe cast a fixed
distance, a guard subtracted as a fixed length, a parameter built for size and
never passed. The nets are `morph-doll.test.ts` (the chain closes at any size)
and `morph-live.test.ts` (a 0.65× and a 1.8× body stand, walk, carry their
dolls and get up in a running sim).

## 10. Regime changes, and the one that was ejecting limbs (2026-08-10)

Two things were reported from play in one breath: *"getting up from ragdoll our
character will flail around briefly but then go back into its spot"*, and *"one
of our limbs will get stuck in the object, typically one of our arms"*. They are
separate bugs. One is fixed; the other is measured, and the standard fix for it
is measured too — and rejected.

### The flail was a joint being torn open

Not a flail at all. The standing regime carries the doll by teleporting a
**solver-immovable** pelvis (`deriveUpright` locks it) onto the capsule every
tick. That is fine when the gap is a tick of walking and violent when it is not:
the joint chain must reconcile a rigid displacement against an infinite-mass
root inside one step, and the far end of the longest chain absorbs it.

Traced through a get-up that ended 0.375 m off its capsule:

| tick | `foreArmL→armL` (a 0.332 m constraint) |
|---|---|
| 305–310 | 0.332 — intact, arm in a normal pose |
| **311** | **4.223** — the elbow is 12.7× open |
| 313 | 0.339 — recovered |

The limb was never stale or stuck: it was ejected on the tick the regime
changed, and the drawn body follows because the write-out blends bones toward
doll parts. What the player sees is a limb whipping out and returning.

**`dollCrash` has guarded its own entry against exactly this since it was
written** — its comment even names the failure, *"yanking its limbs when the pin
resumed"* — re-laying the doll on its carrier when the two have drifted more
than `STALE_DIST`. The **exit** never had that guard. A regime change is a
regime change whichever way it runs, so the check is now one function
(`relayIfStale`) used by both. Measured after: the elbow holds 0.332–0.335
straight through, and the worst drawn jump at hand-back falls from 4.92 m to
0.85 m — the doll settling onto a capsule that has just stood up.

### …and the same shape again, on the way IN (2026-09-06)

`relayIfStale` was the fix above, and eighteen ADRs later it turned out to be
half of a launch. `dollCrash` calls it, so a body whose doll had gone stale —
which since [ADR 0009](decisions/0009-the-doll-hibernates.md) means any body
whose doll was hibernating, and a horde hibernates two ranks deep at any
distance — is TELEPORTED onto its carrier on the same tick its root goes
dynamic. Neither half is dangerous alone; together they came out of the first
solver step with ~80 rad/s on every part and the corpse launching to 82 m/s
(worst measured 351 m/s, 2.87 m up). The fix is `ROOT_HOLD_TICKS`: a crash
that had to re-lay holds its root for one step.
[ADR 0118](decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)
carries the A/B — and the other half of that report, which is
[ADR 0033](decisions/0033-a-headshot-death-may-not-go-to-zero-tone.md)'s free
chain arriving at the drain's END instead of its start.

### The stuck limb is real, and CCD is not the answer

Reproduced against a 0.18 m panel (a railing) over 20 crashes:

- **5 of 20** had a limb cross the panel's mid-plane inside its face — it was
  simply not there on the tick the panel was.
- **1 of 20** ended at rest with `armR` **and** `foreArmR` on the far side of a
  solid panel from the torso, held there by the elbow. That is the report.

The cause is that no doll part has continuous collision: a forearm is 0.095 m
thick and a crash throws it at 20 m/s, which is 0.33 m of travel per tick.

Enabling `ccd` is the textbook fix and it **makes this ragdoll worse**, which is
worth recording so nobody spends the afternoon rediscovering it:

| | tunnelled | arm through at rest | joint integrity | get-up |
|---|---|---|---|---|
| as shipped | 5/20 | 1/20 | intact | passes |
| `ccd` on every part | 3/20 | 0/20 | **hip torn 0.430 m open in ordinary tumbles** | draped case never rises (failsafe only) |
| `ccd` on extremities only | — | — | **still torn** | **all three get-up tests fail** |

Rapier's swept correction fights the joint solver, and the feet are load-bearing
during a rise. Trading an occasional arm-through-a-railing for a hip that comes
apart in every tumble is not a trade. It is backed out; `ragdoll-integrity.test.ts`
is what caught it and stays as the guard.

Left open deliberately. What would actually fix it is a swept test that respects
the constraint chain — substepping the crash regime, or a speculative-contact
margin on the doll's colliders — not a per-body flag.

## 11. Behaviors on the substrate — the combat-feel pass (2026-08-10)

Landed, each measured before believed (details in the commits):

- **Wound clutch** — a hand presses where it hurt, standing, then lets go.
  The death clutch's numbers did NOT transfer (they were tuned lying down;
  upright wants a LOW shoulder + DEEP fold), a thigh clutch must not lift
  first, and a cross-body arm grab is outside the shoulder cones (adduction
  caps at 0.35 rad) — an arm wound presses the near chest instead.
- **Leg buckle** — a shot leg folds (knee 0.51 → 1.37 rad → recovered) and
  the other holds. Rides the clutch's wound memory, zero new state.
- **Vehicle band** — the crash entry sweeps thighs+shins along the jolt
  (mass-balanced, feet excluded: ground friction ate the pivot otherwise)
  with a vertical scoop; torso now rotates PAST horizontal (upY −0.31 vs
  +0.08 bulldozed). The wall brace accepts a >300 kg dynamic body while
  STAGGERING — palms on the bonnet, the GTA IV read.
- **Weapon identity** — dip depth scales with the hit's impulse around the
  deagle's authored reference (10): rifles pepper (4 → s 0.5), future
  shotgun-class rounds slam (cap 1.4). Content numbers, no new def fields.
- **Headshot is instant** — no press, no drain beat; body wounds keep the
  mortal beat.
- **Protect-the-head existed and is now PROVEN**: the TUMBLE curl visibly
  reaches its authored targets (elbow 2.30/2.3, knees 2.05/1.7). The AIRBORNE
  catch-fall brace (raycast lookahead along the velocity) also predates this
  pass.
- **Brace-before-impact LANDED** via the seam it was waiting on:
  `ctx.nearby` (ADR 0008 — set semantics, sorted by body id for determinism,
  filtering left to callers). The scan runs per tick while awake, at 1/8 rate
  for PARKED pawns (a live threat restarts their settle window — the startle
  IS waking up), and the brace eases in: arms fly toward the threat, the
  spine shies off it, the head looks AT it, with the stagger's tone-cap trick
  making the physical pose the drawn one. Measured: arms up at **4.69 m out**
  for an 8 m/s vehicle-mass body, 3.50 m at 5 m/s, and correctly NEVER for
  traffic-speed (2 m/s) or crate-mass bodies. `anticipation.test.ts`.

### OPEN: a settled body ignores its muscles (found, measured, not fixed)

Wiring shot-while-down exposed something old: **no behavior motor visibly
moves a SETTLED body.** Measured by paired identical-seed runs (the
doll-render method): a commanded knee fold of −1.4 rad at 4× gain moved the
shin **9 mm**; the same motors fold a standing knee **1.37 rad** at 0.6 gain.
Forced wakes change nothing; the commands demonstrably execute (instrumented);
nothing overwrites them.

Consequences worth stating plainly: the death clutch's press and the settled
writhe — both pre-dating today — are likely near-invisible too and were never
measured on their own (the death test's signal probably comes from the FALL,
where motors do bite). The shot-while-down feature therefore ships as tested
PLUMBING (latch → zone → hold, `reaction-identity.test.ts`) with its visible
press blocked on this.

**Sharpened while closing the pass:** the dead zone is the SETTLED state
specifically. The TUMBLE phase's PROTECT pose measurably arrives — elbow
folds to its exact 2.30 target, knees past theirs
(`ragdoll-integrity.test.ts` pins it) — with the same motors, the same gains,
the same free pelvis, the same ground contact. So the free-root and
units suspects are OUT; what separates a tumbling body from a settled one is
MOTION. Remaining suspects, in order: Rapier sleep despite the wake calls
(the settled island is at rest; the 1e-9 probe impulses may not clear the
wake threshold), and solver warm-start/contact caching on a body at rest.
The paired-run probe in `reaction-identity.test.ts` is the reproduction.
