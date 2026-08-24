# 0043 — The frame cap is not a graphics tier

**Status:** accepted, 2026-08-24. Branch `dhin`.
`packages/client/src/frame-cap.ts` (the ladder and the gate), gated in
`packages/client/src/createApp.ts`'s frame loop, declared as a row by
`content/world/environment.view.ts`, written through from `?fps=` in
`site/main.ts`, reported by `content/ui/hud/stats.view.ts`, pinned by
`packages/client/test/frame-cap.test.ts` (the ladder and the gate) and
`site/test/ui-settings.test.ts` (that the world still offers the row).

## Context

The report was that the game runs at *too high* an fps on a strong machine.
That is not the complaint it looks like. A loop drawing 144 frames of a 60 Hz
sim is spending most of its budget on interpolation nobody asked for, and what
the player actually feels is the fans, the heat, the battery, and — on a
machine that swings between 90 and 144 depending on where they are standing —
a picture whose *pacing* keeps changing. Every shipped game offers the knob.

Two questions had to be answered before writing it: **where does the choice
live**, and **what is the gate**. Both have an obvious wrong answer.

## The cap is not a rung on the graphics ladder

`content/world/quality.view.ts` is a monotone ladder with a rule — *down is
never dearer* — and `site/test/quality.test.ts` pins its exact key set so that
growing it is a failing test until someone has argued about the new field. That
guard did its job here.

A cap is orthogonal to the ladder in both directions. A machine that holds HIGH
comfortably may still want 60 for heat or steadiness; a machine on OFF may want
everything its panel will give it. As a tier field neither could move alone,
and the measurement the tiers exist for — sweep a preset, watch `gpuMs` — would
be confounded by a second variable moving with it.

This is the same argument BODIES already makes one file over, and the same
answer: **its own `SettingSpec`, with an empty `onSelect`**, because the loop
polls the key each callback the way `AvatarSync` polls its own. Writing the key
is the whole action, so there is no second path for a URL toggle and a menu row
to disagree along.

## The ladder is framework; the row is content

This is the one place the cap differs from the presets, and it is worth being
explicit because the default answer in this repo is "content".

A preset is the LOOK, and the look is dead's identity — a framework that
enumerated fog and bloom would have to learn what they are (ADR 0016). A frame
interval names no colour, panel, tab, readout or key, which is `docs/ui.md`'s
own test for the boundary. It is a property of the loop, and the loop is
framework.

So `FPS_CAPS` / `FPS_CAP_LABELS` / `FPS_CAP_SETTING_KEY` are exported from
`@schizo/client` and imported by both content and the site — the shape
`AVATARS_SETTING_KEY` already set. Content owns the ROW: which page it sits on,
what it is called, that it exists at all.

The ladder is `30 · 60 · 90 · 120 · 144 · Display`, default **60**. It is stored
as an INDEX, which makes the order a persisted format: appending is safe,
inserting silently moves every player's remembered pick.

**"Display", not "Unlimited".** `requestAnimationFrame` is vsync-locked, so
there is no above-refresh mode in a browser to offer. A menu promising one would
be describing a thing the platform cannot do, and the player who picked it would
blame the game for the number their panel was always going to give them.

## The gate: the obvious version undershoots

This is what everyone writes first, and it is wrong:

```ts
if (now - last < 1000 / cap) return
```

`requestAnimationFrame` fires only on refresh boundaries, so a threshold the
display cannot land on exactly is always crossed LATE — and the error is a whole
vsync, not a rounding one. Measured against synthetic vsyncs:

| panel | cap asked | naive gate delivers |
|---|---|---|
| 144 Hz | 60 | **48** |
| 165 Hz | 60 | 55 |
| 120 Hz | 90 | **60** |
| 240 Hz | 144 | 120 |

A player asks for 90 on a 120 Hz panel and gets 60. The setting looks broken
rather than conservative, and `last = now` throws the remainder away every time,
so whatever error exists compounds.

Two corrections, both cheap, both in `FrameGate`:

1. **The deadline advances BY the interval, not TO `now`.** `nextAt +=
   interval` makes the lateness of this frame the earliness of the next, so the
   long-run rate is the cap by construction. Frames land on alternating vsyncs
   (2, 3, 2, 3 …) and average out instead of sagging.
