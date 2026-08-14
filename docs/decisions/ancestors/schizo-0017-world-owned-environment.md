> **Inherited record — schizo ADR 0017.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0017`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0017 — The environment is world-owned parts, not a framework monolith

**Status:** accepted (2026-07-21)

The stock environment is now a thin composition of exported parts —
`makeSky` (procedural gradient + sun + clouds, `sky.ts`), `defaultLights`,
`defaultGrid` — driven by one small `SkyPalette` whose derived couplings
are computed in a pure `resolveSky`. `defaultEnvironment` assembles the
parts and returns a live `Environment` handle. Worlds customize at
whichever depth they need; the framework enforces the couplings only at
the default path.

## Problem

The gpu arc's sky was two colors mixed inline in `defaultEnvironment` —
pretty enough, but a monolith: a world wanting "the same sky, sunset
colors" had to fork the whole function, silently losing the couplings
buried in it (fog color = horizon color IS the aerial-haze trick; the
hemisphere fill IS the cel material's shade side; the sun light and any
sun visual must share one direction). Upgrading the sky (richer gradient,
sun disc, the ledger's deferred clouds) inside the monolith would have
made every one of those forks worse. schizo's pattern everywhere else —
pawn machinery, the ADR 0016 material seam — is parts worlds assemble,
not knobs worlds beg for.

## Decision

- **A customization ladder, every rung optional.** Tier 0: omit the
  `environment` hook, get the stock look. Tier 1: pass a `SkyPalette`
  (~12 optional fields — colors, sun, cloud cover/tint, wind, fog band)
  to `defaultEnvironment`. Tier 2: compose the exported node factories
  (`skyGradientNode`/`sunNode`/`cloudsNode` over `makeSkyUniforms`) —
  TSL composes; we do not wrap it (0016's declined-DSL rule applies).
  Tier 3: the hook builds something else entirely.
- **Couplings are derived by default, overridden only explicitly.**
  `resolveSky` (pure, node-testable) computes fog color from `horizon`,
  the hemisphere fill from the palette, and normalizes the ONE `sunDir`
  that feeds the dome disc AND the shadow light. Changing a palette color
  can never silently orphan its dependents. At runtime the coupling
  survives via `Environment.setSunDir` (uniform + light together).
- **Animatable = uniforms, not baked constants.** Every color/cover/wind
  value is a TSL uniform on `Sky.uniforms`; cloud drift runs off the
  `time` node. Time-of-day needs no new seam later: a world mutates the
  uniforms per frame from replicated sim state — derived, never streamed
  (invariant 2). A per-frame environment hook stays NOT-built until
  something (that, or the camera-following shadow box) actually needs it.
- **The flagship proves the seam.** The playground overrides Tier 1 in
  `world/environment.view.ts` (late-afternoon palette) — the world folder
  owns the look, `schizo check` polices the domain, and scaffolded
  worlds have a real example to crib.
- **The sun disc is an HDR emitter on purpose** (3× linear, past the 1.15
  bloom threshold): the framework bloom is its glow — no dedicated pass,
  same rule as every other emissive (0016).

## Declined

- A mega-config with per-knob options for lights/grid/post — the
  `Environment` handle exposes the live objects; mutating them beats
  mirroring their APIs in options.
- Physical-sky (`SkyMesh`/Preetham) or HDRI defaults — photoreal fights
  the look bible; a world that wants them uses Tier 3.
- Sky state in the registry/hash — the environment is render-domain,
  full stop. Anything gameplay-visible (darkness AI, weather) would be
  sim state the sky DERIVES from, same as every view system.
