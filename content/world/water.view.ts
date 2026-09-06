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
  screenUV,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  viewportSafeUV,
  viewportTexture,
} from 'three/tsl'
import type { SkyUniforms, View } from '@schizo/client'
import { bodyIdOf, type SimWorld } from '@schizo/engine'
import { poolsOf, waterLevelAt, type TerrainStamp } from '../terrain/kit'
import { cloudShade, makeHeightSampler, type TerrainView } from './terrain.view'
import { halfExtentsOf, pressAt, type PressField } from './press.view'
import { rippleAt, type RippleField } from './ripple.view'
import type { Quality } from './quality.view'
import { asFloat, asVec3 } from './tsl.view'

/**
 * THE WATER, DRAWN (ADR 0105) — one flat sheet per pool at the recipe's own
 * level, shaded the way Breath of the Wild shades a lake.
 *
 * ── What the look is made of ──
 *
 * BotW's water is not a simulation; it is a handful of painterly claims that
 * happen to be physically shaped, and each of them is one term here:
 *
 *   · DEPTH IS COLOUR. A shallow shelf is nearly clear and teal, the middle
 *     is a saturated blue you cannot see into. The depth is VERTICAL and
 *     comes from the ground's own height texture (`makeHeightSampler`, the
 *     grass's four texels), not from the depth buffer — which cannot be
 *     read under MSAA mid-pass and would make the shoreline crawl with the
 *     camera anyway. `absorb = 1 − e^(−depth·k)` drives colour and alpha.
 *   · THE SKY IS IN IT. A fresnel-weighted reflection of the dome — the
 *     mood's zenith/sky/horizon at the reflected direction, leaning into the
 *     fog's own colour near the horizon because the far shore is in the mist
 *     — plus the luminary's GLINT along the reflection lobe and SPARKLES: a
 *     thresholded fine noise that only lives inside that lobe and twinkles.
 *     No planar render of the scene: the mist ends the world at 40 m, and
 *     the cost would buy fog reflected in fog.
 *   · THE SURFACE MOVES A LITTLE. Two 3D noises (time is the third axis, so
 *     they churn rather than slide) differentiated into a normal; a fine
 *     jitter joins them when it rains. Flat mesh — a lake has no swell.
 *   · FOAM SAYS WHERE THE EDGE IS. A band where the water is shallower than
 *     `FOAM_DEPTH`, broken by noise and crossed by slow inward lines; a RING
 *     hugging any body in the water, read off the press field's own gradient
 *     (its stamp falls off at the body's edge, which is where the churn is);
 *     and a streaky trail behind it from the press the body left, decaying
 *     with it. The rings that run out from a body are not painted at all —
 *     they are WAVES, from `ripple.view.ts`, read as a normal.
 *   · THE BED IS SEEN THROUGH IT. The scene is copied once when the first
 *     sheet draws (`viewportTexture` — the pass is resolved and restarted
 *     round the copy, which is why MSAA is no obstacle here where it is for
 *     depth) and sampled through the rippled normal, so legs and stones bend
 *     under the surface and the deep absorbs them. On the tier that skips it
 *     the sheet blends by alpha instead — see TWO MATERIALS below.
 *   · LIGHT ON THE BED. Caustics in the shallows: two ridged noises multiplied,
 *     fading with depth, in the key's colour, only by day.
 *   · RAIN. Rings from hashed cells, expanding and fading, when the mood
 *     falls.
 *
 * Alpha-blended over the opaque scene with depth WRITTEN, so the mist and
 * the depth of field read the surface's own distance and a wader's legs show
 * through the shallows. Double-sided: from underneath the same graph runs
 * with the view inverted, which lands on total reflection — Snell's window
 * for free.
 *
 * ── TWO MATERIALS, not one graph with the terms multiplied out ──
 *
 * `Quality.water` used to SCALE the outputs of one graph, which meant every
 * tier paid for everything and threw most of it away. Two costs in particular
 * are not scalable at all:
 *
 *   · The `viewportTexture` node copies the WHOLE drawing buffer (16.6 MB at
 *     1080p, ~66 MB at HIGH's pixel ratio) every frame a sheet is on screen.
 *     A node that is BUILT copies whether or not its result is read, so a
 *     zero multiplier bought nothing.
 *   · The ripple normal differences `rippleH` four times, and each of those
 *     is three 3-D noises — twelve per water fragment, of which the tier
 *     scaled exactly one layer.
 *
 * So there are two complete fragment graphs, built at construction, and
 * `setTier` assigns `mesh.material`:
 *
 *   FULL  (water ≥ 1) — everything above, refraction included. 19 noises per
 *                       water fragment plus the copy.
 *   CHEAP (water < 1) — one ripple layer forward-differenced (3 noises), the
 *                       wave-field tap, fresnel to the sky, shore foam and the
 *                       wakes, alpha-blended. 6 noises, NO viewport node at
 *                       all. At water = 0 the field-driven terms (the wave
 *                       normal and the wakes) go to zero, because neither
 *                       compute runs there — what is left is the flat tinted
 *                       sheet with its fresnel, which is what OFF has always
 *                       drawn. A pool is drawn at EVERY tier: one a player
 *                       cannot see is one they walk into.
 *
 * Both pipelines compile at boot, so switching tiers is a material swap and
 * never a graph rebuild — ADR 0016 forbids rebuilding a graph on a gameplay
 * event, and a menu click assigning a material that already exists is not one.
 * Both depth-write, for the reason above.
 *
 * ── What moves in it ──
 *
 * Spray and sound are WORLD-owned, like the press field: every frame the
 * root bodies near the camera are tested against the water level, a body
 * moving at the surface throws spray at a rate set by its speed, a body
 * arriving from above at speed throws a burst and a plop. No per-def
 * wiring: the pawn, a walker, a truck and a tumbling doll all splash by the
 * same rule.
 *
 * The spray is ONE instanced camera-facing quad (`emitters.ts`'s shape, and
 * `THREE.Points` is 1 px under WebGPU so it is not that): 96 pooled droplets
 * carrying their own size and opacity in an instance attribute. It used to be
 * 96 `THREE.Sprite`s — 96 draw calls, and every live droplet wrote the ONE
 * shared `SpriteMaterial.opacity`, so the oldest particle's fade set the
 * alpha of the whole burst.
 */

