import * as THREE from 'three'
import {
  attribute,
  color,
  instanceIndex,
  int,
  float,
  mix,
  smoothstep,
  transformNormalToView,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
} from 'three/tsl'
import type { ComputeNode, Node } from 'three/webgpu'
import type { View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { driveCells, hash2, makeRing, windowFor, type Cull, type Ring as LatticeRing, type RingArgs, type RingShape } from './lattice.view'
import { dryField, landSample, makeHeightSampler, pavedWeight, wetAt, type TerrainView } from './terrain.view'
import { pressAt, type PressField } from './press.view'
import { bodyIdOf, type SimWorld } from '@schizo/engine'
import { GRASS_TIERS, type Quality } from './quality.view'
import { asFloat, asVec3, asVec4 } from './tsl.view'

/**
 * THE INSECTS (ADR 0101) — what moves in the grass.
 *
 * ── An insect is a flight path, not a model ──
 *
 * A butterfly two metres away is forty pixels; at six it is ten; past fifteen
 * it is one, and one pixel has no wings. What survives every one of those
 * distances is the TRACE — the shape the thing draws in the air over a second
 * — so the whole budget goes there and the body is four vertices facing the
 * camera. A billboard with the right trace reads as a dragonfly; a beautiful
 * model with the wrong one reads as a sprite sliding across the screen.
 *
 * The literature on flying-insect animation lands in the same place: curl
 * noise and motion noise rather than flocking. Boids is for animals with
 * COHESION and most insects have none — they share a place, not a heading.
 * So every trace below is an open-loop function of time and a per-bug lot,
 * which also means no state, no buffers, and no ordering between frames.
 *
 * ── Six traces ──
 *
 *   FLUTTER     a wandering line with a hard vertical beat — butterfly, moth,
 *               firefly
 *   HOVER-DART  long stationary holds, then a straight dash. The HOLD is what
 *               reads; a hoverfly that never stops is a fly
 *   COLUMN      tiny orbits stacked into a drifting pillar — midges, gnats
 *   PATROL      a beat back and forth along one heading — a dragonfly over
 *               water
 *   ORBIT       tight circles that precess and never settle — flies
 *   RISE        up fast, down slow, over and over — mayflies at dusk
 *
 * ── They ride the plants' own lattice ──
 *
 * `lattice.view.ts` places them: the same camera-relative fold, the same cone
 * cull, the same atomic compaction into an indirect draw. So an insect ring
 * costs what a plant ring costs, is gated on the same land map, and turns off
 * with the same quality row.
 *
 * ── And they flee ──
 *
 * The press field is already a map of where every body is, stamped each frame
 * and read by the grass in one tap to lie flat. The same tap tells an insect
 * to GO: press says how alarmed, the gradient says which way. A butterfly
 * that ignores you is scenery; one that lifts off as you arrive is a world,
 * and the difference costs a texture read.
 */

const TAU = 6.283185307179586

/** What a trace is handed. */
export interface BugCtx {
  /** The billboard's own corner, −1…1. */
  ax: Node<'float'>
  ay: Node<'float'>
  /** Seconds, already offset by this bug's own phase so no two are in step. */
  t: Node<'float'>
  /** Four lots off the cell it owns. */
  r1: Node<'float'>
  r2: Node<'float'>
  r3: Node<'float'>
  r4: Node<'float'>
  /** How alarmed it is, 0…1, and the unit direction away from whatever did
   *  it. Both straight off the press field. */
  flee: Node<'float'>
  away: Node<'vec3'>
}

export interface Bug {
  /** Metres above the ground its cell sits on. */
  height: [number, number]
  /** Half-WIDTH of the body, in metres. */
  size: [number, number]
  /** Its height as a fraction of that width. A butterfly is wider than tall;
   *  a dragonfly is a long thin lozenge; a midge is a dot. */
  aspect: number
  /** Where it is, relative to its anchor. */
  fly: (c: BugCtx) => Node<'vec3'>
  /** Body colour. A number is a constant; a function may use the lots. */
  colour: number | ((c: BugCtx) => Node<'vec3'>)
  /**
   * Emissive strength. The whole of a firefly is this — the body is a dot and
   * the PULSE is the animal, so it is a function of the bug's own phase
   * rather than a constant.
   */
  glow: number
  /** How much the billboard's WIDTH oscillates, and how fast in Hz.
   *
   *  This is the cheapest thing on the page and it does the most: a quad
   *  whose width breathes while its height holds reads as wings opening and
   *  closing. One sine, out of phase per instance. */
  flap: number
  flapHz: number
}

// ── the traces ───────────────────────────────────────────────────────

/** A per-bug phase in turns, so nothing is in step with anything. */
const phase = (c: BugCtx) => c.r2.mul(TAU)

/** FLUTTER — a wandering line with a hard vertical beat. Two sines per axis
 *  at incommensurate rates, so the path never repeats visibly; the vertical
 *  one is faster and deeper than the horizontals, which is the whole
 *  difference between a butterfly and a bee. */
const flutter = (c: BugCtx, o: { wander: number; beat: number; hz: number }) => {
  const p = phase(c)
  const t = c.t.mul(o.hz)
  return vec3(
    t.mul(0.9).add(p).sin().mul(o.wander).add(t.mul(2.3).add(p.mul(3)).sin().mul(o.wander * 0.42)),
    t.mul(3.1).add(p).sin().mul(o.beat),
    t.mul(0.77).add(p.mul(2)).cos().mul(o.wander).add(t.mul(1.9).add(p).sin().mul(o.wander * 0.36)),
  )
}

/** HOVER-DART — hold, then move. `hold` is the fraction of each leg spent
 *  perfectly still, and it is the part that reads: a hoverfly is identified
 *  by the stillness, not by the dart. */
const hoverDart = (c: BugCtx, o: { reach: number; period: number; hold: number }) => {
  const u = c.t.div(o.period).add(c.r2)
  const seg = u.floor()
  const ph = u.fract()
  const at = (n: Node<'float'>) =>
    vec3(
      hash2(vec2(n, c.r1.mul(37.1))).sub(0.5).mul(o.reach),
      hash2(vec2(n, c.r1.mul(11.7).add(5.3))).sub(0.5).mul(o.reach * 0.5),
      hash2(vec2(n, c.r1.mul(23.9).add(9.1))).sub(0.5).mul(o.reach),
    )
  return asVec3(mix(at(seg), at(seg.add(1)), smoothstep(o.hold, 1, ph)))
}

/** COLUMN — tiny orbits stacked into a pillar that barely drifts. A midge
 *  swarm holds its place over a warm spot for hours; the individual is busy
 *  and the swarm is still, and that contrast is the effect. */
const column = (c: BugCtx, o: { radius: number; rise: number; hz: number }) => {
  const p = phase(c)
  const t = c.t.mul(o.hz)
  const r = float(o.radius).mul(c.r3.mul(0.7).add(0.4))
  return vec3(
    t.add(p).cos().mul(r),
    t.mul(0.61).add(p.mul(2)).sin().mul(o.rise),
    t.mul(1.13).add(p).sin().mul(r),
  )
}

/** PATROL — a beat back and forth along one heading, with a lift at each end
 *  where it turns. A dragonfly holds a line and a height; the line is what
 *  says "there is water here" even where there is none. */
const patrol = (c: BugCtx, o: { len: number; period: number; sway: number }) => {
  const a = c.r1.mul(TAU)
  const dir = vec3(a.cos(), 0, a.sin())
  const u = c.t.div(o.period).add(c.r2).fract()
  // A triangle wave, eased at the turns so it does not snap.
  const tri = asFloat(smoothstep(0, 1, u.mul(2).sub(1).abs())).sub(0.5)
  return asVec3(
    dir
      .mul(tri.mul(o.len))
      .add(vec3(0, u.mul(TAU * 2).sin().mul(o.sway).add(tri.abs().mul(o.sway * 2)), 0)),
  )
}

/** ORBIT — tight circles that precess and never settle. Flies on something
 *  dead: the radius breathes so the cloud never looks like a ring. */
const orbit = (c: BugCtx, o: { radius: number; hz: number; rise: number }) => {
  const p = phase(c)
  const t = c.t.mul(o.hz)
  const a = t.add(p).add(t.mul(0.055))
  const r = float(o.radius).mul(t.mul(0.37).add(p).sin().mul(0.3).add(0.75).add(c.r3.mul(0.3)))
  return vec3(a.cos().mul(r), t.mul(1.7).add(p).sin().mul(o.rise), a.sin().mul(r).mul(0.7))
}

/** RISE — up fast, drift down slow, over and over. Mayflies over water at
 *  dusk, and the one trace on the list that is unmistakable from any angle. */
const rise = (c: BugCtx, o: { lift: number; period: number; drift: number }) => {
  const u = c.t.div(o.period).add(c.r2).fract()
  const y = asFloat(smoothstep(0, 0.22, u)).mul(float(1).sub(smoothstep(0.28, 1, u)))
  const p = phase(c)
  return vec3(c.t.mul(0.5).add(p).sin().mul(o.drift), y.mul(o.lift), c.t.mul(0.43).add(p).cos().mul(o.drift))
}

// ── the species ──────────────────────────────────────────────────────

const AMBER = 0xd8a24a
const DARK = 0x2a241c
const SLATE = 0x6f7f8c
const FIRE = 0xd8e878
const CHALK = 0xf2eede

/** Petal-bright, so a butterfly reads against a green field. Picked by the
 *  bug's own lot rather than by a drift: butterflies do not come in patches
 *  the way flowers do — one of the few places variety belongs per-animal. */
const WINGS = [0xf0e4c4, 0xe8973c, 0xd8d0e4, 0xc86a52] as const

const pick4 = (lot: Node<'float'>, a: number, b: number, c: number, d: number) =>
  asVec3(
    mix(
      mix(asVec3(color(a)), asVec3(color(b)), smoothstep(0.24, 0.26, lot)),
      mix(asVec3(color(c)), asVec3(color(d)), smoothstep(0.74, 0.76, lot)),
      smoothstep(0.49, 0.51, lot),
    ),
  )

export const BUGS: Record<string, Bug> = {
  /** MIDGES — a column over a warm spot at dusk. The most evocative summer
   *  cue there is, and the cheapest: tiny, dark, and identified entirely by
   *  the fact that the swarm does not go anywhere. */
  midge: {
    aspect: 1.0,
    height: [0.8, 2.2], size: [0.008, 0.011], glow: 0, flap: 0, flapHz: 0,
    fly: (c) => column(c, { radius: 0.22, rise: 0.3, hz: 2.6 }),
    colour: DARK,
  },
  /** GNATS — the same animal in a wood, in the gaps between trunks, where
   *  being backlit is most of the point. */
  gnat: {
    aspect: 1.0,
    height: [1.0, 2.6], size: [0.007, 0.01], glow: 0, flap: 0, flapHz: 0,
    fly: (c) => column(c, { radius: 0.3, rise: 0.42, hz: 2.1 }),
    colour: 0x40382c,
  },
  /** BLOWFLIES over worn ground. The ruderal flora already says this ground
   *  is neglected; flies say it twice, and they say it while moving. */
  blowfly: {
    aspect: 0.7,
    height: [0.25, 0.9], size: [0.011, 0.015], glow: 0, flap: 0.5, flapHz: 22,
    fly: (c) => orbit(c, { radius: 0.5, hz: 3.1, rise: 0.16 }),
    colour: 0x2c3230,
  },
  /** FIREFLIES. The body is a dot and the PULSE is the animal — a slow
   *  breath, out of phase per insect, which is why the glow below is a
   *  function of its own time rather than a constant. */
  firefly: {
    aspect: 0.9,
    height: [0.35, 1.5], size: [0.022, 0.03], glow: 5.5, flap: 0, flapHz: 0,
    fly: (c) => flutter(c, { wander: 0.5, beat: 0.16, hz: 0.5 }),
    colour: FIRE,
  },
  /** BUTTERFLIES over the flower drifts. The hero day insect, and the one
   *  most worth the flap. */
  butterfly: {
    aspect: 0.62,
    height: [0.3, 1.1], size: [0.03, 0.04], glow: 0, flap: 0.55, flapHz: 7,
    fly: (c) => flutter(c, { wander: 0.9, beat: 0.28, hz: 1.15 }),
    colour: (c) => pick4(c.r4, WINGS[0], WINGS[1], WINGS[2], WINGS[3]),
  },
  /** DRAGONFLIES over the wet lowland. A held line at a held height, which
   *  reads as water even where there is none. */
  dragonfly: {
    aspect: 0.26,
    height: [0.7, 1.6], size: [0.032, 0.046], glow: 0, flap: 0.22, flapHz: 26,
    fly: (c) => patrol(c, { len: 5.5, period: 4.2, sway: 0.12 }),
    colour: (c) => asVec3(mix(asVec3(color(SLATE)), asVec3(color(0x3f9aa8)), c.r4)),
  },
  /** HOVERFLIES. The purest version of the thesis: dead still, then gone.
   *  Nothing else on the list is so cheap for so much life. */
  hoverfly: {
    aspect: 0.6,
    height: [0.4, 1.3], size: [0.012, 0.017], glow: 0, flap: 0.4, flapHz: 30,
    fly: (c) => hoverDart(c, { reach: 1.4, period: 2.6, hold: 0.72 }),
    colour: AMBER,
  },
  /** MAYFLIES over the wet at dusk — up fast, down slow, forever. */
  mayfly: {
    aspect: 0.4,
    height: [0.5, 1.4], size: [0.013, 0.019], glow: 0, flap: 0.25, flapHz: 12,
    fly: (c) => rise(c, { lift: 1.5, period: 3.4, drift: 0.3 }),
    colour: CHALK,
  },
}

/** What decides whether a species is out: where, and when. */
export interface BugGate {
  forest: Node<'float'>
  moist: Node<'float'>
  bare: Node<'float'>
  bloom: Node<'float'>
  dry: Node<'float'>
  paved: Node<'float'>
  /** 0 broad daylight … 1 full dark — the mood's own starfield weight, which
   *  is the only signal in the table that actually tracks the hour (`day`
   *  saturates by mid-morning and stays there). */
  night: Node<'float'>
  /** 1 at the water's edge, fading over the ground's wet band above it — the
   *  pools themselves, where the land map's `moist` only says lowland. */
  wet: Node<'float'>
}

/** A ring: one species, one place, one time of day. */
export interface BugRing extends RingShape {
  bug: keyof typeof BUGS
  where: (g: BugGate) => Node<'float'>
  /** Share at quality 1. Insects are SPARSE — this is the number that stops a
   *  meadow reading as an infestation. */
  density: number
  /** The plants' rule (`Ring.minGrass`) applied to the bestiary. The insects
   *  rode the Grass row as a boolean — all eight or nothing — which is the
   *  wrong shape for a phone that wants some life and cannot pay for all of
   *  it. What survives lowest is chosen by the CLOCK: one species for day and
   *  one for night, or half of every cycle is dead. */
  minGrass: number
}

/** Broad daylight, full dark, and the crossover. `4n(1−n)` peaks exactly
 *  where the starfield is half up, which is dawn and dusk and nowhere else. */
const DAY = (g: BugGate) => float(1).sub(g.night)
const NIGHT = (g: BugGate) => g.night
const DUSK = (g: BugGate) => g.night.mul(float(1).sub(g.night)).mul(4)

const OPEN = (g: BugGate) => float(1).sub(g.paved).mul(float(1).sub(smoothstep(0.3, 0.7, g.bare)))

export const BUG_RINGS: readonly BugRing[] = [
  // Dusk over the meadow and the wet — the columns. A crossover phenomenon,
  // so it is empty for most of the day: the first ring back above a phone
  // rather than one a phone carries.
  { bug: 'midge', where: (g) => DUSK(g).mul(OPEN(g)).mul(float(1).sub(g.forest)), density: 0.5, minGrass: 0.4,
    w: 72, spacing: 0.85, in0: 0, in1: 0, out0: 15, out1: 24, cap: [64, 48] },
  // …and in the wood, by day, where being backlit is the point. The wood is a
  // place a phone may never stand in; the meadow is one it certainly will.
  { bug: 'gnat', where: (g) => DAY(g).mul(smoothstep(0.35, 0.7, g.forest)), density: 0.55, minGrass: 0.45,
    w: 72, spacing: 0.85, in0: 0, in1: 0, out0: 15, out1: 24, cap: [64, 48] },
  // Worn ground and the tracks — the narrowest habitat on the list, and the
  // one whose absence is hardest to notice.
  { bug: 'blowfly', where: (g) => DAY(g).mul(smoothstep(0.28, 0.62, g.bare)).mul(float(1).sub(g.paved.mul(0.7))), density: 0.32, minGrass: 0.55,
    w: 64, spacing: 0.9, in0: 0, in1: 0, out0: 13, out1: 20, cap: [48, 48] },
  // THE NIGHT'S, and the only insect here that is a light source — at the
  // bottom of the ladder because it owns half the clock on its own. Without
  // it a phone's world after dark has nothing moving in it at all.
  { bug: 'firefly', where: (g) => NIGHT(g).mul(OPEN(g)).mul(g.moist.mul(0.6).add(0.4)), density: 0.30, minGrass: 0,
    w: 76, spacing: 1.0, in0: 0, in1: 0, out0: 18, out1: 27, cap: [64, 48] },
  // THE DAY'S, over the flowers — the hero insect, and the one that owns the
  // other half of the clock. It is also the species that reads at the greatest
  // distance, which is what makes it the one to keep.
  { bug: 'butterfly', where: (g) => DAY(g).mul(OPEN(g)).mul(smoothstep(0.1, 0.5, g.bloom).mul(0.75).add(0.25)).mul(float(1).sub(g.dry.mul(0.6))), density: 0.24, minGrass: 0,
    w: 72, spacing: 1.1, in0: 0, in1: 0, out0: 17, out1: 26, cap: [48, 48] },
  // Over the wet lowland AND over the water itself — the pools are where a
  // dragonfly patrols, and the land map alone did not know where they were.
  { bug: 'dragonfly', where: (g) => DAY(g).mul(smoothstep(0.4, 0.7, g.moist).max(g.wet)), density: 0.12, minGrass: 0.5,
    w: 64, spacing: 1.5, in0: 0, in1: 0, out0: 20, out1: 30, cap: [48, 48] },
  // The cheapest life per pixel on the list — dead still, then gone — so it
  // is the third one in, and the one that fills the daylight the butterfly's
  // bloom gate leaves empty.
  { bug: 'hoverfly', where: (g) => DAY(g).mul(OPEN(g)).mul(float(1).sub(g.forest.mul(0.6))), density: 0.2, minGrass: 0.2,
    w: 64, spacing: 1.2, in0: 0, in1: 0, out0: 15, out1: 24, cap: [48, 48] },
  { bug: 'mayfly', where: (g) => DUSK(g).mul(smoothstep(0.45, 0.75, g.moist).max(g.wet)), density: 0.3, minGrass: 0.55,
    w: 64, spacing: 1.1, in0: 0, in1: 0, out0: 16, out1: 24, cap: [48, 48] },
]

/** How far a startled insect goes, how high it lifts, and how much harder it
 *  flies while it is going. The lift is what sells it — everything that flees
 *  a footstep goes UP first. */
const FLEE_OUT = 1.9
const FLEE_UP = 1.1
const FLEE_HURRY = 2.2
/** Where an insect stops being drawn as you close on it, and where it is at
 *  full size again (m). */
export const NEAR_GONE = 0.9
export const NEAR_FULL = 2.4

export interface Bugs {
  update(dt: number): void
  setTier(q: Quality, row: number): void
}

/**
 * One body: a DIAMOND, not a quad, and the `aFade` the cel material reads.
 *
 * The same finding the flowers' florets produced, for the same reason. A
 * rectangle at twenty pixels is a rectangle, and a wingbeat that pinches its
 * width turns it into a vertical slab for most of the cycle — which is what
 * the first cut of the butterfly looked like. Four vertices in a rhombus cost
 * exactly the same and read as a body with wings.
 */
function bodyQuad(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, -1, 0, 0, 1, 0, 0, 0, 1, 0]), 3))
  g.setAttribute('aFade', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 1]), 1))
  g.setIndex([0, 1, 2, 1, 3, 2])
  return g
}

