# Combat feel — the plan for AAA guns and Euphoria-class hit reactions

*Researched 2026-08-10 against what the kit actually has. Two halves: the gun
as a feedback instrument, and the body as a believable victim. The second half
is where GTA earns its reputation, and it is also where our architecture is
already strongest.*

## The organizing idea

A AAA shot is a **chord**: eight feedback layers landing on the same frame —
sound, enemy reaction, camera, weapon animation, VFX, UI, handling, cadence.
No single layer carries it; the games famous for gunfeel (DOOM, Destiny) are
famous for the *stack*. Bungie's sandbox teams are on record that the single
strongest "my gun is powerful" signal is **the enemy's reaction**, not the
gun itself — which is exactly the Euphoria lesson from the other direction.

GTA's ragdoll (NaturalMotion **Euphoria**, in RAGE since GTA IV) is not
better physics — it is **behaviors running on the physics**: balance and
stepping, self-preservation (protect the head, break the fall), wound
response (clutch it, buckle the shot leg), and graded escalation (a nudge is
a stumble, not a death). Our active doll — per-region muscle tone, the
stagger window, `grabForSupport`, the staged get-up — *is* that
architecture in miniature. What follows is mostly adding **behaviors** to a
substrate that already exists, not new machinery.

---

## Part 1 — Guns

Graded against today: ✔ have, ◐ partial, ✘ missing.

### The feedback stack, per shot

