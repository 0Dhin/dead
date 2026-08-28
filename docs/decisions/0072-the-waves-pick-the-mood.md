# 0072 — The waves pick the mood

**Status:** accepted, 2026-08-28
**Where:** `waveMood` / `WAVE_MILESTONE` / `WAVE_BLOOD_FROM`
(`content/world/mood.view.ts`), `paintWave` + the `chosenMood` split and the
shared `directorState` reader (`content/world/environment.view.ts`).
**Pinned by:** `site/test/mood.test.ts` — the mapping, the troughs, the
degenerate wave numbers a frozen Director hands over, and the readability
floor. Render-domain only: no framework file, no sim file, no CONTENT
restamp.

## The problem

[ADR 0054](0054-a-mood-is-a-table-the-clock-reads.md) built the mood table and
closed by naming what it did not do: *"Waves do not pick the mood yet, and the
plumbing is done… What is left is the design question — which waves get which
mood, and whether a wave outranks the player's row."* PLAN carried the same
item. Everything needed already existed: the Director publishes `wave` and
`pauseCd`, `environment.view.ts` already found that entity every frame for
`intensity`, `soundscape.view.ts` already read `wave` render-side, and
`setMood` already eased over a per-mood fade.

Meanwhile the atmosphere said nothing about the fight. The world ran a
ten-minute day that lapped three or four times in a session, on its own clock,
while the horde escalated underneath it — two systems in the same frame with
nothing to say to each other.

## The decision

**Every fifth wave borrows the sky, and gives it back.**

1. **The interval is where the fight actually changes.** `waveMood` is a pure
   function of the wave number: nothing until wave 5, `ashfall` there,
   `bloodmoon` from wave 10, on every fifth wave. Those two numbers are not a
   rhythm chosen for its own sake — they are quotas out of
   `content/creatures/waves.ts`: wave 5 is the first tank and the first tiny,
   wave 10 the first super. A sky that turns on those waves is telling the
   truth about the wave behind it, which is the standard the crosshair is
   already held to (ADR 0019). Five is also Killing Floor's boss cadence, an
   interval the genre has taught players to read.
2. **The four waves between get the player's own world back**, and that half is
   load-bearing rather than an omission. A trough is what makes a peak legible;
   a sky that never returns to ordinary is just a different ordinary.
3. **It paints on the BREATHER's rising edge, not the wave's start.** The
   Director bumps `wave` at the clear and then holds a 4 s pause, so through
   that pause `wave` already names the wave that is *coming* — a telegraph
   window sitting ready-made in the sim. `bloodmoon` fades over 2 s, so the sky
   finishes turning about two seconds before the first body arrives. That is
   7 Days to Die's lesson exactly: the horde is not the surprise, the sky is
   the warning. It OPENS the window the soundscape's stinger closes — the
   stinger fires on the falling edge, when the breather ends and the bodies
   start walking — so the pause is bracketed by a warning and an arrival
   rather than carrying one event twice.
4. **Precedence: the Cycle opts in; a pinned mood opts out.** The Director may
   only paint over `DEFAULT_MOOD`. Choosing Blood or Neon in the row is how a
   player says what they want their world to look like, and a wave is not
   entitled to argue. Reaching for the row mid-fight takes the sky back
   immediately. No new setting: the row that exists already carries the
   meaning.
5. **A wave may threaten, never blind.** `blackout` is the deliberate floor of
   the table and is the one mood a wave never asks for. The test measures key
   PLUS fill across *every* stop, because `ashfall` is a derived cycle whose
   darkest frame is an ashen midnight — it survives that hour on flat ambient
   light the way an overcast day does, and grading a nine-stop mood on its
   first stop would have been the wrong question.

## Consequences

- **A match is inert here, with no mode check.** The Director is `hubDriven`,
  so a client's copy of its script state is frozen at welcome (ADR 0036); a
  frozen `pauseCd` never transitions and the edge never fires. Joining
  mid-breather is handled by `waveSky` seeding on first sight rather than
  painting off it. The gap that remains is a mid-session `importState` resync,
  which replaces the frozen value in one step and can look like an edge — the
  sky would then stick, since it never falls back to revert. Multiplayer is
  parked (ADR 0053) and the honest fix is the hub-driven script-state lane
  ADR 0036 already names; a render-side heuristic cannot tell a resync from a
  breather without one.
- The blood moon recurring past wave 10 is deliberate: ADR 0036 records that
  "every wave past 17 is the same fight" once the quota table saturates. The
  sky is then the only escalation the game has left, and it costs nothing.
- `update` resolves the Director ONCE per frame and hands the same state to
  both readers. That is not tidiness: finding it is a Map hit while its id is
  cached, but a world without one (a sandbox) falls through to a scan of every
  entity, so two callers asking independently would pay for that scan twice
  every frame to answer the same question.
- **This is stage one of two.** The arc — waves driving the clock itself, so
  the day becomes the campaign rather than a ten-minute loop — is deliberately
  NOT here. It is a bigger design commitment whose mapping wants tuning against
  felt session length, and it composes cleanly on top of this (accents over a
  meter) when there is evidence for it.
- **Unwatched.** The interval, the two chosen moods, and whether the telegraph
  reads as a warning or as a spoiler are all judgements that need a real run to
  wave 10. Nothing here can be settled by a test.