export function makeBugs(view: View, terrain: TerrainView, press: PressField, cull: Cull): Bugs {
  const look = terrain.look
  const groundAt = makeHeightSampler(terrain)
  const uTime = uniform(0)
  const uDensity = uniform(0)
  /** The camera's own axes, so a billboard faces it. On the CPU rather than
   *  out of `cameraViewMatrix` in the shader: it is two vector copies a frame
   *  against a matrix index in every vertex, and it needs no TSL matrix
   *  indexing at all. */
  const uRight = uniform(new THREE.Vector3(1, 0, 0))
  const uUp = uniform(new THREE.Vector3(0, 1, 0))

  /** A species that exists: its lattice machinery and its one mesh. */
  interface Built {
    lat: LatticeRing
    mesh: THREE.Mesh
  }
  /** Built lazily and never torn down, exactly as the plants' rings are — see
   *  `built` in `grass.view.ts` for why the set only ever grows. */
  const built: Array<Built | undefined> = new Array<Built | undefined>(BUG_RINGS.length)

  /** Everything a bug is, from the local cell it owns. Called twice — once by
   *  the compute to decide it exists, once by the shader to fly it — so the
   *  two can never disagree about where it started. */
  const bugAt = (ring: BugRing, a: RingArgs) => {
    // `halfW` rather than `ring.w / 2` — the window follows the Grass row's
    // reach now, and the compute and the draw read the same uniform.
    const ix = a.camCell.x.add(a.lx).sub(a.halfW)
    const iz = a.camCell.y.add(a.lz).sub(a.halfW)
    const cell = vec2(ix, iz)
    const r1 = asFloat(hash2(cell))
    const r2 = asFloat(hash2(cell.add(vec2(7.3, 1.1))))
    const r3 = asFloat(hash2(cell.add(vec2(3.9, 9.7))))
    const r4 = asFloat(hash2(cell.add(vec2(17.2, 5.5))))
    const xz = vec2(ix.add(r1).mul(ring.spacing), iz.add(r2).mul(ring.spacing))
    const ground = groundAt(xz)
    const land = landSample(terrain.land, xz)
    const gate: BugGate = {
      forest: asFloat(land.r),
      moist: asFloat(land.g),
      bare: asFloat(land.b),
      bloom: asFloat(land.a),
      dry: asFloat(dryField(xz)),
      paved: asFloat(pavedWeight(terrain.paved, xz)),
      night: asFloat(look.night),
      wet: wetAt(terrain.water, xz, asFloat(ground.h)),
    }
    const d = xz.sub(cull.cam.xz).length()
    const fade = smoothstep(ring.in0, ring.in1 + 1e-3, d).mul(
      float(1).sub(smoothstep(float(ring.out0).mul(a.reach), float(ring.out1).mul(a.reach), d)),
    )
    const want = uDensity.mul(ring.density).mul(fade).mul(asFloat(ring.where(gate)))
    return { r1, r2, r3, r4, xz, ground, alive: r3.lessThan(want) }
  }

  const buildRing = (which: number): Built => {
    const ring = BUG_RINGS[which]!
    const spec = BUGS[ring.bug]!
    const geo = bodyQuad()
    const lat = makeRing(ring, geo, cull, (a) => bugAt(ring, a).alive, view.webgl)
    const b = bugAt(ring, lat)

    const ax = attribute<'vec3'>('position', 'vec3').x
    const ay = attribute<'vec3'>('position', 'vec3').y

    // WHERE IT FLEES FROM. One tap: `.r` is how pressed the ground is here
    // and `.gb` is the field's gradient, so the way AWAY is its negation.
    const pr = pressAt(press, b.xz)
    const flee = asFloat(pr.r)
    const g = vec3(pr.g, 0, pr.b).negate()
    const away = asVec3(g.div(g.length().max(1e-4)))

    // Its own clock, offset so no two insects of a species are in step, and
    // hurried while it is alarmed.
    const t = uTime.mul(float(1).add(flee.mul(FLEE_HURRY))).add(b.r1.mul(97.3))
    const c: BugCtx = { ax: asFloat(ax), ay: asFloat(ay), t: asFloat(t), r1: b.r1, r2: b.r2, r3: b.r3, r4: b.r4, flee, away }

    const [hMin, hMax] = spec.height
    const anchor = vec3(b.xz.x, b.ground.h.add(mix(float(hMin), float(hMax), b.r4)), b.xz.y)
    const centre = anchor
      .add(spec.fly(c))
      .add(away.mul(flee.mul(FLEE_OUT)))
      .add(vec3(0, flee.mul(FLEE_UP), 0))

    // NEAR FADE. Everything on this lattice is inside the cone and some of it
    // is a hand's breadth from the lens, where a 1.5 cm insect is thirty
    // pixels of flat colour. It shrinks to nothing instead — which is also
    // what Breath of the Wild's ambient insects do, and for the same reason:
    // the illusion is a thing glimpsed, and it does not survive inspection.
    const near = asFloat(smoothstep(NEAR_GONE, NEAR_FULL, centre.sub(cull.cam).length()))

    // The billboard. The WIDTH breathes and the height does not — which is
    // the whole of a wingbeat at this size.
    const [sMin, sMax] = spec.size
    const size = asFloat(mix(float(sMin), float(sMax), b.r3))
    const beat = spec.flap > 0
      ? float(1).sub(float(spec.flap).mul(t.mul(spec.flapHz * TAU).sin().mul(0.5).add(0.5)))
      : float(1)
    const p = centre
      .add(uRight.mul(ax.mul(size).mul(beat).mul(near)))
      .add(uUp.mul(ay.mul(size).mul(spec.aspect).mul(near)))

    const body = typeof spec.colour === 'number' ? asVec3(color(spec.colour)) : spec.colour(c)
    const col = asVec3(varying(body))
    const mat = makeCelMaterial({ colorNode: col, rimStrength: 0 })
    const m = mat as unknown as { positionNode: unknown; normalNode: unknown; emissiveNode: unknown }
    // WebGL draws the whole window (lattice.view.ts, `WEBGL_MAX_W`): a cell the
    // scatter would have dropped collapses to a point and rasterises nothing.
    m.positionNode = lat.webgl ? lat.inView.and(b.alive).select(p, vec3(0, 0, 0)) : p
    // A billboard carries no `normal` attribute, and the toon ramp dots one
    // unconditionally — left to itself it read whatever was in that slot and
    // every insect came out flat white. Lit from above, like the field it
    // flies over, so a meadow stays one surface under the cel bands.
    m.normalNode = transformNormalToView(vec3(0, 1, 0))
    if (spec.glow > 0) {
      // The PULSE is the animal. A slow breath on its own phase, gated to the
      // dark so a firefly in daylight is a dot rather than a lamp.
      const pulse = asFloat(t.mul(1.6).sin().mul(0.5).add(0.5)).pow(2.4)
      m.emissiveNode = col.mul(pulse.mul(spec.glow).mul(look.night))
    }
    mat.side = THREE.DoubleSide

    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    // The same reason the grass does not: the cone cull throws away what no
    // second pass needs, and a shadow pass would be a second pass.
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.visible = false
    view.scene.add(mesh)
    return { lat, mesh }
  }

  /** The species out at this tier, and the three dispatch lists over them —
   *  built on a tier change, never per frame (three arrays a frame was three
   *  allocations for a list that changes on a menu click). */
  let active: LatticeRing[] = []
  let arms: ComputeNode[] = []
  let scatters: ComputeNode[] = []
  let caps: ComputeNode[] = []

  let density = 0
  return {
    update(dt): void {
      if (active.length === 0) return
      uTime.value += dt
      const m = view.camera.matrixWorld.elements
      uRight.value.set(m[0]!, m[1]!, m[2]!)
      uUp.value.set(m[4]!, m[5]!, m[6]!)
      driveCells(active, cull.cam.value)
      // WebGL has nothing to dispatch: each instance finds its own cell.
      if (view.webgl) return
      view.renderer.compute(arms)
      view.renderer.compute(scatters)
      view.renderer.compute(caps)
    },
    setTier(q, row): void {
      // Insects ride the Grass row, because they are the same statement about
      // how much small detail this machine is drawing — and a meadow with no
      // grass in it should not still have butterflies over it.
      //
      // The SHARE stays a boolean — an insect is either out or it is not, and
      // half a butterfly is nothing. What the effective density buys is the
      // number of SPECIES (`BugRing.minGrass`), which is the ladder this row
      // never had.
      const g = GRASS_TIERS[Math.min(GRASS_TIERS.length - 1, Math.max(0, row))]!
      const field = q.grass * g.density
      density = field > 0 ? 1 : 0
      uDensity.value = density
      active = []
      for (let t = 0; t < BUG_RINGS.length; t++) {
        const wanted = density > 0 && BUG_RINGS[t]!.minGrass <= field
        let b = built[t]
        if (wanted && b === undefined) {
          b = buildRing(t)
          built[t] = b
        }
        if (b === undefined) continue
        b.mesh.visible = wanted
        if (!wanted) continue
        b.lat.setWindow(windowFor(BUG_RINGS[t]!.w, g.reach))
        active.push(b.lat)
      }
      arms = active.map((r) => r.arm)
      scatters = active.map((r) => r.scatter)
      caps = active.map((r) => r.cap)
    },
  }
}