2. **A tolerance of half the measured refresh period**, which turns "the first
   vsync at or after the deadline" into "the vsync NEAREST the deadline". The
   refresh is measured as a running minimum of raw callback deltas — refused
   callbacks are the cleanest samples there are, since they arrive on a vsync
   and do nothing else.

A re-arm guards the accumulator: more than a whole interval behind is not
rounding, it is a hidden tab or a cap set above the panel's refresh, and paying
that debt back would release a burst of back-to-back draws at exactly the moment
the loop is already recovering a sim debt (the refocus glide).

**What this cannot fix, said plainly:** a cap that is not an integer divisor of
the refresh rate cannot be evenly PACED. 60 on 144 Hz alternates 13.9 ms and
20.8 ms gaps forever; the average is exactly 60 and the sim is untouched, but the
7 ms sawtooth is visible to some people. On that panel 72 is genuinely smoother
than 60 despite being faster. The only real cure is offering *fractions* of the
refresh (½, ⅓) instead of absolute numbers, which is a menu decision rather than
a gate one, and is the obvious follow-up if anyone reports judder at a cap.

## The gate skips the WHOLE frame

A refused callback does no frame work — one storage read for the cap, then out.
Two consequences that are not obvious:

- **The sim cannot notice.** `dt` accumulates toward the next admitted
  callback, so the fixed 60 Hz accumulator steps exactly the ticks its elapsed
  time owes. The 0.25 s `dt` clamp is 7.5× the slowest cap's interval, so no cap
  can starve it either. Nothing here can reach a number the sim reads, so the
  CONTENT stamp and the goldens are untouched by construction — if `npm run
  check` asks for a re-stamp after a change in this area, that is the bug.
- **Skipping only the DRAW would be a bug, not a simplification.**
  `input.pump` latches the frame's action edges and clears the key/mouse pulses
  at the end of itself, and the readers that consume those edges are in the same
  function. Pumping on a callback that then does not read them EATS a tap — the
  exact failure `keyPulse`'s own docblock was written for. Draw-only skipping
  also saves almost nothing: the rig pose, the overlays and the HUD are the CPU
  half of the frame, and the cap exists to stop paying for them.

## Consequences

- **It is legal in a match**, and needs no hub agreement, because it is
  render-only. Input reaches the hub once per TICK inside `stepToward`, not once
  per frame, so a cap does not thin the stream. It does clump the sends, which
  `session.ts` already names ("a 30 fps render honestly steps 2/frame and its
  pair-clumped arrivals are a real timing fact the controller should see").
- **Below 60 costs responsiveness, not correctness.** Taps survive (`keyPulse`
  exists for precisely this: "a brisk tap is ~30 ms, which is a whole frame at
  30 fps") and mouse look is event-accumulated, so no delta is lost — it lands
  in bigger batches. Pad polling drops to the cap rate, which is a real cost at
  30 and the reason the ladder starts there rather than lower.
- **The dev panel had to stop lying.** Its fps label read `vsync-capped`
  unconditionally; with a cap in force that names the wrong limiter. It now says
  which, and `docs/performance.md` gains the rule that follows from it: **a
  sweep is taken at Display**, because a capped loop is idling and an idling
  loop's `gpuMs` is not a measurement of anything.
- **A third reader of one key.** The menu, `?fps=`, and the loop all go through
  `FPS_CAP_SETTING_KEY`. `?fps=` accepts only values on the ladder — writing an
  arbitrary Hz would leave the menu showing a pick that is not the one running.
  A bare `?fps` is a no-op rather than a pick, because `Number('')` is 0 and 0 is
  a VALID entry here (Display) — the same trap `readSettingIndex` documents.
- **It corrected a stale contract on the way past.** `Authority.step`'s docblock
  said a remote authority "samples once per frame and sends", which `session.ts`
  has never done — the sampler is called inside the tick loop. Harmless while
  the render rate was whatever the display gave you; load-bearing the moment it
  became a setting, because the wrong reading says a 30 fps cap starves the hub
  of input. It does not.
