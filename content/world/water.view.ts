import * as THREE from 'three'
import { MeshBasicNodeMaterial, SpriteNodeMaterial } from 'three/webgpu'
import type { Node, UniformNode } from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  color,
  exp,
  float,
  hash,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  positionWorld,
  reflect,
  reflector,
  screenUV,
  shadow,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  viewportSafeUV,
  viewportTexture,
} from 'three/tsl'
import type { SkyUniforms, View, WarmView } from '@schizo/client'
import { bodyIdOf, type SimWorld } from '@schizo/engine'
import { poolBound, poolsOf, terrainHeightAt, waterLevelAt, type TerrainRecipe, type TerrainStamp } from '../terrain/kit'
import { prng } from '../scenery/kit'
import { cloudShade, makeHeightSampler, type TerrainView } from './terrain.view'
import { halfExtentsOf, pressAt, type PressField } from './press.view'
import { rippleAt, type RippleField } from './ripple.view'
import { WIND_DIR } from './grass.view'
import type { Quality } from './quality.view'
import { asFloat, asVec2, asVec3, asVec4 } from './tsl.view'
import { REFLECT_LAYER } from '../scenery/kit.view'
import { PALETTE } from './palette.view'

/**
 * THE WATER, DRAWN (ADR 0105; second pass 2026-09-07, third 2026-09-09) — one
 * flat sheet per pool at the recipe's own level, shaded the way Breath of the
 * Wild shades a lake. `docs/water.md` §1 lists the painterly claims, §6 what
 * the first frames got wrong and §8 what the third pass found; each claim is
 * one term here.
 *
 * WHAT THE WATER IS is not in this file. Its two body stops, how fast it
 * turns, how much of the picture the mirror carries and how murky it is are
 * `content/world/palette.view.ts` — because a lagoon and a peat pool differ
 * in those and in nothing this file holds (ADR 0127). What is here is how any
 * of them is DRAWN.
 *
 *   · DEPTH IS COLOUR — a three-stop body: the bed seen through the first hand
 *     of water, the shelf, and a deep the eye cannot enter. Which way that
 *     ramp runs is the biome's: an ocean gains saturation with depth and a
 *     lowland pool loses it. Depth is VERTICAL, off the ground's own height
 *     texture (`makeHeightSampler`), not the depth buffer — which cannot be
 *     read under MSAA mid-pass and would make the shoreline crawl with the
 *     camera anyway.
 *   · THE SKY IS IN IT — a fresnel-weighted dome at the reflected direction,
 *     LIFTED to the sky's band before it is sampled (`REFLECT_MIN_Y`): from a
 *     bank every reflected ray grazes the horizon, and the horizon is haze,
 *     so the lake used to mirror the fog. On HIGH the scene itself is in it
 *     too (`Quality.waterReflect`): a planar render from under the plane at a
 *     quarter of the buffer, of the ground and the grown scenery only.
 *   · THE BODY IS LIT, AND BY A COLOUR — an unlit material used to paint the
 *     same blue under `blackout` as at noon, and then a SCALAR one painted
 *     the same grey-cyan under a blood moon as at noon. The body is an albedo
 *     under the mood's fill and key for brightness (`LIT_*`) and under their
 *     HUES for colour (`tint()`, off the same `LookUniforms` the grass reads),
 *     darkened under the key's shadow on the tiers that cast — faded out at
 *     the shadow map's own edge, which on a lake is visible (`SHADOW_FADE`).
 *     A mood may overrule the biome outright (`Look.waterTint`).
 *   · THE SUN SITS ON IT — a tight glint, a broad hardened lobe (the stylised
 *     specular), and sparkles that live over the whole surface by day rather
 *     than only inside the sun's lobe.
 *   · THE SURFACE MOVES A LITTLE — two 3-D noises stretched along the wind
 *     and drifting with it, differenced into a normal that fades with
 *     distance, in BANDS of ripple and calm laid down the wind (`LANE_*`);
 *     a fine jitter joins when it rains; the WAVE FIELD's gradient
 *     (`ripple.view.ts`) bends it where something has moved the water.
 *   · FOAM SAYS WHERE THE EDGE IS — a lace that is dense at the line and
 *     dissolves outward, inward lines across it, sparse flecks beyond; a
 *     RING off the press field at a body's edge; a trail behind it; a
 *     whitening on the wave field's crests.
 *   · SOMETHING LIVES IN IT — an algal SCUM on the shallows, laid over the
 *     mirror rather than under it, because a mat of duckweed does not reflect
 *     the sky and that is what makes it read as a mat (`SCUM_*`).
 *   · THE EDGE IS A GRADIENT — over the first hand of depth the sheet fades
 *     to exactly the scene. The terrain is a 2 m grid and a flat plane cuts
 *     it along triangle edges; an opaque sheet at the line drew that polygon.
 *   · THE BED IS SEEN THROUGH IT (the tiers with the copy) — the scene,
 *     sampled through the rippled normal, bent by depth; the bend is
 *     cancelled where it would drag the bank (the height sampler at the
 *     offset says the ground there is above the level). Caustics light the
 *     bed and the shelf by day. Rain rings arrive with `Look.wet` — ash falls
 *     too, and it does not ring a pond.
 *
 * Alpha-blended over the opaque scene with depth WRITTEN, so the mist and the
 * depth of field read the surface's own distance. Double-sided.
 *
 * ── THREE MATERIALS, not one graph with the terms multiplied out ──
 *
 * A node that is BUILT costs whether or not its result is read: the viewport
 * copy copies the whole drawing buffer, a reflector renders the scene. So
 * there are three complete graphs, prepared as needed, and `setTier` assigns
 * one — a swap, never a rebuild (ADR 0016):
 *
 *   CHEAP  (water < 1)      one ripple layer forward-differenced, the wave
 *                           field, the lifted dome, lace foam, the wind lanes
 *                           and a one-octave scum, alpha-blended. No copy,
 *                           no shadow.
 *   FULL   (water ≥ 1)      everything above the line: two ripple layers, the
 *                           scene copy and refraction, caustics, sparkles, the
 *                           key's shadow. Opaque — the scene is composited
 *                           through it.
 *   PLANAR (waterReflect)   FULL plus the planar reflection.
 *
 * A pool is drawn at EVERY tier: one a player cannot see is one they walk
 * into.
 *
 * ── What moves in it ──
 *
 * Spray and sound are WORLD-owned, like the press field: every frame the root
 * bodies near the camera are tested against the level; a body moving at the
 * surface throws spray by its speed, one arriving from above throws a burst
 * and a plop. The spray is ONE instanced camera-facing quad.
 */

// ---------------------------------------------------------------------------
// Tunables — the look
// ---------------------------------------------------------------------------

/** WHAT THE WATER IS — its two body stops, how fast it turns, how much of the
 *  picture the mirror carries — is `content/world/palette.view.ts`, because a
 *  lagoon and a peat pool differ in those and in nothing else this file
 *  holds. What is left here is how it is DRAWN. */
const W = PALETTE.water
/** Metres of depth over which the sheet fades in from exactly the scene —
 *  see THE EDGE IS A GRADIENT above. */
const EDGE_FADE = 0.18
/** Fresnel: water's F0, and the least elevation the reflected ray is lifted
 *  to before it samples the dome (`W.reflectMax` / `W.reflectTint` carry the
 *  rest — a pale sky mirrored straight is milk). */
const F0 = 0.04
const REFLECT_MIN_Y = 0.22
/** How BRIGHT the body is: `LIT_FLOOR + LIT_FILL·fill + LIT_KEY·key·day`,
 *  capped. Noon (key 2.2, fill 0.98) lands at 1.14, the shipped night at
 *  0.36, `blackout` at 0.31 — a lake that is dark when the world is.
 *
 *  Its COLOUR is `tint()`, below: this is a scalar and always was, which is
 *  why a lake under a blood moon stayed grey-cyan (ADR 0127). */
const LIT_FLOOR = 0.25
const LIT_FILL = 0.5
const LIT_KEY = 0.18
const LIT_MAX = 1.15
/**
 * The body under the key's shadow, where the glint and sparkle also die — and
 * the fraction of the shadow map's half-extent over which the tap is faded
 * OUT at its edge (so 0.16 of a ±45 m box is the last ~7 m).
 *
 * THE BOX HAS AN EDGE AND THE LAKE IS WHERE IT SHOWS (ADR 0127). The key's
 * shadow camera is a bounded box about a focus that rides ahead of the camera
 * (`environment.view.ts`, `followShadow`), and three's own `ShadowNode` reads
 * everything outside it as LIT — so a real shadow inside the box simply stops
 * at the boundary, which a low sun projects onto the ground as a skewed
 * parallelogram. Everywhere else in the world that edge lands on grass, rock
 * or a wall and nobody sees it; on a lake it lands on the one big flat
 * untextured surface in the game, and a 45 % step across it drew a hard-edged
 * quad on the mere at dusk — verified live by widening the box, at which point
 * it vanished. Fading the tap to "lit" over the last of the map costs a
 * handful of ALU and puts the seam where a shadow was going to be missing
 * anyway. The ground cannot do this: its shadow arrives through
 * `MeshToonNodeMaterial`'s built-in lighting, where the frustum test is a hard
 * `select`. PLAN carries the cascade.
 */
const SHADOW_DARK = 0.55
const SHADOW_FADE = 0.16
/** The glint: a tight lobe past the bloom threshold on purpose. The broad
 *  lobe beside it is `pow` then a smoothstep, which is what gives a stylised
 *  highlight an EDGE. Both scale with the key's strength. */
const GLINT_POW = 260
const GLINT_AMP = 2.4
const SPEC_POW = 14
const SPEC_FROM = 0.3
const SPEC_TO = 0.62
const SPEC_AMP = 0.16
/** Sparkles: the noise's scale in 1/m, its threshold, how bright, the lobe
 *  about the glint they favour, and the FLOOR — the share that lives over the
 *  whole surface by day whatever the sun's angle. */
