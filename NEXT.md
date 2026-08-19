# NEXT — pick up here (2026-08-19)

`main` and `dev` are level and deployed to deadaxe.com. STATUS.md describes
what landed; this file is only what is LEFT.

**No stamp value on this page, deliberately** (N5). The previous revision
quoted one, and a hash in prose is stale the moment anyone edits sim code —
it quoted `c3f177fa39f4cb0d` against a tree that had moved twice. `npm run
check` is the only authority on that number; nothing else should ever repeat
it. The commit and branch positions this page used to name had rotted the
same way, and for the same reason.

**Everything remaining on this page needs EYES, not code.**

## 1. ~~Four review findings~~ — ALL FOUR LANDED (2026-08-18)

The 8-angle review's last four are in. `npm test` 891 green across six
suites, typecheck + check clean, goldens unmoved, and this tree stamps
**`c3f177fa39f4cb0d`**.

- [x] **PART_SNAP_M is root-relative, on both call sites.** A part is judged
      on its segment relative to its ROOT's, not its own length — a limb the
      hub re-laid moves while its root does not, a body in flight moves with
      it. The gate also scales with the body now (ADR 0007 `heightFactor`),
      so a giant's limbs stop reading as teleports for being big. Local-lane
      classification moved out of the per-body hot loop into `classifySnaps`
      behind a one-compare pre-gate. Four cases in `teleport-snap.test.ts`,
      each verified to fail against the old classifier.
      → [ADR 0034's addendum](docs/decisions/0034-a-local-teleport-snaps-the-render-window.md)
      records where the win actually lands: the PUPPET lane gains most (its
      2 m root bound leaves ballistic bodies under it), the local lane less
      (at 60 Hz a root usually trips its own gate when its limbs do, and a
      root teleport must still condemn the assembly). **Not watched.**
- [x] **`PAWN_RATE` is validated** (`site/server.ts`). `PAWN_RATE=full` threw
      NaN through `Math.max(1, NaN)` into `tick % NaN === 0`, which is false
      forever — the lane silently OFF while the operator believed it set. Both
      traps now refuse loudly at parse: non-finite, and `0` (which clamped to
      the FASTEST rate while reading like "none").
- [x] **The lag pipe's hub half is shared.** `buildPipe` in `lag-pipe.ts` now
      owns the inboxes, the FIFO deliver loop and stepFrame ordering, with
      optional hooks for the suite that measures bytes and input lateness. The
      divergence is closed in the right direction: both suites use
      `LagClient.delay()`, so the downstream pays the same jitter AND loss the
      upstream does. net-latency's numbers are unchanged by it (its loss is 0,
      so the RNG draw count matches) — verified by the suite still passing on
      its own thresholds. `tapLanes` is shared by both benches.
- [x] **ADR 0032's checklist item is closed.** `parity.test.ts` carries the
      D5 scope note: parity is claimed for the op and input lanes, and a
      trimmed replica hashes differently from the hub by construction.

## 2. The one human check that gates ADR 0032

- [ ] **Watch the flinch edge.** `trimPose` is built, measured
      (232 → 21.5 KiB/s per client at six players + contact lane) and
      pinned, but ships **default OFF** because entering/leaving the trim
      swaps what a replica draws. Take a hit standing in front of another
      player and say whether the moment reads. If it does, accepting the
      ADR is one line in `site/hub-config.ts` plus its status line.
      Locally: `POSE_TRIM=1 npm run dev:server`.

## 3. Verify today's four fixes on the DEPLOYED build

Everything before today's push was tested only on localhost. Now that
`main` is live, re-test the original reports with real players:

- the twitching (three separate causes fixed: playout saturation,
  retransmit strobe, self-stall pins)
- the wielded-gun arm bouncing (the trimmed doll's rigid carry)
- the zombie arm flail on attack (the wake snap)

If any recurs: `?netcap` on the URL, click the red badge (or F9) the
moment it happens, and the last ~5 s of playback state saves to
Downloads as JSON. That file is readable directly — it names whether the
freeze was the buffer, the clock or the puppet.

## Standing facts worth not re-deriving

- The input lane is clean to **280 ms RTT** and gone by 340
  (`NET_SWEEP=1`). Under 280 ms, the predictor is not the problem.
- The state lane is **entirely player dolls**; the world at rest costs
  nothing. 91 % of a pawn's 742 B is limb poses nothing reads at full tone.
- The hub is **not** the constraint: 1.23 ms/tick at six players with the
  contact lane on, ~7 % of budget.
- **A deploy ends every live match** (the DO has no persistence). Pushing
  to `main` during a play session drops everyone into a fresh world.
