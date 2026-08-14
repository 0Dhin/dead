# 0016 — The look reacts, but the pipeline is built once

**Status:** accepted · 2026-08-13

## Context

The night world does the cheap half of horror with a palette (ADR 0017's
Tier-1 seam): near-black dome, cool moon key, fog pulled to 25→150 m so the
horde arrives out of nothing. What it had no way to express is everything
*past* the geometry — the falloff at the edges of the frame, the grade, the
grain, the mist that pools on the ground, and above all the way the picture
should change when something bites you.

That work is post-processing, and it raised two questions at once: **whose
altitude is it**, and **what happens to the pipeline when a gameplay event
wants to change the picture**.

## The picture is content

`makeView` has exposed `View.post` since the bloom stack went in, with the
comment that a world's environment hook can rebuild `post.outputNode` for its
own stack — and `createSchizoApp` hands the live `View` to that hook before
the first frame. Content view files may import three freely (S1 bans it only
in the sim domain), so the whole TSL display toolkit is already reachable
from `content/world/`.

So the post stack is not a framework feature that content configures. It is
content, the same way `environment.view.ts` already is, and the framework
should stay ignorant of what fog and bloom are. What the framework owes it is
the two things content genuinely cannot reach: **a frame** and **a place in
the sidebar**.

Both hang off the `Environment` handle, which ADR 0017 already established as
the live-mutable seam. A hook that returns it gets `update(EnvFrame)` called
once per frame before the draw, and its `settings` rendered into the HUD.
Nothing new was added to `SchizoAppOptions`, and `site/main.ts` was not
touched.

## The rule: build once, drive with uniforms

ADR 0011 found that adding and removing a light recompiles every material in
the scene, and that players felt it as a one-to-two-second freeze on every
headlight press. The instinct it recorded — *in a backend that compiles
against scene topology, prefer changing a VALUE to changing the graph* —
generalizes straight onto the post stack, where the graph being recompiled is
the pipeline itself.

A damage flash implemented as "add a chromatic-aberration node on hit, remove
it when it fades" would stall on precisely the frame you got hit. The stall
would be short, rare, and perfectly correlated with the most important moment
in the game.

So:

**The post graph is compiled once per quality tier. Everything reactive is a
uniform.**

Every effect that responds to play — the vignette that tightens as health
drops, the aberration that spikes on a hit, the depth-of-field that focuses
when you aim — is present in the graph from the moment its tier is selected,
with a `uniform(float)` driven to zero when it should not be seen. The only
thing that ever rebuilds `outputNode` is a quality change, which is a click
in a menu and never on a gameplay path.

The cost is honest and worth stating: an effect that is in the graph is paid
for every frame, whether or not it is visible. A gather blur at `bokehScale`
0 costs what it costs at 1. That is the price of never stalling, and it is
why an effect nobody can afford belongs in a *tier*, not behind a runtime
branch.

## The second rule: quality is render-only

A graphics preset may change pixels and nothing else. It may not change an
entity count, a tick rate, a spawn radius, or any other number the sim reads.

This is not a style preference. Two clients on different presets running
different sim numbers is a desync, and a desync announces itself as a
divergent world several minutes later rather than as an error (D5, N4). The
existing `?horde=N` knob is deliberately *not* part of any preset, and is
refused outright in a match for the same reason.

`content/world/quality.view.ts` asserts this in a test rather than a comment:
every field of a tier is named, and the test fails if the table grows one the
sim could read.

## Decision

- Post-processing lives in `content/world/`, built through the environment
  hook against `View.post`. The framework provides the seam, never the stack.
- `Environment.update?(f: EnvFrame)` runs each frame *before* the draw, so a
  uniform set from this frame's health is the one this frame's pixels read.
  `EnvFrame` carries the same facts the HUD already gets, assembled at the
  same call site; it is read-only, like everything else in the render domain
  (S3).
- `Environment.settings?: SettingSpec[]` declares named choices; `DomHud`
  renders them, remembers them under `schizo.setting.<key>`, and calls back
  once at mount with the restored pick. The framework never learns what a
  choice means.
- `View.scenePass` is exposed, because a tier that changes MSAA has to build
  a fresh `pass()` — MSAA is a render-target property, not a live uniform —
  and the stock one has to be disposed rather than leaked.

## Consequences

- The `Environment` handle is now a real interface with a lifecycle, not just
  a bag of live objects. Time-of-day, which `sky.ts` has anticipated since it
  was written ("a world can drive time-of-day later by mutating
  `Sky.uniforms` per frame"), now has the hook it was missing.
- Order in the stack is load-bearing and easy to get silently wrong. Bloom's
  1.15 threshold is tuned against the **linear** pass, and `fsr1`/`film`/FXAA
  all want **display-space** input — so the world takes explicit control by
  setting `post.outputColorTransform = false` and calling `renderOutput()`
  itself, mid-chain. Getting that backwards produces a washed-out or
  double-gamma'd frame, not an error.
- A world that wants an effect on a *rare* event still cannot have it for
  free. The answer is the same as ADR 0011's: put it in the graph and drive
  it to zero, or put it in a tier. Never toggle the graph.
- Nothing here touches the sim, the rig, or the doll, so the CONTENT stamp
  and the goldens are untouched by construction. If `npm run check` asks for
  a re-stamp after a change in this area, something leaked into the sim
  domain and that is the bug, not the stamp.
