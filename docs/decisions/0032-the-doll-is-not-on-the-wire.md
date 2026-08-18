# 0032 — The doll is not on the wire

**Status:** proposed, 2026-08-17 — **built and measured behind
`SimConfig.trimPose` (default off), not yet watched.** Branch `multiplayer`;
executes the item ADR 0009 deferred as "sleeping-part masking".

## Context

A pawn streams 14 parts as exact f32: `14 B` entity header + `14 × 52 B` =
**742 B per snapshot**. Measured on the shipped world
(`site/test/contact-lane-bench.test.ts`), the state lane is *entirely* pawns
— the world at rest streams nothing — and the cost is dead linear at
**14.6 KiB/s per pawn**:

| players | KiB/s → one client | hub egress | hub ms/tick |
|---|---|---|---|
| 1 | 14.7 | 14.7 | 0.22 |
| 6, 20 Hz | 87.1 | 522.8 | 1.10 |
| 6, contact lane (ADR 0031) | **232.4** | **1394.4** | 1.23 |

232 KiB/s is ~1.9 Mbit/s of player bodies per client, and the transport is a
TCP WebSocket: past a link's capacity the failure is not lost detail, it is
head-of-line blocking — inputs, ops and snapshots all arrive late together.
The latency suite cannot see it (`site/test/net-latency.test.ts` models delay,
not throughput), which is how it shipped.

**The hub is not the constraint.** 1.23 ms/tick at six players is 7.4 % of the
60 Hz budget. This is a wire problem, and only a wire problem.

**Of the 742 B, 676 (91 %) is thirteen limb poses that the common case does
not read.** A standing pawn's doll parts are built `ghosted: true` —
`collidesWith: 0`, so no contacts and ray-invisible
(`body/src/muscle.ts` `DOLL_GROUP`, `body/src/pawn.ts` `dollParts`). Shots
raycast the capsule and derive the limb zone from landmark constants
(`muscle.ts` `TORSO_HALF_W`/`ELBOW_Y`/`KNEE_Y`, `damage.ts`). Pawns do not
even collide with each other — `PAWN_FILTER` excludes `PAWN_GROUP`, and
separation is the deterministic `crowdSep` force on ROOT bodies
(`pawn.ts`). Gear is pinned from `parts[0]` on every replica
(`world.ts` `applyDerivedPlacements`). And at full tone the drawn body is
100 % procedural rig: the blend against the streamed pose is not weighted
zero, **it never runs** (`render/rig.ts`, the `TONE_EPS` skip).

So the gameplay-true doll of schizo ADR 0026 is real — it is real **on the
hub, where the muscles run**. What crosses the wire is, most of the time,
read by nothing.

ADR 0009 measured this exact number and named the gap:

> Match mode is *hub-side* better only: snapshots still carry all 14 parts
> of every awake entity (~740 B/zombie at exact-f32, protocol v7) […]
> Interest management / sleeping-part masking is the netcode's own ADR when
> multiplayer hordes matter.

Interest management landed as ADR 0028. The masking did not.

## Decision

**Trim the doll from the state lane while it cannot be read, and stream it
exactly the moment it can.**

The hub sends a pawn's parts as today when ANY of:

- `animState === RAGDOLL` — a corpse must be the same solid object on every
  replica (`def.ts` `streamPuppet`; walking over a body has to feel the
  same everywhere), or
- the tone word is not all-1 — a flinch, stagger, clutch or brace is
  mid-blend, and the streamed pose is what is drawn, or
- any doll part is awake and collidable (the stagger regime solidifies the
  upper body, `doll.ts` `DOLL_STAGGER_FILTER`), or
- the entity is a severed-limb debris body (ADR 0015 — an object, not a
  pose).

Otherwise the pawn streams **one part, the capsule**, and rides the existing
quantized single-part encoding: `14 B` + `1 B` tag + `11–17 B` ≈ **32 B**.

