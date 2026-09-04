import * as THREE from 'three'
import type { ViewDef } from '@schizo/client/def'
import { MeshBake, bed, linear, noise3, prng, vertexCel } from '../kit.view'
import { mushroomKind, mushroomRootY, mushroomSize, type MushroomKind } from './entity'

/**
 * A MUSHROOM, GROWN (ADR 0099) — the third procedural skin, and the last of
 * the scenery to get one. The tree and the rock were grown in ADR 0094; the
 * mushroom was left as five raw prims, a SPHERE on a cylinder, and it read as
 * exactly the ball on a stick it was.
 *
 * ── What makes a mushroom read as a mushroom ──
 *
 * Three things, and a sphere has none of them:
 *
 *  1. **An inrolled rim.** A cap is not a dome — it is a dome whose edge
 *     curls back UNDER itself. That undercut is the whole silhouette, and it
 *     is what a sphere cannot have at any radius.
 *  2. **Gills.** The underside is the part that says fungus rather than
 *     pebble, and it is visible far more often than you would think, because
 *     a mushroom is knee-high and a camera is not.
 *  3. **A swollen base.** A stem is thickest where it meets the litter and
 *     narrowest under the cap, and it leans — the cluster below shares one
 *     lean so a clump grows away from the same shade.
 *
 * ── How it is built ──
 *
 * The cap is a surface of revolution over a profile that rises fast, flattens
 * and then rolls under; the underside is a fan from the stem to that rim, its
 * wedges alternately shaded so twelve triangles read as gills for the price
 * of nothing. The stem is a tapered tube with a lean that grows as the square
 * of the distance from the ground, so it curves rather than tilts.
 *
 * Flecks are per FACET, not per texel: a fly agaric's warts are picked by the
 * same coherent noise the rock's crag uses, sampled at each triangle's
 * centroid, so they sit in patches rather than in a spray.
 *
 * Twelve archetypes per kind, grown once and shared. The sim keeps two
 * sensor spheres to be shot at.
 */

interface Look {
  cap: [number, number, number]
  /** The warts on a fly agaric, and how much of the cap they take. */
  fleck: [number, number, number]
  flecks: number
  stem: [number, number, number]
  gill: [number, number, number]
}

const LOOKS: Record<MushroomKind, Look> = {
  red: {
    cap: linear(0xb63a2c),
    fleck: linear(0xf0e6cf),
    flecks: 0.26,
    stem: linear(0xeee4cd),
    gill: linear(0xf2ecd9),
  },
  brown: {
    cap: linear(0x8a6a41),
    fleck: linear(0xa88b5c),
    flecks: 0.12,
    stem: linear(0xd6c9ac),
    gill: linear(0xc9b995),
  },
  pale: {
    cap: linear(0xd6cbaf),
    fleck: linear(0xe7ddc4),
    flecks: 0.08,
    stem: linear(0xe6ddc7),
    gill: linear(0xd2c7ab),
  },
}

/** Sides round a cap and rings up it: 112 triangles for the dome and 28 for
 *  the gills. Fourteen rather than twelve because a wart cannot be smaller
 *  than a facet, and at twelve one wart took a quarter of the cap.
 *
 *  The STEM gets eight, because nothing about a stem needs a cap's
 *  resolution — that is 48 triangles instead of 84, and a cap is ~190 rather
 *  than ~224, which on a clump of four is a rock's worth of saving. */
const SIDES = 14
const STEM_SIDES = 8
const RINGS = 4
/** How far the rim rolls back under itself, as a fraction of cap radius, and
 *  where along the profile the roll starts. THE defining feature: at zero
 *  this is a dome. */
const ROLL = 0.2
const ROLL_FROM = 0.74
/** Cap height as a fraction of its radius — a young button is near 1, a flat
 *  old cap near 0.35. */
const DOME_MIN = 0.42
const DOME_MAX = 0.78
/** Stem: radius at the base and under the cap, as fractions of cap radius,
 *  and how far the top leans (also in cap radii). */
const STEM_FOOT = 0.36
const STEM_NECK = 0.22
const LEAN = 0.3
/** Facet lighting, the rock's own rule: how much a facet's tilt brightens it.
 *  The cel ramp bands the key on top of this, so it is form rather than
 *  light — a cap needs a value gradient of its own or it reads as a decal. */
const TILT_LIT = 0.55

