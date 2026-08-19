# Plan: layered world soundscape + equip

Status: implemented in the `mp-horde-improvements` worktree (2026-08-18).

## What shipped

- `content/world/soundscape.view.ts` — non-positional mixer on the environment hook
  - base layer: `baselayerambience.mp3` (self-crossfade loop)
  - beds: `ambience.mp3` then `ambience2.mp3` then back, 4s equal-power overlap
  - wave stinger: `wavestart.mp3` fades in on the START of wave 2+ (`pauseCd` falling edge)
- Director `view.ts` no longer plays the hard-cutting single loop
- Pawn `equip.mp3` on `ACTION_EQUIP` (32) when a new weapon enters the hands
- CONTENT restamped to `2d34345a86a5dce7`

## Verify by ear (not done this session)

- Click to start (autoplay policy) — beds should fade in, not slam
- Wait through a bed join (~2–7 min depending on clip) — no click
- Clear wave 1 — stinger on wave 2 start, not during the pause
- E / walk-over pickup — equip one-shot
- Ambience slider should duck the beds, not the guns

## Not verified

Live playback on real hardware. Tests cover the fade math only.
