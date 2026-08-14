> **Inherited record — schizo ADR 0013.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0013`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0013 — The hub-driven lane, and the six-lane entity contract

**Status:** accepted (2026-07-20) — netcode ledger NCP-7

## The contract

Every entity picks ONE of six netcode lanes. Adding an entity never
requires netcode changes; if a new entity can't be expressed in a lane,
that is a framework bug to fix generically — never a cue to hand-roll
streams.

| Lane | Mechanism | Example |
|---|---|---|
| Ambient deterministic | neutral `onTick` + `ctx.rng` — every replica ticks it identically | fans, doors, a wandering dog |
| Physics-interacted | contact takes + the state stream | crates, anything shoved |
| Commanded | `takeOnInteract` (ADR 0010) + anim-intent lanes | the dog's E-cycled modes |
| Possessed | possess/seat ops | pawns, vehicles |
| Worn/wielded | gear/wield ops + derived placement | hats, weapons |
| **Hub-driven** | **`EntityDef.hubDriven`** — the hub claims holder 0 at spawn, runs the script server-side, streams like any holder | the wisp; aggro monsters, patrols, shopkeepers |

## Hub-driven: why and how

An autonomous NPC that must READ PLAYERS without being interacted with
had no lane: a neutral script forks on jitter-buffered pawn reads (each
replica sees remote pawns at different positions), and nobody touches it
to take it. The hub is the natural holder: it already sequences ops and
arbitrates authority; `localClient: 0` already runs scripts for entities
whose `effectiveHolder === 0`; clients already accept any holder's
stream. The lane is therefore mostly WIRING, not machinery: a 30-tick
hub scan claims un-held `hubDriven` entities (`holder: 0` claim ops),
and the hub drops its own `encodeStatePacket(0, …)` onto the existing
relay bundle. Holder 0 never leaves, so leaver handoff is moot; saves
and welcomes are faithful for free (the hub IS the state source);
`entState` is unnecessary for it. Cost: the entity streams at 20 Hz
like any held entity, and its script spends hub CPU — the wisp's
docstring calls both out.

New generic ctx capability: `ctx.entityIds(def?)` — live entity ids in
spawn order, identical on every replica (neutral scripts may iterate
deterministically; hub-driven scripts use it to find pawns).

## Held-script spawns (ledger finding F2)

`ctx.spawn`/`ctx.despawn` push replica-local script ops — deterministic
and correct for NEUTRAL scripts, but a HELD script's spawn would exist
only on the holder's replica (a wielded turret's projectile invisible to
everyone else). Closed both ways:

- On the hub, held-script spawns route through the sequencer
  (`SimConfig.onHeldScriptSpawn/Despawn` → ordered ops everyone
  applies) — hub-driven spawners just work.
- On clients, they are REFUSED loudly (console.error, no-op): nothing
  everywhere beats something on one replica.
- The check reads op-confirmed holds (`authHolder`/`possessedBy`) —
  never the replica-local `optimisticMine`, which would make the
  decision itself fork. The few-tick optimistic window before a claim
  confirms is the documented accepted edge.

## Declined

- Client-held spawn routing via `reqSpawn`: the spawned id can't be
  script-deterministic, the round trip reorders against the script's
  own timeline, and no current entity needs it — refusal + the hub lane
  cover the archetypes. Revisit only with a concrete wielded-spawner
  design.
- A per-def "authority: client X" assignment: holder migration is what
  claims are for; static assignment re-invents them worse.