// ---------------------------------------------------------------------------
// Tunables — the look
// ---------------------------------------------------------------------------

/** The two colours depth mixes between: a warm teal seen over the shelf, a
 *  saturated cerulean over the middle. Both lean toward the sky's own colour
 *  in the graph, so a red moon reddens the lake. */
const SHALLOW = 0x5fb8b0
const DEEP = 0x1f5d9c
/** Absorption per metre of depth: 0.35 m of shelf keeps 70% of what is
 *  under it, 2.5 m keeps a tenth. */
const ABSORB = 0.95
/** Alpha at the waterline and in the deep. The shelf never goes fully clear
 *  — glass-clear water reads as no water. */
const ALPHA_SHALLOW = 0.3
const ALPHA_DEEP = 0.94
/** How much of the reflected sky the surface takes at grazing angles, and
 *  the base reflectance head-on. 0.04 is water; the cap keeps a lake from
 *  becoming a mirror the moment you look across it. */
const F0 = 0.04
const REFLECT_MAX = 0.62
/** The far reflection leans into the fog's colour below this reflected
 *  elevation — the far bank is in the mist. */
const REFLECT_MIST_Y = 0.32
/** How far the reflected sky is TINTED by the water's own body colour. A
 *  pale noon sky mirrored straight reads as milk at a grazing angle; BotW's
 *  lakes stay blue from every angle because the mirror is coloured glass. */
const REFLECT_TINT = 0.45
/** The luminary's glint: a tight lobe, and how bright — past the bloom
 *  threshold on purpose, the one thing on the surface meant to bloom. */
const GLINT_POW = 260
const GLINT_AMP = 2.4
/** Sparkles: the noise's scale in 1/m, its threshold, how bright, and how
 *  wide a lobe about the glint they live in. */
const SPARKLE_M = 0.06
const SPARKLE_FROM = 0.64
const SPARKLE_AMP = 2.6
const SPARKLE_LOBE = 6
const SPARKLE_RATE = 0.9
/** Ripples: two layers, metres per feature and how fast they churn, and the
 *  slope they put on the normal. Small: BotW's lakes barely move. */
