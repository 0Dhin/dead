> **Inherited record — schizo ADR 0027.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0027`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0027 — The ragdoll IS the doll: the crash-double swap retired

**Status:** accepted 2026-08-07 · supersedes the RAGDOLL/DEAD rows of
ADR 0026's regime table · design context in [`docs/ragdoll.md`](../../ragdoll.md)

## The problem

ADR 0026 kept the inherited crash flow: a hard impact swapped the pawn for a
separate `ragdoll` entity (hub-orchestrated: spawn-with-velocity → ghost the
pawn → possess the `meat` seat → get-up → unseat → despawn). That was the
right risk call for R1 — proven plumbing, behaviors first — but it is not
AAA, and the owner called it: **when you crash, your character disappears
and a different body appears.** The double was a bare prim rig: no VRM
avatar, no worn gear, spawned in a rest pose (a silhouette pop), and the
whole flow rode four hub ops with RTT gaps the flinch had to paper over.

## The decision

The standing doll (R2) — nine real bodies already invisibly tracking every
pawn — **becomes** the crash ragdoll. `DollState.mode = 1` flips the roles:

- the pelvis unlocks (`BodyCap.setLockedMotion`, the new runtime primitive),
  all nine parts collide with the world, and the **capsule ghosts** and
  smoothly follows the pelvis — it stays the camera focus and the stream
  anchor, so nothing upstream notices;
- the R1 behavior stack (`ragdollBehavior`) drives the SAME skeleton it was
  written for — catch-fall, tumble, settle, staged get-up, the corpse
  drain — unchanged but for a ground-relative get-up hoist (the R1 cut
  targeted absolute world height and could only stand up at y≈0);
- a new whole-body `AnimState.RAGDOLL` tells every replica's rig to blend
  every tracked bone — **pelvis included**, its rotation is the tumble — to
  the doll at full weight: your actual character crumples, VRM, outfit and
  all;
- the get-up re-solidifies the capsule where the body stands and relocks
  the root; the muscles pull the doll from its crouch into the stance, so
  the handback is a motion, not a cut. Death is the same mode with a corpse
  timer that respawns inline.

## What this buys

1. **Identity continuity** — one body from stride to crumple to stand.
2. **Momentum continuity for free-ish** — the doll already moves at capsule
   speed through the pin; `dollCrash` adds only the capsule−pelvis delta so
   the killing jolt itself reaches the parts (the pin lags one tick).
3. **Zero netcode.** The swap was 4 ops + RTT windows + despawnOnExit
   cleanup; mode-1 is local physics + script state. Deterministic, so it
   works for **parked NPC pawns identically** — a truck can flatten a plaza
   pawn with no possession, no hub, no guard (the old possessed-only guards
   existed purely because reqRagdoll was an op that carried no target id).
4. **~90 fewer lines of kit + world content** (ragdollEntity, its folder,
   the swap bookkeeping), and `ragdollDef` defaults to null everywhere —
   the legacy flow stays in the engine, dormant, for M1 to strip.

## Costs and edges, accepted

- The doll has no forearms/hands/feet; during full blend those bones follow
  their blended parents' FK — same fidelity the crash double had.
- Worn gear stays hidden with the hidden owner in first person while the
  body shows (the old double showed no gear at all; strict parity or better).
- Parked pawns needed **script gravity in the neutral path** — the capsule
  is gravity-less by design and the walk integrator is possessed-only, so
  the first shoved-airborne parked pawn sailed upward forever. Found live.
- A parked pawn's anim lane must be **written from the neutral branch** or
  its last state sticks forever (found live: a recovered NPC kept rendering
  the doll; parked staggers never showed their flag).

## What was rejected

- **Improving the swap** (pose-seeded spawn, gear copy, VRM rebind) — every
  improvement re-implements continuity the doll already has by existing.
- **Deleting the hub flow now** — reqRagdoll/ragdollOps are inherited
  netcode surface; they die with M1's strip, not as a side effect here.
