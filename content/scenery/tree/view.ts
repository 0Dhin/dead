import * as THREE from 'three'
import { attribute, float, positionLocal, sin, time, vec3 } from 'three/tsl'
import type { ViewDef } from '@schizo/client/def'
import { MeshBake, REFLECT_LAYER, linear, prng, vertexCel } from '../kit.view'
import { TREE_UNIT, treeKind, treeRootY, treeSize, type TreeKind } from './entity'

/**
 * A TREE, GROWN (ADR 0094) — branches by space colonisation, leaves as
 * painterly cards.
 *
 * ── Growth ──
 *
 * Attraction points fill the crown's volume; a trunk climbs to the crown;
 * then every node that has attractors within reach grows a segment toward
 * their mean, and any attractor a node reaches is consumed (Runions et al.,
 * the algorithm behind most believable procedural trees). Branch radii
 * follow Murray's pipe model from the twigs down — a limb is as thick as
 * what it carries — so the trunk is thick because the crown is wide, not
 * because a number said so. A tropism leans growth up (pines more, dead
 * wood less), and a jitter keeps limbs from ruler-straight.
 *
 * ── The leaves ──
 *
 * Breath of the Wild's canopies are big flat leaf CLUMPS, not leaves: a few
 * hundred rounded cards per tree, each card shaded with the normal of the
 * crown's SURFACE at that point rather than its own — the classic foliage
 * trick, and under the cel ramp it is what turns a heap of cards into one
 * lit volume with a light side and a shade side. Cards near the top are
 * lighter, cards deep inside darker; each has its own sway phase.
 *
 * Twelve archetypes per kind are grown once and cached; a skin is fresh
 * meshes over shared geometry, scaled by `size`. Leaves take the entity's
 * `tint` through a small set of materials rather than a bake per tree.
 *
 * ── Where it stands ──
 *
 * The tree is grown from its base at y = 0, and a model skin binds to the
 * ROOT PART's body — the trunk collider, whose centre is half a trunk up.
 * So each mesh is lowered by `treeRootY`, or the tree floats (2.6 m for a
 * round one; that shipped, and was seen). The unit shapes come from
 * `entity.ts` so the drawn crown and its collider cannot drift.
 */

type Kind = TreeKind

/** The GROWTH parameters, render-only — the shape of a tree is
 *  `TREE_UNIT`'s, and these say how it fills it. */
interface Shape {
  /** The trunk's clear run before branching, as a fraction of unit height. */
  trunk: number
  attractors: number
  tropism: number
  /** Cards per twig and card radius (unit tree). */
  cards: number
  card: number
  stems: number
  /** A pine's crown is a cone rather than an ellipsoid. */
  cone?: boolean
}

const SHAPES: Record<Kind, Shape> = {
  round: { trunk: 0.3, attractors: 230, tropism: 0.12, cards: 5, card: 0.078, stems: 1 },
  pine: { trunk: 0.2, attractors: 260, tropism: 0.3, cards: 5, card: 0.06, stems: 1, cone: true },
  bush: { trunk: 0.04, attractors: 150, tropism: 0.05, cards: 5, card: 0.1, stems: 3 },
  dead: { trunk: 0.34, attractors: 110, tropism: 0.02, cards: 0, card: 0, stems: 1 },
}

/** The crown a kind's attractors fill, from the sim's own unit tree. */
const crownOf = (kind: Kind): { cy: number; rx: number; ry: number; cone?: boolean } => ({
  cy: TREE_UNIT[kind].crownY,
  rx: TREE_UNIT[kind].crownRx,
  ry: TREE_UNIT[kind].crownRy,
  cone: SHAPES[kind].cone,
})

/** Segment length, kill and influence radii (unit tree). */
const STEP = 0.045
const KILL = STEP * 2.2
const REACH = STEP * 5.5
/** Twig radius, the pipe exponent, and the thickest a trunk may be. */
const R_TIP = 0.006
const PIPE = 2.4
const R_MAX = 0.06
const BARK = linear(0x6a4a30)
const BARK_DARK = linear(0x4f3622)
const DEAD = linear(0x8b7f70)
const DEAD_DARK = linear(0x5f574d)
/** Leaf greens by tint, and the needle green. */
const LEAF_COOL = 0x3f7a36
const LEAF_WARM = 0x6fa044
const LEAF_LIGHT = 0x9ec95a
const NEEDLE = 0x35662f