Nothing new is invented. The codec branch, the encoding byte, the domain
guards and the settled-tail trim all exist for ADR 0028's one-part creature
case; this points them at the pawn. The transition is the same shape
hibernation already ships (ADR 0009): parts parked, tone all-1, the rig
owns the drawn pose.

**The predictor's own pawn is unaffected.** The hub already excludes each
client's own pawn from quantization (`net/state.ts`) because a quantized
reconcile target is a permanent centimetre rubber-band; that exclusion
stands, and a client's own pawn keeps streaming exact.

## Cost

Measured, A/B in one process (`NET_BENCH_TRIM=1`), shipped world:

| | now | trimmed | cut |
|---|---|---|---|
| 2 players, 20 Hz | 29.2 KiB/s | 2.8 | 90.4 % |
| 2 players, contact lane | 58.5 KiB/s | 5.8 | 90.1 % |
| 6 players, 20 Hz | 87.1 KiB/s | 8.0 | 90.8 % |
| **6 players, contact lane** | **232.4 KiB/s** | **21.5** | **90.7 %** |
| hub egress at 6 + lane | 1394.4 KiB/s | 128.8 | 90.8 % |
| hub ms/tick at 6 + lane | 1.22 | 1.04 | — |

1.9 Mbit/s per client becomes 0.18. The hub also got slightly *cheaper*
(fewer wasm reads per collect), which was not a goal.

For scale: a tapestry character — capsule-only, limbs fully derived — cost
**62 B**, because tapestry never quantized. This lands at roughly half that
while keeping the active ragdoll tapestry did not have.

It also dissolves ADR 0031's open question. 60 Hz on a 32 B pawn is cheaper
than 20 Hz on a 742 B one, so the contact lane stops being a bandwidth
decision and becomes purely a feel decision — which is the only thing it was
ever supposed to be.

## Found while building it

**The puppet abandoned the parts the trim stopped sending, and that is the
bug a live "the gun arm bounces around" report turned out to be.**
`deriveRemoteState` is the SOLE writer for a `streamPuppet` entity's parts,
and it placed them by index against the raw sample: `if (!p || !c) continue`.
A short list therefore left parts 1..13 *unwritten* — and a replica's doll is
ghosted and joined to nothing (the pelvis is leashed by `driveDoll`, which
runs only on the holder), so **they free-fell**. Measured: the arm 16 m below
the capsule, 23.5 m of separation in five seconds. The chest then blends
toward that fallen torso, the arm rides the chest, and ADR 0014 glues the
drawn gun to the resulting hand — a wielded pistol swinging on a remote
player, intermittently, tied to nothing the player did.

The first fix carried the tail forward in WORLD space, which measured
*better* (no fall) and was still wrong: the pawn walks out from under a
doll pinned where it last streamed, 20 m of separation in the same window.
The tail has to be carried **rigidly on the root's delta** — the same
transform `Predictor.reconcileHeld` uses to move a vehicle without re-seating
its joints. After that, 6 cm of drift against 3.8 cm untrimmed.

**And the gate chattered.** Tone is quantized to 4 bits and the anticipation
brace CAPS the arm lanes at `1 − 0.55·braceT` off a boolean threat test
easing in at 0.35/tick, so a pawn near anything marginal crosses 15↔14 on one
lane — and an all-lanes-equal gate flips with it, tick by tick, each flip
costing two segments of abandoned parts. `POSE_TRIM_HOLD` (12 ticks) now
requires the conditions to hold continuously before trimming; release stays
instant. Cheap in one direction, safe in the other, same asymmetry as
`STREAM_STILL_HOLD`.

**Both were invisible to the bandwidth measurement**, which got *better* while
the game got worse — the same failure shape as the predictor bug below, and
the reason the proof list ends with a human watching it.


