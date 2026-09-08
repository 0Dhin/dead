# 0122 — The glass gets a material, and the menu takes the frame

**Status:** accepted · 2026-09-07

## Context

ADR 0017 put the interface on geometry: marks on an angled, gently bowed quad
in its own scene, composited last. Its addenda record five passes at making
that surface read as *curved glass* and three of them landing worse — a
stronger bow, a wider lens, a depth parallax — each for the same reason, which
the sixth addendum states outright:

> The only cue this surface has for being curved is the distortion of its own
> content. […] Anything further here starts with giving the surface a
> material — a rim highlight keyed to the surface normal is the cheapest honest
> version — and only then spends more geometry.

Two other decisions in that record depended on the same missing material. The
menu went near-full-bleed and was **reverted to an 0.88 inset**, because "an
inset panel with a curve reads as a surface standing in the world, and a
full-bleed one reads as a page" — the band of world past every edge was the
only thing telling the eye there was a surface at all. And the corner button
was moved into the menu's header and **moved back out**, judged together with
the full-bleed change, though the record says the header half of it was the
better arrangement.

The review that prompted this (2026-09-07, looking at every size) found:

- **Desktop:** the right third of every page empty and the 6 % margin reading
  as waste rather than bezel — the panel had no extent, so its margin had
  nothing to be a margin *of*. The curve was there (the header rule bends) and
  subliminal.
- **The button** floated 70 px above and left of the header it belonged to,
  reading as a second system.
- **Portrait phone:** broken, not tight. The rail|content split left ~150 px
  for the column: labels truncated to one letter, choice strips to initials,
  five tab labels printed through each other, a footer of `ENTER · BACKSPACE ·
  Q · E` on a device with no keyboard.

## Decision

### 1. The surface has a material

`PanelOpts.glass` (`packages/ui/src/surface/material.ts`, `GlassSpec`) gives a
panel a **body**, a **rim** and a **sweep**. The package knows the mechanism;
the colours and coverages are content's (`content/ui/tokens.view.ts`,
`GLASS` and `GLASS_HUD`), and `ui-tokens.test.ts` holds them to GROUND and INK
exactly — the glass adds no hue.

- **The body** is the night at low coverage (0.22 for the menu, 0.12 for the
  readouts), climbing toward the rim on a quartic of the centre→rim distance —
  the same argument as the bow's own cubic: spend it where the bend is, leave
  the reading zone alone. It is what gives the panel an extent, and an extent
  is what turns a margin into a bezel.
- **The rim** is two things keyed to the *real* surface normal against one
  fixed light: a highlight where the glass turns toward the light, a deepening
  where it turns away, and a hairline at the boundary that brightens on the lit
  side. **This is how the curve reads now** — as shading, the way a bent sheet
  of glass reads, rather than as bent type. The normal at a menu's rim leans
  only ~9° (the bow is shallow by design), so the lean is read at a gain
  (`LIT_GAIN` 5): direction honest, amount exaggerated, type untouched.
- **The sweep** is a soft band of the rim colour that crosses the glass once as
  the panel **materialises** (`Panel.setReveal`: coverage up, a 3 % settle in
  scale from further away, 0.32 s, `smooth`) and is gone. Depth parallax as a
  permanent look was rejected in 0017; a transient on reveal is a different
  thing — it sells the surface having depth on the one frame that question is
  asked. Off under `prefers-reduced-motion`, as the scan drift already was.
- **A hole.** `Panel.setClear(rect)` lifts the body from a region and leaves
  the marks — the Home tab's character well, which must show the world and not
  the glass. `MENU_DIM` eased 0.35 → 0.42 to compensate for the body, so the
  world under the panel lands about where it did and the well shows it a step
  brighter.

The compositing had to change for it. The pass writes straight alpha with
`NoBlending` (0017), so the material computes the un-premultiplied *over* of
marks over light over body and divides by the total coverage — a body under a
mark is not a second alpha multiply.

### 2. The menu takes the frame, and the mark is the header's first cell

`menuFrame` (`layout/scale.view.ts`) sizes the menu to the **safe area less
the corner mark's own margin on every side** — 28 px on a desk, 12 on a thumb,
scaled. Centred in the safe area, that puts the panel's top-left corner exactly
on the corner button's, so the button's box *is* the header's leading square
(`menuMarkSlot`), and the tab row unfolds out of it: `[≡] DEAD  HOME  ACCOUNT
…`. One box, two owners, never both at once: the HUD's button panel is hidden
while the menu is up and the shell paints the same icon (`paintMenuIcon`) in
the same place, answers the click, and takes the mark as a focus node — the
way out is a stick press LEFT from the first tab. `MenuShell.headerInset` is
gone; there is nothing to step aside for.