| layer | state | what to do |
|---|---|---|
| **Sound** | ◐ | The single biggest win available. Both fire sounds are **synthesized placeholders** (deagle's own comment says replace with a recorded .50AE). AAA guns layer: mechanical *crack* + low *body* + a **distance tail** (indoor slap vs outdoor echo). Get real recordings; add a quiet mechanical foley layer (slide cycling) under the report. Per-surface impact sounds (metal tink, wood thock, concrete crack) beside the existing thud. **All content** — audio files + `ViewDef.audio` entries. |
| **Enemy reaction** | ◐ | Our strongest layer already (tone dips, per-part routing, stagger). The gap is *differentiation* — see Part 2. |
| **Camera** | ◐ | We kick the look (`input.addLook`) per shot — the recoil the player fights, which is right. Missing the *involuntary* layer: a 1–2 frame **FOV punch** (~0.5–1°) and a tiny decaying shake per shot, scaled by the weapon. Render-only, `camera.ts` seam. |
| **Weapon animation** | ◐ | Muzzle rise + elbow absorb exist. The deagle's rig has a **`slide` bone that never moves** — cycling it per shot (back 1 frame, spring forward) is the classic semi-auto read and costs a per-shot clock in the view. The **manual reload** shipped (R / tap X) with a reload POSE rather than a clip: the gun pins itself to a magwell-out pose and the rig's hand chases it, which is the same route the draw sweep already takes and costs no anim lane. Still missing: the off hand actually FETCHING a magazine (rig work — `support`/`supportRot` are a fixed grip), and the slide. |
| **VFX** | ◐ | Flash + tracer + two impact kinds exist. Add, in value order: **muzzle light** (a real point light for 1–2 frames — it lights the scene and sells the shot more than the flash sprite does); **shell casings** (pooled sprites with a small arc + bounce, render-only `Math.random` fine); **impact decals** (pooled bullet-hole quads, the persistence layer that makes shooting feel consequential); more **impact kinds** (`metal` sparks, `wood` splinters) — needs a surface tag on the hit, a small seam (def-level `surface` field or infer from the entity's material). Lingering **smoke wisp** from the muzzle after sustained fire. (The F-toggled **flashlight** shipped 2026-08-13 as a real shadow-casting spot per gun via view `lamps` — the muzzle light can follow the same LampSync route or a pooled point light in fx.ts.) |
| **UI** | ◐ | We pulse the HUD when *taking* hits. Missing the dealing side: **hitmarker** on confirmed flesh hits (`shotHit === 2` is already replicated — free), a distinct **kill confirm** (sound + marker), and a **crosshair that blooms with the real spread** — hip/move bloom is deterministic sim state, so the crosshair can be *honest* rather than decorative. |
| **Handling** | ◐ | Aim-true first-shot accuracy and movement bloom exist and are good design. ADS FOV zoom EXISTS (`default-camera.ts` FOV 75 → 58, eased — this row predated it). Still missing: **viewmodel/weapon inertia** (the gun lagging look-turns by a few degrees, eased — reads as mass), and a **recoil pattern** for the rifle (a deterministic per-shot kick sequence the player can learn, vs pure random decay — Counter-Strike's lesson; ours is deterministic by construction, so this is nearly free). |
| **Cadence** | ✔ | Semi 16-tick deagle vs full-auto 6-tick rifle with climbing recoil — the identity split is right. |

**Deliberately skip: hitstop.** The classic kill "impact frame" pauses time —
our sim is deterministic lockstep and cannot pause per-client. The render-side
substitute is the kill-confirm chord (marker + sound + a camera nudge), which
gets most of the read without touching the tick.

### Suggested order (guns)

1. Real fire/impact **sounds** (content-only, biggest single lift).
2. **Muzzle light** + shell casings + slide cycling (render, small).
3. **Hitmarker/kill confirm** + honest crosshair bloom (render/UI, small).
4. **Decals** + surface-kind impacts (one small seam + content).
5. ADS zoom, weapon inertia, rifle recoil pattern (feel work, tune live).
6. ~~Manual reload~~ — DONE. What is left of it: the off-hand magazine fetch,
   and the reload pose is HOLDER-ONLY (a replica hears a teammate reload and
   does not see it — the same gap `hipW` and recoil have).

---

## Part 2 — The ragdoll under fire and under wheels

The Euphoria lessons, mapped onto our doll. Ordered by feel-per-effort.

### A. Getting shot

1. **Wound clutch.** After a solid hit, the near hand reaches to the struck
   part for the stagger window. We already know the part (`impactPart`) and
   store `wound`; the doll has arm muscles. This is THE signature "alive"
   read — GTA peds do it, and the RDR2 mod scene's most praised feature is
   "grabbing and holding where they're hurt while balancing". Sim behavior
   in `behaviors.ts`/`muscle.ts`, deterministic, replicates via tone+pose.
2. **Leg-shot buckling.** A leg hit should read as *that leg failing* — knee
   buckle, weight shift, a limp while the leg's tone recovers. We already
   have per-leg tone lanes; the rig already reads them. Today a leg hit
   staggers generically. Route leg-region hits into an asymmetric response:
   deeper tone dip on that leg + a limp overlay in the gait while below a
   threshold.
3. **Weapon reaction identity.** The mod scene's other big lesson: shotgun =
   drop, sniper = violent shock, pistol = flinch. We carry `impulse`, `kind`,
   and damage per `FireSpec` — scale the tone dip depth, stagger window, and
   knockdown threshold from them so each weapon has a *reaction signature*.
   Mostly content numbers once the scaling hooks exist.
4. **Shot while down.** A hit on a downed body should produce a localized
   writhe/flinch (the mod scene: "on-ground injuries"). We have the writhe
   oscillator and per-part routing; today a downed hit just re-tumbles.
5. **Mortal collapse.** Non-headshot deaths get a beat of behavior before
   going limp — clutch, sag, fold — using the existing `deadTicks` runway;
   headshots stay instant-limp. The wound zone already distinguishes them.

### B. Getting hit by cars and trucks

The GTA IV feel the whole internet still praises is **graded escalation** —
peds don't instantly ragdoll to a nudge; they push off the hood, stumble,
*then* go over if it's fast. Ours has the grading skeleton (Δv thresholds →
IMPACTED → STAGGER → RAGDOLL) but every band plays the same generic content.

1. **Hands on the hood** (the middle band). During a vehicle-source stagger,
   brace both hands against the vehicle's surface — we already have exactly
   this mechanic against walls (`wallBrace`/`handOnWall`); point it at the
   vehicle body. Low-speed contact then reads as "shoved by a car" instead
   of "fell over".
2. **Sweep the legs, keep the torso.** On a vehicle-source `dollCrash`, the
   impulse should land LOW — bumper height takes the legs out and the torso
   pivots naturally onto the hood, which is the "roll over the bonnet" read.
   Today the doll inherits capsule velocity uniformly, which reads as being
   bulldozed. Weight the inherited velocity toward the legs and let the
   joints do the rotation — physics-true, a few lines in the crash entry.
3. **Brace before impact.** Euphoria's signature anticipation: a fast body
   incoming → arms toward it before contact. A deterministic probe (nearby
   dynamic body, closing speed over threshold) raising a brace pose for a
   few ticks. Highest-effort item here; do it after 1–2 prove the band.
4. **Protect the head in flight.** During a fast TUMBLE, blend a protective
   target (arms toward head, curl) instead of pure limp writhe — the
   self-preservation read. The limp-target machinery already exists; this is
   one more target set gated on airborne speed.
5. **Truck vs car identity is already free** — the Δv detector and
   `mass × speed` thresholds (ADR 0007) mean a truck knocks down where a car
   staggers. Verify with the probe harness once the bands have content.

### What we deliberately have that GTA-likes lack

Keep and lean on: deterministic replication (every replica sees the same
stumble), the byte-exact goldens (refactors can't drift feel silently), and
tone-as-wire-state (the drawn reaction IS the sim's dial). Euphoria is
authored per-title black-box middleware; ours is testable behaviors on an
open substrate — the probe harnesses from the regime-change work
(`ragdoll-integrity.test.ts`, the crash probes) are how each behavior lands
with a measurement instead of a feeling.

### Status (2026-08-10): Part 2 is LANDED — see ragdoll.md §11

1. ✔ Wound clutch + leg buckling (measured: chest 0.57→0.39, head 0.94→0.16,
   knee gives 1.37 rad and recovers).
2. ✔ Vehicle band: leg-sweep crash entry (torso rotates past horizontal
   instead of bulldozing) + hands on the bonnet (the wall brace's vehicle
   exception, mass-gated at 300 kg).
3. ✔ Weapon reaction identity (dip depth rides the impulse; deagle is the
   bit-true reference, rifles pepper, shotgun-class slams).
4. ◐ Shot-while-down ships as tested plumbing; its visible press — and the
   pre-existing death press and settled writhe — are blocked on ragdoll.md
   §11's finding: a SETTLED body's motors are ~inert (9 mm at 4× gain) while
   a TUMBLING body's provably reach their targets.
5. ✔ Protect-the-head existed; now proven and pinned. ✔ Brace-before-impact
   landed on `ctx.nearby` (ADR 0008): arms up 4.69 m before an 8 m/s
   vehicle arrives; traffic-speed and crate-mass correctly ignored.

All of Part 2 is sim-domain (`packages/body`) work under the determinism
rules (D1–D7: `ctx.rng`, `dSin`/`dCos`, no wall clock), lands a CONTENT
re-stamp each time, and every behavior wants its probe-harness measurement
before it wants an adjective.