const SPARKLE_M = 0.06
const SPARKLE_FROM = 0.64
const SPARKLE_AMP = 2.2
const SPARKLE_LOBE = 2
const SPARKLE_FLOOR = 0.22
const SPARKLE_RATE = 0.9
/** Ripples: two layers, metres per feature and how fast they churn, the
 *  slope they put on the normal. The broad layer's domain is stretched
 *  `RIPPLE_STRETCH` along the wind and both drift with `windPhase`, so they
 *  are wind-drawn rather than boiling in place. The slope falls to
 *  `RIPPLE_FAR_SLOPE` over `RIPPLE_FAR_FROM`…`TO` metres: a full-strength
 *  normal at sixty metres only shimmers. */
const RIPPLE_M = 2.6
const RIPPLE_RATE = 0.16
const RIPPLE_FINE_M = 0.75
const RIPPLE_FINE_RATE = 0.4
const RIPPLE_SLOPE = 0.075
const RIPPLE_STRETCH = 2.4
const RIPPLE_DRIFT = 0.35
const RIPPLE_FAR_FROM = 15
const RIPPLE_FAR_TO = 60
const RIPPLE_FAR_SLOPE = 0.35
/** The gradient step (m) the normal is differenced over. */
const RIPPLE_EPS = 0.12
/**
 * WIND LANES (ADR 0127) — the bands of ripple and calm that lie ALONG the
 * wind on any real sheltered water, at roughly this spacing across it.
 *
 * The ripple noise was already stretched down the wind, which gives the
 * WAVELETS a direction; this gives the SURFACE one. Without it a lake reads
 * as evenly agitated everywhere, which is the one thing water never is —
 * every pond has slicks where the bank shelters it and streaks where it does
 * not, and the eye reads those bands as "there is air moving over this"
 * faster than it reads any individual ripple.
 *
 * One noise, stretched hard along the wind (so the bands are long) and
 * modulating the ripple SLOPE between `LANE_CALM` and 1 rather than the
 * height — a slick is flat, not still.
 */
const LANE_M = 9
const LANE_STRETCH = 7
const LANE_CALM = 0.35
const LANE_DRIFT = 0.12
/** Foam. The band reaches `W.foamDepth` in; the noise that breaks it passes
 *  `FOAM_FROM` at the line and a rising mark further in, so the lace is dense
 *  at the edge and dissolves rather than stopping. Inward lines cross it;
 *  sparse flecks reach `FOAM_FLECK_DEPTH`. The white leans toward the dome,
 *  which is what lights foam, and dims with the mood. */
const FOAM_M = 1.1
const FOAM_FROM = 0.58
const FOAM_LINES = 3
const FOAM_LINE_RATE = 0.35
const FOAM_FLECK_DEPTH = 0.7
/**
 * The wake. The press field's stamp is a plateau that falls to nothing at
 * the body's edge plus a stride (`press.view.ts`, `PLATEAU`), so its
 * GRADIENT peaks in a ring round the body — `RING_GRAD` is the 1/m it takes
 * to count, and the inner half of that falloff (press above `RING_PRESS`)
 * is the ring that hugs the body. The trail is the press it left behind,
 * streaked by a noise so it reads as churn rather than a painted disc.
 * The ripple field's steepness adds a whitening on the crests near a body.
 */
const RING_GRAD = 1.3
const RING_PRESS = 0.4
const RING_AMP = 0.85
const TRAIL_FROM = 0.12
const TRAIL_FULL = 0.6
const TRAIL_AMP = 0.55
const TRAIL_M = 0.9
const CREST_FROM = 0.012
const CREST_FULL = 0.035
const CREST_AMP = 0.35
/** How hard the ripple field's gradient bends the surface normal — the
 *  sim's heights are small on purpose. */
const RIPPLE_GAIN = 2.2
/** Refraction: screen-space offset per unit of normal tilt at one metre,
 *  fading in over the first hand of depth, and the screen-to-world factor
 *  the guard uses to ask the height sampler what the offset would land on. */
const REFRACT_K = 0.22
const REFRACT_DEPTH_IN = 0.35
const REFRACT_GUARD = 1.5
/** Caustics: the cells' scale and their rate (`W.caustics` is how bright). */
const CAUSTIC_M = 1.7
const CAUSTIC_RATE = 0.45
/**
 * SCUM (ADR 0127) — the algal film a still, rich pool grows on its shallows.
 * Two octaves at `SCUM_M` broken by a broader drift so it gathers in the lee
 * rather than covering everything, held to the water under `SCUM_DEPTH`
 * (where the light reaches) and pulled off the very edge, which is where a
 * wader and the foam keep it broken.
 *
 * It sits ON the surface, so it goes on AFTER the mirror: a mat of duckweed
 * does not reflect the sky, which is exactly what makes it read as a mat and
 * not as a green patch of water.
 */
const SCUM_M = 2.6
const SCUM_DRIFT_M = 21
const SCUM_DEPTH = 1.4
const SCUM_EDGE = 0.12
const SCUM_RATE = 0.02
/** Rain rings: cells per metre, how fast a ring runs out, how bright.
 *
 *  `RAIN_CELL_BIAS` keeps the hashed cell id POSITIVE. `hash()` in TSL opens
 *  with `seed.toUint()`, and converting a negative float to `u32` in WGSL is
 *  not defined to do anything useful — every cell at a pool got the same
 *  seed, so every ring got the same centre and the same phase and the whole
 *  surface came out as a lattice of identical circles (seen under `ashfall`,
 *  ADR 0127). Every pool in this world sits at negative coordinates, so this
 *  was every ring there is. */
export const RAIN_CELLS = 1.3
const RAIN_RATE = 1.8
const RAIN_AMP = 0.9
export const RAIN_CELL_BIAS = 4096
/** …and how many cells carry a ring at all. Every cell ringing on its own
 *  phase still reads as a GRID, because the eye finds the lattice through the
 *  varying radii; dropping half of them breaks it. */
const RAIN_CHANCE = 0.55
/** The planar reflection (HIGH): the buffer fraction it renders at, its share
 *  of the mirror term, how far the ripple normal bends it (screen fraction),
 *  and its lean into the fog with the fragment's distance — the mirrored
 *  render carries the scene's fog node but not the post mist. */
const PLANAR_RES = 0.25
const PLANAR_MIX = 0.7
const PLANAR_DISTORT = 0.03
/** Small and far: the first cut leaned 0.6 toward the fog from 25 m, and the
 *  far half of the mere went grey — the mirrored-fog problem this pass exists
 *  to remove, reintroduced by its own compromise. Seen in the first frame. */
const PLANAR_FOG_FROM = 40
const PLANAR_FOG_TO = 110
const PLANAR_FOG = 0.25
/** m the surface sheet reaches past a pool's stamp — the basin is dug a
 *  bank higher than the water at the edge, so nothing past it shows. */
const SHEET_MARGIN = 2
// ---------------------------------------------------------------------------
// Tunables — what moves
// ---------------------------------------------------------------------------

/** Spray: the pool, the rate per m/s of a body moving at the surface, the
 *  burst on entry, and the sprite's life and size. */
const SPRAY_POOL = 96
const SPRAY_PER_MS = 9
const SPRAY_MAX_RATE = 40
const SPRAY_BURST = 26
const SPRAY_LIFE = 0.55
const SPRAY_SIZE = 0.16
const SPRAY_GRAVITY = 9
const SPRAY_TINT = 0xe6f4fb
const SPRAY_OPACITY = 0.85
/** Alpha below which a droplet's fragment is DISCARDED rather than blended —
 *  ADR 0041, the same reason the dust and the emitters do it: a quad has no
 *  normal attribute, so on the AO tiers its empty corners write garbage into
 *  the MRT normal buffer and GTAO paints a dark rectangle the size of the
 *  card. Cheap twice over — the discarded fragments skip blending too. */
const SPRAY_ALPHA_CUTOFF = 0.02
/** Seconds between sweeps of the per-body `wet` memory. Bodies over water go
 *  in it and dry ones are dropped on sight; this is for the ones that walk
 *  out of `SPRAY_RANGE` while still wet, which no other path can see. */
const WET_PRUNE = 2
/** m/s DOWN a body must arrive at to be a plunge rather than a wade-in. */
const PLUNGE_VY = 2.2
/** Bodies further than this from the camera never splash (m). */
const SPRAY_RANGE = 45
/** m over the surface a body's bottom may sit and still count as in it. */
const SURFACE_SLACK = 0.12
/** The swish: a wading body's periodic wet noise, seconds apart at pace. */
const SWISH_PERIOD = 0.42
const SWISH_MIN_SPEED = 1.3

// ---------------------------------------------------------------------------
// Tunables — what lives on it (ADR 0121)
// ---------------------------------------------------------------------------

/** FISH SHADOWS under the surface — dark ellipses cruising the shelf, seen
 *  through the water on the tiers that draw it: how many a pool holds, how
 *  fast, how long, how far under the level (never nearer the bed than a
 *  hand), the least water they swim in, how fast they wander. */
const FISH_PER_POOL = 3
const FISH_SPEED = 0.55
const FISH_LEN = 0.42
const FISH_UNDER = 0.28
const FISH_MIN_DEPTH = 0.45
const FISH_TURN = 0.9
/** LEAVES on the surface, drifting down the wind and respawning upwind when
 *  they beach. Colours are the trees' autumn, not the water's. */
const LEAF_PER_POOL = 6
const LEAF_SIZE = 0.13
const LEAF_DRIFT = 0.07
const LEAF_TINTS = [0xb98a3a, 0x8a7a2e, 0x6e7c3a, 0xa8623a] as const
/** Pools further than this from the camera hold no life this frame. */
const LIFE_RANGE = 70
/** The most pools the life buffers are sized for — `MAX_POOLS`'s twin. */
const LIFE_POOLS = 8

// ---------------------------------------------------------------------------
// The surface's graph
// ---------------------------------------------------------------------------

