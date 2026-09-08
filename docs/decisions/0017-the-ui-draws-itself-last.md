# 0017 — The UI draws itself last

**Status:** accepted · 2026-08-14

## Context

dead had a DOM HUD: a crosshair, a speedometer, a red damage wash and a
backtick sidebar, all `position: fixed` over the canvas. It works, and for a
starter kit it was the right amount of interface.

What it cannot be is *this game's* interface. The reference is The Division's,
which is [anchored to the player and on a slight angle, so it reads as part of
the environment](https://www.hudsandguis.com/home/2013/06/26/tom-clancys-the-division-interface-design)
— and the praised detail is motion: it lags a little as the character turns and
stops dead when they stop. Neither is a CSS transform on an overlay. The
ancestor got as far as a browser can with DOM (`feDisplacementMap` genuinely
bends rasterised pixels) and hit a ceiling: the bow is capped by the band's own
height and by how much resampling small text survives, so it reads as *a
picture of* a curved screen.

So the UI becomes geometry. The question this record answers is **where in the
frame it is drawn**, because that decision constrains everything else.

## It is not in the world scene

The obvious thing is to hang the panels in the world scene, where they would
inherit bloom for free.

What they would also inherit is everything else in `content/world/post.view.ts`:
the two fog terms, the split-tone grade, the selective saturation, the local
contrast, the depth of field, the grain and the vignette. A magazine readout
that gets bluer as you walk into mist is describing the wrong thing, and the
vignette is the sharpest case — it exists to close the world in as the player
is hurt (ADR 0016), and it would darken the corners of a settings menu for
exactly the same reason.

**So the UI has its own scene and its own camera, and the camera never moves.**
That is worth more than it sounds: the panels are screen-locked BY
CONSTRUCTION rather than by tracking the game camera each frame, so there is no
code path by which they can drift, lag a frame behind, or inherit the shake.
The world moves underneath them, which is what a display strapped to a person
should do.

The pass is composited as the **literal last operation** of the post chain:

```
scene ─▸ CA ─▸ ×AO ─▸ +vol ─▸ +bloom │ renderOutput │ ─▸ FSR1 ─▸ grade ─▸ sat ─▸ contrast ─▸ DoF ─▸ vignette ─▸ grain ─▸ mix(·, ui, ui.a)
```

The trade is bloom: nothing accumulates the marks' light, so a panel that wants
a glow paints its own.

## The one cost that did NOT transfer

The ancestor recorded a real regression when its console left the DOM: the
panel entered the drawing buffer, so dynamic resolution softened it, and there
was no trick that avoided it.

**That does not apply here, and it was worth measuring before committing.**
`setResolutionScale(q.renderScale)` scales only the SCENE pass (0.7 / 0.85 /
1.0 by tier) and `fsr1` upscales back to full buffer *before* the grade. A pass
composited after the grain therefore runs at full device resolution at every
preset, including OFF.

The cost that DID transfer is type size. A 9px tracked micro-cap survives
neither the shallow read angle at a panel's outer thirds nor being sampled
through a render target — it was the single biggest reason the ancestor's
console read as hard to work with. `content/ui/tokens.view.ts` starts at the
raised scale rather than rediscovering it.

## Three things that look like dimness and are not

All three were paid for once already, upstream, and are re-stated at their own
call sites because every one of them produces a panel that looks *faint* rather
than *misconfigured* — which is a long afternoon of brightening ink that does
not respond.

- **`NoColorSpace` on the canvas texture.** `SRGBColorSpace` is right for a
  texture feeding a lit, tone-mapped scene. This pass is on the other side of
  that boundary: it composites into output that `renderOutput` has already tone
  mapped and encoded, so the values it mixes with are display-referred and a
  decoded texture hands it linear ones. Mid-tones land at roughly their own
  square — a 0.5 label arrives at 0.21.
- **`NoBlending` on the panel material.** The composite is
  `mix(world, ui.rgb, ui.a)`, which wants straight (un-premultiplied) colour
  and coverage. Ordinary alpha blending leaves `rgb` already multiplied by
  `alpha` in the target and the composite multiplies again — every mark comes
  out at its own alpha squared. Safe because panels never overlap, which
  `site/test/ui-layout.test.ts` asserts rather than assumes.
- **`toneMapped: false`.** Same boundary, third way to cross it wrongly.

## The angle, and the drift

Two separable mechanisms, and the second is what sells the first.

**The angle** is geometry: each panel sits on a plane rotated a few degrees,
and the convention that makes a set of them look composed rather than random is
to toe every panel IN toward the centre of the frame — outer edge nearer, inner
edge further — so the whole reads as a shallow cockpit wrapped around the
player. Left panels take a positive yaw, right panels a negative one.

**The drift** was one number per axis: a first-order lag on the look, applied
opposite the turn, so the panels swung a little as the player looked around.
**It has been removed** — see the addendum below. The angle survived it and
turned out to be carrying the whole effect.

## Addendum — sizing is a fraction, not a number of pixels

*(2026-08-14, after the first live pass.)*

The first cut declared every panel in CSS pixels and clamped them
(`clamp(760px, 86vw, 1360px)`). CSS pixels map 1:1 to screen pixels here, so
that is a **fixed physical size**, and it fails at both ends. On a 2560-wide
display the menu sat in the middle occupying barely half the width and looked
lost; on a mobile-landscape viewport 390 px tall the minimum height of 520 was
taller than the screen and hung off both edges.

The model is now a **design space plus a scale factor** (`layout/scale.view.ts`).
Layout is always computed in design pixels, so a row is the same shape
everywhere and the type scale never needs re-tuning per device; the panel's
FOOTPRINT is magnified to fill a fixed fraction of the viewport.

Three things about it are load-bearing:

- **The scale is driven by HEIGHT.** Readability is bounded by how many rows fit
  and how tall the type is; width only decides how much air sits between a
  label and its value. Driving off width would make an ultrawide scale type up
  as though it were a bigger screen, when it is exactly as tall as the 16:9 one
  beside it.
- **The floor is 1.** Below the reference height the UI does not shrink — it
  shows fewer rows at full size. Scaling down is the intuitive move and it is
  wrong: an 11 px tracked micro-cap at 0.47 scale is five physical pixels,
  which is not small type, it is no type at all.
- **`PanelOpts.scale` magnifies the footprint and leaves the coordinate space
  alone.** The obvious alternative — scaling `cssW`/`cssH` — gives the layout
  more ROOM at the same type size, so a readout gets emptier rather than
  bigger, and every fixed offset inside it drifts from the edge it was measured
  against.

Two consequences fell out that a fixed size had hidden:

- **A row needs a bounded measure even when the panel does not.** Filling the
  screen put "Move forward" 985 px from its "W" on the Keybinds tab, and the
  pair stopped reading as a pair. The panel keeps filling; the row stops at
  `MAX_ROW_W` and the leftover becomes margin.
- **A list longer than its window must still be reachable.** Clipping was
  always the rule — nothing reflows — but clipping without scrolling meant the
  category rail showed four of six on a landscape phone and Keybinds and HUD
  could not be reached by any input. Both lists window and follow the
  selection, with a rule fragment at the edge for "there is more this way".

**The chromatic fringe had the same class of bug.** It was a constant in UV,
which is a fraction of the panel — sub-pixel on a small one and several pixels
on a large one. Once the menu filled the viewport every label grew a visible
red/cyan ghost: not "curved glass" but "broken display", and worse, actual
colour in an interface whose whole argument is that it has none. It is driven
from the panel's live width now, so the split is a constant number of pixels at
any size.

## Addendum — the mark heads the tab row, and the HUD barely scales

*(2026-08-14, second live pass.)*

**The menu button was a second system sharing the screen.** It floated in the
FRAME's top-left while the menu was centred inside it, so on a narrow screen
the two collided and the header had to step aside by a measured inset — which
cost the pages width and still read as a button sitting on top of a panel
rather than as one interface.

It is now the leading square of the header: `[mark] DEAD | HOME LOADOUT …`.
The button is still its own panel, because it has to be up while the menu is
not, but `menuMarkSlot()` is the single function both it and the header read,
so the mark does not move when the menu opens — **the tab row unfolds out of
it**. The inset is gone and the pages have their full width back. It is also
the logo slot: `paintMenuIcon` is the only thing that draws there.

**And the HUD stopped taking the full viewport scale.** Menu and HUD are read
in opposite ways: a menu is read deliberately, standing still, and should own
the screen; a combat readout is caught at the EDGE of vision while you are
looking at something else, and is sized against the player's eye rather than
the window. Scaling both by the same factor made the HUD grow into furniture on
a large display. The readouts take a heavily damped share (0.3) — enough that a
4K panel does not get a postage stamp, nowhere near enough to change what the
HUD feels like where it was already right.

## Addendum — the drift is gone; the ANGLE was the effect all along

*(2026-08-14, third and fourth live passes.)*

The drift was the reference's signature — the thing HUDS+GUIS praised, the
reason this record opens with it — and it is removed. Three findings, in the
order they arrived:

1. **The reticle was riding it**, which is a correctness bug rather than a
   cosmetic one: the drift rotates its group about the camera, so the mark the
   player aims with was sliding away from the point the sim actually shoots at.
2. **The angle was four times too large.** A root rotation's screen throw is
   `DIST · tan(a)` over `2 · DIST · tan(FOV/2)` — the distance cancels, so the
   angle in radians is very nearly the fraction of the frame it moves. 0.035
   rad is ~3.7 % of the height, which walks a readout off a 28 px margin.
3. **Reduced to a sixth of that, it was still wrong** — not because it was too
   big but because it was motion at all. A readout that moves is a readout you
   have to re-find, and the cost is paid every time the player turns, which in
   this game is constantly.

**What survives is the tilt**, and that is the useful lesson: the angle and the
drift were always two mechanisms, and the interesting one is the static half. A
tilt reads as PLACEMENT — the readout is mounted somewhere in the scene — where
motion only ever reads as the readout being unreliable. With the lag gone the
angle went 9° → 16° and the readouts gained the menu's bow, so they are curved
glass rather than tilted stickers.

**A tilted panel does not stay inside its own footprint**, and that is the trap
to remember when an angle moves. Yawing by `a` brings the near half
`(w/2)·sin(a)` closer, and projected size goes as `1/z`, so that half magnifies
outward. At 16° the health readout's 44 px margin rendered as about 14. The
margin pays for the tilt: `HUD_MARGIN` is 60.

**The menu went near-full-bleed (`MENU_FILL` 0.96) and was REVERTED to 0.88**,
along with the mark moving into the header and back out again. Both moves were
aimed at a real complaint — the button floated awkwardly over the game, and the
pages carried dead margin — but taking them together cost the thing the design
is FOR: an inset panel with a curve reads as a surface standing in the world,
and a full-bleed one reads as a page. The curve in particular needs margin to
curve into; at 0.96 the bow had to be eased to 0.2 to stop reading as a warp,
by which point it was barely a curve at all.

So the panel is inset again, the bow is back to 0.3, and the button is once
more its own object in the frame's corner with the header stepping aside for it
when they would collide (`MenuShell.headerInset`, measured rather than a
breakpoint). Recorded because the intermediate state was better in two
respects and worse in the one that matters, and that is the kind of trade worth
being able to look up rather than rediscover.

## Addendum — curvature is a SHAPE, not an amount

*(2026-08-14, fifth pass.)*

"Make the bend stronger" was tried by raising the coefficient and it read as
worse rather than as more. The surface was a paraboloid — depth ∝ u² — which
distributes its bend evenly, so a bigger coefficient bends the MIDDLE of the
panel as hard as the rim. The middle is where the type is. It was buying drama
at the edge by charging the reading zone for it.

**The exponent is the knob, not the coefficient.** At |u| = 1 the depth is
identical whatever the power, so the rim is untouched; at |u| = 0.5 a cubic is
half a parabola's depth and a quartic a quarter. Raising `CURVE_POW` to 3 flattens
the panel where it is read and keeps everything it had where it is only seen —
which is what "more extreme edges, still readable" actually asks for. (3 and not
4: past a cubic the transition starts to read as a crease rather than a curve.)

Two things follow. The grid had to get denser (48×8 → 64×12), because nearly all
of a cubic's bend happens in the outer third and a coarse mesh facets exactly
where the curve is most visible. And the marks now **fade out at the rim**
(`RIM_FADE_PX`), which is the other half of the same request and the half that
costs nothing: a mark dissolving as it approaches the edge reads as a surface
curving away out of the light, where the same edge at full strength reads as a
picture that has been cropped. Drama applied to the frame rather than to the
type. The ancestor reached the same place from the other direction — its console
reserved a margin precisely because a mark inside the falloff is unreadable.

> **Superseded in part by [ADR 0122](0122-the-glass-gets-a-material-and-the-menu-takes-the-frame.md)
> (2026-09-07):** both of this addendum's reverts are undone — the menu takes
> the frame less the corner mark's margin, and the mark is the header's
> leading square. Note that 0122 justified them with a MATERIAL (a body and a
> rim, so an inset was no longer the only thing making the panel read as a
> surface) and that material was itself reverted the same day, for reading as
> a window; see that ADR's addendum. The frame rule outlived its own argument
> and stands on the plainer one — an inset band of world was never what made
> this surface read; the bow and the type riding it are. The `RIM_FADE_PX`
> named above never survived into the code; the rim is lit, not faded.

## Addendum — the lens is the artistic knob

*(2026-08-14, sixth pass.)*

Two facts about the UI camera, both worth knowing before anyone tunes it:

**`DIST` does nothing.** `worldPerCssPx` is derived from it, so a panel's world
size scales with it and so does its bulge — every ratio that decides what the
picture looks like is invariant. Doubling it moves the whole scene twice as far
away and twice as large, which is the same image.

**`FOV` is the only knob that changes anything, and it changes everything.**
The same derivation means a panel keeps its SCREEN size at any FOV — the layout
is untouched — while its world size, and therefore its bulge and the depth its
tilt reaches through, scale with `tan(FOV/2)`. A wider angle buys stronger
foreshortening and a deeper-reading curve on exactly the same layout: a 24 mm
lens instead of a 50 mm, pointed at the same set.

**It was swept from 50 to 110 and moved straight back to 50**, and the sweep
itself has been deleted rather than left in as a knob nobody should turn. Widening it did
exactly what the maths says and still looked worse, which is the useful result:

**The only cue this surface has for being curved is the distortion of its own
content.** A curved glass panel in a film interface reads as glass because of
specular, a rim highlight, thickness, and what refracts behind it. This one has
none of those — it is flat emissive marks on an invisible surface. So the
moment the bend gets strong enough to notice, the thing you notice is a sagging
baseline and a rotated wordmark, and those read as a rendering fault rather
than as a point of view.

That is the third attempt at "more dramatic" to land worse — after a stronger
bow coefficient and after depth parallax — and three failures with one shape
between them is a finding rather than three accidents. **The ceiling is not in
any of these numbers.** Geometry distortion alone is being asked to carry an
effect that normally rests on material, and it cannot. Anything further here
starts with giving the surface a material — a rim highlight keyed to the
surface normal is the cheapest honest version — and only then spends more
geometry.

## Consequences

- **The whole graph is built once** (ADR 0011, generalised again). The
  composite node exists whether or not anything is visible, with `alpha` at 0
  and meshes culled; the menu's dim and the damage wash are uniforms. Adding a
  node when the menu opens would stall on exactly the frame it opened.
- **A full-frame effect cannot be a panel.** The damage wash covers the screen,
  and rasterising a megapixel of smooth gradient per frame of a 0.45 s decay is
  not a thing to do — so `UiSurface` carries a generic `tint`/`tintColor` pair.
  Generic on purpose: the package knows "tint the frame's edges", not "show
  damage".
- **The world's post vignette stays BLACK and carries no red.** The division of
  labour from ADR 0016 survives the HUD moving into the scene: the frame says
  what it feels like, the HUD says what happened and from where.
- **`packages/ui` is a new package, and that is the point.** It knows
  rectangles, textures, focus and events; it names no colour, panel, tab,
  readout or key. PLAN.md §2 says the `@schizo/*` boundary is a hypothesis
  until something else is built on it — this is the first thing built to test
  it, and it was cheaper to run now than after a second site exists.
- **Not seen on real hardware.** This is a pure look change and the repo's
  standing rule (C3) matters more than usual for it.
