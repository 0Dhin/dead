# 0008 — The proximity sense: `ctx.nearby` joins the sandbox

**Status:** accepted · 2026-08-10

## Context

Anticipation — a body bracing *before* a car reaches it — is the one
Euphoria-class behavior the combat-feel pass could not build
([ragdoll.md §11](../ragdoll.md)): the ctx sandbox exposed only `raycast`,
and knowing "a fast, heavy body is incoming" from rays alone means an 8-ray
fan per pawn per tick — the wrong price and the wrong shape (a fan has dead
angles exactly where a car's corner arrives).

The engine rule (`packages/engine/CLAUDE.md`) is that the ctx contract is
widened *deliberately*: every capability is API every entity can use
forever. So this is that deliberation, recorded.

## Decision

One new capability, deliberately narrow:

```ts
nearby(center: V3, radius: number): NearbyBody[]
// NearbyBody = { ref: ExternalBodyRef; body: BodyCap }
```

Every non-ghosted, non-sensor body whose collider intersects the sphere,
excluding the caller's own entity — **deduplicated per body and sorted by
body id**. The sort is the determinism clause: Rapier's intersection
callback order is an implementation detail, and two replicas iterating
threats in different orders would diverge the moment a script breaks ties
by "first seen".

What it deliberately does NOT do:

- **No filtering beyond ghost/sensor/self.** Mass gates, dynamic-only,
  closing-speed math — that is the *caller's* vocabulary (the brace wants
  vehicles; a future proximity mine wants everything). The capability stays
  one honest question: "what is physically here?"
- **No callback form, no streaming.** An array per call, smallest possible
  contract surface.
- **No entity names or defs** — refs and caps only, same as `raycast`
  (the engine never learns a def name).

## Consequences

- The query is broad-phase backed (one sphere test per call) — running it
  per pawn per tick is micro-cost, and callers that want less can call less.
- Determinism: results are a pure function of world state, ordered by body
  id; the determinism guard's rules apply to what scripts *do* with them.
- The first consumer is the anticipation brace (ragdoll.md §11). The known
  future ones — proximity mines, AI awareness, a magnet tool — all fit the
  same shape, which is what made this worth an API rather than a hack.