**The predictor treated a trimmed packet as a shape mismatch and stopped
reconciling.** `Predictor.reconcile` opened with
`predicted.length !== e.parts.length` → return. A client's own pawn is
trimmed like any other, so every own-pawn snapshot arrived 1-part against a
14-part history and returned before correcting anything. The pawn silently
stopped being reconciled **while the corrections counter read a healthy
zero** — the most expensive kind of green, and invisible to every bandwidth
measurement. Fixed by accepting a SHORTER list (the positional contract
already means "unchanged") and rejecting only a longer one; only part 0 is
read regardless. Pinned by `site/test/pose-trim.test.ts`.

The lesson generalises past this ADR: the settled-tail trim has always been
able to shorten a list, so any consumer comparing lengths for equality was
already living on the fact that a pawn's doll never settles.

## Accepted costs

- **The flinch window is a visible edge.** Entering and leaving the trim
  changes what a replica draws from rig-derived to hub-truth within one
  snapshot. Hibernation has the same edge and hides it because tone is
  already all-1 on both sides; here the trigger IS tone, so the first
  toned tick must stream. Sequencing this wrong shows a one-frame pose pop
  on every hit taken by anyone you can see. This is the risk of the change
  and the thing to watch for on real hardware.
- **`world.hash()` digests every body.** A trimmed replica's doll bodies
  hold their last streamed pose rather than hub truth, so replica and hub
  hashes diverge for a trimmed pawn by construction. `parity.test.ts` runs
  with snapshots disabled and is unaffected, but the invariant's SCOPE must
  be restated in the test and in `docs/RULES.md` (D5) rather than left to
  be discovered.
- **Remote limbs stop being physically present between trims.** Nothing
  reads them today; a future feature that wants per-part hit refinement
  (`docs/ragdoll.md` lists it as unimplemented) would have to un-trim, and
  that is a real constraint on a real roadmap item.
- **A protocol bump.** The wire shape does not change, but what the hub
  chooses to send does, and mixed builds must fail at the door as always.

## Rejected

- **Adopt tapestry's model wholesale** (capsule-only standing character,
  ragdoll as a transient swap). It would save hub CPU that is measured at
  7.4 % of budget — a cost we do not have — and land at 62 B where this
  lands at 32. It also deletes the active ragdoll, which is the kit's
  headline and schizo ADR 0026's explicit choice over exactly this
  alternative ("cosmetic render-domain doll — half the cost, but can never
  touch the world").
- **Re-attempt v6 quantization on the multi-part doll.** The post-mortem in
  `net/state.ts` stands: re-seating a jointed motored assembly a few
  millimetres into constraint violation pumped error banks to 1e9 m. This
  ADR argues the opposite direction — not sending the limbs cheaper, but
  not sending them at all — and is compatible with PLAN §1's joint-safe
  quantization item if that is ever attempted.
- **Derive the doll physically on replicas** (run the muscles from intent).
  Needs gait phase, eased crouch and the stagger vector on the wire, gives
  every replica a different corpse, and collides head-on with ADR 0026.
  Deriving the *drawn* pose is already what happens; deriving the
  *simulated* one is a different and much larger claim.

## Proof

Done:

- `contact-lane-bench.test.ts` (`NET_BENCH_TRIM=1`) — the table above, each
  row A/B'd against its own baseline in one process.
- `site/test/pose-trim.test.ts` — four pins: off by default a walking pawn
  ships 14 parts; on, it ships 1; **every tick the hub believes RAGDOLL
  carries all 14**; and a 1-part own-pawn snapshot still reconciles.
  The RAGDOLL pin is correlated per-tick against the hub's own state rather
  than asserted over a window — the ticks before the hit is sequenced are a
  standing pawn and are correctly trimmed, and a window-wide bound hid that.
- All three greens with the flag off (356 tests), and with it on for the
  suites above.

Outstanding, and this is what keeps the status at *proposed*:

- **Watched on real hardware in a two-tab match**, specifically for the
  flinch edge — take a hit in front of somebody and have them say whether
  the moment reads. Tests cannot answer this one (C2), and no amount of
  green here substitutes for it.
- `POSE_TRIM=1 npm run dev:server` is the switch.
