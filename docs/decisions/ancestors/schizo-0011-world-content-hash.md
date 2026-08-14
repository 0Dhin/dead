> **Inherited record — schizo ADR 0011.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0011`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0011 — The world content hash gates the door (and the save)

**Status:** accepted (2026-07-20) — netcode ledger NCP-2

`schizo gen` digests the SOURCE of the sim domain — the exact file
closure `schizo check` guards (`simDomainFiles` in `cli/src/check.ts`,
one definition shared by both consumers) plus the installed
`@schizo/body` version — and emits it as `worldHash` in both manifests.
The hub carries it via `HubConfig.worldHash`; clients send it in `hello`;
a mismatch is refused at the door. Saves carry it as `SaveFile.behavior`;
a mismatch refuses the load with its own message.

## Problem

The hello handshake gated protocol and engine versions, and saves gated
the structural `contentStamp` (parts/joints/seats) — but nothing gated
WORLD BEHAVIOR. Entity scripts live in world code; a hub and a client
running different builds of the same world parse every message fine and
then genuinely desync within seconds (observed live 2026-07-20: vite HMR
updated a connected client's sim mid-session while the hub kept the old
script → `DESYNC` in ~10 s; the structural stamp stayed identical through
the whole rewrite). Same hole for saves: shapes match, scripts changed,
every `ent.state` in the save was written by code that no longer exists.

## Decision

- **Hash SOURCE at GEN time, never emitted code at runtime.** The hub runs
  under tsx, the client under vite/esbuild — `fn.toString()` differs
  between them by construction, so runtime hashing can never agree. The
  gen-time source digest is identical on both sides because both import
  the same generated constant.
- **One sim-domain definition.** The hash walks `simDomainFiles` — the
  same closure the determinism checker scans — so "what the guard scans"
  and "what the door gates" cannot drift.
- **Soft where a side is missing.** The door and save gates only fire when
  BOTH sides carry a hash: old builds and custom embeddings that don't
  thread `worldHash` keep working (additive protocol field, no break
  beyond the batched v2 bump).
- **Dev flow restarts, sets saves aside loudly.** `schizo dev` watches
  the sim domain; when the hash flips it restarts the hub on the new code
  (cache-busted manifest import — ESM caches by URL) and renames the now
  behavior-stale save aside (`world.json.stale-<ts>`) before booting
  fresh. Nothing is silently deleted or overwritten; connected tabs
  full-reload off vite's own module invalidation (the changed constant),
  and any tab that somehow kept the old build is refused at the door with
  a message that says exactly what to do.

## Declined

- Hashing the structural stamp into this one — two errors, two causes;
  a shape change and a script change need different messages.
- Hashing view files — render code cannot desync the sim by definition
  (invariant 3); gating on it would force pointless resets.