interface Node {
  x: number
  y: number
  z: number
  parent: number
  r: number
  kids: number
  tip: number
}

const ARCHETYPES = 12
interface Archetype {
  bark: THREE.BufferGeometry
  leaves: THREE.BufferGeometry | null
}
const cache = new Map<string, Archetype>()

function grow(kind: Kind, seed: number): Node[] {
  const S = SHAPES[kind]
  const rng = prng(seed * 6271 + 101)
  const c = crownOf(kind)
  const inCrown = (x: number, y: number, z: number): boolean => {
    if (c.cone) {
      const t = (y - (c.cy - c.ry)) / (2 * c.ry)
      if (t < 0 || t > 1) return false
      const r = c.rx * (1 - t * 0.92)
      return x * x + z * z <= r * r
    }
    const dx = x / c.rx, dy = (y - c.cy) / c.ry, dz = z / c.rx
    return dx * dx + dy * dy + dz * dz <= 1
  }
  const ax: number[] = [], ay: number[] = [], az: number[] = []
  while (ax.length < S.attractors) {
    const x = (rng() * 2 - 1) * c.rx, y = c.cy - c.ry + rng() * 2 * c.ry, z = (rng() * 2 - 1) * c.rx
    if (inCrown(x, y, z)) { ax.push(x); ay.push(y); az.push(z) }
  }
  const nodes: Node[] = []
  const add = (x: number, y: number, z: number, parent: number): number => {
    nodes.push({ x, y, z, parent, r: R_TIP, kids: 0, tip: 0 })
    if (parent >= 0) nodes[parent]!.kids++
    return nodes.length - 1
  }
  // Stems: a trunk, or a bush's three from the ground.
  for (let s = 0; s < S.stems; s++) {
    const ang = (s / S.stems) * Math.PI * 2 + rng()
    const bx = S.stems > 1 ? Math.cos(ang) * 0.08 : 0
    const bz = S.stems > 1 ? Math.sin(ang) * 0.08 : 0
    let n = add(bx, 0, bz, -1)
    const lean = S.stems > 1 ? 0.35 : 0
    for (let y = STEP; y < S.trunk; y += STEP) {
      n = add(bx + Math.cos(ang) * lean * y, y, bz + Math.sin(ang) * lean * y, n)
    }
  }
  let alive = ax.length
  const dead = new Uint8Array(ax.length)
  for (let iter = 0; iter < 90 && alive > 0; iter++) {
    const gx = new Float32Array(nodes.length), gy = new Float32Array(nodes.length), gz = new Float32Array(nodes.length)
    const gn = new Uint16Array(nodes.length)
    for (let a = 0; a < ax.length; a++) {
      if (dead[a]) continue
      let best = -1, bd = REACH * REACH
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!
        const dx = ax[a]! - n.x, dy = ay[a]! - n.y, dz = az[a]! - n.z
        const d = dx * dx + dy * dy + dz * dz
        if (d < bd) { bd = d; best = i }
      }
      if (best < 0) continue
      const n = nodes[best]!
      const dx = ax[a]! - n.x, dy = ay[a]! - n.y, dz = az[a]! - n.z
      const l = Math.sqrt(bd) || 1
      gx[best] += dx / l; gy[best] += dy / l; gz[best] += dz / l; gn[best]++
    }
    const count = nodes.length
    let grew = 0
    for (let i = 0; i < count; i++) {
      if (!gn[i]) continue
      const n = nodes[i]!
      let dx = gx[i]! / gn[i]! + (rng() - 0.5) * 0.35
      let dy = gy[i]! / gn[i]! + S.tropism + (rng() - 0.5) * 0.35
      let dz = gz[i]! / gn[i]! + (rng() - 0.5) * 0.35
      const l = Math.hypot(dx, dy, dz) || 1
      dx = n.x + (dx / l) * STEP; dy = n.y + (dy / l) * STEP; dz = n.z + (dz / l) * STEP
      // Not on top of a node that is already there.
      let crowded = false
      for (let j = 0; j < nodes.length; j++) {
        const m = nodes[j]!
        if ((m.x - dx) ** 2 + (m.y - dy) ** 2 + (m.z - dz) ** 2 < (STEP * 0.5) ** 2) { crowded = true; break }
      }
      if (crowded) continue
      add(dx, dy, dz, i)
      grew++
    }
    for (let a = 0; a < ax.length; a++) {
      if (dead[a]) continue
      for (let i = count; i < nodes.length; i++) {
        const n = nodes[i]!
        if ((ax[a]! - n.x) ** 2 + (ay[a]! - n.y) ** 2 + (az[a]! - n.z) ** 2 < KILL * KILL) { dead[a] = 1; alive--; break }
      }
    }
    if (!grew) break
  }
  // Depth from the tip, then radii up the pipe.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!
    if (n.kids === 0) { n.tip = 0; n.r = R_TIP }
    if (n.parent >= 0) {
      const p = nodes[n.parent]!
      p.tip = Math.max(p.tip, n.tip + 1)
      p.r = Math.min(R_MAX, Math.pow(Math.pow(p.r === R_TIP && p.kids > 0 && p.tip === n.tip + 1 && p.r === R_TIP ? 0 : p.r, PIPE) + Math.pow(n.r, PIPE), 1 / PIPE))
    }
  }
  return nodes
}

