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
| **Sound** | ◐ | The single biggest win available. Both fire sounds are **synthesized placeholders** (deagle's own comment says replace with a recorded .50AE). AAA guns layer: mechanical *crack* + low *body* + a **distance tail** (indoor slap vs outdoor echo). **The LANE is ready for them now** (ADR 0068): one-shots pool 3 nodes so rapid fire keeps its tails, round-robin `alts` takes, and pitch `rateJitter` — recordings drop in as `src` + a couple of `alts`. Per-surface impact sounds shipped as synthesized thuds (tink/thock/clink — ADR 0067); real recordings can replace those too. **All content** — audio files + `ViewDef.audio` entries. |
| **Enemy reaction** | ✔ | The strongest layer, and now honestly addressed: the struck part is GEOMETRIC ([ADR 0069](decisions/0069-a-bullet-finds-the-part-it-hit.md) — the bullet segment vs the posed doll, so a raised forearm reacts as an arm and a headshot is the head's actual box), stacked hits SUPPRESS (deeper dips + a stumble shelf for sustained fire), and a downed body takes a localized jolt instead of a re-tumble. **And it is watched now** ([ADR 0073](decisions/0073-a-gun-earns-its-reaction.md)): the rifle sat on the dip clamp's floor, so the gun fired most was the one whose hits did not read — retuned, plus a directional FK snap a doll rig had been skipping entirely. |
| **Camera** | ✔ | The look-kick (recoil the player fights) is now **per-weapon** — pitch/yaw-jitter from `ViewDef.shot.kick` (ADR 0066), so the .50AE climbs three times what the carbine does — and the involuntary layer landed beside it: a per-shot **FOV punch** riding `CameraJuice`'s fast-in/slow-out spring (full-auto stacks to a sustained widen). Deliberately no per-shot positional shake yet: punch + kick carry the read; add shake only if the live look asks for it. |
| **Weapon animation** | ◐ | Muzzle rise + elbow absorb exist; the slide/bolt **cycle per shot** and the mag drops on a reload (ADR 0058, replicated — a teammate's slide moves); the off-hand magazine fetch shipped with the reload window. **A teammate's gun now kicks too**: the rig's recoil edge-detects the replicated `WieldSpec.fireAction` lane instead of holder-only script state (ADR 0066). Still missing: weapon inertia (the gun lagging look-turns), and first person has none of it. |
| **VFX** | ✔ | Flash + tracer + **muzzle light** (per-weapon via `ViewDef.shot`, ADR 0066) + **surface-keyed impacts** (metal sparks / wood chips / concrete grit / **glass shards** / dust, each with its own thud — ADR 0067), **bullet-hole decals** on still surfaces (pale crazing on glass), **ejected brass** with a floor bounce, and a **muzzle smoke wisp** that stacks into a haze under sustained fire. **Flesh answers in four layers now** ([ADR 0070](decisions/0070-a-flesh-hit-bleeds-onto-the-world.md)): entry spray, an exit cone continuing the bullet, a hanging mist, and SPLATS that land on their own flight time — the wall behind the target, the floor under it, a pool under the corpse — drying crimson→brown over 40 s. (The **flashlight** beam lives on the PAWN's head lamp — the gun's F latch re-tints its torch lens via view `lamps`.) |
| **UI** | ◐ | Both directions pulse now: taking hits (the wash + tick) AND dealing them — a **hitmarker** X on flesh hits, a heavier slower **kill confirm** off the kill watch, and the crosshair **blooms with the real deterministic spread** the gun republishes every tick (ADR 0066 — the pistols aim to a true zero cone, the rifle keeps 0.004 rad and its reticle visibly climbs under auto fire; the brackets sit snug at their base inset either way). The confirm's SOUND lane exists (`ShotSpec.confirm`, flat on the listener — the combat pistol's `SFXHit.mp3` finally wired); the deagle/rifle stay silent there until real recordings arrive. |
| **Handling** | ✔ | Aim-true first-shot accuracy + movement bloom + ADS zoom. **Weapon inertia**: third person via `MOUNT_LAG_*`; first person landed as the `VM_*` viewmodel sway (turn lag + bob, ADS calms it — ADR 0066 addendum). **Recoil pattern** landed on the CAMERA (`ShotSpec.kick.pattern`, rifle declares a 12-step path) — sim-side would make the crosshair lie (ADR 0019's magnetism refusal). Still open: viewmodel FOV/depth scale (the FP wall-clip fix). |
| **Cadence** | ✔ | Semi 16-tick deagle vs full-auto 6-tick rifle with climbing recoil — the identity split is right. |

**Deliberately skip: hitstop.** The classic kill "impact frame" pauses time —
our sim is deterministic lockstep and cannot pause per-client. The render-side
substitute is the kill-confirm chord (marker + sound + a camera nudge), which
gets most of the read without touching the tick.

### Suggested order (guns)

1. Real fire/impact **sounds** (content-only, biggest single lift). **← still the front of the queue**
2. ~~Muzzle light + slide cycling + shell casings~~ — DONE (ADR 0066 / 0058 / 0067).
3. ~~Hitmarker/kill confirm + honest crosshair bloom~~ — DONE (ADR 0066); the confirm's sound waits on 1.
4. ~~Decals + surface-kind impacts~~ — DONE (ADR 0067: the shot ray reports surface/normal/stillness; scenery tags itself by TONE).
5. ~~ADS zoom, weapon inertia, rifle recoil pattern~~ — DONE (the pattern is camera-side data, `ShotSpec.kick.pattern`; FP inertia is the `VM_*` sway). Open: viewmodel FOV/depth scale.
6. ~~Manual reload~~ — DONE, including the off-hand fetch (ADR 0058) and the
   remote reload pose (ADR 0031's `reloadFlag`); the recoil half of that gap
   closed with ADR 0066's `fireAction`.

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
   bit-true reference, shotgun-class slams). "Rifles pepper" was the BUG, not
   the design — at impulse 4 the rifle sat on the clamp floor and flinched
   like no punch at all; ADR 0073 retuned it to 7.
4. ✔ Shot-while-down landed as the IMPULSE-led localized jolt (ADR 0069):
   §11's inert motors stop mattering when the read is the slack limb thrown
   by the round itself — `DOWN_KICK` measured to a visible ~1.4 m/s, the
   whole-corpse shove gated to shove-class impulses only.
5. ✔ Protect-the-head existed; now proven and pinned. ✔ Brace-before-impact
   landed on `ctx.nearby` (ADR 0008): arms up 4.69 m before an 8 m/s
   vehicle arrives; traffic-speed and crate-mass correctly ignored.

All of Part 2 is sim-domain (`packages/body`) work under the determinism
rules (D1–D7: `ctx.rng`, `dSin`/`dCos`, no wall clock), lands a CONTENT
re-stamp each time, and every behavior wants its probe-harness measurement
before it wants an adjective.
