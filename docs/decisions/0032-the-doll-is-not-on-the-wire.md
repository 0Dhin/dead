# 0032 — The doll is not on the wire

**Status:** proposed, 2026-08-17 (branch `multiplayer`; executes the item
ADR 0009 deferred as "sleeping-part masking")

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

| | now | trimmed |
|---|---|---|
| one pawn, one snapshot | 742 B | ~32 B |
| 6 players, 20 Hz | 87.1 KiB/s | ~3.8 KiB/s |
| 6 players, contact lane | 232.4 KiB/s | ~10 KiB/s |

For scale: a tapestry character — capsule-only, limbs fully derived — cost
**62 B**, because tapestry never quantized. This lands at roughly half that
while keeping the active ragdoll tapestry did not have.

It also dissolves ADR 0031's open question. 60 Hz on a 32 B pawn is cheaper
than 20 Hz on a 742 B one, so the contact lane stops being a bandwidth
decision and becomes purely a feel decision — which is the only thing it was
ever supposed to be.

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

## Proof (required before this moves to accepted)

- `contact-lane-bench.test.ts` shows the measured per-client KiB/s at 2/4/6
  players falling to the table above.
- A test pinning that a pawn streams 14 parts on the tick tone dips and on
  every RAGDOLL tick, and 1 part while standing at full tone.
- `net-latency.test.ts`'s existing suites stay green — corrections must not
  move, because the predictor's own pawn is untouched.
- **Watched on real hardware in a two-tab match**, specifically for the
  flinch edge. Tests cannot answer this one (C2).