/** A tapered tube between two nodes, `sides` around, with a little overrun at
 *  both ends so the joints do not show a gap. */
function tube(bake: MeshBake, a: Node, b: Node, ra: number, rb: number, colour: number[], sides: number): void {
  let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
  const len = Math.hypot(dx, dy, dz) || 1
  dx /= len; dy /= len; dz /= len
  const over = 0.35
  const ax = a.x - dx * ra * over, ay = a.y - dy * ra * over, az = a.z - dz * ra * over
  const bx = b.x + dx * rb * over, by = b.y + dy * rb * over, bz = b.z + dz * rb * over
  // A basis around the segment.
  const ux0 = Math.abs(dy) < 0.9 ? 0 : 1, uy0 = Math.abs(dy) < 0.9 ? 1 : 0
  let ux = uy0 * dz - 0 * dy, uy = 0 * dx - ux0 * dz, uz = ux0 * dy - uy0 * dx
  const ul = Math.hypot(ux, uy, uz) || 1
  ux /= ul; uy /= ul; uz /= ul
  const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux
  const ring = (cx: number, cy: number, cz: number, r: number, k: number): number[] => {
    const t = (k / sides) * Math.PI * 2
    const c = Math.cos(t), s = Math.sin(t)
    return [cx + (ux * c + vx * s) * r, cy + (uy * c + vy * s) * r, cz + (uz * c + vz * s) * r]
  }
  for (let k = 0; k < sides; k++) {
    const n0 = ((k / sides) * Math.PI * 2), n1 = (((k + 1) / sides) * Math.PI * 2)
    const p0 = ring(ax, ay, az, ra, k), p1 = ring(ax, ay, az, ra, k + 1)
    const q0 = ring(bx, by, bz, rb, k), q1 = ring(bx, by, bz, rb, k + 1)
    const nm0 = [ux * Math.cos(n0) + vx * Math.sin(n0), uy * Math.cos(n0) + vy * Math.sin(n0), uz * Math.cos(n0) + vz * Math.sin(n0)]
    const nm1 = [ux * Math.cos(n1) + vx * Math.sin(n1), uy * Math.cos(n1) + vy * Math.sin(n1), uz * Math.cos(n1) + vz * Math.sin(n1)]
    bake.tri(p0, q0, q1, colour, nm0)
    bake.tri(p0, q1, p1, colour, nm1)
  }
}

