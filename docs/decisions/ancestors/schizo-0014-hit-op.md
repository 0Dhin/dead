> **Inherited record — schizo ADR 0014.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0014`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0014 — Hits are a sequenced op the TARGET applies

**Status:** accepted (2026-07-20) — combat ledger HIT-1

## The problem

The deagle's hitscan runs on the shooter's replica (`onUse` — the holder's
script), but the thing it hits is usually somebody else's: a pawn possessed
by another client, a hub-driven wisp, a commanded dog. The shooter holds
NONE of those, so anything it does to them locally — an impulse, a state
write — exists only on its own replica and is corrected away by the real
authority's stream. Damage that matters needs to happen where the target's
script runs, and every replica must agree it happened at all.

## The decision

A landed hit is a **structural op** (`hit`), requested by the shooter
(`ctx.requestHit` → `reqHit` → hub → `scheduleAndBroadcast`), applied at one
tick boundary on every replica, and **dispatched to the target's `onHit`
exactly where its script runs** — the same predicate as `onTick`: the
authority holder, or every replica identically when neutral. The op carries
the shooter's raycast facts (`part`/`point`/`dir`) baked in — the det-ok
pattern (computed once, replicated, never re-derived) — plus world
vocabulary the engine transports untouched: `amount`, `impulse`, `kind`,
`source`.

`onHit` is the OPT-IN: defining it makes `BodyCap.hittable()` true, and
shooters branch on that — hittable targets get the sequenced op (and apply
their own knockback from `hit.impulse`); plain dynamic props keep the
direct `applyImpulseAt` path, where physics-and-stream is already the whole
correct story (ADR 0016's punchy-realistic knocks never needed sequencing).
The engine applies no physics and knows no damage policy: what a hit
*means* — hp math, flinch, death — is entirely the entity's script
(pawn: `@schizo/body`'s `pawnTakeHit`; dog/wisp: their `entity.ts`).

## Why not the alternatives

- **Shooter-side `applyImpulseAt` + contact takes** (status quo): takes
  authority over loose props, but possessed/hub-driven entities can't be
  taken, and "damage" as a local physics fact forks — replicas that missed
  the divergence window disagree the hit ever happened.
- **Victim-side detection** (the target notices an impulse/contact and
  reacts): the victim's replica never ran the shooter's raycast — it can't
  know the shot's direction, weapon, or even that a graze happened; contact
  events from a hitscan don't exist at all.
- **A damage stream/lane**: continuous replication for a discrete event —
  ops ARE the discrete-event lane (same reasoning as `gear`/`detach`).

## Consequences

- Reaction latency is the op round-trip (~100–200 ms): the shooter's own
  feedback (tracer, impact FX) must derive from its local ray, never wait
  for the reaction. HIT-2's flinch replicates back via the anim lanes.
- Hub validation is thin (target exists + defines `onHit`): the hub can't
  verify the raycast without running one, and a hostile client can already
  grief physics harder through legitimate channels. Revisit if worlds turn
  competitive.
- Protocol v3 (`reqHit` + the `hit` op) — the combat arc's one batched
  bump; the hello door gates mixed fleets as usual.
- Every damageable entity is one `onHit` away from working with every
  weapon — no per-weapon/per-target netcode, preserving the six-lane
  contract (ADR 0013): hits are an interaction ON a lane, not a new lane.
