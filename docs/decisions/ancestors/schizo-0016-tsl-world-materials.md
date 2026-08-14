> **Inherited record — schizo ADR 0016.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0016`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0016 — TSL node materials are the blessed world material path

**Status:** accepted (2026-07-20) — gpu ledger GPU-8

`ViewDef.material` is a factory returning a three Material — in practice a
TSL node material (`three/webgpu` + `three/tsl`). The def's prim instances
draw in their own per-def pools (still instanced; the pool key grows a
material prefix), the factory runs once per def, and rig-replaced bones
keep the stock cel material. `schizo check` refuses `three`,
`three/webgpu`, and `three/tsl` imports in sim-domain files — the seam
exists so render ambition never leaks into the determinism domain. The
playground wisp is the proof entity (unlit fresnel glow, pushed HDR so
the framework bloom catches its silhouette).

## Problem

The gpu arc made the framework's own look TSL-native (cel material, sky,
bloom — ADR 0015). Without a sanctioned seam, the first world wanting a
custom look would either fork `PrimPools`' shared material (breaking the
one-material instancing discipline), poke materials through the dev
console, or — worst — import three into sim files where nothing polices
it. GLSL is not an option: there is no WebGL backend to run it (0015).

## Decision

- **The seam is per-DEF, not per-part or per-instance.** One factory, one
  material, its own pools keyed `def|geom`. Per-instance variation keeps
  riding instance colors, same as the stock cel path. A def that needs
  per-part materials is asking for a model skin (`ViewDef.model`), not a
  material.
- **`def.ts` stays three-free.** The factory is typed `() => unknown`
  there (the avatar-shape precedent); the render layer narrows. Worlds
  with a material view file import three types where they use them — in
  the view domain.
- **Enforcement completes the boundary:** `schizo check` now bans bare
  `three` and every `three/*` subpath from sim-domain files. The rule
  existed by convention only — a sim file importing three previously
  slipped through.
- **WebGPU rendering facts worlds inherit** (learned this arc, enforced
  by nothing — documented here and in the ledger): `THREE.Points` draws
  1 px on WebGPU (point-list topology; `PointsMaterial.size` ignored) —
  visible particles are sprites or instanced quads. HDR color
  (`>1.15` linear) is what opts a surface into the framework bloom.

## Declined

- A worlds-facing material DSL or preset table — TSL already is the
  composable layer; wrapping it would only lag it.
- Per-instance material factories — breaks pooling; instance color +
  node logic (which can read it) covers the observed cases.
- Blessing `onBeforeCompile`/GLSL patching — dead API under 0015.
