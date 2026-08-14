# 0002 — The authoritative server, and what survived of authority

**Status:** accepted, 2026-08-07 (executes schizo PLAN.md v4, parts 1–2)

## Context

The inherited netcode was distributed authority (Fiedler): every client
simulates, per-entity authority migrates, hash cross-checks detect desync,
heal ops repair it. Built for a persistent metaverse; the games this kit
targets are matches and solo. It was also the hardest code in the repo
(~2,400 lines of machinery + conformance tests), and schizo had already
built the escape route: the Authority seam, `net:'solo'` shipping zero
netcode, and the replay canary.

## Decision

**The hub owns the world** (protocol v4). One engine override carries the
model: `SimConfig.authoritative` makes `effectiveHolder` answer "me" for
every entity hub-side — all scripts run there (pawns step with their
client's freshest input frame), and `collectOwnedStates` becomes the
whole-awake-world snapshot. Clients send one input frame per tick, predict
with their own sim, and reconcile via a pose-history predictor
(threshold-gated delta correction, error-banked). Deleted outright: the
hash/diff/heal machinery, the RTT-adaptive global op margin, the
client→client state relay, `entState` (the hub's scripts are never stale).

**What SURVIVED of authority — deliberately.** Claims and rests remain as
*interaction ownership*: a client claims what it physically interacts
with, which only (a) makes its own replica drop hub snapshots for those
entities — prediction owns the feel of a carried crate — and (b) unlocks
the validated rest lane, the ONE place a client writes world state
(bounded: what it holds, at rest). This is also exactly the lane solo uses
through `LocalAuthority.wireFlows`, which keeps solo == match behavior.

**LocalAuthority was NOT rebased onto the hub core.** Evaluated and
declined: the shared line is the pure flow builders
(`engine/src/entity/flows.ts`) + the same `onLocal*` mirrors, and the
golden suites pin solo behavior byte-identical. A loopback-hub rebase
risked the goldens for symmetry's own sake. Revisit if the mirrors ever
drift (that drift is a bug in the seam, not a style choice).

**`packages/server` is runtime-agnostic** — injected transport, clock,
persistence — so the same `createHub` runs under the Node ws entry, in
vitest via a loopback Mirror, and in a Durable Object (docs/platform.md).

## Proof

`server/test/parity.test.ts`: in zero-latency lockstep, client and server
worlds stay `world.hash()`-identical over 480 ticks with snapshots
disabled — prediction is exact when nothing surprises it, by determinism
rather than by tolerance. Plus door/input/snapshot/join suites, the wisp
hub-driven e2e, and a live two-tab match.

## Accepted costs

- Latest-wins input means an input edge lands a few ticks later hub-side
  than in the prediction — transient deltas at input changes, absorbed by
  the error bank. Exact input-tick buffering (client-ahead clock) is
  future work.
- A held entity's trajectory can differ between holder and hub until rest
  converges them. Bounded by the claim/rest lanes; other clients always
  see hub truth.