This is the arrangement 0017 reverted, and it works now for the reason it did
not then: with a body and a rim the surface reads as a surface with no margin
to help it. The corner mark's box moved into the sizing policy
(`scale.view.ts`) because the menu measures its frame off it and the two must
agree to the pixel; `layout/hud.view.ts` re-exports it. No cap on the design
width any more — the rows were always the thing a cap protected, and they are
bounded on their own (`MAX_ROW_W`, 780 → 860 so a six-option strip prints
"Display").

### 3. A stacked shape under 600 design px

`menuChrome` returns one of two shapes. **Wide** is The Division's — rail down
the left, content beside it. **Stacked** (`STACK_BELOW_W`, a portrait phone; a
tablet's portrait at 744 stays wide) lays the same lists top to bottom: mark
and wordmark, the tabs in their own band, the categories as a horizontal strip
in the sub-tab idiom, then full-width rows, with the Home well as a band
across the top rather than a column. Same lists, same focus graph (it is
geometric — no new rules), same painter.

Three things the narrow shape needed that the wide one never asked:

- **Cells sized to their words.** A portrait strip cannot hold five equal
  cells wide enough for `SETTINGS`; it can hold five sized by label length
  (`segmentsByLabel`, weight `chars + 3` so `HUD` still gets a thumb's cell,
  inset `STRIP_INSET` 4 px). The four shipped tabs fit a 390-wide phone in
  full; a fifth (Multiplayer, parked — ADR 0053) would clip its label there.
  Recorded, not solved: the row does not exist yet.
- **A narrow choice row.** Under `CHOICE_MIN_CELL` (58 px) a strip of options
  would clip every word, so the row draws the selected value alone with a
  segmented position track under it (`choiceDots` — the meter idiom, saying
  "third of six" without an arrow) and a tap steps it, exactly as a pad's
  confirm always did.
- **Touch sizes and no key prompts.** Strips 44 px on a thumb (sub-tabs 30 →
  44), rows already 44 with their gap, the footer dropped unless a pad is in
  the player's hands (`footer: !touch || device === 'pad'`). The title already
  hid its footer on touch; the shell printed keyboard glyphs on a phone.

`responsive` callbacks now receive the safe insets as a third argument so a
centred panel can size itself to the safe area; anchored panels already landed
inside it.

### 4. The rest of the pass

- Every instrument is on the readouts' glass (`GLASS_HUD`): health, tank,
  magazine, wave, notice, stats, the corner mark. Not the reticle (it must be
  geometrically true) and not the combat pad (marks in space, not instruments).
  The title's list takes the menu's glass; its wordmark stays bare — a word on
  the world, not an instrument.
- `promptStrip` (`paint/chrome.view.ts`) is the one footer painter; the title's
  and the shell's were near-copies that had already drifted in voice. The
  title's row ids are the menu's parser (`focusIdOf`/`parseFocus`) — the bug
  a second copy of that parsing shipped is in `layout/menu.view.ts`.
- Tab labels clip to their cell (`drawClipped`) and sit at INK_DIM rather than
  INK_FAINT; the scrollbar thumb is INK_DIM (a list one row over its window had
  a thumb the height of the column at full ink — a bar, not a scrollbar);
  the value cell grows to 45 % of the row, capped 420 (from 300).

## What the review caught

A fresh read of the diff before it landed found five things the layout suite
could not see, all fixed here:

- **The mark and the button were the same box only in design space.** The menu
  carried a −2° pitch and the button a 16° yaw; a tilt moves a corner off its
  layout by `DIST/(DIST+dz)` — ~15 px at the top-left of a frame-sized panel —
  so the icon would have jumped on open. Both are FLAT now; a bowed panel's
  corners sit exactly at `DIST` (`layoutPanel`), so the boxes coincide.
- **The lit term was measured from square-on**, so a readout toed in 16° sat
  at a constant lean — left panels uniformly darker, right ones lit — a
  rendering of the layout's angles, not of the bend. Each panel now hands the
  material its own centre-normal·light (`litBase`, set in `place`).
- **The glass colours were linearised** (`color(hex)` decodes sRGB) while the
  marks are display-referred (`NoColorSpace` canvas): the rim landed 6 % under
  the ink it is held to and the night tint at black. Built with
  `setHex(hex, NoColorSpace)` now.
- **The notice's body snapped** while its prose faded; it rides `setReveal`.
- **Two pitched bodies abutting** (tank over health) projected a few pixels into
  each other — a seam under `NoBlending`. A gap of `SPACE.s2`.

And one thing older than this change: the surface's `alpha` was applied in
every panel's coverage AND again in the composite, so every fade ran at alpha².
The composite applies it once now; the title's leave and the HUD's arrival are
the curves they claim.

## Consequences

- **The layout suite holds both shapes** (`site/test/ui-layout.test.ts`):
  the frame rule and the safe area, the mark slot equal on both surfaces, every
  region inside the panel and none overlapping, the stacked order, 44 px touch
  targets, the four shipped labels fitting a phone's strip, the narrow-choice
  threshold, full navigability with the mark in the graph and never as the
  entry node. The old `KNOWN_GAP` (a 45 px tab at 640×480) is gone: that frame
  stacks now, which is the right answer for it.
- **One material on one quad costs ~a dozen ALU per fragment** and two small
  uniforms per panel; the reveal moves `mesh.scale` and a uniform, never the
  geometry. Nothing here touches a tier budget.
- **0017's `RIM_FADE_PX`** — a mark fade toward the rim its fifth addendum
  describes — does not exist in the code and has not for some time. This record
  supersedes that description: the rim is lit, not faded.
- **Not built, worth knowing:** a frosted blur of the world behind the menu is
  the one remaining glass cue. It is a downsampled blur pass that must exist in
  the graph at all times (ADR 0011) — a real cost on a phone — so it would be
  its own step, gated to HIGH, after this one has been looked at.
- **Seen live**, on the dev build, at 1891×887, 863×440 and 490×844 (the last
  two with `isHandheld` forced from the console): the desktop Settings and Home
  tabs, the in-game menu opening from the corner and the reveal caught
  mid-way, the landscape phone with its footer gone and the narrow rows, the
  portrait stack navigated with the keys. Not seen: a real phone, a pad, the
  dark moods over the new body, and anything in motion at speed.

## Addendum — the material is gone; the layout stays

**The glass was reverted, on looking at it, the same day it landed.** It did
what §1 said it would: the curve reads as shading rather than as bent type,
the quiet ink tiers survive a bright sky, and a margin becomes a bezel. Every
sentence of the argument above still holds. It lost anyway, and the reason is
one the argument never considered:

**A body inside a rim is a WINDOW, and a screen of windows is a screen of
cards.** The menu stopped reading as an interface on the world and started
reading as a sheet pasted on the picture — a hairline tracing a bowed
rectangle, a band of untouched world past every edge, and the character well
a second box cut inside the first. The eight readouts each became a tile. The
report was exactly that: *"it looks like it is in a window and we don't want
that, we want the window to be the whole screen"*, and *"it looked better
before"*.

That is not a tuning miss. Dropping the coverages would have made a fainter
window, not no window; the rim is what draws the boundary and the boundary is
the thing that was wrong. So the surface is bare again — `panelMaterial`'s
no-spec path, which is one shader branch cheaper than the glass one.

**What went:** the `GLASS` / `GLASS_HUD` tokens, the eight `glass:`
declarations (the menu, the title's list, six readouts and the corner mark),
and the well's `setClear` — with no body to lift, a hole in nothing is
nothing.

**What stays, and it is most of this ADR:** §2's frame rule (the panel is the
safe area less the mark's own margin, and the mark is the header's leading
square), §3's stacked shape under 600 design px, §4's single `promptStrip`,
the 44 px targets, the flat menu and flat button that make the two marks
coincide, and the whole layout suite. The pass's *spacing* was never what was
wrong — it is the reason this is an addendum and not a revert commit.

**The one thing the material was buying that nothing now buys**, named because
it is a real cost and not a hypothetical: the corner mark's three ranked bars
against a pale sky. `INK` survives it; `INK_DIM` is faint and `INK_FAINT` is
gone at golden hour, which is what the deleted comment ("or three hairlines
vanish against a noon sky") was about. This is the state the button was in
before this ADR, so it is a restoration rather than a regression — but if it
wants fixing, the answer is `CONTOUR`, the reticle's under-stroke (ADR 0071),
and not a body: a mark whose bad backdrop is GUARANTEED is exactly the
exception that token already exists for. It would want `ui-tokens.test.ts`'s
scope list widened by one, deliberately.

**Moot now:** the frosted blur under the Consequences above. It was the last
glass cue and there is no glass to cue.

**The rule is a gate.** `site/test/ui-tokens.test.ts` reads the four panel
views and fails on a `glass:` key, fails if the tokens come back, and pins
`CONTOUR` to the two files that draw centre marks. A body returns one
defensible panel at a time — that is how this one arrived — so the argument
for a bare surface is held by a test rather than by this paragraph.

**The seam is still there.** `GlassSpec` and `panelMaterial`'s glass path stay
in `@schizo/ui`, unused: the framework knowing how to draw a body is not the
same as this game asking for one, and deleting it would foreclose a decision
that is content's to make. The test is what keeps "unused" true.

**Seen live**, on the production build at 1568×735 and 490×757, golden hour:
the Home and Settings tabs full-bleed with no boundary anywhere, the title's
list bare over a lit meadow, the portrait stack, and the corner mark against
the sky (above). Not seen: a real phone, a pad, the dark moods, motion.
