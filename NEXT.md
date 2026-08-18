# NEXT — pick up here (2026-08-17 end of day)

Shipped today: `main` is at `5465085`, 11 commits, deployed to
deadaxe.com. All three gates green at CONTENT `04fc376a0984f3fc`.
STATUS.md describes what landed; this file is only what is LEFT.

## 1. Four review findings still unapplied (the top one is a live regression)

The 8-angle review returned 10 verified findings; five landed in
`5856a3d`, these four did not.

- [ ] **PART_SNAP_M strobes ballistic ragdolls — fix first.** The
      per-part snap (`world.ts`, the `partSnap` line in
      `deriveRemoteState`) fires on ANY part segment over 1 m, but honest
      whole-body ballistic motion (a zombie hit by the truck at ~21 m/s,
      a long fall) moves every part >1 m per 50 ms segment on the 20 Hz
      lane while the root stays under its 2 m teleport bound. Result:
      remote hub-owned ragdolls step at raw sample rate instead of
      interpolating. **This is live now** (it does not depend on
      `trimPose`). The fix is to classify on the part's motion RELATIVE
      to the root's — a limb the hub re-laid moves while the root does
      not; a flying body moves *with* it. Also: a metres-on-a-character
      constant belongs to the body and should scale with ADR 0007 sizes,
      not sit flat in `world.ts` (docs/conventions.md).
      → needs a CONTENT restamp.
      **UPDATE 2026-08-17 (branch `dev`): this constant now has TWO call
      sites.** [ADR 0034](docs/decisions/0034-a-local-teleport-snaps-the-render-window.md)
      applied the same gate to the LOCAL lane in the post-step sync, which
      is what killed the "floating limbs" report (167 drawn sweeps → 18,
      worst 18.80 m → 0.28 m). It has the same misfire, measured: 16 honest
      ballistic jumps over the gate, worst 1.45 m. Milder there — 1 m per
      60 Hz TICK is 60 m/s, against 20 m/s per 50 ms sample — and the cost
      is one tick of smoothing on a limb already doing 87 m/s, so it was
      taken knowingly. **When you do the relative-to-root fix, do it for
      both call sites**; ADR 0034 deliberately grew no second heuristic so
      that this stays one change.
- [ ] **`PAWN_RATE` parsing accepts garbage** (`site/server.ts`). A typo
      (`PAWN_RATE=full`) becomes NaN and silently disables the contact
      lane while the operator believes they set a rate — any A/B
      conclusion from that session is inverted. `PAWN_RATE=0` clamps to
      FULL rate hub-side. Validate `Number.isFinite && >= 1`, fail loudly.
- [ ] **The lag pipe's HUB half is still duplicated.** `lag-pipe.ts`
      extracted the client (`LagClient`), but the `Timed` inboxes, the
      FIFO `deliver` loop and `stepFrame` ordering are hand-copied
      between `net-latency.test.ts` and `close-quarters.test.ts` — and
      they have ALREADY diverged (close-quarters pays loss/RTO on the
      downstream, net-latency computes delivery inline and never does).
      Two suites claiming the same transport are testing different ones.
      Move the boot/deliver/stepFrame builder into `lag-pipe.ts`. Also
      `contact-lane-bench.test.ts`'s `tapLanes` duplicates
      `horde-net-bench.test.ts`'s verbatim — share one helper.
- [ ] **ADR 0032's own checklist item is unclosed.** The ADR promises the
      narrowed D5 scope is "restated in the test and in docs/RULES.md".
      RULES.md was updated; `server/test/parity.test.ts` was not — grep
      it for `trimPose`/`0032` and you get nothing. A comment block by
      the suite header closes it.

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