const RIPPLE_M = 2.6
const RIPPLE_RATE = 0.16
const RIPPLE_FINE_M = 0.75
const RIPPLE_FINE_RATE = 0.4
const RIPPLE_SLOPE = 0.075
/** The gradient step (m) the normal is differenced over. */
const RIPPLE_EPS = 0.12
/** Foam: the depth the shore band reaches to, the noise that breaks it, and
 *  the inward lines crossing it. */
const FOAM_DEPTH = 0.16
const FOAM_M = 1.1
const FOAM_FROM = 0.42
const FOAM_LINES = 3
const FOAM_LINE_RATE = 0.35
const FOAM = 0xf2f8fa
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
 *  fading in over the first hand of depth so the shore is never pulled. */
const REFRACT_K = 0.22
const REFRACT_DEPTH_IN = 0.35
/** What the bed loses on the way up through the shelf — a warm teal cast. */
const SEEN_TINT = 0x8fd6cc
/** Caustics: the cells' scale, their rate, how bright on the bed. */
const CAUSTIC_M = 1.7
const CAUSTIC_RATE = 0.45
const CAUSTIC_AMP = 0.28
/** Rain rings: cells per metre, how fast a ring runs out, how bright. */
const RAIN_CELLS = 1.6
const RAIN_RATE = 1.8
const RAIN_AMP = 0.9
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
// The surface's graph
// ---------------------------------------------------------------------------

