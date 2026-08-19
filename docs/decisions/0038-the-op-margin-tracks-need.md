# 0038 — The op margin tracks need, not fear

**Status:** accepted · 2026-08-19 · protocol v10 · amends ADR 0030's margin
loop; the hit lane's own escape from this margin is
[ADR 0037](0037-a-shot-is-resolved-once.md)

## Context

ADR 0030 made the op stamp margin adaptive: widen immediately when any
client reports op-arrival slack under 3 ticks, decay 0.5 t/s while every
fresh report exceeds 8. Measured against real lobbies, that controller is a
ratchet:

| lobby (25 s of play, all ops) | min | median | max |
|---|---|---|---|
| 3 × 20 ms RTT ± 5 | 13 t · 217 ms | 14 t · 233 ms | 15 t · 250 ms |
| 40 / 120 / 200 ms + 2 % loss | **24 t · 400 ms** | **24 t · 400 ms** | **24 t · 400 ms** |

Two defects, one shape. The decay's equilibrium is `HI + run-ahead + worst
delivery` ≈ 13 ticks even on a LAN — the comfort bar (8) plus everything the
slack measurement subtracts — so the 6-tick floor was unreachable in any
real lobby. And the decay ran only while EVERY fresh report beat the bar: a
conjunction one high-RTT client falsifies forever (running far ahead is its
correct v9 behavior, so its slack is structurally small), which parked the
mixed lobby at the cap for its whole life. Every pickup, seat entry, death
and PvP hit in that match paid 400 ms — for all three players, including the
two on good links.

## Decision

Each fresh slack report implies the margin its client actually NEEDS:
`opMargin − slack + target headroom` (target 4 — above the fast-attack line
at 3, well under the old comfort bar). Once a second the margin DECAYS
toward the largest fresh need, at most 2 t/s. Raising stays the fast
attack's job alone — it fires exactly once per report, at ingestion. (The
first draft let the tracking loop raise toward need too; that re-applied
every squeezed report on each pass of its 5 s freshness window and tripled
the attack — a single −5 report widened 6→23 instead of 6→14. Down-only is
load-bearing.)

A quiet lane still proves nothing and holds; an empty room still resets to
the floor. Floor (6) and cap (24) are unchanged — the cap is still paired
with `RUN_AHEAD_MAX_TICKS` and the late-op path is still the design past it.

Equilibrium, derived and then measured: the margin settles where slack ≈
target, i.e. `target + run-ahead + delivery` — ~8 ticks (133 ms) on a LAN
lobby against the ratchet's 13–15, and a mixed lobby tracks its worst
client's true need (~21) instead of pinning at 24, then recovers within
seconds of that client leaving instead of never.

**Deliberately NOT done: excluding the outlier.** One distant client still
raises the whole lobby's margin, because ops carry ONE exec tick and the
alternative — sizing the margin to the median client and letting the worst
link eat late ops on every structural change — trades that player's
correctness for everyone's latency. That is a fairness policy, not a
controller fix; if it is ever wanted it is its own ADR, and ADR 0037 has
already taken the hottest op off this margin entirely.

Diagnostic freight: the pong now carries the live margin (`pong.margin`,
v10), the session exposes it (`opMarginTicks()`), and the dev panel shows
it — a "pickups feel late" report can now tell a wide margin from a slow
link.

## Enforced by

`packages/server/test/margin.test.ts` — through op stamps on the wire, not a
peek at the variable: floor at rest, +8 on a single −5 report (once, not
tripled), decay to ≤ 9 within six comfortable seconds where the ratchet held
≥ 11. `site/test/net-latency.test.ts` continues to pin that ops stay
tick-exact across 0–200 ms RTT.