// ── flies on the dead ────────────────────────────────────────────────

/**
 * CARRION FLIES (ADR 0101) — the one insect here that is about this game
 * rather than about a nice meadow.
 *
 * Everything above is anchored to the GROUND, which is what lets the lattice
 * place it. A fly on a body is anchored to something that walks, so it cannot
 * be a ring: it is one instanced draw whose flies are dealt out among
 * whatever bodies are near the camera, exactly the way the press field deals
 * its stamps out.
 *
 * It reads as two things at once, and the second is the reason to build it:
 * a walking corpse should have flies, and a cloud hanging over ground you
 * cannot see into means there is a body in it. Breath of the Wild uses a
 * swarm holding in one place as a marker for something worth finding; this is
 * the same channel, and it costs one draw.
 *
 * Every fly is an ORBIT: tight circles that precess and never settle, the
 * radius breathing so a cloud never resolves into a ring.
 */

/** Bodies that can carry flies at once, and flies each. 12 × 14 is 168
 *  billboards in ONE draw — the count is a draw parameter, so a frame with no
 *  bodies near the camera costs the vertex work of nothing. */
export const CARRION_BODIES = 12
export const CARRION_EACH = 14
/** How far a body can be and still keep its flies (m) — past this it is a few
 *  pixels and the cloud is noise. */