function build(kind: Kind, seed: number): Archetype {
  const S = SHAPES[kind]
  const nodes = grow(kind, seed)
  const rng = prng(seed * 331 + 7)
  const bark = new MeshBake()
  const darkC = kind === 'dead' ? DEAD_DARK : BARK_DARK
  const lightC = kind === 'dead' ? DEAD : BARK
  for (const n of nodes) {
    if (n.parent < 0) continue
    const p = nodes[n.parent]!
    const t = Math.min(1, n.y / 1)
    const col = [0, 1, 2].map((k) => darkC[k]! + (lightC[k]! - darkC[k]!) * (0.35 + 0.65 * t))
    tube(bark, p, n, p.r, n.r, col, p.r > 0.02 ? 7 : 5)
  }
  let leaves: MeshBake | null = null
  if (S.cards > 0) {
    leaves = new MeshBake()
    const c = crownOf(kind)
    const cy = c.cy
    for (const n of nodes) {
      if (n.tip > 1 || n.y < S.trunk) continue
      for (let k = 0; k < S.cards; k++) {
        const jitter = S.card * 0.9
        const px = n.x + (rng() - 0.5) * jitter, py = n.y + (rng() - 0.5) * jitter, pz = n.z + (rng() - 0.5) * jitter
        // The crown's surface normal here — what the card is LIT with.
        let nx = px / c.rx, ny = (py - cy) / c.ry, nz = pz / c.rx
        if (c.cone) { nx = px; ny = 0.45; nz = pz }
        const nl = Math.hypot(nx, ny, nz) || 1
        nx /= nl; ny /= nl; nz /= nl
        // The card's own plane: a random facing, tilted a little outward.
        let fx = rng() - 0.5, fy = rng() - 0.5, fz = rng() - 0.5
        fx += nx * 0.6; fy += ny * 0.6; fz += nz * 0.6
        const fl = Math.hypot(fx, fy, fz) || 1
        fx /= fl; fy /= fl; fz /= fl
        const ax0 = Math.abs(fy) < 0.9 ? 0 : 1, ay0 = Math.abs(fy) < 0.9 ? 1 : 0
        let ux = ay0 * fz, uy = -ax0 * fz, uz = ax0 * fy - ay0 * fx
        const ul = Math.hypot(ux, uy, uz) || 1
        ux /= ul; uy /= ul; uz /= ul
        const vx = fy * uz - fz * uy, vy = fz * ux - fx * uz, vz = fx * uy - fy * ux
        const r = S.card * (0.75 + rng() * 0.5)
        const w = c.cone ? 0.35 : 1 // needles: long and thin
        // Lightness: higher in the crown is lighter, deeper inside darker.
        const height = (py - (cy - c.ry)) / (2 * c.ry)
        const depth = c.cone ? 1 : Math.min(1, Math.hypot(px / c.rx, (py - cy) / c.ry, pz / c.rx))
        const light = (0.62 + 0.38 * height) * (0.75 + 0.25 * depth) * (0.85 + rng() * 0.3)
        const colour = [light, rng(), rng()] // r: lightness; g: sway phase; b: hue lot
        const centre = [px, py, pz]
        const corners: number[][] = []
        for (let i = 0; i < 6; i++) {
          const t = (i / 6) * Math.PI * 2 + rng() * 0.3
          const cc = Math.cos(t) * r, ss = Math.sin(t) * r * w
          corners.push([px + ux * cc + vx * ss, py + uy * cc + vy * ss, pz + uz * cc + vz * ss])
        }
        // Folded a little along the facing so a card has bulk.
        const bulge = r * 0.25
        const mid = [px + fx * bulge, py + fy * bulge, pz + fz * bulge]
        for (let i = 0; i < 6; i++) leaves.tri(mid, corners[i]!, corners[(i + 1) % 6]!, colour, [nx, ny, nz])
        void centre
      }
    }
  }
  // Bedded TOGETHER on the bark's own base: the trunk's lowest vertex is the
  // tree's foot, and shifting the leaves by anything else would slide the
  // crown off its branches.
  const barkGeo = bark.geometry()
  barkGeo.computeBoundingBox()
  const foot = barkGeo.boundingBox?.min.y ?? 0
  barkGeo.translate(0, -foot, 0)
  barkGeo.computeBoundingSphere()
  const leafGeo = leaves ? leaves.geometry() : null
  if (leafGeo) {
    leafGeo.translate(0, -foot, 0)
    leafGeo.computeBoundingSphere()
  }
  return { bark: barkGeo, leaves: leafGeo }
}

function archetype(kind: Kind, seed: number): Archetype {
  const key = `${kind}:${seed % ARCHETYPES}`
  let a = cache.get(key)
  if (!a) {
    a = build(kind, seed % ARCHETYPES)
    cache.set(key, a)
  }
  return a
}

/** The leaf material for a tint bucket: the baked lightness times the tinted
 *  green, lighter toward the crown top, with a per-card sway on the wind. */
