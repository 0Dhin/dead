# 0070 — A flesh hit bleeds onto the world

**Status:** accepted, 2026-08-28
**Where:** `BloodFX` + the splat atlas (`client/render/blood.ts`), the wiring
on both shot feeds, the probe wrapper and the DEAD-edge pool watch
(`client/createApp.ts`).
**Pinned by:** `packages/client/test/blood.test.ts` — ADR 0041 discard on all
three materials, flight-time splat scheduling, a refusing probe laying
nothing, pool growth and its lift over spatter, ring wrap, the headless
atlas. Note what is NOT pinned: the still-surfaces rule itself lives in
createApp's probe wrapper, where there is no world to test it against, and no
test can compile a shader — the drying, expiry and ballistics are node graphs
a GPU has to run. Goldens unmoved: render-only, no sim file touched, no
CONTENT restamp.

## The problem

The old combat ledger's LIGHT-blood call was twelve small dark sprites and a
wet thud — and the direction changed: this is a zombie game and the ask is
*lots* of blood that reads as *good* blood. What was missing was not a bigger
burst. A burst is over in 0.3 s; what sells gore is composition (a hit reads
in layers, not one puff) and **permanence** — the same Vlambeer lesson ADR
0067 spent on bullet holes, unpaid for the target the game is actually about
shooting. A fight against thirty zombies left a floor with no evidence.

## The decision

**One wound is four cheap effects; the stain is the point.**

1. **Layers.** Entry spray back toward the shooter; a bigger, faster **exit
   cone** continuing the bullet (the single strongest hit cue); a lingering
   red mist; and splats where the world caught what flew. All matte — flesh
   never crosses the bloom threshold (1.15); glowing blood is how gore reads
   cheap. The grade already protects red (`post.view.ts` selectiveSaturation
   names blood first).
2. **Everything airborne is ONE instanced draw.** A drop's position is a
   closed-form ballistic of (spawn, velocity, birth, clock), so the vertex
   shader computes it and the CPU's whole frame cost is a uniform write —
   `dust.view.ts`'s economy, against `fx.ts`'s 12 sprite draws per burst.
   Drops don't collide; the depth-soft fade melts them out exactly where
   their arc meets a surface, and the scheduled splat appears there instead.
3. **Splats are the holes recipe with two upgrades.** Same InstancedMesh ring
   buffer, laid once and frozen — but through an 8-variant blob-and-satellite
   ATLAS (seeded, DataTexture, headless — the puff.ts lessons kept), and with
   **drying**: age runs in-shader off a birth attribute, fresh crimson →
   dried brown (40 s for spatter, 90 s for the wetter pools), expiry included.
   After `lay()` no CPU touches a splat again; a pool is the one exception,
   and only for the seconds it spends spreading.
4. **Splats land on the flight's schedule.** At wound time, probes find where
   spatter will land — the wall behind the target (one probe past the
   capsule, plus in-plane satellites), the floor under it, late drips —
   and each splat is laid `distance/speed` or `fallTime(height)` later. Blood
   that lands where and *when* it flew is the difference from confetti.
5. **Still surfaces only, enforced at the seam.** The probe wrapper createApp
   hands over returns null for anything `hittable()` or dynamic — `blood.ts`
   never learns what a body is, and a decal can never hang in the air off a
   mover (ADR 0067's rule, inherited whole). It also refuses a distance-0 hit:
   a probe starting inside a static collider comes back with a zero normal,
   which would lay a face-up splat inside the wall on no delay.
6. **Every probe excludes the body the blood came out of**, and this is
   load-bearing rather than tidiness. Probes start on the target's own
   surface, and a ragdolling corpse's doll parts are made SOLID for three
   seconds after death (corpse tier 2) — so without the exclusion the pool
   probe hits the corpse's own pelvis and *no zombie ever pools*, while
   roughly half of centre-mass hits lose their wall spatter to the target's
   own capsule. The struck id is already in hand at both call sites
   (`shot.shotRef`, `hit.ref.entityId`) and rides `raycast`'s `opts.exclude`.
7. **Pools key off the replicated DEAD flag** (ADR 0040: replicas derive from
   flags, not script state), delayed 1.4 s so the pool goes under the pelvis
   *as it lies*, then grown ease-out over 7 s. Every client sees every corpse,
   so every client pools — zero wire data, and a join lays nothing under
   corpses that predate it.
8. **Ring buffers, not a splatmap.** The UE-style persistent render-target
   accumulation was considered for unbounded stains and declined for now:
   768 splats + 40 pools in two draw calls is far past what a fight lays
   before the oldest stain has dried and faded anyway. The revisit trigger is
   named: if sieges visibly recycle wet stains, the flat 512 m floor makes a
   top-down accumulation RT the natural next step.

Remote shots get all of it free — the same derived probe ray that feeds their
bursts and holes feeds `wound()`.

## Consequences

- Total new draw calls: 3 (drops, splats, pools), constant under any volume.
  The old flesh burst stays as the chunky core of the hit — the layers add.
- Caps: 512 airborne drops (~2.8× sustained-auto headroom), 768 splats,
  40 pools, 256 pending landings. The rings wrap oldest-first and never grow;
  the pending queue is the one exception — it drops its LEAST URGENT entry,
  because it is held in insertion order and evicting the front would throw
  away the spatter about to land and keep a two-second drip.
- `wound(point, dir, target, scale)` has the weight parameter a future
  `ShotSpec.bleed` seam would drive; today every gun bleeds at 1. It scales
  the spray counts and the splat sizes, deliberately not the mist or the
  number of probes — a heavier round bleeds harder, it does not bleed in more
  places.
- **The metres here are world metres, not body metres** — the exception to
  `render/CLAUDE.md`'s first rule, taken knowingly. `CAPSULE_CLEAR` and the
  probe reaches do not scale off `inst.body`, so on a much larger creature a
  probe can start inside geometry the exclusion does not cover. It degrades
  to a missing splat rather than a wrong one; scaling it wants the struck
  body's dims threaded into `wound()`, which is a seam for the day a
  giant-morph enemy exists.
- Blood ON the body (wound darkening via the tone lanes, drips off a ruined
  limb) is deliberately not here — different seam (`ViewDef`), own decision.
- **No quality tier and no load-shed hook.** The mist quads are the only real
  fill-rate cost and `quality.view.ts` is content while `BloodFX` is
  framework, so wiring a tier needs a seam neither has yet; the governor
  (`render/governor.ts`) is likewise unread here. Blood therefore costs the
  same on every preset. If the low tier ever needs relief, the cheap lever is
  `MIST_COUNT` and the drop caps, not the decals.
- **Unwatched on real hardware** — drop sizes, cone speeds, splat alphas and
  the drying curve are first-pass numbers; headless GPU can't judge them
  (same caveat as ADRs 0066/0067), and gore is 100% feel.
