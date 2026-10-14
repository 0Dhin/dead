# 0128 — A phone draws through WebGL

**Status:** accepted (2026-10-14). Amends schizo ADR 0015 (WebGPU-only).

## Context

On a Mali-G615 phone (Dimensity 7300) the game was "real laggy" while a
sibling three.js game on plain WebGL ran smoothly with good graphics on the
same handset. Mobile WebGPU drivers are young; mobile WebGL2 drivers are the
mature path. The owner asked for WebGL on mobile.

`WebGPURenderer` has a WebGL2 backend (`forceWebGL`) that compiles the same
node materials and post graph to GLSL — so the look does not fork. What it
does not have is compute with storage textures, atomics or indirect draws,
and five systems were built on those.

## Decision

`pickBackend` (`packages/client/src/device.ts`): a handheld (coarse pointer)
draws through WebGL2, a desk through WebGPU, a browser with no
`navigator.gpu` through WebGL instead of the door. `?gl=webgl|webgpu` forces
it for one tab. `View.webgl` says which, and every compute user reads it:

- **The lattice** (grass + insects): no compaction. Every cell of the window
  is an instance that derives its own cell from `instanceIndex`; a cell that
  fails the ring/cone test or its own `alive` collapses to a point. The window
  is capped at `WEBGL_MAX_W` cells a side and the ring's fade pulls in to fit
  (`Ring.reach`).
- **The press and ripple fields**: `pingpong.view.ts` — one texel function,
  stepped by a compute on WebGPU and by a full-screen pass into a render
  target on WebGL. three normalises the y convention on both ends.
- **The froxel volume**: never built on WebGL (`tierFor` clamps it).

Through the probe the WebGL backend reads as compat mode (no
`core-features-and-limits`), so `capForDevice` already drops MSAA, AO, DoF
and froxels, and the GPU tier caps at 1 — a phone boots LOW.

## Consequences

- Grass on a phone reaches less far (the window cap). WebGPU is unchanged.
- **Not verified on a GPU here**: this box has no browser that runs WebGL.
  First real run is the phone. `?gl=webgpu` is the escape back.
- The measured CPU cost of the horde (≈10 ms/tick in node at 50 zombies on the
  same phone's CPU) is untouched by this; it is the next cost on a handheld.
