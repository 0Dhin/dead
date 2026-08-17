# 0030 — Input timing adapts to the measured connection

**Status:** accepted · 2026-08-16 · protocol v9 · amends the "known wart"
paragraph the v7 era left in [netcode.md](../netcode.md)

## Context

The prediction contract (v7, "input-tick exactness") requires the input frame
for tick K to **arrive at the hub before the hub steps K**. The client bought
that by simulating `RUN_AHEAD_TICKS = 3` ahead of its hub-clock estimate — and
the estimate itself trails the hub by one-way latency, because clock
broadcasts arrive delayed and nothing compensated (the RTT-adaptive machinery
was deliberately deleted in v4 along with the distributed-authority model).

So the whole margin was ~4 ticks against a full round trip. Every online test
in the repo runs loopback, so this shipped, worked on localhost, worked in the
two-tab checks, and collapsed the first time real people played over the real
internet — the exact milestone PLAN §1 had open ("RTT, jitter and loss have
never been in the loop").

Measured with the real stack (hub + Predictor + JitterBuffer + ClockEstimator
in the session's exact order) through a constant-delay pipe, walking +
mouse-looking for 10 s:

| RTT (ms) | input frames late | corrections/10 s | pawn disagreement mean |
|---|---|---|---|
| 0 / 30 / 60 | 0 % | 0 | 0 |
| 90 | 100 % (avg 1.5t) | 59 | 2.5 cm |
| 120 | 100 % (avg 3.5t) | 147 | 4.5 cm |
| 200 | 100 % (avg 8.2t) | 198 — every snapshot | 8.9 cm |
| 60 ± 40 jitter | 98.5 % | 125 | 3.1 cm |

Past ~66 ms of RTT, tick-exact input silently degrades to latest-wins and the
predictor corrects the pawn on nearly every snapshot: continuous
rubber-banding while moving, aim stutter while turning, velocity snaps mid-
jump. Joins are unaffected (the op lane's margins are generous), which is why
it presented as "everyone can join, playing feels broken".

## Decision

**Close two feedback loops on the observed quantities. Model nothing.**

### The client's run-ahead adapts to the hub's measured arrival lead

The hub already sees the truth: every input frame carries its stamped tick,
so the hub measures per client the **minimum arrival lead** (frame tick −
next tick to step) over each report window and hands it back. The client's
`RunAhead` controller (`client/src/net/runahead.ts`) slews its run-ahead to
keep that minimum inside a small positive band [2, 7]:

- **Raise fast** (8 ticks/s): a late report means the player is
  rubber-banding *right now*.
- **Trim slow** (1 tick/s, half the excess per report): the only cost of
  excess is remote staleness — every tick of run-ahead ages what you see of
  everyone else.
- **Seed from the hello→welcome round trip**, so a fresh joiner starts at
  roughly the right lead instead of climbing from 3 while rubber-banding.
- **Floor = the v8 constant** (3): a LAN match runs the exact old timeline.
  **Cap = 20 ticks**: past ~280 ms the client lives with late inputs rather
  than asking the whole match to pay for it (see the margin cap below).

The value is used as `floor(est + ra)`, so a slewing `ra` appears as a brief
few-percent time dilation of the local sim — the ClockEstimator's own trick,
invisible where a snap would warp.

**Self-inflicted bursts are not network signal.** A join fast-forward, a
resync, a tab-back all deliver a clump of stamped frames whose earliest
members measure near-zero lead at the hub while being perfectly on time
(they queue). Acting on such a window latched a permanent +2 nobody needed —
the trim band never sees it again. The known jumps (welcome, resync) taint
their report window explicitly and a >4-ticks-in-one-frame catch covers the
rest; the client skips acting on a tainted window's pong. The threshold is
deliberately high: a 15–30 fps render honestly steps 2–4 ticks per frame,
and that clumping is a real arrival pattern the controller *should*
compensate.

### The hub's op stamp margin adapts to reported op slack

Ops broadcast **one** exec tick for every replica (determinism), so the stamp
margin must clear the client running furthest ahead — which now scales with
RTT. Each ping reports the client's minimum observed op-arrival slack
(execTick − local tick at arrival); a squeezed report (< 3) widens the margin
immediately, and it decays 0.5 ticks/s toward the floor while every fresh
report is comfortable (> 8). Quiet lanes (no recent report) hold; an empty
room resets to the floor.

**The two caps are a pair.** A client at the run-ahead cap needs a margin of
roughly RTT + 2·jitter + the lead band — measured ~21 ticks at 200 ms ± 40.
The first cut capped the margin at 18 and saturated: every op permanently 1–5
ticks late for that client, the worst of both worlds. The cap is 24
(`OP_STAMP_MARGIN_MAX`), sized to cover `RUN_AHEAD_MAX_TICKS` plus delivery
jitter; past it the v4 late-op path is the design (apply next tick, streams
heal), and the decay returns everyone to the 100 ms floor whenever nobody
needs more.

**The stated cost:** while a distant client is in the match, every op — a
spawn, a possession, a hit — lands up to 400 ms after its request instead of
100 ms, for everyone. That is the price of one shared exec tick, paid only
while someone needs it, bounded by the cap, and refunded by the decay when
they leave.

### The wire grows a pong, and RTT is finally measured

`ping` now carries `sent` (echoed verbatim in the new `pong` — the client
measures its own RTT; the hub never interprets another machine's clock) and
`opSlack`. The pong carries the window's `lead`. Ping cadence moves 2 s → 1 s
(the feedback cadence; still a rounding error of bandwidth). The HUD's dev
panel shows `ping Nms · ahead Nt` — before this, a player could not even
correlate "feels broken" with their connection.

Protocol bumps 8 → 9. Same protocol, adapted margins, unchanged sim: the
CONTENT stamp does not move, `ENGINE_VERSION` does not move; the door's
version check keeps mixed builds out as always.

## Alternatives rejected

- **A bigger fixed run-ahead.** Makes every LAN player pay a distant
  player's staleness, and no constant survives both a 20 ms and a 250 ms
  route. The measurement exists; use it.
- **An RTT model (½·RTT + k).** Measures the wrong thing: asymmetric routes,
  jitter, and the clock estimate's own lag all fold into arrival lead
  anyway. Regulating the observed lead absorbs all of them with no
  assumptions to violate.
- **Per-client op exec ticks.** Breaks the determinism spine — neutral
  scripts must apply the same op at the same tick everywhere.
- **Hub-side input rewind/replay (lag compensation).** Would let inputs
  apply retroactively with no run-ahead at all — and is a rewrite of the
  hub's stepping model, not an amendment. Out of scope while the adaptive
  margin answers the actual complaint.

## Enforced by

`site/test/net-latency.test.ts` — the graduated harness: the real stack over
a lag pipe at RTT 0 (byte-for-byte the v8 timeline, run-ahead pinned at the
floor), 120 ms (zero corrections, zero late frames, zero late ops), 200 ± 40
jitter (corrections rare and bounded; pre-fix ~198/10 s), and a mixed
LAN + 200 ms lobby (neither client degrades the other; the shared margin
never makes the LAN client late). `packages/client/test/runahead.test.ts`
pins the controller as a pure regulator: seeding, fast-raise, slow-trim,
band-hold, both bounds.

## Not verified here

Real geography — this is still a simulated pipe. The PLAN §1 item stands:
two people in two cities is the test, and the new ping readout is how they
report it.
