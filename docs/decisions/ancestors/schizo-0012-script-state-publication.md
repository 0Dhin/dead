> **Inherited record — schizo ADR 0012.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0012`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0012 — Script state publishes at three boundaries

**Status:** accepted (2026-07-20) — netcode ledger NCP-4

Script `state` never rides the 20 Hz stream (it isn't derivable render
data — it's the holder's authoritative working memory), and the hub never
runs a held/possessed entity's script. Left alone, that means the hub's
and every non-holder's copy of a held entity's `state`/`rngState` freezes
at the claim tick — and three real failures follow: a RELEASED entity
resumes its neutral script everywhere on divergent state (fork); a
holder's RESYNC wipes its own progress (your equipped weapon drops after
a tab-hide recovery); and late-join welcomes, autosaves, and leaver
handoffs all serve claim-tick fossils.

## Decision — three publication boundaries, no new stream

1. **Release (the `rest` op)** carries the holder's `state` + `rngState`.
   Applied at an op boundary → every replica resumes the now-neutral
   script from ONE truth. This is the correctness-critical boundary: it
   is what lets the chaos soak's invariant 3 (script-state convergence)
   hold, hard.
2. **Holder→hub `entState`** (reliable lane, per held entity, checked
   every 60 ticks, sent only when the state JSON changed — the stringify
   cache IS the throttle). Hub-replica only, never broadcast: it exists
   so the hub's snapshots (welcomes, resyncs, autosaves) and its
   leaver-handoff rests carry live state, not fossils.
3. **Resync carve-out** (`importState(…, { preserveLocalHeldState })`):
   the resyncing client keeps its OWN `state`/`rngState` for entities it
   possesses or holds CONFIRMED — never `optimisticMine` (the snapshot
   may show that entity neutral; resurrecting a local copy onto it would
   fork every replica's script input), and only where the snapshot agrees
   on the holder. Physics still snaps to the hub's truth.

## The aliasing rule (found the hard way)

`ctx.state` captures `ent.state` BY REFERENCE at build time. Any
remote-sourced state install that ASSIGNS a fresh object orphans the
script's view — it keeps mutating a ghost while hashes and snapshots read
the new object. All installs go through `SimWorld.setEntityState`, which
mutates in place. (Caught by the dog leaver-handoff test; the soak's
state comparison could not see it — it compared the new objects, which
agreed, while the scripts were silently detached.)

## Detector upgrade

With boundary 1 in place, `hashNeutral` now digests `state` JSON +
`rngState` for eligible (neutral, sleeping) entities: a state fork is
caught at the next 2 s hash interval instead of whenever its physics
happens to diverge. Ordered AFTER the boundaries land — before them it
would false-fire on every released scripted entity.

## Declined

- Streaming script state on the binary lane — drop-tolerant/latest-wins
  can't order against ops; state changes are rare and boundary-shaped.
- Broadcasting entState to all replicas — non-holders derive looks from
  the anim-intent lanes (invariant 2); giving them script state would
  invite sim reads of another replica's working memory.
