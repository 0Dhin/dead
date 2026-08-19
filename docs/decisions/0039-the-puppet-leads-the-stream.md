# 0039 — The puppet leads the stream, briefly

**Status:** accepted · 2026-08-19 · built, measured headlessly, **not yet
watched on real hardware** — the C2 debt is stated below and the dial is one
line to turn off

## Context

"One player died to a zombie he couldn't even see." The streaming layer
checked out — interest management, correctives, the jitter buffer all
behaved at every separation and RTT tested — but the *age* of what a replica
draws did not: a stream puppet plays prev→curr as interpolation and holds at
the newest sample, never ahead of it, so a remote body is always behind
truth by transit + jitter playout + up to a send interval. Measured with the
real client stack over the lag pipe: 84 ms of information age at 0 ms RTT,
150 ms at 120 ms ± 20, 280 ms with 2 % loss.

Against creature tuning that age is lethal arithmetic: `ATTACK_RANGE` is
1.3 m, so the whole wind-up window is about a metre wide, and a lunge
crosses it at 1.9–7.2 m/s — 181 ms for a tinyzombie, faster than its own
position updates arrive. On the player's screen the body was a stride away;
on the hub it was inside reach; then the damage arrived. The player was not
wrong that he could not see it.

The obvious fix — extrapolate past the newest sample — was tried in this
codebase and reverted: the next packet snapped the overshoot back, a 0.25 m
yank on a sprinting foot whenever the application gap ran a tick long (the
hold-at-newest comment in `deriveRemoteState` records it, and the
close-quarters continuity suite pins it).

## Decision

`SimConfig.puppetLead` (default **0** — off): the replica biases its stream
puppets forward along their own measured slope by N ticks, as **one eased,
root-rigid offset** added at placement time. The session turns it on for a
match client (`PUPPET_LEAD_TICKS = 4`, 67 ms — about half the steady-state
age at zero wire cost); raw worlds, solo, and every existing test keep exact
playback.

Why this shape survives what raw extrapolation didn't:

- **Root-rigid** — one offset for the whole body, computed from the ROOT
  segment's slope. Limbs cannot sweep (the flail bug class); at full tone
  the drawn pose is the rig's anyway (ADR 0032's observation), so a walker's
  offset body reads as the same walker, nearer the truth.
- **Eased, never stepped** — the offset approaches its target at 0.25/tick
  and lives on the track across segments. A packet swap changes the target,
  not the position; a direction change walks the overshoot back as a curve.
  The overshoot bound is the cap itself: 4·DT·speed ≈ 0.48 m at a 7.2 m/s
  lunge, centimetres at a walk — inside the error the un-led playback
  already carries in the OTHER direction.
- **Zeroed where a guess is poison** — instantly on teleport-class segments
  (their slope is garbage) and on RAGDOLL (parts go kinematic; a kinematic
  corpse carrying a decaying offset is a battering ram nothing can push
  back). Skipped for sparse segments (span > 4 — correctives, wakes), and a
  corrective's prev==curr zeroes the target anyway. Magnitude-capped at
  0.6 m against a mis-measured slope.

The lead is presentation of remote-held entities: puppeted bodies are
already outside the D5 parity claim (the parity test runs snapshots-off),
goldens are solo, and the hub never runs the puppet path.

## The debt

Tests can bound the yank; they cannot feel it (RULES C2/C3). Nobody has
watched this on real hardware yet. What to watch, two tabs and a throttled
link: a walking horde approaching (should read identical), a lunge (the body
should reach you when the damage does, or nearly), a zombie stopping dead (a
≤ half-metre settle-back, eased — the failure mode to veto on). To A/B it
away: `puppetLead: 0` in `session.ts` (and `lag-pipe.ts`, its test mirror).

Deliberately not taken yet, in the same problem's file: extending ADR 0031's
contact lane to creatures within melee range (fresher samples, real
bandwidth cost) — measure the lead live first; and the design question the
arithmetic raised, which no netcode can answer: a 7.2 m/s lunge is faster
than a 20 Hz lane can describe. Some of the report is tuning.

## Enforced by

`site/test/puppet-lead.test.ts` — a led replica tracks a walking remote pawn
measurably closer to hub truth than exact playback, and per-tick motion
stays within a whisker of the walker's own stride (the no-yank bound raw
extrapolation failed). `site/test/close-quarters.test.ts` continues to pin
playback continuity with the lead ON through the lag-pipe mirror.