const leafMaterials = new Map<number, THREE.Material>()
function leafMaterial(kind: Kind, tint: number): THREE.Material {
  const bucket = kind === 'pine' ? 100 : Math.round(tint * 4)
  let m = leafMaterials.get(bucket)
  if (!m) {
    const t = bucket === 100 ? 0 : bucket / 4
    const base = new THREE.Color(kind === 'pine' ? NEEDLE : LEAF_COOL).lerp(new THREE.Color(LEAF_WARM), kind === 'pine' ? 0 : t)
    const light = new THREE.Color(kind === 'pine' ? NEEDLE : LEAF_LIGHT)
    const vc = attribute<'vec3'>('color', 'vec3')
    const lit = vc.x
    // A card's own lot swings it a little warm or cool round the tint, so a
    // crown is a hundred greens rather than one.
    const hue = vc.z.sub(0.5).mul(0.35)
    const tinted = vec3(base.r, base.g, base.b).mul(vec3(float(1).add(hue), float(1), float(1).sub(hue)))
    const col = tinted.mul(float(1).sub(lit.mul(0.5))).add(vec3(light.r, light.g, light.b).mul(lit.mul(0.6)))
    m = vertexCel(`leaf:${bucket}`, { rim: 0.05, twoSided: true })
    const mm = m as unknown as { colorNode: unknown; positionNode: unknown }
    mm.colorNode = col
    // Sway: each card on its own phase, more the higher it sits.
    const phase = vc.y.mul(6.2831853)
    const sway = sin(time.mul(1.6).add(phase)).mul(0.012).mul(positionLocal.y)
    mm.positionNode = positionLocal.add(vec3(sway, sway.mul(0.3), sway.mul(0.6)))
    leafMaterials.set(bucket, m)
  }
  return m
}

/** `location` does not exist headless — the model blueprint runs with no
 *  browser at all (CLAUDE.md), and a flag nobody can type is simply off. */
const SEARCH = (): string => (typeof location === 'undefined' ? '' : location.search)

/** The URL name for {@link treesDrawn}. */
export const TREES_PARAM = 'trees'

/**
 * `?trees=off` — GROW no tree. A bisect switch: is the scenery what is
 * costing the frame?
 *
 * RENDER ONLY, and that is the point. A tree is a SIM entity placed by
 * `content/world/scatter.ts`, which has no `.view.ts` suffix because it is in
 * the determinism domain — gating the spawn there would move the CONTENT
 * stamp, desync multiplayer, and delete the trunk colliders too, so the A/B
 * would be measuring three changes at once. Returning an empty scene changes
 * exactly one: the tree still stands, still blocks, still stops a bullet. It
 * is simply not drawn, and not folded into a scenery batch.
 *
 * Never written to the profile — see `waterDrawn` in
 * `content/world/water.view.ts` for why a bisect flag must not persist.
 */
export const treesDrawn = (search: string = SEARCH()): boolean =>
  new URLSearchParams(search).get(TREES_PARAM) !== 'off'

let announced = false

export default {
  model: {
    hideParts: 'all',
    make: (params) => {
      if (!treesDrawn()) {
        if (!announced) {
          announced = true
          console.log(`[schizo] trees: NOT DRAWN (?${TREES_PARAM}=off) — render only; they still collide`)
        }
        return { scene: new THREE.Group() }
      }
      const kind = treeKind(params)
      const size = treeSize(params)
      const seed = typeof params.seed === 'number' ? params.seed : 1
      const tint = typeof params.tint === 'number' ? params.tint : 0.5
      const a = archetype(kind, seed)
      const scene = new THREE.Group()
      const s = TREE_UNIT[kind].height * size
      // Down into the trunk collider's frame — see the header.
      const foot = -treeRootY(kind, size)
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material): void => {
        const mesh = new THREE.Mesh(geo, mat)
        mesh.layers.enable(REFLECT_LAYER)
        mesh.castShadow = true
        mesh.receiveShadow = true
        mesh.scale.setScalar(s)
        mesh.position.y = foot
        scene.add(mesh)
      }
      add(a.bark, vertexCel('bark', { rim: 0.04 }))
      if (a.leaves) add(a.leaves, leafMaterial(kind, tint))
      return { scene }
    },
  },
} satisfies ViewDef

/** The growth parameters, for a test. The SHAPE of a tree is
 *  `TREE_UNIT`'s, in `entity.ts`. */
export const TREE_GROWTH = SHAPES