export interface Water {
  /** Once per frame, after the press field: bind, drive time, spray, sound. */
  update(view: View, world: SimWorld, dt: number): void
  setTier(q: Quality): void
  setWind(speed: number): void
  /** The mood's key and fill intensities — how BRIGHT the body is (`LIT_*`).
   *  Its hue comes off `LookUniforms` (`tint()`) and needs no handle. */
  setLight(key: number, fill: number): void
  /** A mood's own opinion of the water's colour: a tint and how far to pull
   *  the palette's body toward it (`Look.waterTint` / `waterMix`). 0 keeps
   *  the palette exactly, which is what almost every look wants. */
  setTint(hex: number, mix: number): void
  /** The key's world→shadow-UV matrix (`light.shadow.matrix`), so the tap can
   *  be faded out at the map's edge rather than stepping (`SHADOW_FADE`). */
  setShadowMatrix(m: THREE.Matrix4): void
  /** The mood's precipitation, 0…1 — a rougher surface. */
  readonly fall: UniformNode<'float', number>
  /** …and how much of what falls is WATER (`Look.wet`) — the rain rings. */
  readonly wet: UniformNode<'float', number>
  /** 0 above every surface … 1 with the camera under one. The environment
   *  reads it to drown the air. */
  readonly submerged: number
  /** How many bodies the per-body wet memory is holding. A diagnostic, and
   *  the only way a headless test can pin that the map is pruned rather than
   *  growing for the whole session — which is what it used to do. */
  readonly wetCount: number
  /**
   * The planar reflector as a SECOND VIEW for the warm to compile, or nothing
   * on a tier without one (ADR 0126's addendum).
   *
   * A pipeline is keyed on the target it draws into, so the reflector's pass —
   * the whole reflect layer, from a virtual camera, into the reflector's own
   * half-float target — needs its own compile. Nothing did it, so those
   * pipelines were built on the frame the water first came into view: the
   * "hitch when the water appears" report. The draw calls jumping a couple of
   * hundred at the same moment is the second submission itself, and is by
   * design (`REFLECT_LAYER` — the ground and the trees, measured at
   * +127…+194 draws).
   */
  warmViews(): readonly WarmView[]
}

/** A 64² radial alpha for the spray sprites — soft, no mipmaps (a distant
 *  sprite averaged to a block is `puff.ts`'s lesson), and sample math rather
 *  than a canvas so the graph builds with no document in sight. */
function sprayTexture(): THREE.DataTexture {
  const N = 64
  const data = new Uint8Array(N * N * 4)
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (x + 0.5) / N - 0.5
      const dy = (y + 0.5) / N - 0.5
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2)
      const a = r < 0.45 ? 1 - (r / 0.45) * 0.3 : 0.7 * (1 - (r - 0.45) / 0.55)
      const k = (y * N + x) * 4
      data[k] = data[k + 1] = data[k + 2] = 255
      data[k + 3] = Math.round(Math.max(0, a) * 255)
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.generateMipmaps = false
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** The dome at a direction — `skyGradientNode`'s shape on a direction of our
 *  choosing, lifted to `REFLECT_MIN_Y` first (see the header). */
const skyAt = (u: SkyUniforms, d: Node<'vec3'>) => {
  const dc = vec3(d.x, d.y.max(REFLECT_MIN_Y), d.z).normalize()
  const up = dc.y
  return asVec3(mix(mix(asVec3(u.horizon), asVec3(u.sky), smoothstep(0.02, 0.24, up)), asVec3(u.zenith), smoothstep(0.22, 0.72, up)))
}

type SurfaceKind = 'cheap' | 'full' | 'planar'

/** `location` does not exist headless — the model blueprint runs with no
 *  browser at all (CLAUDE.md), and a flag nobody can type is simply off. */
const SEARCH = (): string => (typeof location === 'undefined' ? '' : location.search)

/** The URL name for {@link reflectionDrawn}. */
export const REFLECT_PARAM = 'reflect'

/** What the URL says about the planar reflection: force it on, force it off,
 *  or say nothing and let the tier decide. */
export type ReflectionMode = 'on' | 'off' | 'auto'

/**
 * `?reflect=off` / `?reflect=on` — the planar reflection, forced either way.
 *
 * The second half of `?water=off`, and the half worth separating, because the
 * two costs are not the same shape. The surface is fragment work over the
 * pixels the water covers. The reflection is a **PASS**: the scene rendered
 * again from a virtual camera under the plane — the ground and every grown
 * tree (`REFLECT_LAYER`), a second render list, a second set of draws, into a
 * quarter-buffer half-float target. If `?water=off` cured a hitch and this
 * does too, it was the pass and the surface is innocent.
 *
 * It needs no new machinery: `setTier` already wears the planar graph only
 * when `Quality.waterReflect` asks, and both the per-frame reflector drive and
 * its warm key off that same choice. The flag just overrules that one boolean.
 *
 * **`on` exists because the tier now says false.** `Quality.waterReflect` was
 * retired at HIGH when this pass was bisected to a frame stall, and a feature
 * nobody can switch back on is a feature nobody will fix — so the flag has to
 * work in both directions, and `on` outranks the tier the same way `off` does.
 *
 * Never written to the profile — see {@link waterDrawn}.
 */
export const reflectionMode = (search: string = SEARCH()): ReflectionMode => {
  const v = new URLSearchParams(search).get(REFLECT_PARAM)
  return v === 'off' ? 'off' : v === 'on' ? 'on' : 'auto'
}

/** Whether the tier's answer survives the URL. `auto` defers to the tier. */
export const reflectionDrawn = (search: string = SEARCH()): boolean => reflectionMode(search) !== 'off'

/** The URL name for {@link waterDrawn}. */
export const WATER_PARAM = 'water'

/**
 * `?water=off` — DRAW no water. A bisect switch, not a quality rung.
 *
 * `Quality.water` deliberately cannot do this: its header says the surfaces
 * are drawn at every tier, because "a pool that vanished with a preset would
 * be a pool a player could not see they were about to walk into". That rule is
 * right and this does not weaken it — a preset is a thing a PLAYER picks, and
 * this is a thing a developer types to answer one question: is the water what
 * is costing the frame? So it is a URL flag, it is loud in the console, and —
 * unlike `?gfx`/`?res`/`?grass`/`?mood`, which write through on purpose so a
 * sweep's override sticks — **it is never written to the profile.** A
 * persisted "water off" is a trap: the tab that answered the question would
 * keep answering it for every session after, and the pool stays invisible
 * long after anyone remembers why.
 *
 * RENDER ONLY. The sim's liquid volumes are untouched (ADR 0105), so a body
 * still floats, still swims and still drowns in water nobody can see. That is
 * deliberate: it keeps the A/B honest by changing exactly one thing.
 */
export const waterDrawn = (search: string = SEARCH()): boolean =>
  new URLSearchParams(search).get(WATER_PARAM) !== 'off'