export interface Water {
  /** Once per frame, after the press field: bind, drive time, spray, sound. */
  update(view: View, world: SimWorld, dt: number): void
  setTier(q: Quality): void
  setWind(speed: number): void
  /** The mood's precipitation, 0…1 — rain rings and a rougher surface. */
  readonly fall: UniformNode<'float', number>
  /** 0 above every surface … 1 with the camera under one. The environment
   *  reads it to drown the air. */
  readonly submerged: number
  /** How many bodies the per-body wet memory is holding. A diagnostic, and
   *  the only way a headless test can pin that the map is pruned rather than
   *  growing for the whole session — which is what it used to do. */
  readonly wetCount: number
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

/** The dome at a direction — `skyGradientNode`'s shape, on a direction of
 *  our choosing rather than the fragment's own. */
const skyAt = (u: SkyUniforms, d: Node<'vec3'>) => {
  const up = d.y.max(0)
  const down = d.y.negate().max(0)
  const above = mix(mix(asVec3(u.horizon), asVec3(u.sky), smoothstep(0.02, 0.24, up)), asVec3(u.zenith), smoothstep(0.22, 0.72, up))
  const below = mix(asVec3(u.horizon), asVec3(u.ground), smoothstep(0.02, 0.38, down))
  return asVec3(mix(below, above, smoothstep(-0.02, 0.02, d.y)))
}

export function makeWater(
  view: View,
  terrain: TerrainView,
  press: PressField,
  ripple: RippleField,
  sky: SkyUniforms,
  fogColor: UniformNode<'color', THREE.Color>,
): Water {
  const look = terrain.look
  const heightAt = makeHeightSampler(terrain)
    /** How much of the two FIELD-driven terms (the wave normal, the wakes) the
   *  cheap surface takes: 1 at LOW, 0 at OFF where neither compute runs. The
   *  full graph has no tier uniform — it IS the tier. */
  const uFields = uniform(1)
  const uTime = uniform(0)
  const uWind = uniform(1)
  const fall = uniform(0)

  // --- the ripple height and its normal
  const rippleH = (xz: Node<'vec2'>) => {
    const broad = mx_noise_float(vec3(xz.mul(1 / RIPPLE_M), uTime.mul(RIPPLE_RATE).mul(uWind.mul(0.5).add(0.5))))
    const fine = mx_noise_float(vec3(xz.mul(1 / RIPPLE_FINE_M).add(vec2(7.3, 2.1)), uTime.mul(RIPPLE_FINE_RATE)))
    const rain = mx_noise_float(vec3(xz.mul(1 / 0.3), uTime.mul(3.5))).mul(fall).mul(0.5)
    return asFloat(broad.add(fine.mul(0.45)).add(rain))
  }
  const rippleNormal = (xz: Node<'vec2'>) => {
    const e = RIPPLE_EPS
    const dx = rippleH(xz.add(vec2(e, 0))).sub(rippleH(xz.sub(vec2(e, 0))))
    const dz = rippleH(xz.add(vec2(0, e))).sub(rippleH(xz.sub(vec2(0, e))))
    const k = RIPPLE_SLOPE / (2 * e)
    return asVec3(vec3(dx.mul(-k), 1, dz.mul(-k)).normalize())
  }
  /**
   * The same normal for a quarter of the noise: the broad layer alone (no
   * fine jitter, no rain roughness — the cheap tier draws neither), and a
   * FORWARD difference sharing its centre sample, so three evaluations do
   * what the central difference needs four of. Twelve noises become three.
   * The half-texel bias a forward difference carries is nothing at a slope
   * of 0.075 over a 0.12 m step.
   */
  const rippleNormalCheap = (xz: Node<'vec2'>) => {
    const e = RIPPLE_EPS
    const h = (at: Node<'vec2'>) =>
      asFloat(mx_noise_float(vec3(at.mul(1 / RIPPLE_M), uTime.mul(RIPPLE_RATE).mul(uWind.mul(0.5).add(0.5)))))
    const c = h(xz)
    const dx = h(xz.add(vec2(e, 0))).sub(c)
    const dz = h(xz.add(vec2(0, e))).sub(c)
    const k = RIPPLE_SLOPE / e
    return asVec3(vec3(dx.mul(-k), 1, dz.mul(-k)).normalize())
  }

  // --- foam at the shore: a band by depth, broken by noise, crossed by lines
  //     that run inward slower than the eye expects
  const shoreFoam = (xz: Node<'vec2'>, depth: Node<'float'>) => {
    const band = asFloat(float(1).sub(smoothstep(float(0), float(FOAM_DEPTH), depth)))
    const n = asFloat(mx_fractal_noise_float(vec3(xz.mul(1 / FOAM_M), uTime.mul(0.25)), 2, 2, 0.5)).mul(0.5).add(0.5)
    const lines = asFloat(depth.mul(1 / FOAM_DEPTH).mul(FOAM_LINES).sub(uTime.mul(FOAM_LINE_RATE)).fract())
    const line = smoothstep(0.55, 0.75, lines).mul(float(1).sub(smoothstep(0.75, 0.95, lines)))
    const broken = smoothstep(float(FOAM_FROM), float(FOAM_FROM + 0.28), n.mul(band))
    return asFloat(broken.max(line.mul(band).mul(smoothstep(0.35, 0.6, n))))
  }

  // --- the wake: a ring at the body, a streaked trail behind it, and a
  //     whitening on the ripple field's steepest crests
  const wakeFoam = (xz: Node<'vec2'>, ripH: Node<'float'>, full = true) => {
    const pr = pressAt(press, xz)
    const grad = asFloat(pr.gb.length())
    const ring = smoothstep(float(RING_GRAD * 0.6), float(RING_GRAD), grad).mul(smoothstep(float(RING_PRESS), float(RING_PRESS + 0.3), asFloat(pr.r)))
    // Two octaves make the trail read as churn rather than a painted disc;
    // the cheap surface takes one, which is the difference between a streak
    // that breaks up and one that breaks up twice.
    const streak = asFloat(
      full
        ? mx_fractal_noise_float(vec3(xz.mul(1 / TRAIL_M), uTime.mul(0.8)), 2, 2, 0.5)
        : mx_noise_float(vec3(xz.mul(1 / TRAIL_M), uTime.mul(0.8))),
    ).mul(0.5).add(0.5)
    // The trail is the press a body LEFT — its plateau, where it still
    // stands, is the body's own and stays clear. Under a resting swimmer
    // nothing foams but the ring.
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

  // --- rain rings: one per cell, expanding and dying, on a hashed clock
  const rainRings = (xz: Node<'vec2'>) => {
    const cell = xz.mul(RAIN_CELLS)
    const id = cell.floor()
    const seed = asFloat(hash(id.x.add(id.y.mul(311)).add(17)))
    const seed2 = asFloat(hash(id.x.mul(7).add(id.y.mul(131)).add(3)))
    const centre = vec2(seed, seed2).mul(0.5).add(0.25)
    const d = cell.fract().sub(centre).length()
    const age = asFloat(uTime.mul(RAIN_RATE).add(seed.mul(9)).fract())
    const r = age.mul(0.45)
    const ring = smoothstep(0.045, 0, d.sub(r).abs()).mul(float(1).sub(age))
    return asFloat(ring.mul(fall).mul(RAIN_AMP))
  }

  // ── the two materials (see TWO MATERIALS in the header) ──
  const buildSurface = (full: boolean): MeshBasicNodeMaterial => {
    const material = new MeshBasicNodeMaterial()
    material.name = full ? 'water-full' : 'water-cheap'
    material.transparent = true
    material.depthWrite = true
    material.side = THREE.DoubleSide
    const p = positionWorld
    const xz = p.xz
    const g = heightAt(xz)
    const depth = asFloat(p.y.sub(g.h).max(0))
    // The surface normal: the painterly ripple layers, bent by the wave
    // field's gradient where something has moved the water.
    const rip = rippleAt(ripple, xz)
    const N0 = full ? rippleNormal(xz) : rippleNormalCheap(xz)
    // Clamped: a wave the sim has let run away must not fold the normal over.
    // On the cheap graph the tilt is scaled by `uFields`, which is 0 at OFF
    // where the wave compute does not run.
    const waveTilt = (h: unknown): Node<'float'> => {
      const t = asFloat(h).mul(-RIPPLE_GAIN).clamp(-0.35, 0.35)
      return full ? asFloat(t) : asFloat(t.mul(uFields))
    }
    const N = asVec3(N0.add(vec3(waveTilt(rip.b), 0, waveTilt(rip.a))).normalize())
    const toCam = cameraPosition.sub(p)
    const dist = asFloat(toCam.length())
    const V = asVec3(toCam.div(dist.max(1e-3)))
    const NdotV = asFloat(N.dot(V).max(0))
    const fresnel = asFloat(float(F0).add(float(1 - F0).mul(float(1).sub(NdotV).pow(5))))
    const R = asVec3(reflect(V.negate(), N))
    const sun = look.sunDir
    // The sky in the water, leaning into the mist near the horizon.
    const dome = skyAt(sky, R)
    const misty = asFloat(float(1).sub(smoothstep(float(0), float(REFLECT_MIST_Y), R.y.abs())))
    const mirror = asVec3(mix(dome, asVec3(fogColor), misty))
    // The luminary's glint — no noise in it, so both graphs keep it — and,
    // on the full one, the sparkles inside its lobe.
    const lobe = asFloat(R.dot(sun).max(0))
    const glint = asVec3(sky.sunColor).mul(lobe.pow(GLINT_POW).mul(GLINT_AMP))
    // The body: depth to colour, both ends leaning into the sky's own hue.
    const absorb = asFloat(float(1).sub(exp(depth.mul(-ABSORB))))
    const deep = asVec3(mix(color(DEEP), asVec3(sky.sky), 0.3))
    // The mirror, through the body's colour: the deep's hue at unit value.
    const glass = asVec3(deep.div(deep.r.max(deep.g).max(deep.b).max(1e-3)))
    const reflection = asVec3(mix(mirror, mirror.mul(glass), REFLECT_TINT))
    const foamCol = asVec3(mix(color(FOAM), asVec3(look.keyColor), 0.25))
    if (!full) {
      // No viewport node is BUILT here, which is the whole point: one that
      // existed would copy the drawing buffer every frame a sheet drew,
      // whether or not anything sampled it. The body is the depth blend
      // instead — the shelf's teal to the middle's cerulean.
      const shallow = asVec3(mix(color(SHALLOW), asVec3(sky.horizon), 0.22))
      const bodyBlend = asVec3(mix(shallow, deep, absorb))
      const foam = asFloat(shoreFoam(xz, depth).max(wakeFoam(xz, asFloat(rip.r), false).mul(uFields)).clamp(0, 1))
      const lit = asVec3(mix(bodyBlend, reflection, fresnel.mul(REFLECT_MAX)))
      const surface = asVec3(mix(lit.add(glint), foamCol, foam))
      ;(material as unknown as { colorNode: unknown }).colorNode = surface.mul(cloudShade(look, xz))
      ;(material as unknown as { opacityNode: unknown }).opacityNode = mix(float(ALPHA_SHALLOW), float(ALPHA_DEEP), absorb).max(foam.mul(0.95))
      return material
    }
    const sparkleN = asFloat(mx_noise_float(vec3(xz.mul(1 / SPARKLE_M), uTime.mul(SPARKLE_RATE))))
    const sparkle = asVec3(sky.sunColor).mul(
      smoothstep(float(SPARKLE_FROM), float(SPARKLE_FROM + 0.14), sparkleN)
        .mul(lobe.pow(SPARKLE_LOBE))
        .mul(SPARKLE_AMP),
    )
    // The SCENE seen through the surface, bent by the normal and absorbed
    // toward the deep — the refraction path. The offset fades in over the
    // first hand of depth so a shoreline never drags the bank with it. The
    // copy is the pass's own type, or it is refused for a format mismatch
    // (the WebGPU backend copies texel for texel and says so on the console).
    const seenTex = new THREE.FramebufferTexture(1, 1)
    seenTex.type = THREE.HalfFloatType
    seenTex.format = THREE.RGBAFormat
    seenTex.minFilter = THREE.LinearFilter
    seenTex.magFilter = THREE.LinearFilter
    seenTex.generateMipmaps = false
    const bend = asFloat(smoothstep(float(0), float(REFRACT_DEPTH_IN), depth)).mul(REFRACT_K).div(dist.max(1))
    const seenUV = viewportSafeUV(screenUV.add(N.xz.mul(bend)))
    const scene = asVec3(viewportTexture(seenUV, null, seenTex).rgb)
    const body = asVec3(mix(scene.mul(color(SEEN_TINT)), deep, absorb))
    // Light on the bed, through the shelf, by day.
    const seen = asFloat(float(1).sub(absorb))
    const caustic = asVec3(look.keyColor).mul(caustics(xz).mul(seen.mul(seen)).mul(look.day).mul(CAUSTIC_AMP))
    // Foam: the shore, the wakes, the rain.
    const foam = asFloat(shoreFoam(xz, depth).max(wakeFoam(xz, asFloat(rip.r))).max(rainRings(xz)).clamp(0, 1))
    // Compose: body under a fresnel-weighted sky, the glint over it, foam
    // over everything, the clouds' shade over all of it.
    const lit = asVec3(mix(body.add(caustic), reflection, fresnel.mul(REFLECT_MAX)))
    const surface = asVec3(mix(lit.add(glint).add(sparkle), foamCol, foam))
    ;(material as unknown as { colorNode: unknown }).colorNode = surface.mul(cloudShade(look, xz))
    // Opaque: the scene is composited through the surface, so there is
    // nothing left to blend with.
    ;(material as unknown as { opacityNode: unknown }).opacityNode = float(1)
    return material
  }
  const fullMat = buildSurface(true)
  const cheapMat = buildSurface(false)
  /** Which of the two the sheets are wearing. */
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
  /** Per droplet: its velocity and its age. Position, size and opacity are in
   *  the instance attributes above — one home for each number. */
  const spray = Array.from({ length: SPRAY_POOL }, () => ({ vel: new THREE.Vector3(), t: SPRAY_LIFE }))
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
    get submerged() {
      return submerged
    },
    get wetCount() {
      return wet.size
    },
    setTier(q) {
      // A SWAP, not a rebuild: both pipelines were compiled at boot. The
      // cheap graph carries no viewport node, so the drawing-buffer copy is
      // not merely unread below MEDIUM — it does not happen.
      surfaceMat = q.water >= 1 ? fullMat : cheapMat
      for (const m of sheets.values()) m.material = surfaceMat
      // 0 at OFF, where neither the wave nor the press compute runs.
      uFields.value = q.water > 0 ? 1 : 0
    },
    setWind(speed) {
      uWind.value = speed
    },
    update(v, world, dt) {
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
