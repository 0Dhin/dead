# 0071 — The reticle reads everywhere, and the highlight speaks the world's ink

**Status:** accepted, 2026-08-28
**Where:** `CONTOUR`/`BRACKETS` (`content/ui/tokens.view.ts`), the two-pass
centre painters (`content/ui/hud/crosshair.view.ts`, `damage.view.ts`), the
`SchizoAppOptions.cursorBrackets` seam (`client/api.ts` → `render/aim.ts`
`bracketPalette`), the site passing it (`site/main.ts`), the restored
tap-interact line + the handheld TAP glyph (`client/createApp.ts`,
`content/ui/hud/hud.view.ts`).
**Pinned by:** `site/test/ui-tokens.test.ts` (contour stays GROUND's tone;
brackets achromatic), `site/test/crosshair-contour.test.ts` (every contour
before any ink — the rule below, which the first cut of this stated and did
not obey), `packages/client/test/cursor-brackets.test.ts` (the merge rule),
`packages/client/test/touch-wiring.test.ts` (a source scan for the
tap-interact assignment — see §3 for why a grep is the right tool).

## The problems

A crosshair review found three, all small and all real:

1. **The reticle's worst backdrop is guaranteed.** COLD LIGHT's marks carry
   no halo, and the ink note in `tokens.view.ts` explains why that is usually
   right — but the muzzle flash blooms at screen centre on exactly the frame
   the reticle is being read. Pale ink over a flash, a headlight cone, or the
   dawn sky is PLAN's "bright-backdrop case" landing on the one mark that is
   safety-critical, at the one moment that matters.
2. **The in-world target brackets were the last state hue on screen.** The
   COLD LIGHT rewrite retired the DOM crosshair's four hues ("the states are
   carried by SPREAD and STROKE instead") — but `AimSystem`'s box around the
   target kept the old family: blue beam, green carry, yellow interact. The
   tokens header claims "no state anywhere is distinguished by colour", and
   the brackets quietly broke it, competing with the one saturated signal the
   grade protects.
3. **The touch interact path was severed, silently.** `input.tapInteracts =
   () => aim.interactable` — the single line that makes a look-tap on a door
   interact instead of fire (ADR 0035 addendum) — vanished in the mid-August
   merge chain with every test green. Both halves of the seam have suites;
   nothing asserted the assignment joining them. Consequently
   `AimSystem.interactable` had no production caller, and a phone tap always
   fired. The docs kept describing the wiring as live.

## The decisions

1. **The reticle contours.** Every centre mark — dot, brackets, hitmarker X,
   the THREAT direction tick — is drawn twice: `CONTOUR` (GROUND at 0.6
   coverage, one pixel proud, stroke ends included) first, ink over it. All
   contours land before any ink, or one stroke's contour would cut the stroke
   beside it at the corner. This is a named EXCEPTION to "no halo, nothing
   painted behind the marks", scoped to the centre panel and gated: the
   contour must stay GROUND's own tone, so it reads as the night under the
   mark, not an outline style. The ordering is the whole trick and it is not
   cosmetic: at a snug gun reticle the brackets sit at 6 px and the hitmarker
   starts at 7, so a marker contour drawn after the bracket ink cuts a dark
   notch across it. The THREAT direction tick is the one mark outside this
   pass — a different painter, drawn over the top by design.
2. **Bracket ink is the world's to name.** The kit keeps its stock hues as
   the default — they match its own DomHud fallback, and a stock composition
   should stay coherent — and `SchizoAppOptions.cursorBrackets` lets a world
   pass per-state inks, the same shape as the `bindings` seam. dead passes
   `BRACKETS` from its tokens: one achromatic ink for every prospective
   state, full white for `holding`. One ink is enough because the reticle
   already carries the state (spread, stroke, verb); the bracket only says
   WHICH object.
3. **The tap-interact line is restored, and pinned by a source scan.**
   `createApp` cannot be constructed headless (WebGPU door), so the test
   reads the source and greps for the assignment. Crude, and exactly as
   crude as the failure it catches — a line deleted by a merge. Alongside
   it, the prompt stops lying on handhelds: `DeviceKind` only knows
   kbm|pad, so a phone classified as kbm and the reticle printed "E Equip"
   for a key that does not exist; it prints "TAP Equip" now.

## Consequences

- The centre panel is the only place a mark paints its own ground. If a
  second place ever wants the contour, that is a design conversation, not a
  copy-paste — the tokens test will hold the line on its colour either way.
- Another site building on the kit sees no change: stock hues, stock DomHud,
  no contour (that painter is dead's content).
- `ui-tokens.test.ts` now tests the claim the tokens header was already
  making; before this, "no state is distinguished by colour" was true of the
  tokens file and false of the screen.
- The touch flow this re-enables (tap a door to open it, tap a zombie to
  shoot it) is UNWATCHED on a real handheld — the classification logic is
  suite-covered, the feel is not.
