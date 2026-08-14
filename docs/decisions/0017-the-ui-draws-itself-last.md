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

**The drift** is one number per axis: a first-order lag on the look, clamped to
about 2°, applied opposite the turn. First-order and not a spring, deliberately
— any spring worth the name overshoots, and an overlay that bounces past its
rest angle when you stop turning reads as broken rather than as inertial. An
exponential lag cannot overshoot by construction, so "settles hard" is a
property of the maths instead of a tuning problem.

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