export function makeWater(
  view: View,
  terrain: TerrainView,
  press: PressField,
  ripple: RippleField,
  sky: SkyUniforms,
  fogColor: UniformNode<'color', THREE.Color>,
  /** The key light, for the shadow tap on the graphs that cast. Optional so
   *  a headless rig builds without a light. */
  sun: THREE.DirectionalLight | null = null,
): Water {
  const look = terrain.look
  const SHOWN = waterDrawn()
  if (!SHOWN) console.log(`[schizo] water: NOT DRAWN (?${WATER_PARAM}=off) — render only; bodies still swim and drown`)
  const REFLECT = reflectionMode()
  if (SHOWN && REFLECT === 'off') console.log(`[schizo] water: no planar reflection (?${REFLECT_PARAM}=off) — the surface is still drawn`)
  if (SHOWN && REFLECT === 'on') console.log(`[schizo] water: planar reflection FORCED ON (?${REFLECT_PARAM}=on) — off by default because the pass stalls the frame`)
  const heightAt = makeHeightSampler(terrain)
  /** How much of the two FIELD-driven terms (the wave normal, the wakes) the
   *  cheap surface takes: 1 at LOW, 0 at OFF where neither compute runs. The
   *  full graph has no tier uniform — it IS the tier. */
  const uFields = uniform(1)
  const uTime = uniform(0)
  const uWind = uniform(1)
  /** The mood's key and fill. Defaults are a lit day, so a water built and
   *  never driven looks like water rather than like ink. */
  const uKey = uniform(1.5)
  const uFill = uniform(0.7)
  const fall = uniform(0)
  const uWet = uniform(0)
  const uMoodTint = uniform(new THREE.Color(0, 0, 0))
  const uMoodMix = uniform(0)
  const uShadowMat = uniform(new THREE.Matrix4())
  const wind = vec2(WIND_DIR.x, WIND_DIR.y)
  const across = vec2(-WIND_DIR.y, WIND_DIR.x)

  /** How lit the body is — see `LIT_*`. */
  const lit = () => asFloat(float(LIT_FLOOR).add(uFill.mul(LIT_FILL)).add(uKey.mul(LIT_KEY).mul(look.day)).clamp(0, LIT_MAX))
  /** The key's strength as a 0…1 weight on the specular terms. */
  const keyWeight = () => asFloat(uKey.mul(0.5).min(1))
  /**
   * WHAT COLOUR THE LIGHT ON THE WATER IS (ADR 0127) — the key's hue where
   * the key is doing the lighting, the shade's where it is not.
   *
   * The body used to be multiplied by a SCALAR, which is why a lake under a
   * blood moon stayed the same grey-cyan it is at noon while every other
   * surface in the world went red: the ground and the grass have read
   * `keyColor` and `shadeTint` since ADR 0098, and the water never did. It
   * needs no new plumbing — `applyLook` already drives both.
   *
   * Both are used as HUES, at unit value: `shadeTint` arrives normalised
   * (the environment does it, so occlusion darkens and the light does not
   * darken twice) and the key is normalised here, because `keyColor` is the
   * mood's `light` verbatim and a dim one would darken the lake a second
   * time on top of `lit()`.
   */
  const tint = () => {
    const key = asVec3(look.keyColor)
    const keyHue = asVec3(key.div(key.r.max(key.g).max(key.b).max(1e-3)))
    // The key's share of what is lighting the surface. A lake faces straight
    // up, so both reach it: this is which one is WINNING, not a shadow term.
    const keyShare = asFloat(uKey.mul(look.day).div(uKey.mul(look.day).add(uFill).max(1e-3)))
    return asVec3(mix(asVec3(look.shadeTint), keyHue, keyShare))
  }
  /** A mood's own opinion of the body, over the palette's — `Look.waterTint`
   *  / `waterMix`, the shape `fogTint`/`fogMix` already argued for, and for
   *  the same reason: the derived answer is right almost always and wrong
   *  exactly where a mood is not a time of day. */
  const moody = (c: Node<'vec3'>) => asVec3(mix(c, asVec3(uMoodTint), uMoodMix))

  // --- the ripple height and its normal, in a wind-stretched, wind-drifted domain
  const drifted = (xz: Node<'vec2'>, k: number) => xz.add(wind.mul(look.windPhase.mul(RIPPLE_DRIFT * k)))
  const broadDomain = (xz: Node<'vec2'>) => {
    const p = drifted(xz, 1)
    return vec2(p.dot(wind).div(RIPPLE_STRETCH), p.dot(across))
  }
  const broadH = (xz: Node<'vec2'>) =>
    asFloat(mx_noise_float(vec3(broadDomain(xz).mul(1 / RIPPLE_M), uTime.mul(RIPPLE_RATE).mul(uWind.mul(0.5).add(0.5)))))
  /** The wind lanes: `LANE_CALM`…1 on the ripple's slope, in long bands down
   *  the wind — see `LANE_M`. Sampled once per fragment and folded into the
   *  same `slope` the distance fade uses, so it costs one noise, not a term. */
  const laneAt = (xz: Node<'vec2'>) => {
    const p = xz.add(wind.mul(look.windPhase.mul(LANE_DRIFT)))
    const q = vec2(p.dot(wind).div(LANE_STRETCH), p.dot(across))
    const n = asFloat(mx_noise_float(vec3(q.mul(1 / LANE_M), uTime.mul(0.05))))
    return asFloat(mix(float(LANE_CALM), float(1), smoothstep(-0.3, 0.35, n)))
  }
  const rippleH = (xz: Node<'vec2'>) => {
    const fine = mx_noise_float(vec3(drifted(xz, 0.6).mul(1 / RIPPLE_FINE_M).add(vec2(7.3, 2.1)), uTime.mul(RIPPLE_FINE_RATE)))
    const rain = mx_noise_float(vec3(xz.mul(1 / 0.3), uTime.mul(3.5))).mul(fall).mul(0.5)
    return asFloat(broadH(xz).add(fine.mul(0.45)).add(rain))
  }
  const rippleNormal = (xz: Node<'vec2'>, slope: Node<'float'>) => {
    const e = RIPPLE_EPS
    const dx = rippleH(xz.add(vec2(e, 0))).sub(rippleH(xz.sub(vec2(e, 0))))
    const dz = rippleH(xz.add(vec2(0, e))).sub(rippleH(xz.sub(vec2(0, e))))
    const k = slope.mul(RIPPLE_SLOPE / (2 * e))
    return asVec3(vec3(dx.mul(k.negate()), 1, dz.mul(k.negate())).normalize())
  }
  /** The broad layer alone, forward-differenced sharing its centre sample:
   *  three noises where the central difference of two layers costs twelve. */
  const rippleNormalCheap = (xz: Node<'vec2'>, slope: Node<'float'>) => {
    const e = RIPPLE_EPS
    const c = broadH(xz)
    const dx = broadH(xz.add(vec2(e, 0))).sub(c)
    const dz = broadH(xz.add(vec2(0, e))).sub(c)
    const k = slope.mul(RIPPLE_SLOPE / e)
    return asVec3(vec3(dx.mul(k.negate()), 1, dz.mul(k.negate())).normalize())
  }

  // --- foam at the shore: lace, lines, flecks (see FOAM_*)
  const shoreFoam = (xz: Node<'vec2'>, depth: Node<'float'>, full: boolean) => {
    const band = asFloat(float(1).sub(smoothstep(float(0), float(W.foamDepth), depth)))
    const n = asFloat(mx_fractal_noise_float(vec3(xz.mul(1 / FOAM_M), uTime.mul(0.25)), 2, 2, 0.5)).mul(0.5).add(0.5)
    // Dense at the line, dissolving outward: the mark the noise must pass
    // rises as the band falls.
    const mark = n.mul(band.mul(0.4).add(0.6)).sub(float(1).sub(band).mul(0.2))
    const lace = smoothstep(float(FOAM_FROM), float(FOAM_FROM + 0.18), mark)
    const lines = asFloat(depth.mul(1 / W.foamDepth).mul(FOAM_LINES).sub(uTime.mul(FOAM_LINE_RATE)).fract())
    const line = smoothstep(0.55, 0.75, lines).mul(float(1).sub(smoothstep(0.75, 0.95, lines))).mul(band.mul(band)).mul(smoothstep(0.35, 0.6, n))
    let foam = asFloat(lace.max(line))
    if (full) {
      const n2 = asFloat(mx_noise_float(vec3(xz.mul(1 / 0.4).add(vec2(3.1, 9.7)), uTime.mul(0.3)))).mul(0.5).add(0.5)
      const flecks = smoothstep(0.8, 0.88, n2).mul(float(1).sub(smoothstep(float(0.1), float(FOAM_FLECK_DEPTH), depth))).mul(0.7)
      foam = asFloat(foam.max(flecks))
    }
    return foam
  }

  // --- the wake: a ring at the body, a streaked trail behind it, and a
  //     whitening on the ripple field's steepest crests
  const wakeFoam = (xz: Node<'vec2'>, ripH: Node<'float'>, full = true) => {
    const pr = pressAt(press, xz)
    const grad = asFloat(pr.gb.length())
    const ring = smoothstep(float(RING_GRAD * 0.6), float(RING_GRAD), grad).mul(smoothstep(float(RING_PRESS), float(RING_PRESS + 0.3), asFloat(pr.r)))
    const streak = asFloat(
      full
        ? mx_fractal_noise_float(vec3(xz.mul(1 / TRAIL_M), uTime.mul(0.8)), 2, 2, 0.5)
        : mx_noise_float(vec3(xz.mul(1 / TRAIL_M), uTime.mul(0.8))),
    ).mul(0.5).add(0.5)
    // The trail is the press a body LEFT — its plateau, where it still
    // stands, is the body's own and stays clear.
    const left = float(1).sub(smoothstep(float(RING_PRESS), float(RING_PRESS + 0.3), asFloat(pr.r)))
    const trail = smoothstep(float(TRAIL_FROM), float(TRAIL_FULL), asFloat(pr.r)).mul(left).mul(smoothstep(0.42, 0.7, streak))
    const crest = smoothstep(float(CREST_FROM), float(CREST_FULL), ripH.abs())
    return asFloat(ring.mul(RING_AMP).max(trail.mul(TRAIL_AMP)).max(crest.mul(CREST_AMP)))
  }

  // --- caustics: two ridged noises, the bed lit through the shallows
  const caustics = (xz: Node<'vec2'>) => {
    const a = float(1).sub(mx_noise_float(vec3(xz.mul(1 / CAUSTIC_M), uTime.mul(CAUSTIC_RATE))).abs())
    const b = float(1).sub(mx_noise_float(vec3(xz.mul(1 / CAUSTIC_M).add(vec2(3.7, 8.1)), uTime.mul(CAUSTIC_RATE).add(5))).abs())
    return asFloat(a.mul(b).pow(3))
  }

  // --- rain rings: one per cell, expanding and dying, on a hashed clock.
  //     `RAIN_CELL_BIAS` is load-bearing — see it.
  const rainRings = (xz: Node<'vec2'>) => {
    const cell = xz.mul(RAIN_CELLS)
    const id = cell.floor().add(RAIN_CELL_BIAS)
    const seed = asFloat(hash(id.x.add(id.y.mul(311)).add(17)))
    const seed2 = asFloat(hash(id.x.mul(7).add(id.y.mul(131)).add(3)))
    const drop = asFloat(hash(id.x.mul(29).add(id.y.mul(577)).add(101)))
    const centre = vec2(seed, seed2).mul(0.9).add(0.05)
    const d = cell.fract().sub(centre).length()
    const age = asFloat(uTime.mul(RAIN_RATE).add(seed.mul(9)).fract())
    const r = age.mul(0.45)
    const ring = smoothstep(0.045, 0, d.sub(r).abs()).mul(float(1).sub(age)).mul(drop.lessThan(RAIN_CHANCE).select(float(1), float(0)))
    // `wet`, not `fall`: ash falls too, and it does not ring a pond.
    return asFloat(ring.mul(uWet).mul(RAIN_AMP))
  }

  /**
   * SCUM at a world (x, z) and depth, 0 clear … 1 a mat of it — see `SCUM_*`.
   * The drift is what keeps a pond from being paved with it, exactly as it is
   * what keeps a pond from being paved with lily pads (ADR 0121).
   */
  const scumAt = (xz: Node<'vec2'>, depth: Node<'float'>, full: boolean) => {
    const p = xz.add(wind.mul(look.windPhase.mul(SCUM_RATE)))
    const n = asFloat(
      full ? mx_fractal_noise_float(p.mul(1 / SCUM_M), 2, 2, 0.5) : mx_noise_float(p.mul(1 / SCUM_M)),
    ).mul(0.5).add(0.5)
    const drift = asFloat(mx_noise_float(xz.mul(1 / SCUM_DRIFT_M).add(vec2(6.1, 19.3)))).mul(0.5).add(0.5)
    const mark = asFloat(float(1).sub(W.scumCover).add(drift.mul(0.35).sub(0.175)))
    const where = asFloat(
      smoothstep(float(0), float(SCUM_EDGE), depth).mul(float(1).sub(smoothstep(float(SCUM_DEPTH * 0.5), float(SCUM_DEPTH), depth))),
    )
    return asFloat(smoothstep(mark, mark.add(0.16), n).mul(where))
  }

  // ── the planar reflector (the PLANAR graph only — see the header) ──
  //
  // One reflector, one plane: its target rides at the level of the pool
  // nearest the camera each frame (`update`), so a far pool at another level
  // mirrors a hair off. Its virtual camera sees `REFLECT_LAYER` only — the
  // ground and the trees; not the rocks (measured: seven hundred stones were
  // seven hundred more draws at the `wood` station for a mirror of pebbles),
  // not the bodies (every instanced pool is `frustumCulled = false` and would
  // resubmit the whole horde), not the grass, not the sheets themselves.
  const refl = reflector({ resolutionScale: PLANAR_RES, generateMipmaps: false, bounces: false })
  refl.target.rotateX(-Math.PI / 2)
  view.scene.add(refl.target)
  refl.reflector.getVirtualCamera(view.camera).layers.set(REFLECT_LAYER)
  const shadowTap = sun !== null ? asFloat(shadow(sun)) : null
  /**
   * 0 well inside the key's shadow map, 1 at its edge — what the tap is
   * lifted toward so the boundary is a gradient and not a 45 % step
   * (`SHADOW_DARK`).
   *
   * In the map's OWN space, through `light.shadow.matrix`, which is the same
   * transform `froxel.view.ts` marches with and the same one three's
   * `ShadowNode` frustum-tests: `uv` is 0…1 across the map, so
   * `max(|u−½|, |v−½|)·2` is 0 at the centre and 1 at the border whatever the
   * light's elevation does to the box's footprint on the ground.
   *
   * A world-space radius from the focus was the first cut and it never fired:
   * the box is ±half in LIGHT space about a focus at the CAMERA's height, so
   * a low sun spends most of the budget on the vertical offset and the real
   * edge lands far inside the circle. Measured in the map's own space there
   * is nothing left to reason about.
   */
  const shadowEdge = (p: Node<'vec3'>) => {
    const q = asVec4(uShadowMat.mul(vec4(p, 1)))
    const uv = asVec2(q.xy.div(q.w.max(1e-4)))
    const e = asFloat(uv.x.sub(0.5).abs().max(uv.y.sub(0.5).abs()).mul(2))
    return asFloat(smoothstep(float(1 - SHADOW_FADE), float(1), e))
  }

  // ── the three materials (see THREE MATERIALS in the header) ──
  const buildSurface = (kind: SurfaceKind): MeshBasicNodeMaterial => {
    const full = kind !== 'cheap'
    const material = new MeshBasicNodeMaterial()
    material.name = `water-${kind}`
    material.transparent = true
    material.depthWrite = true
    material.side = THREE.DoubleSide
    const p = positionWorld
    const xz = p.xz
    const g = heightAt(xz)
    const depth = asFloat(p.y.sub(g.h).max(0))
    const edge = asFloat(smoothstep(float(0), float(EDGE_FADE), depth))
    const toCam = cameraPosition.sub(p)
    const dist = asFloat(toCam.length())
    const V = asVec3(toCam.div(dist.max(1e-3)))
    const slope = asFloat(
      mix(float(1), float(RIPPLE_FAR_SLOPE), smoothstep(float(RIPPLE_FAR_FROM), float(RIPPLE_FAR_TO), dist)).mul(laneAt(xz)),
    )
    // The surface normal: the painterly ripple layers, bent by the wave
    // field's gradient where something has moved the water.
    const rip = rippleAt(ripple, xz)
    const N0 = full ? rippleNormal(xz, slope) : rippleNormalCheap(xz, slope)
    // Clamped: a wave the sim has let run away must not fold the normal over.
    // On the cheap graph the tilt is scaled by `uFields`, 0 at OFF where the
    // wave compute does not run.
    const waveTilt = (h: unknown): Node<'float'> => {
      const t = asFloat(h).mul(-RIPPLE_GAIN).clamp(-0.35, 0.35)
      return full ? asFloat(t) : asFloat(t.mul(uFields))
    }
    const N = asVec3(N0.add(vec3(waveTilt(rip.b), 0, waveTilt(rip.a))).normalize())
    const NdotV = asFloat(N.dot(V).max(0))
    const fresnel = asFloat(float(F0).add(float(1 - F0).mul(float(1).sub(NdotV).pow(5))))
    const R = asVec3(reflect(V.negate(), N))
    const sunDir = look.sunDir
    // The body's two colours, leaning into the sky's own hues and then into
    // whatever the mood has to say about them.
    const deep = moody(asVec3(mix(color(W.deep), asVec3(sky.sky), W.skyLean)))
    const shallow = moody(asVec3(mix(color(W.shallow), asVec3(sky.horizon), W.skyLean)))
    // The mirror, through the body's colour: the deep's hue at unit value.
    const glass = asVec3(deep.div(deep.r.max(deep.g).max(deep.b).max(1e-3)))
    const dome = skyAt(sky, R)
    let mirror = asVec3(mix(dome, dome.mul(glass), W.reflectTint))
    if (kind === 'planar') {
      refl.uvNode = screenUV.flipX().add(N.xz.mul(PLANAR_DISTORT))
      const seenFar = asFloat(smoothstep(float(PLANAR_FOG_FROM), float(PLANAR_FOG_TO), dist)).mul(PLANAR_FOG)
      const planar = asVec3(mix(asVec3(refl.rgb), asVec3(fogColor), seenFar))
      mirror = asVec3(mix(mirror, mix(planar, planar.mul(glass), W.reflectTint * 0.5), PLANAR_MIX))
    }
    // Light: the mood's, and the key's shadow on the graphs that cast — the
    // tap faded out at the shadow box's edge, which on a lake is visible
    // (`SHADOW_DARK`).
    const shade =
      full && shadowTap !== null
        ? asFloat(mix(float(SHADOW_DARK), float(1), shadowTap.max(shadowEdge(p))))
        : float(1)
    const light = asFloat(lit().mul(shade))
    const keyW = asFloat(keyWeight().mul(shade))
    const absorb = asFloat(float(1).sub(exp(depth.sub(W.deepFrom).max(0).mul(-W.absorb))))
    // ONE `tint()` per graph: it is built, not called, so a second use is a
    // second copy of the same arithmetic in the compiled shader.
    const hue = tint()
    const bodyCol = asVec3(mix(shallow, deep, absorb).mul(hue).mul(light))
    // The luminary on it: the tight glint, the broad hardened lobe.
    const lobe = asFloat(R.dot(sunDir).max(0))
    const glint = asVec3(sky.sunColor).mul(lobe.pow(GLINT_POW).mul(GLINT_AMP).mul(keyW))
    const spec = asVec3(sky.sunColor).mul(smoothstep(float(SPEC_FROM), float(SPEC_TO), lobe.pow(SPEC_POW)).mul(SPEC_AMP).mul(keyW))
    const foamCol = asVec3(mix(color(W.foam), asVec3(sky.horizon), 0.3).mul(light.mul(0.5).add(0.5)))
    // Scum sits ON the surface, so it goes on after the mirror — a mat of
    // duckweed does not reflect the sky, and that is what makes it a mat.
    const scumCol = asVec3(asVec3(color(W.scum)).mul(hue).mul(light))
    if (!full) {
      // No viewport node is BUILT here, which is the whole point: one that
      // existed would copy the drawing buffer every frame a sheet drew.
      const foam = asFloat(shoreFoam(xz, depth, false).max(wakeFoam(xz, asFloat(rip.r), false).mul(uFields)).clamp(0, 1))
      const scum = asFloat(scumAt(xz, depth, false).mul(float(1).sub(foam)))
      const litCol = asVec3(mix(bodyCol, mirror, fresnel.mul(W.reflectMax).mul(edge)))
      const surface = asVec3(mix(mix(litCol.add(glint).add(spec), scumCol, scum), foamCol, foam.mul(W.foamMix)))
      ;(material as unknown as { colorNode: unknown }).colorNode = surface.mul(cloudShade(look, xz))
      // Nothing at the line, the body's alpha past the fade — and the lace
      // and the scum, which may stand at the line where the body may not.
      const alpha = asFloat(mix(float(W.alphaShallow), float(W.alphaDeep), absorb).mul(edge))
      const atLine = asFloat(smoothstep(float(0), float(0.02), depth))
      ;(material as unknown as { opacityNode: unknown }).opacityNode = alpha
        .max(foam.mul(W.foamAlpha).mul(atLine))
        .max(scum.mul(atLine))
      return material
    }
    const sparkleN = asFloat(mx_noise_float(vec3(xz.mul(1 / SPARKLE_M), uTime.mul(SPARKLE_RATE))))
    const sparkleWhere = asFloat(lobe.pow(SPARKLE_LOBE).mul(1 - SPARKLE_FLOOR).add(look.day.mul(SPARKLE_FLOOR)))
    const sparkle = asVec3(sky.sunColor).mul(
      smoothstep(float(SPARKLE_FROM), float(SPARKLE_FROM + 0.14), sparkleN).mul(sparkleWhere).mul(SPARKLE_AMP).mul(keyW),
    )
    // The SCENE seen through the surface, bent by the normal and absorbed
    // toward the deep. The offset fades in over the first hand of depth, and
    // is cancelled where the height sampler says it would land on ground
    // above the level — a reed or a leg at the bank stays where it stands.
    // The copy is the pass's own type, or it is refused for a format mismatch.
    const seenTex = new THREE.FramebufferTexture(1, 1)
    seenTex.type = THREE.HalfFloatType
    seenTex.format = THREE.RGBAFormat
    seenTex.minFilter = THREE.LinearFilter
    seenTex.magFilter = THREE.LinearFilter
    seenTex.generateMipmaps = false
    const bend0 = asFloat(smoothstep(float(0), float(REFRACT_DEPTH_IN), depth)).mul(REFRACT_K).div(dist.max(1))
    const landing = heightAt(xz.add(N.xz.mul(bend0).mul(dist).mul(REFRACT_GUARD)))
    const bend = asFloat(landing.h.lessThan(p.y).select(bend0, float(0)))
    const seenUV = viewportSafeUV(screenUV.add(N.xz.mul(bend)))
    const scene = asVec3(viewportTexture(seenUV, null, seenTex).rgb)
    // Light on the bed and the shelf, through the water, by day.
    const seen = asFloat(float(1).sub(absorb))
    const caustic = asVec3(look.keyColor).mul(caustics(xz).mul(seen.mul(seen)).mul(look.day).mul(W.caustics))
    const bed = asVec3(scene.mul(color(W.seenTint)).add(caustic))
    const shelf = asFloat(smoothstep(float(0), float(W.shelfM), depth).mul(W.shelfShow))
    const body = asVec3(mix(mix(bed, bodyCol.add(caustic.mul(0.5)), shelf), bodyCol, absorb))
    const foam = asFloat(shoreFoam(xz, depth, true).max(wakeFoam(xz, asFloat(rip.r))).max(rainRings(xz)).clamp(0, 1))
    const scum = asFloat(scumAt(xz, depth, true).mul(float(1).sub(foam)))
    const litCol = asVec3(mix(body, mirror, fresnel.mul(W.reflectMax).mul(edge)))
    const surface = asVec3(
      mix(mix(litCol.add(glint).add(spec).add(sparkle), scumCol, scum), foamCol, foam.mul(W.foamMix)),
    )
    // From exactly the scene at the line to the surface a hand in; the
    // clouds' shade over the surface only — the scene already carries it.
    ;(material as unknown as { colorNode: unknown }).colorNode = mix(scene, surface.mul(cloudShade(look, xz)), edge)
    // Opaque: the scene is composited through the surface, so there is
    // nothing left to blend with.
    ;(material as unknown as { opacityNode: unknown }).opacityNode = float(1)
    return material
  }
  const fullMat = buildSurface('full')
  const cheapMat = buildSurface('cheap')
  const planarMat = buildSurface('planar')
  /** Which of the three the sheets are wearing. */
  let surfaceMat: MeshBasicNodeMaterial = fullMat

  // ── the sheets ──
  const sheets = new Map<string, THREE.Mesh>()
  let boundRecipe: unknown = null
  const rebuild = (): void => {
    for (const m of sheets.values()) {
      view.scene.remove(m)
      m.geometry.dispose()
    }
    sheets.clear()
    // `?water=off`: no sheets. The planar reflection goes with them — the
    // reflector node only renders for a material that is drawn, so removing
    // the one thing that samples it removes the pass, not just its result.
    if (!SHOWN) return
    const recipe = terrain.recipe
    if (!recipe) return
    for (const s of poolsOf(recipe)) {
      const rx = (s.shape === 'disc' ? (s.r ?? 0) : (s.hx ?? 0)) + SHEET_MARGIN
      const rz = (s.shape === 'disc' ? (s.r ?? 0) : (s.hz ?? 0)) + SHEET_MARGIN
      const geometry = new THREE.PlaneGeometry(rx * 2, rz * 2, 4, 4)
      geometry.rotateX(-Math.PI / 2)
      const mesh = new THREE.Mesh(geometry, surfaceMat)
      mesh.position.set(s.x, s.h, s.z)
      mesh.matrixAutoUpdate = false
      mesh.updateMatrix()
      // A far sheet's bounding sphere is the disc's, which is what the frustum
      // wants; shadows: a sheet casts none and would take the shadow pass's
      // fill for nothing.
      mesh.castShadow = false
      mesh.receiveShadow = false
      view.scene.add(mesh)
      sheets.set(`${s.x},${s.z},${s.h}`, mesh)
    }
  }

  // ── spray: one instanced quad, `SPRAY_POOL` droplets ──
  const sprayTex = sprayTexture()
  /** Where each droplet is, and (size, opacity) — the two things that used to
   *  live on 96 separate sprites and one shared material. Written through the
   *  Float32Arrays and uploaded WHOLE when anything moved: three r185's ranged
   *  instance uploads are 16–20× slower (docs/horde-procgen.md §5a), and this
   *  is 480 floats. */
  const sprayPosBuf = new Float32Array(SPRAY_POOL * 3)
  const sprayDropBuf = new Float32Array(SPRAY_POOL * 2)
  const sprayPos = new THREE.InstancedBufferAttribute(sprayPosBuf, 3)
  const sprayDrop = new THREE.InstancedBufferAttribute(sprayDropBuf, 2)
  sprayPos.setUsage(THREE.DynamicDrawUsage)
  sprayDrop.setUsage(THREE.DynamicDrawUsage)
  const sprayGeo = new THREE.InstancedBufferGeometry()
  // One quad, hand-built — `dust.view.ts`'s, for the same reason: a
  // PlaneGeometry would leave a second geometry owning buffers this shares.
  // prettier-ignore
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0,   0.5, -0.5, 0,   0.5, 0.5, 0,   -0.5, 0.5, 0,
  ]), 3))
  // prettier-ignore
  sprayGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
    0, 0,   1, 0,   1, 1,   0, 1,
  ]), 2))
  sprayGeo.setIndex([0, 1, 2, 0, 2, 3])
  sprayGeo.setAttribute('aPos', sprayPos)
  sprayGeo.setAttribute('aDrop', sprayDrop)
  sprayGeo.instanceCount = SPRAY_POOL
  const sprayMat = new SpriteNodeMaterial({ transparent: true, depthWrite: false })
  {
    // The type ARGUMENT, not just the string — inferring it from the second
    // argument widens to `string` and every `.x` below stops type-checking
    // (`dust.view.ts` learned this the same way).
    const aPos = attribute<'vec3'>('aPos', 'vec3')
    const aDrop = attribute<'vec2'>('aDrop', 'vec2')
    // `positionNode` is the droplet's CENTRE in the mesh's local space, and
    // the mesh sits at the origin with an identity matrix, so local is world;
    // SpriteNodeMaterial billboards the quad round it in view space.
    sprayMat.positionNode = aPos
    sprayMat.scaleNode = asFloat(aDrop.x)
    sprayMat.colorNode = color(SPRAY_TINT)
    sprayMat.opacityNode = asFloat(texture(sprayTex).a).mul(asFloat(varying(aDrop.y)))
    sprayMat.alphaTest = SPRAY_ALPHA_CUTOFF
  }
  const sprayMesh = new THREE.Mesh(sprayGeo, sprayMat)
  // The droplets are placed by the attribute, so the object's own bounds say
  // nothing true about where its pixels land.
  sprayMesh.frustumCulled = false
  // AFTER the sheets. Ninety-six sprites each sorted themselves against the
  // water by their own position; one mesh sorts by its origin, which is
  // nowhere near the pool. Ordered explicitly instead, and the depth the
  // sheet writes does the rest — a droplet under the surface fails the test
  // rather than painting over it.
  sprayMesh.renderOrder = 1
  sprayMesh.matrixAutoUpdate = false
  sprayMesh.castShadow = false
  sprayMesh.receiveShadow = false
  sprayMesh.visible = false
  view.scene.add(sprayMesh)

  // ── what lives on it: fish shadows under, leaves on (ADR 0121) ──
  //
  // Two instanced flat quads, placed by attribute like the spray. The fish
  // draw BEFORE the sheets (`renderOrder` −1) so the refracting graphs' copy
  // has them in it and bends them, and the alpha graph blends over them; the
  // leaves draw after, a finger over the level, and ride the wave field in
  // the vertex stage.
  const lifeQuad = (count: number): { geo: THREE.InstancedBufferGeometry; pos: THREE.InstancedBufferAttribute; head: THREE.InstancedBufferAttribute; data: THREE.InstancedBufferAttribute } => {
    const geo = new THREE.InstancedBufferGeometry()
    // prettier-ignore
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -0.5, 0, -0.5,   0.5, 0, -0.5,   0.5, 0, 0.5,   -0.5, 0, 0.5,
    ]), 3))
    // prettier-ignore
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
      0, 0,   1, 0,   1, 1,   0, 1,
    ]), 2))
    geo.setIndex([0, 2, 1, 0, 3, 2])
    const pos = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
    const head = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
    const data = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
    for (const a of [pos, head, data]) a.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aPos', pos)
    geo.setAttribute('aHead', head)
    geo.setAttribute('aData', data)
    geo.instanceCount = 0
    return { geo, pos, head, data }
  }
  /** A flat quad turned to its heading and scaled `len` along it, `wide`
   *  across, at its instance's position (+ `lift`). */
  const lifePosition = (len: number, wide: number, lift: Node<'float'>) => {
    const aPos = attribute<'vec3'>('aPos', 'vec3')
    const aHead = attribute<'vec2'>('aHead', 'vec2')
    const aData = attribute<'vec2'>('aData', 'vec2')
    const local = attribute<'vec3'>('position', 'vec3')
    const lx = local.x.mul(len).mul(aData.x)
    const lz = local.z.mul(wide).mul(aData.x)
    const x = lx.mul(aHead.x).sub(lz.mul(aHead.y))
    const z = lx.mul(aHead.y).add(lz.mul(aHead.x))
    return vec3(aPos.x.add(x), aPos.y.add(lift), aPos.z.add(z))
  }
  const lifeUV = attribute<'vec2'>('uv', 'vec2')
  const fish = lifeQuad(LIFE_POOLS * FISH_PER_POOL)
  const fishMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  {
    const fm = fishMat as unknown as { positionNode: unknown; colorNode: unknown; opacityNode: unknown }
    fm.positionNode = lifePosition(FISH_LEN, FISH_LEN * 0.36, float(0))
    // A shadow: the deep's own hue, dark.
    fm.colorNode = asVec3(mix(color(W.deep), asVec3(sky.sky), W.skyLean)).mul(0.22)
    // An ellipse fatter at the head than the tail.
    const u = asFloat(varying(lifeUV.x))
    const v = asFloat(varying(lifeUV.y))
    const taper = float(1).sub(u.mul(0.45))
    const d = vec2(u.sub(0.5).mul(2), v.sub(0.5).mul(2).div(taper)).length()
    fm.opacityNode = float(1).sub(smoothstep(0.55, 1, d)).mul(0.62)
    fishMat.alphaTest = SPRAY_ALPHA_CUTOFF
  }
  const fishMesh = new THREE.Mesh(fish.geo, fishMat)
  fishMesh.frustumCulled = false
  fishMesh.renderOrder = -1
  fishMesh.matrixAutoUpdate = false
  fishMesh.castShadow = false
  fishMesh.receiveShadow = false
  fishMesh.visible = false
  view.scene.add(fishMesh)
  const leaves = lifeQuad(LIFE_POOLS * LEAF_PER_POOL)
  const leafMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  {
    const lm = leafMat as unknown as { positionNode: unknown; colorNode: unknown; opacityNode: unknown }
    const aPos = attribute<'vec3'>('aPos', 'vec3')
    const aData = attribute<'vec2'>('aData', 'vec2')
    lm.positionNode = lifePosition(LEAF_SIZE, LEAF_SIZE * 0.72, asFloat(rippleAt(ripple, aPos.xz).r).add(0.015))
    const lot = asFloat(varying(aData.y))
    const tint = (i: number) => asVec3(color(LEAF_TINTS[i]!))
    const col = asVec3(
      mix(mix(tint(0), tint(1), smoothstep(0.24, 0.26, lot)), mix(tint(2), tint(3), smoothstep(0.74, 0.76, lot)), smoothstep(0.49, 0.51, lot)),
    )
    lm.colorNode = col.mul(lit().mul(0.6).add(0.4)).mul(cloudShade(look, aPos.xz))
    const u = asFloat(varying(lifeUV.x))
    const v = asFloat(varying(lifeUV.y))
    // A leaf: an ellipse with a stem notch at one end.
    const d = vec2(u.sub(0.5).mul(2), v.sub(0.5).mul(2)).length()
    const notch = smoothstep(0.08, 0.16, v.sub(0.5).abs().add(u.mul(0.5)))
    lm.opacityNode = float(1).sub(smoothstep(0.82, 1, d)).mul(notch.max(smoothstep(0.35, 0.45, u)))
    leafMat.alphaTest = SPRAY_ALPHA_CUTOFF
  }
  const leafMesh = new THREE.Mesh(leaves.geo, leafMat)
  leafMesh.frustumCulled = false
  leafMesh.renderOrder = 1
  leafMesh.matrixAutoUpdate = false
  leafMesh.castShadow = false
  leafMesh.receiveShadow = false
  leafMesh.visible = false
  view.scene.add(leafMesh)
  interface PoolLife {
    fish: Array<{ x: number; z: number; heading: number; phase: number; lot: number }>
    leaves: Array<{ x: number; z: number; lot: number }>
  }
  const life = new Map<string, PoolLife>()
  let lifeOn = false
  let lifeTime = 0
  /** A pool's life, seeded off its place the first time the camera is near. */
  const lifeOf = (recipe: TerrainRecipe, s: TerrainStamp): PoolLife => {
    const key = sheetKeyOf(s)
    let l = life.get(key)
    if (l) return l
    const rng = prng(((s.x * 31 + s.z * 17 + 911) | 0) >>> 0)
    const b = poolBound(s)
    const depthAt = (x: number, z: number): number => s.h - terrainHeightAt(recipe, x, z)
    /** A point inside the footprint with at least `min` of water over it. */
    const spot = (min: number): [number, number] => {
      for (let k = 0; k < 24; k++) {
        const a = rng() * 6.283185307179586
        const d = Math.sqrt(rng()) * b * 0.85
        const x = s.x + Math.cos(a) * d
        const z = s.z + Math.sin(a) * d
        if (depthAt(x, z) >= min) return [x, z]
      }
      return [s.x, s.z]
    }
    l = {
      fish: Array.from({ length: FISH_PER_POOL }, () => {
        const [x, z] = spot(FISH_MIN_DEPTH)
        return { x, z, heading: rng() * 6.283185307179586, phase: rng() * 6.283185307179586, lot: rng() }
      }),
      leaves: Array.from({ length: LEAF_PER_POOL }, () => {
        const [x, z] = spot(0.15)
        return { x, z, lot: rng() }
      }),
    }
    life.set(key, l)
    return l
  }
  /** Per droplet: its velocity and its age. Position, size and opacity are in
   *  the instance attributes above — one home for each number. */
  const spray = Array.from({ length: SPRAY_POOL }, () => ({ vel: new THREE.Vector3(), t: SPRAY_LIFE }))
  const sprayScratch = new THREE.Vector3()
  let sprayNext = 0
  let sprayAlive = 0
  const emit = (x: number, y: number, z: number, vx: number, vz: number, up: number, spread: number): void => {
    const i = sprayNext
    sprayNext = (sprayNext + 1) % SPRAY_POOL
    const p = spray[i]!
    if (p.t >= SPRAY_LIFE) sprayAlive++
    sprayPosBuf[i * 3] = x + (Math.random() - 0.5) * spread
    sprayPosBuf[i * 3 + 1] = y
    sprayPosBuf[i * 3 + 2] = z + (Math.random() - 0.5) * spread
    // Size and opacity are the life curve's, and the integration below writes
    // them again this same frame — these are the values at age zero.
    sprayDropBuf[i * 2] = SPRAY_SIZE * 0.7
    sprayDropBuf[i * 2 + 1] = SPRAY_OPACITY
    p.vel.set(vx * 0.4 + (Math.random() - 0.5) * 1.6, up * (0.6 + Math.random() * 0.8), vz * 0.4 + (Math.random() - 0.5) * 1.6)
    p.t = 0
  }

  // ── sound ──
  let listener: THREE.AudioListener | null = null
  const voices: Array<{ holder: THREE.Group; sound: THREE.PositionalAudio }> = []
  let plop: AudioBuffer | null = null
  let swish: AudioBuffer | null = null
  const findListener = (): THREE.AudioListener | null => {
    if (listener) return listener
    for (const child of view.camera.children) if (child instanceof THREE.AudioListener) listener = child
    return listener
  }
  /** A plop: a partial falling in pitch under a wet hiss; a swish: the hiss alone, longer. */
  const synth = (l: THREE.AudioListener, kind: 'plop' | 'swish'): AudioBuffer => {
    const ctx = l.context
    const dur = kind === 'plop' ? 0.26 : 0.32
    const n = Math.floor(ctx.sampleRate * dur)
    const buf = ctx.createBuffer(1, n, ctx.sampleRate)
    const d = buf.getChannelData(0)
    let lp = 0
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate
      const w = Math.random() * 2 - 1
      lp += (w - lp) * (kind === 'plop' ? 0.16 : 0.24)
      d[i] = kind === 'plop'
        ? Math.sin(2 * Math.PI * (300 - 800 * t) * t) * 0.5 * Math.exp(-t * 30) + lp * 1.3 * Math.exp(-t * 12)
        : lp * 1.1 * Math.sin(Math.PI * Math.min(1, t / dur)) * Math.exp(-t * 5)
    }
    return buf
  }
  const play = (kind: 'plop' | 'swish', x: number, y: number, z: number, volume: number): void => {
    const l = findListener()
    if (!l) return
    if (!plop) plop = synth(l, 'plop')
    if (!swish) swish = synth(l, 'swish')
    let v = voices.find((s) => !s.sound.isPlaying)
    if (!v && voices.length >= 6) return
    if (!v) {
      const holder = new THREE.Group()
      view.scene.add(holder)
      const sound = new THREE.PositionalAudio(l)
      sound.setRefDistance(4)
      holder.add(sound)
      v = { holder, sound }
      voices.push(v)
    }
    v.holder.position.set(x, y, z)
    v.sound.setBuffer(kind === 'plop' ? plop : swish)
    v.sound.setVolume(volume)
    v.sound.play()
  }

  /** Per-body memory: in the water last frame, the swish clock, last seen.
   *  PRUNED (it grew for the session before): a body over dry ground is
   *  dropped on sight, and one that leaves `SPRAY_RANGE` still wet is caught
   *  by the `WET_PRUNE` sweep, the only path that can see it. */
  const wet = new Map<number, { in: boolean; swish: number; seen: number }>()
  let frame = 0
  let pruneAt = 0
  const prune = (mem: { seen: number }, id: number): void => {
    if (mem.seen !== frame) wet.delete(id)
  }
  let submerged = 0

  const api: Water = {
    fall,
    wet: uWet,
    warmViews() {
      // Only on the tier that wears the planar graph — the other two never
      // render a second view, so warming one would compile pipelines the
      // frame does not use, which is the failure `warm.ts`'s header names.
      if (surfaceMat !== planarMat) return []
      const virtual = refl.reflector.getVirtualCamera(view.camera)
      const target = refl.reflector.getRenderTarget(virtual)
      // The reflector sizes its own target on its first frame, and its first
      // frame is the thing we are trying to make cheap — so size it here, the
      // same way it will (`_updateResolution`: the drawing buffer scaled by
      // PLANAR_RES). A later resize reallocates the target and keeps the
      // pipelines, which are keyed on format and samples, never on extent.
      if (target.width === 0 || target.height === 0) {
        const size = view.renderer.getDrawingBufferSize(new THREE.Vector2())
        target.setSize(Math.max(1, Math.round(size.x * PLANAR_RES)), Math.max(1, Math.round(size.y * PLANAR_RES)))
      }
      return [{ name: 'water-reflection', camera: virtual, target }]
    },
    get submerged() {
      return submerged
    },
    get wetCount() {
      return wet.size
    },
    setTier(q) {
      // Swap an existing graph; preparation compiles the selected variant. A
      // graph not worn does no work — the cheap one has no viewport node, the
      // full one no reflector, so neither the copy nor the mirrored render
      // happens on a tier that did not ask for it.
      // The URL outranks the tier in BOTH directions: `off` drops to the FULL
      // graph (water still draws, and the per-frame reflector drive and
      // `warmViews` fall away with the planar graph), `on` forces it back for
      // whoever is working the stall. `auto` is the tier's own answer — which
      // is false at every tier today, see `Quality.waterReflect`.
      const reflects = REFLECT === 'on' ? true : REFLECT === 'off' ? false : q.waterReflect
      surfaceMat = reflects ? planarMat : q.water >= 1 ? fullMat : cheapMat
      for (const m of sheets.values()) m.material = surfaceMat
      // 0 at OFF, where neither the wave nor the press compute runs.
      uFields.value = q.water > 0 ? 1 : 0
      // The fish and the leaves are seen through and on the surface the
      // refracting graphs draw; the cheap sheet is a tint over them.
      lifeOn = q.water >= 1
    },
    setWind(speed) {
      uWind.value = speed
    },
    setLight(key, fill) {
      uKey.value = key
      uFill.value = fill
    },
    setTint(hex, mix) {
      uMoodTint.value.setHex(hex)
      uMoodMix.value = mix
    },
    setShadowMatrix(m) {
      uShadowMat.value.copy(m)
    },
    update(v, world, dt) {
      // `?water=off`: the spray, fish and leaf meshes are built `visible =
      // false` and it is this update that turns them on, so returning here is
      // the whole of it — nothing water owns is drawn or stepped.
      if (!SHOWN) return
      if (terrain.recipe !== boundRecipe) {
        boundRecipe = terrain.recipe
        rebuild()
      }
      uTime.value += dt
      frame++
      const recipe = terrain.recipe
      const cam = v.camera.position
      // The camera under a surface: a soft edge over a hand's width, so the
      // air changes over a few frames rather than flicking at the waterline.
      const camLevel = recipe ? waterLevelAt(recipe, cam.x, cam.z) : -Infinity
      submerged = camLevel === -Infinity ? 0 : Math.min(1, Math.max(0, (camLevel - cam.y) / 0.15 + 0.5))
      // The reflector's plane: the level of the pool nearest the camera.
      if (recipe && surfaceMat === planarMat) {
        let best = Infinity
        let level = 0
        for (const s of poolsOf(recipe)) {
          const dx = s.x - cam.x
          const dz = s.z - cam.z
          const d = dx * dx + dz * dz
          if (d < best) {
            best = d
            level = s.h
          }
        }
        refl.target.position.set(cam.x, level, cam.z)
        refl.target.updateMatrixWorld()
      }

      // Spray and sound off the bodies at the surface.
      if (recipe && sheets.size > 0) {
        for (const ent of world.entities.values()) {
          const rec = world.bodies.get(bodyIdOf(ent.id, 0))
          if (!rec || rec.fixed || rec.sensor || rec.ghosted) continue
          const dx = rec.currPos[0] - cam.x
          const dz = rec.currPos[2] - cam.z
          if (dx * dx + dz * dz > SPRAY_RANGE * SPRAY_RANGE) continue
          const top = waterLevelAt(recipe, rec.currPos[0], rec.currPos[2])
          if (top === -Infinity) {
            // Over dry ground: forget it. A body with no entry reads as one
            // that was not in the water, which is what this used to store.
            wet.delete(rec.id)
            continue
          }
          let mem = wet.get(rec.id)
          if (!mem) {
            mem = { in: false, swish: 0, seen: frame }
            wet.set(rec.id, mem)
          }
          mem.seen = frame
          const he = halfExtentsOf(rec.geom)
          const bottom = rec.currPos[1] - he[1]
          const inWater = bottom < top + SURFACE_SLACK && rec.currPos[1] + he[1] > top - 0.5
          const vx = (rec.currPos[0] - rec.prevPos[0]) * 60
          const vy = (rec.currPos[1] - rec.prevPos[1]) * 60
          const vz = (rec.currPos[2] - rec.prevPos[2]) * 60
          const speed = Math.sqrt(vx * vx + vz * vz)
          const r = Math.max(he[0], he[2])
          if (inWater && !mem.in) {
            // Arrived. A plunge throws a burst and plops; a wade-in whispers.
            const plunge = vy < -PLUNGE_VY
            const n = plunge ? SPRAY_BURST : 6
            for (let k = 0; k < n; k++) emit(rec.currPos[0], top + 0.05, rec.currPos[2], vx, vz, plunge ? 3.5 : 1.4, r * 2)
            play(plunge ? 'plop' : 'swish', rec.currPos[0], top, rec.currPos[2], plunge ? 0.8 : 0.35)
            mem.swish = 0
          } else if (inWater && speed > 0.6 && rec.currPos[1] + he[1] > top) {
            // Moving at the surface: spray by speed, a swish now and then.
            const rate = Math.min(SPRAY_MAX_RATE, speed * SPRAY_PER_MS)
            let count = rate * dt
            while (count > 0) {
              if (Math.random() < count) emit(rec.currPos[0] - vx * 0.05, top + 0.03, rec.currPos[2] - vz * 0.05, vx, vz, 1.2 + speed * 0.25, r * 1.6)
              count -= 1
            }
            mem.swish += dt
            if (speed > SWISH_MIN_SPEED && mem.swish > SWISH_PERIOD) {
              mem.swish = 0
              play('swish', rec.currPos[0], top, rec.currPos[2], Math.min(0.5, 0.15 + speed * 0.06))
            }
          }
          mem.in = inWater
        }
      }
      // The bodies that have gone out of range while still over water — the
      // one leak the on-sight delete above cannot see.
      pruneAt += dt
      if (pruneAt >= WET_PRUNE) {
        pruneAt = 0
        wet.forEach(prune)
      }

      // What lives on the pools in range: the fish cruise the shelf and turn
      // for the middle when they run out of water; the leaves drift down the
      // wind and come back upwind when they beach.
      if (recipe && lifeOn) {
        lifeTime += dt
        let fi = 0
        let li = 0
        for (const s of poolsOf(recipe)) {
          const b = poolBound(s)
          const dx = s.x - cam.x
          const dz = s.z - cam.z
          if (dx * dx + dz * dz > (LIFE_RANGE + b) * (LIFE_RANGE + b)) continue
          if (fi >= LIFE_POOLS * FISH_PER_POOL) break
          const l = lifeOf(recipe, s)
          const depthAt = (x: number, z: number): number => s.h - terrainHeightAt(recipe, x, z)
          for (const f of l.fish) {
            f.heading += Math.sin(lifeTime * 0.7 + f.phase) * FISH_TURN * dt
            f.x += Math.cos(f.heading) * FISH_SPEED * dt
            f.z += Math.sin(f.heading) * FISH_SPEED * dt
            const rx = f.x - s.x
            const rz = f.z - s.z
            if (depthAt(f.x, f.z) < FISH_MIN_DEPTH || rx * rx + rz * rz > b * b * 0.72) {
              // Back toward the middle, a little off it, so a school does not
              // converge on one point.
              f.heading = Math.atan2(-rz, -rx) + Math.sin(f.phase) * 0.6
            }
            const ground = s.h - depthAt(f.x, f.z)
            sprayScratch.set(f.x, Math.max(ground + 0.12, s.h - FISH_UNDER), f.z)
            fish.pos.array[fi * 3] = sprayScratch.x
            fish.pos.array[fi * 3 + 1] = sprayScratch.y
            fish.pos.array[fi * 3 + 2] = sprayScratch.z
            fish.head.array[fi * 2] = Math.cos(f.heading)
            fish.head.array[fi * 2 + 1] = Math.sin(f.heading)
            fish.data.array[fi * 2] = 0.8 + f.lot * 0.5
            fish.data.array[fi * 2 + 1] = f.lot
            fi++
          }
          const wind = uWind.value * LEAF_DRIFT * dt
          for (const leaf of l.leaves) {
            leaf.x += WIND_DIR.x * wind
            leaf.z += WIND_DIR.y * wind
            const rx = leaf.x - s.x
            const rz = leaf.z - s.z
            if (depthAt(leaf.x, leaf.z) < 0.08 || rx * rx + rz * rz > b * b) {
              // Beached: come back on the upwind rim, spread across it.
              const across = (leaf.lot - 0.5) * b * 1.4
              leaf.lot = (leaf.lot * 7.31 + 0.137) % 1
              let x = s.x - WIND_DIR.x * b * 0.8 - WIND_DIR.y * across
              let z = s.z - WIND_DIR.y * b * 0.8 + WIND_DIR.x * across
              for (let k = 0; k < 8 && depthAt(x, z) < 0.15; k++) {
                x += WIND_DIR.x * b * 0.1
                z += WIND_DIR.y * b * 0.1
              }
              leaf.x = x
              leaf.z = z
            }
            leaves.pos.array[li * 3] = leaf.x
            leaves.pos.array[li * 3 + 1] = s.h
            leaves.pos.array[li * 3 + 2] = leaf.z
            leaves.head.array[li * 2] = Math.cos(leaf.lot * 6.283185307179586)
            leaves.head.array[li * 2 + 1] = Math.sin(leaf.lot * 6.283185307179586)
            leaves.data.array[li * 2] = 0.8 + leaf.lot * 0.5
            leaves.data.array[li * 2 + 1] = leaf.lot
            li++
          }
        }
        fish.geo.instanceCount = fi
        leaves.geo.instanceCount = li
        fish.pos.needsUpdate = fish.head.needsUpdate = fish.data.needsUpdate = true
        leaves.pos.needsUpdate = leaves.head.needsUpdate = leaves.data.needsUpdate = true
        fishMesh.visible = fi > 0
        leafMesh.visible = li > 0
      } else {
        fishMesh.visible = false
        leafMesh.visible = false
      }

      // The spray itself. Each droplet carries its own opacity now: the old
      // shape wrote one shared `SpriteMaterial.opacity`, so the last particle
      // in the loop set the alpha of every particle on screen.
      if (sprayAlive === 0) {
        sprayMesh.visible = false
        return
      }
      for (let i = 0; i < SPRAY_POOL; i++) {
        const p = spray[i]!
        if (p.t >= SPRAY_LIFE) continue
        p.t += dt
        if (p.t >= SPRAY_LIFE) {
          // A dead droplet is a zero-area quad, so it costs no fragment at
          // all — cheaper than an invisible one the alpha test has to reject.
          sprayDropBuf[i * 2] = 0
          sprayDropBuf[i * 2 + 1] = 0
          sprayAlive--
          continue
        }
        p.vel.y -= SPRAY_GRAVITY * dt
        sprayPosBuf[i * 3] += p.vel.x * dt
        sprayPosBuf[i * 3 + 1] += p.vel.y * dt
        sprayPosBuf[i * 3 + 2] += p.vel.z * dt
        const life = p.t / SPRAY_LIFE
        sprayDropBuf[i * 2] = SPRAY_SIZE * (0.7 + life * 1.1)
        sprayDropBuf[i * 2 + 1] = SPRAY_OPACITY * (1 - life)
      }
      sprayPos.needsUpdate = true
      sprayDrop.needsUpdate = true
      sprayMesh.visible = true
    },
  }
  return api
}

/** Exported for the test that pins the recipe's pools against the sheets. */
export const sheetKeyOf = (s: TerrainStamp): string => `${s.x},${s.z},${s.h}`