/**
 * The cap's profile at u: how far out, and how far up.
 *
 * A QUARTER CIRCLE, and the first cut was not — it drove the radius up as
 * `sin(u·1.62)^0.8` and the height down as `1 − u^1.8`, which reaches full
 * width by two fifths of the way out and then falls off a cliff. Drawn, that
 * is a drum: a flat plateau on a steep skirt. Sine out and cosine up is a
 * dome by construction, and the small power on the height is the only
 * flattening a mature cap wants.
 *
 * Then the ROLL, which is the whole silhouette: over the last quarter the rim
 * pulls back in and drops below the line, so the cap undercuts itself.
 */
function profile(u: number, r: number, dome: number): [number, number] {
  const roll = u <= ROLL_FROM ? 0 : (u - ROLL_FROM) / (1 - ROLL_FROM)
  const rad = r * Math.sin(u * (Math.PI / 2)) * (1 - 0.2 * roll * roll)
  const y = r * dome * Math.pow(Math.cos(u * (Math.PI / 2)), 0.85) - r * ROLL * roll * roll
  return [rad, y]
}

/** One mushroom: a leaning tapered stem and a rolled cap on top of it. */
function cap(
  bake: MeshBake,
  rng: () => number,
  look: Look,
  cx: number,
  cz: number,
  r: number,
  leanA: number,
): void {
  const dome = DOME_MIN + rng() * (DOME_MAX - DOME_MIN)
  const stemH = r * (1.5 + rng() * 1.3)
  const lean = LEAN * r * (0.4 + rng() * 1.2)
  const lx = Math.cos(leanA) * lean
  const lz = Math.sin(leanA) * lean
  const spin = rng() * Math.PI * 2
  const ox = rng() * 64
  const oz = rng() * 64
  const light = 0.9 + rng() * 0.25

  /** The stem's axis at t: curved, not tilted — the lean grows as t². */
  const axis = (t: number): [number, number, number] => [cx + lx * t * t, stemH * t, cz + lz * t * t]

  // --- the stem: a tapered tube, swollen at the foot
  const stemRings = 3
  for (let ring = 0; ring < stemRings; ring++) {
    const t0 = ring / stemRings
    const t1 = (ring + 1) / stemRings
    const [ax0, ay0, az0] = axis(t0)
    const [ax1, ay1, az1] = axis(t1)
    // A foot that flares: the swell is the bottom quarter only.
    const rad = (t: number): number =>
      r * (STEM_NECK + (STEM_FOOT - STEM_NECK) * Math.pow(1 - t, 2.2)) * (1 + 0.28 * Math.max(0, 1 - t * 5))
    const r0 = rad(t0)
    const r1 = rad(t1)
    for (let s = 0; s < STEM_SIDES; s++) {
      const a0 = spin + (s / STEM_SIDES) * Math.PI * 2
      const a1 = spin + ((s + 1) / STEM_SIDES) * Math.PI * 2
      const c0 = Math.cos(a0)
      const s0 = Math.sin(a0)
      const c1 = Math.cos(a1)
      const s1 = Math.sin(a1)
      // Side-lit round the stem so a cylinder is not one flat band.
      const shade = (c: number): number => 0.72 + 0.34 * (0.5 + 0.5 * c)
      const col = look.stem.map((k) => k * light * shade((c0 + c1) / 2))
      bake.quad(
        [ax0 + c0 * r0, ay0, az0 + s0 * r0],
        [ax0 + c1 * r0, ay0, az0 + s1 * r0],
        [ax1 + c1 * r1, ay1, az1 + s1 * r1],
        [ax1 + c0 * r1, ay1, az1 + s0 * r1],
        col,
      )
    }
  }

  // --- the cap, on the stem's head
  const [hx, hy, hz] = axis(1)
  const at = (u: number, s: number): [number, number, number] => {
    const [rad, y] = profile(u, r, dome)
    const a = spin + (s / SIDES) * Math.PI * 2
    return [hx + Math.cos(a) * rad, hy + y, hz + Math.sin(a) * rad]
  }
  for (let ring = 0; ring < RINGS; ring++) {
    const u0 = ring / RINGS
    const u1 = (ring + 1) / RINGS
    for (let s = 0; s < SIDES; s++) {
      const a = at(u0, s)
      const b = at(u0, s + 1)
      const c = at(u1, s + 1)
      const d = at(u1, s)
      // Flecks by a coherent noise at the facet's own centre, so warts sit in
      // patches the way they grow rather than in an even spray.
      const mx = (a[0]! + c[0]!) / 2
      const mz = (a[2]! + c[2]!) / 2
      const n = noise3(mx * 14 + ox, (a[1]! + c[1]!) * 7, mz * 14 + oz)
      // A BLEND rather than a switch. A facet here is a centimetre across and
      // a wart is a millimetre, so an all-or-nothing test paints whole panels
      // white; easing it lets a facet be half-warted, which is what a patch
      // of them looks like from any distance a player stands at.
      const t = look.flecks <= 0 ? 0 : Math.min(1, Math.max(0, (n - (1 - look.flecks)) / 0.16))
      // Capped short of 1: a wart patch is pale ON red rather than a white
      // panel, which is what a facet the size of a thumbnail turns it into.
      const flecked = u0 > 0.14 ? t * t * (3 - 2 * t) * 0.86 : 0
      // The dome's own tilt: the crown is lit and the skirt falls away.
      const lit = light * (1 - TILT_LIT + TILT_LIT * Math.pow(1 - u0, 0.6))
      const base = look.cap.map((k, i) => k * (1 - flecked) + look.fleck[i]! * flecked)
      bake.quad(a, b, c, d, base.map((k) => k * lit))
    }
  }

  // --- the gills: a fan from the neck to the rolled rim, wedges alternately
  //     shaded, which is twelve triangles that read as a hundred
  const [rimR, rimY] = profile(1, r, dome)
  const neck = r * STEM_NECK
  for (let s = 0; s < SIDES; s++) {
    const a0 = spin + (s / SIDES) * Math.PI * 2
    const a1 = spin + ((s + 1) / SIDES) * Math.PI * 2
    const shade = 0.78 + (s % 2) * 0.22
    const col = look.gill.map((k) => k * shade * light)
    bake.quad(
      [hx + Math.cos(a0) * neck, hy + rimY + r * 0.06, hz + Math.sin(a0) * neck],
      [hx + Math.cos(a0) * rimR, hy + rimY, hz + Math.sin(a0) * rimR],
      [hx + Math.cos(a1) * rimR, hy + rimY, hz + Math.sin(a1) * rimR],
      [hx + Math.cos(a1) * neck, hy + rimY + r * 0.06, hz + Math.sin(a1) * neck],
      col,
      [0, -1, 0],
    )
  }
}

