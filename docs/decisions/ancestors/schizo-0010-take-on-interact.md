> **Inherited record — schizo ADR 0010.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0010`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0010 — Interacting with a stateful entity takes authority (`takeOnInteract`)

**Status:** accepted (2026-07-20)

`EntityDef.takeOnInteract: boolean` (opt-in): when set, `ctx.interact` takes
authority over the target for the interacting client — under the same guard
as `maybeTake` (only a script this client holds may take) — before running
the target's `onInteract`. First user: the playground dog's E-cycled
ROAM/FOLLOW/SIT modes.

## Problem

`onInteract` runs on ONE replica — the client simulating the interacting
pawn's script (`sim/world.ts`, `ctx.interact`). A neutral entity, though,
is ticked by EVERY replica, kept identical by determinism alone; its script
`state` never rides the wire and is desync-hashed. Two consequences:

1. An `onInteract` that mutates the target's script state forks a neutral
   target — the presser sees the new behavior, everyone else keeps
   simulating the old one (the warehouse-door lesson: "powered toggles
   can't ride onInteract").
2. A follow/command behavior can't be neutral even in principle: it steers
   by another client's pawn, whose pose arrives through per-replica jitter
   buffers — every replica reads a DIFFERENT position at the same tick, so
   a run-everywhere script diverges unconditionally. Follow requires a
   single writer, and the natural writer is the presser's client, which
   sees its own pawn with zero lag.

## Decision

Reuse the authority model — the engine's one mechanism for "single writer,
everyone else receives": contact already takes (Fiedler rule 1), and
`useWielded` takes explicitly so a wielded item streams. `takeOnInteract`
is the same rule applied to E. Held, the presser alone runs the target's
script; poses + anim intent stream at 20 Hz; non-holders freeze their
(identical) copy of script state at the claim boundary. The hub already
grants claims to any taker unless the entity is possessed, so there is no
server or protocol change. The target's rig must derive its look from the
REPLICATED anim-intent lanes, never from script state — which is exactly
invariant 2 anyway.

A def wanting this must keep its body awake while commanded (write velocity
each tick) so it never rest-releases into a forked neutral resume; the dog
already patrols awake by design.

## Alternatives declined

- **A generic hub-sequenced "script op" channel** (world-defined ops):
  would fix the mode fork deterministically, but is a protocol + hub +
  engine surface an order of magnitude larger, and still cannot fix
  follow's jitter-buffered reads. Reconsider only if a world needs
  multi-writer coordination that holding can't express.
- **Unconditional take in `ctx.interact`**: silently makes E-ing any
  interactable (a parked truck) hold it. Opt-in def field keeps the
  existing seat/gear/door flows untouched.
- **Possession**: an unbreakable grip wired into seats/input — wrong
  semantics for "give a command and walk away".
- **Streaming a mode field / new op type**: protocol bump for something
  the holder model already carries.
- *(Related, from the same dog work:)* an aim-bracket bounds-override hook
  in the client was declined — the bracket misalignment was the dog's
  never-rotating body, fixed in the sim (`setRotation` toward motion), which
  also fixes its collider for hit-detection. `BRACKET_PAD` absorbs the
  small visual overhang.

## Consequences / accepted warts

- After a take, remotes see ~RTT of optimistic divergence smoothed by the
  error bank — identical to every physical take today.
- Script state is per-replica history once a target has ever been held: a
  LATER presser's `onInteract` cycles from its own frozen copy (per-user
  coherent; the dog documents this in its header). A leaver handoff can
  briefly resume a survivor's stale copy; the next touch/E re-claims and
  heals — the pre-existing leaver class, not new to this flag.
- `CustomRigCtx` gained typed `intent()` and `partMotion().rot` reads so
  custom drivers can derive mode/facing without casting the `ent`/`world`
  escape hatches.
