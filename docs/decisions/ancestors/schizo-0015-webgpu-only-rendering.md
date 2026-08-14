> **Inherited record — schizo ADR 0015.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0015`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0015 — WebGPU-only rendering, fail loudly at the door

**Status:** accepted (2026-07-20) — gpu ledger GPU-1

`makeView` builds a `WebGPURenderer` (`three/webgpu`) and nothing else.
A browser without `navigator.gpu` — or whose adapter request is refused —
gets a full-screen "This world needs WebGPU" door and a thrown error
before the app half-starts. There is no WebGL fallback backend and no
renderer choice knob.

## Problem

Three.js offers two shapes: the classic `WebGLRenderer`, or
`WebGPURenderer` which silently falls back to an internal WebGL2 backend
when WebGPU is missing. The fallback sounds free but isn't: every visual
feature ships on two backends, every look bug asks "which backend was
that on?", and the framework's visual direction (cel/TSL/compute — the
BotW arc) gets designed to the weaker one's limits. Meanwhile WebGPU is
default-on in Chrome/Edge (incl. Linux), Safari 26+, and Firefox
Windows/macOS; the notable gap is Firefox-on-Linux, still rolling out
through 2026.

## Decision

- **One backend.** The renderer surface is one construct in `view.ts`;
  everything downstream (TSL materials, post stack, compute) targets
  WebGPU semantics only. The test matrix is one backend wide.
- **Gate BEFORE construction.** Constructing `WebGPURenderer` unguarded
  would engage its silent WebGL2 fallback — the exact behavior refused
  here. `makeView` checks `navigator.gpu` first and wraps
  `renderer.init()` so an adapter refusal (blocklisted driver) hits the
  same door.
- **The door is a statement, not an apology** (invariant 5 culture:
  fail loudly, not weirdly): what's needed, which browsers have it,
  and the technical detail line for bug reports. `makeView` then throws
  so `createSchizoApp` never returns a half-app.
- **Accepted cost:** Firefox-on-Linux players are locked out until
  Mozilla ships. The owner chose reach-later over a permanent second
  backend.

## Declined

- `forceWebGL` dev escape hatch — a debugging door into the exact dual
  path this ADR removes; if a rendering bug needs a WebGL comparison,
  check out `dev` (the pre-arc WebGL build) instead.
- Feature-detecting per-capability (fallback shaders per effect) — the
  matrix explosion this decision exists to prevent.