const cache = new Map<string, THREE.BufferGeometry>()
const ARCHETYPES = 12

/**
 * A CLUMP, not a mushroom. Fungi fruit in groups off one mycelium, so a
 * cluster of three to seven with a size hierarchy and ONE shared lean reads
 * as alive where a single specimen reads as a prop.
 */
function clusterGeometry(seed: number, kind: MushroomKind): THREE.BufferGeometry {
  const key = `${seed % ARCHETYPES}:${kind}`
  const hit = cache.get(key)
  if (hit) return hit
  const rng = prng(seed * 6151 + 29)
  const bake = new MeshBake()
  const look = LOOKS[kind]
  // One lean for the whole clump: they grew away from the same shade.
  const leanA = rng() * Math.PI * 2
  cap(bake, rng, look, 0, 0, 0.17, leanA)
  const n = 2 + Math.floor(rng() * 5)
  for (let k = 0; k < n; k++) {
    const a = rng() * Math.PI * 2
    const d = 0.13 + rng() * 0.2
    // Smaller the further out — a clump has a head and a shoulder.
    const r = 0.04 + rng() * rng() * 0.13
    cap(bake, rng, look, Math.cos(a) * d, Math.sin(a) * d, r, leanA + (rng() - 0.5) * 0.9)
  }
  const g = bed(bake.geometry(), 0.01)
  cache.set(key, g)
  return g
}

export default {
  model: {
    hideParts: 'all',
    make: (params) => {
      const size = mushroomSize(params)
      const seed = typeof params.seed === 'number' ? params.seed : 1
      const mesh = new THREE.Mesh(
        clusterGeometry(seed, mushroomKind(params)),
        // Two-sided: the gills are a fan you see from underneath and the
        // rolled rim shows its own back at any low angle.
        vertexCel('mushroom', { rim: 0.05, twoSided: true }),
      )
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.scale.setScalar(size)
      // Down into the root part's frame — the rule the tree and the rock keep.
      mesh.position.y = -mushroomRootY(size)
      const scene = new THREE.Group()
      scene.add(mesh)
      return { scene }
    },
  },
} satisfies ViewDef