const CARRION_RANGE = 34
/** The cloud: how wide, how tall, how fast it turns, and where it sits on a
 *  body (a fraction of its height — flies work the middle, not the feet). */
const CARRION_R = 0.42
const CARRION_RISE = 0.3
const CARRION_HZ = 2.4
const CARRION_AT = 0.62
/** Frames between membership scans — a full entity walk with a name test,
 *  which used to run every frame. A cloud arriving 100 ms late at 34 m has
 *  never been seen; positions still follow every frame (twelve lookups). Six
 *  FRAMES, not a wall-clock interval: at 30 fps that is still 5 Hz. */
const CARRION_RESCAN = 6
const CARRION_HEIGHT = 1.1

export interface Carrion {
  update(view: View, world: SimWorld, dt: number): void
  setTier(q: Quality, row: number): void
}

export function makeCarrion(view: View): Carrion {
  const uTime = uniform(0)
  const uRight = uniform(new THREE.Vector3(1, 0, 0))
  const uUp = uniform(new THREE.Vector3(0, 1, 0))
  /** x, y, z of each body, and w its height — 0 means "no body here", which
   *  is what an unused slot collapses through. */
  const bodies = uniformArray(Array.from({ length: CARRION_BODIES }, () => new THREE.Vector4()))

  const geo = bodyQuad()
  geo.instanceCount = CARRION_BODIES * CARRION_EACH

  const idx = attribute<'vec3'>('position', 'vec3')
  const inst = asFloat(float(instanceIndex))
  const which = inst.div(CARRION_EACH).floor()
  const nth = inst.sub(which.mul(CARRION_EACH))
  const b = asVec4(bodies.element(int(which)))
  const lot = asFloat(hash2(vec2(nth, which.mul(3.7))))
  const lot2 = asFloat(hash2(vec2(nth.add(11.3), which)))

  const t = uTime.mul(CARRION_HZ).add(lot.mul(TAU))
  const r = float(CARRION_R).mul(t.mul(0.41).sin().mul(0.3).add(0.8).add(lot2.mul(0.35)))
  const a = t.add(t.mul(0.06))
  const centre = vec3(b.x, b.y.add(b.w.mul(CARRION_AT)), b.z)
    .add(vec3(a.cos().mul(r), t.mul(1.7).add(lot.mul(TAU)).sin().mul(CARRION_RISE), a.sin().mul(r).mul(0.75)))

  // An empty slot has height 0 and collapses to a point, which draws nothing.
  const live = asFloat(smoothstep(0, 0.05, b.w))
  const size = float(0.012).mul(lot2.mul(0.5).add(0.75)).mul(live)
  const p = centre.add(uRight.mul(idx.x.mul(size))).add(uUp.mul(idx.y.mul(size).mul(0.7)))

  const mat = makeCelMaterial({ colorNode: asVec3(color(0x24282a)), rimStrength: 0 })
  const m = mat as unknown as { positionNode: unknown; normalNode: unknown }
  m.positionNode = p
  m.normalNode = transformNormalToView(vec3(0, 1, 0))
  mat.side = THREE.DoubleSide

  const mesh = new THREE.Mesh(geo, mat)
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.visible = false
  view.scene.add(mesh)

  const arr = bodies.array as THREE.Vector4[]
  /** The slots as entity ids and squared distances — two fixed arrays, where
   *  the old scan allocated an object per candidate per frame. */
  const slotId = new Int32Array(CARRION_BODIES).fill(-1)
  const slotD = new Float64Array(CARRION_BODIES)
  let slots = 0
  /**
   * `defName.startsWith('zombie')` per entity per frame, remembered.
   *
   * A WeakMap keyed on the entity itself rather than on its id: a def name
   * cannot change under an entity, and when the entity is collected so is its
   * answer — so there is no map to prune and no id to go stale, which is the
   * failure mode a `Map<number, boolean>` would have grown into over a long
   * session of a horde dying and respawning.
   */
  const carrionKind = new WeakMap<object, boolean>()
  let sinceScan = CARRION_RESCAN
  let on = false

  /** Who carries flies right now: one walk of the entities, on the slow
   *  cadence. Fill the slots, then replace the furthest — the way the press
   *  field keeps its stampers. */
  const rescan = (world: SimWorld, camX: number, camZ: number): void => {
    slots = 0
    let far = 0
    for (const ent of world.entities.values()) {
      let isCarrion = carrionKind.get(ent)
      if (isCarrion === undefined) {
        isCarrion = ent.defName.startsWith('zombie')
        carrionKind.set(ent, isCarrion)
      }
      if (!isCarrion) continue
      const rec = world.bodies.get(bodyIdOf(ent.id, 0))
      if (!rec || rec.ghosted) continue
      const dx = rec.currPos[0] - camX
      const dz = rec.currPos[2] - camZ
      const d = dx * dx + dz * dz
      if (d > CARRION_RANGE * CARRION_RANGE) continue
      if (slots < CARRION_BODIES) {
        slotId[slots] = ent.id
        slotD[slots] = d
        slots++
        if (slots === CARRION_BODIES) {
          for (let k = 1; k < CARRION_BODIES; k++) if (slotD[k]! > slotD[far]!) far = k
        }
        continue
      }
      if (slotD[far]! <= d) continue
      slotId[far] = ent.id
      slotD[far] = d
      // Only the slot that changed can have moved the maximum, so the O(n)
      // walk happens on a replacement rather than on every candidate.
      far = 0
      for (let k = 1; k < CARRION_BODIES; k++) if (slotD[k]! > slotD[far]!) far = k
    }
    for (let k = slots; k < CARRION_BODIES; k++) slotId[k] = -1
  }

  return {
    update(v, world, dt): void {
      if (!on) return
      uTime.value += dt
      const cam = v.camera.position
      const mw = v.camera.matrixWorld.elements
      uRight.value.set(mw[0]!, mw[1]!, mw[2]!)
      uUp.value.set(mw[4]!, mw[5]!, mw[6]!)
      if (++sinceScan >= CARRION_RESCAN) {
        sinceScan = 0
        rescan(world, cam.x, cam.z)
      }
      // …and the positions every frame regardless: twelve map lookups, so a
      // cloud rides a walking corpse rather than stepping after it.
      for (let k = 0; k < CARRION_BODIES; k++) {
        const id = slotId[k]!
        const rec = id < 0 ? undefined : world.bodies.get(bodyIdOf(id, 0))
        if (rec && !rec.ghosted) arr[k]!.set(rec.currPos[0], rec.currPos[1], rec.currPos[2], CARRION_HEIGHT)
        else arr[k]!.set(0, 0, 0, 0)
      }
    },
    setTier(q, row): void {
      on = q.grass > 0 && row > 0
      mesh.visible = on
      uTime.value = 0
      // A tier that turns the flies back on rescans on its first frame rather
      // than flying a cloud over wherever the bodies were when it went off.
      sinceScan = CARRION_RESCAN
    },
  }
}
