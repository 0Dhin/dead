import * as THREE from 'three'
import { color, float, mix, smoothstep, vec3 } from 'three/tsl'
import type { Node } from 'three/webgpu'
import { asFloat, asVec3 } from './tsl.view'

/**
 * THE PLANTS (ADR 0099) — what grows in the bowl, as geometry and as node
 * graphs, hung off the grass field's stem.
 *
 * ── One stem, and four rules for building on it ──
 *
 * Every plant here is a STEM plus parts. The stem is the thing
 * `grass.view.ts` already builds and already knows how to bend, press flat
 * and blow about: a curve from the root with a wind lean, a press sprawl, a
 * forward arc and a tuft splay. What this file adds is the vocabulary for
 * hanging things on it IN THE STEM'S OWN FRAME — which is also the fix for a
 * real fault in the flowers that shipped, whose petals fanned in world axes,
 * so a stem leaning in the wind carried a head still lying flat to the sky.
 *
 * A vertex says which rule places it, in three attributes:
 *
 *   `position` = (across −1…1, along 0…1, TAG)
 *   `aPart`    = (angle in radians, attach — the stem t it hangs from, param)
 *
 * and the four rules are:
 *
 *   STEM   the tapered strip itself; `along` is t
 *   SWEEP  a strip cantilevered out and down from the stem — a fern's pinna,
 *          a cattail's strap, a daisy's petal, a thistle's spine. `param`
 *          scales its length, so one builder makes a whole frond
 *   DISC   a small quad in the head's own plane at a radius — a floret, a
 *          centre, a bud
 *   TUBE   a surface of revolution about the stem — a cattail's sausage, a
 *          thistle's cup
 *
 * Which is what keeps a new species to about twenty lines and one geometry
 * call. The tag test is built in JS, so each plant's compiled shader carries
 * only the rules that plant actually uses.
 *
 * ── The colour discipline, carried over from ADR 0098 ──
 *
 * FOLIAGE COMES FROM THE GROUND. A stem, a leaf, a bract and a calyx are the
 * blade's own ramp off `groundAlbedo`, so a plant sits in the field it grows
 * in and follows every mood without being told. FLOWERS are the one
 * exception and they have to be: a buttercup is yellow on any soil, so petal
 * colour is a constant — but it is a constant chosen by the DRIFT rather
 * than by the flower, so a patch is one species in one colour instead of
 * confetti. LIGHT is always the key's colour, never a constant.
 *
 * The palette is chalky on purpose. A saturated primary reads as plastic
 * under a cel ramp and is the one thing on a plant that cannot follow a
 * mood, so the further these sit from full saturation the less they fight
 * `bloodmoon` and `neon`.
 */

/** Which rule places a vertex. Integers, read out of `position.z`. */
export const TAG = { stem: 0, sweep: 1, disc: 2, tube: 3 } as const

const TAU = 6.283185307179586

/**
 * A plant's mesh, assembled part by part.
 *
 * Positions are the LAYOUT above, not metres — the shader turns them into
 * world space against the stem. So a builder is pure topology and costs
 * nothing at runtime; one of these per species is built at boot and shared
 * by every instance of it.
 */
export class PlantMesh {
  private pos: number[] = []
  private part: number[] = []
  private idx: number[] = []

  private push(across: number, along: number, tag: number, angle: number, attach: number, param: number): void {
    this.pos.push(across, along, tag)
    this.part.push(angle, attach, param)
  }

  /** `seg` quads from `along` 0 to 1, two vertices a row. */
  private rows(seg: number, tag: number, angle: number, attach: number, param: number): void {
    const base = this.pos.length / 3
    for (let r = 0; r <= seg; r++) {
      this.push(-1, r / seg, tag, angle, attach, param)
      this.push(1, r / seg, tag, angle, attach, param)
    }
    for (let r = 0; r < seg; r++) {
      const a = base + r * 2
      this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }

  /** The plant's own stem: one strip along t. */
  stem(seg: number): this {
    this.rows(seg, TAG.stem, 0, 0, 0)
    return this
  }

  /** A leaf or a petal hung at `attach`, `angle` round the stem, `param` of
   *  full length. `seg` rows, so it curls along its length rather than
   *  kinking at a fold. */
  sweep(seg: number, angle: number, attach: number, param = 1): this {
    this.rows(seg, TAG.sweep, angle, attach, param)
    return this
  }

  /**
   * A floret: a DIAMOND in the head's plane, `param` out from the axis.
   *
   * Four vertices in a rhombus rather than a rectangle, and that is the whole
   * point — a flat rectangle standing on a stem reads as a signpost, which is
   * what the first cut of the spike looked like. Tapering a rectangle in the
   * shader cannot fix it either: a quad's four vertices are all at its ends,
   * so a taper that pinches the ends pinches everything and leaves a bar.
   */
  disc(angle: number, attach: number, param = 0): this {
    const base = this.pos.length / 3
    for (const [x, y] of [[0, 0], [-1, 0.5], [1, 0.5], [0, 1]] as const) {
      this.push(x, y, TAG.disc, angle, attach, param)
    }
    this.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    return this
  }

  /** A surface of revolution about the stem: `sides` azimuths (seamed, so
   *  `sides + 1` columns) by `seg` rows upward from `attach`. */
  tube(sides: number, seg: number, attach: number, param = 1): this {
    const base = this.pos.length / 3
    for (let r = 0; r <= seg; r++) {
      for (let s = 0; s <= sides; s++) {
        this.push((s / sides) * 2 - 1, r / seg, TAG.tube, (s / sides) * TAU, attach, param)
      }
    }
    const w = sides + 1
    for (let r = 0; r < seg; r++) {
      for (let s = 0; s < sides; s++) {
        const a = base + r * w + s
        this.idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w)
      }
    }
    return this
  }

  /** `n` parts evenly round the stem. `phase` offsets them so two species
   *  standing together do not line up their petals. */
  ring(n: number, place: (angle: number, k: number) => void, phase = 0): this {
    for (let k = 0; k < n; k++) place(((k + phase) / n) * TAU, k)
    return this
  }

  get vertices(): number {
    return this.pos.length / 3
  }

  build(): THREE.InstancedBufferGeometry {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3))
    geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(this.part), 3))
    // The cel material dissolves through a per-vertex `aFade` and reads it
    // unconditionally; a geometry without one feeds the alpha test zeros and
    // every fragment is discarded (landscape.md's first finding).
    geo.setAttribute('aFade', new THREE.BufferAttribute(new Float32Array(this.vertices).fill(1), 1))
    geo.setIndex(this.idx)
    return geo
  }
}

/** What a plant's shader is handed: its own vertex, its stem, and the field
 *  it grows in. */
export interface PlantCtx {
  /** This vertex. `tag` is `position.z`. */
  across: Node<'float'>
  along: Node<'float'>
  tag: Node<'float'>
  angle: Node<'float'>
  attach: Node<'float'>
  param: Node<'float'>
  /** The stem at t, and the unit direction it heads in there. */
  stemAt: (t: Node<'float'>) => Node<'vec3'>
  stemDir: (t: Node<'float'>) => Node<'vec3'>
  /** The plant's height and half-width, in metres. */
  h: Node<'float'>
  width: Node<'float'>
  /** The plant's horizontal facing, which `frameAt` builds its axes against. */
  fwd: Node<'vec3'>
  /**
   * Two per-plant lots and the DRIFT's.
   *
   * Only two, and not the five the field rolls: `r1` and `r2` are spent on
   * the press bias and the yaw, and `r3` is the ALIVENESS roll — every plant
   * that exists drew an r3 below its own `want`, so it is a heavily biased
   * number that read as "four flowers in five have gone over" the one time it
   * was used for anything else. They are not offered here so they cannot be.
   */
  r4: Node<'float'>
  r5: Node<'float'>
  /** One number every plant in a patch of ground shares — the species drift
   *  (`grass.view.ts`, `DRIFT_LOT_M`). */
  drift: Node<'float'>
  /** The ground's colour under the root, which foliage is made of. */
  ground: Node<'vec3'>
}

export interface Plant {
  /** Built once at boot and shared by every instance of the species. */
  geometry: () => THREE.InstancedBufferGeometry
  /** Height range in metres, before the zone and moisture multipliers. */
  height: [number, number]
  /** Half-width at the base, in metres. */
  width: number
  /**
   * How much of the FIELD's height modulation this species takes, 0…1.
   *
   * The zone noise, the tuft swell, the clump lot and the moisture all
   * multiply into a blade's height, and together they span better than 4×.
   * That is right for grass — it is what makes tall meadows and cropped
   * ground — and wrong for anything with a flower on it: cow parsley is
   * 1.5 m tall in a good year, not 3.5. A species at 0.3 takes a third of
   * the field's opinion, and `grass.view.ts` clamps the rest.
   */
  vigour: number
  /** Where the vertex goes, in world space. */
  shape: (c: PlantCtx) => Node<'vec3'>
  /** What colour it is. */
  colour: (c: PlantCtx) => Node<'vec3'>
  /**
   * How far a part's own normal may sit off the TERRAIN's, 0…1.
   *
   * Zero for grass, and that is load-bearing: a field lit by ONE normal is
   * what makes it read as a surface under the cel bands rather than as ten
   * thousand cards (ADR 0094). But a fern frond or a cattail head is an
   * object rather than a surface, and a little of its own normal is what
   * gives it roundness — Sucker Punch's outward-tilted normals, kept small
   * enough that the field does not turn to noise.
   */
  tilt: number
  /**
   * Does light come THROUGH it?
   *
   * The field's back-scatter is the key transmitted through a thin leaf, so
   * it belongs to foliage — a blade, a frond, a strap — and not to a head
   * made of petals, which is already the brightest thing in the frame and
   * blows into bloom if it is lit from behind as well.
   *
   * This was a threshold on `tilt` and that was an accident waiting to be
   * read as a rule: it happened to deny the FERN a glow, which is the one
   * species on the list most obviously made of thin translucent leaves.
   */
  glow: boolean
  /** RIGID: no wind, no press, no forward curve or splay — a stone. */
  rigid?: boolean
  /** FLOATS (ADR 0121): a species OF the water's surface. Its height is the
   *  depth under it, so its head sits at the level; the wind does not bend
   *  it; the wave field bobs it. The ring that grows it must say so too. */
  floats?: boolean
}

// ── the shaping rules ────────────────────────────────────────────────

/**
 * EVERY DIMENSION BELOW IS METRES, and that is a correction rather than a
 * convention.
 *
 * The first cut wrote petal length and floret size as fractions of the
 * plant's own height, which reads fine until the FIELD gets hold of the
 * height: the zone noise, the tuft swell, the clump lot and the moisture all
 * multiply into it, and an umbel that drew the long straw came out two and a
 * half metres tall carrying a floret the size of a dinner plate. A daisy's
 * head is four centimetres whether the daisy is tall or short.
 *
 * `rel: true` is the exception, for the parts that genuinely do scale with
 * the plant — a leaf, a frond's pinna, a cattail's strap.
 */
interface Rel {
  rel?: boolean
}

const scaleOf = (c: PlantCtx, o: Rel) => (o.rel === true ? c.h : float(1))

/** The stem's frame at t: where it is, which way it points, and two axes
 *  across it. `right` is built against the plant's horizontal forward rather
 *  than against world up, because an upright stem IS world up and that cross
 *  product would collapse. */
const frameAt = (c: PlantCtx, t: Node<'float'>) => {
  const pos = c.stemAt(t)
  const up = c.stemDir(t)
  const r = up.cross(c.fwd)
  const right = asVec3(r.div(r.length().max(1e-4)))
  return { pos, up, right, out: asVec3(right.cross(up)) }
}

/**
 * The frame at `attach`, built ONCE per species.
 *
 * `sweep` and `disc` both hang off the same point, and `byTag` evaluates every
 * rule a plant uses (a select is not a branch), so a daisy was building the
 * same frame twice and a thistle four times — each one a `stemAt`, a
 * `stemDir`, a cross and a normalize. One entry per ring, keyed on the
 * context object the ring built.
 */
const attachFrames = new WeakMap<PlantCtx, ReturnType<typeof frameAt>>()
const partFrame = (c: PlantCtx): ReturnType<typeof frameAt> => {
  let f = attachFrames.get(c)
  if (f === undefined) {
    f = frameAt(c, c.attach)
    attachFrames.set(c, f)
  }
  return f
}

/** The radial direction a part points, in its stem frame. */
const radial = (f: { right: Node<'vec3'>; out: Node<'vec3'> }, angle: Node<'float'>) =>
  asVec3(f.right.mul(angle.cos()).add(f.out.mul(angle.sin())))

/**
 * SWEEP — a leaf or a petal cantilevered from the stem.
 *
 * Out along its own length, up over the shoulder, then down: a leaf is a
 * cantilever, and it is the DROOP that stops a frond reading as a starfish.
 * The width tapers to a point and the edges curl up, which is what gives a
 * flat strip a section under the cel ramp.
 */
const sweep = (
  c: PlantCtx,
  o: Rel & { len: number; wide: number; rise: number; droop: number; curl: number },
) => {
  const f = partFrame(c)
  const dir = radial(f, c.angle)
  const t = c.along
  const tt = t.mul(t)
  const s = scaleOf(c, o)
  const len = s.mul(o.len).mul(c.param)
  const wide = s.mul(o.wide).mul(c.param)
  const spine = f.pos.add(dir.mul(t.mul(len))).add(f.up.mul(t.mul(o.rise).sub(tt.mul(o.droop)).mul(len)))
  const taper = float(1).sub(tt.mul(0.9))
  const edge = asVec3(dir.cross(f.up))
  return asVec3(
    spine.add(edge.mul(c.across.mul(wide).mul(taper))).add(f.up.mul(c.across.mul(c.across).mul(wide).mul(o.curl))),
  )
}

/**
 * DISC — a small quad on a head, `param` of `spread` out from the axis.
 *
 * `tilt` rolls it from lying flat in the head's plane (an umbel's plate) to
 * standing up and facing outward (a foxglove's bell). A head made only of
 * flat plates reads as a stack of coins from the side, which is what the
 * first cut of the spike did.
 */
const disc = (c: PlantCtx, o: Rel & { size: number; spread: number; lift: number; tilt: number }) => {
  const f = partFrame(c)
  const dir = radial(f, c.angle)
  const s = scaleOf(c, o)
  const size = s.mul(o.size)
  // Normalised: `dir` and `up` are orthogonal, so mixing them shortens the
  // axis by up to 30% in the middle and `size` would stop meaning metres.
  const ax = asVec3(mix(dir, f.up, o.tilt).normalize())
  const ay = asVec3(dir.cross(f.up))
  return asVec3(
    f.pos
      .add(f.up.mul(s.mul(o.lift)))
      .add(dir.mul(c.param.mul(s.mul(o.spread))))
      .add(ax.mul(c.across.mul(size)))
      .add(ay.mul(c.along.sub(0.5).mul(size.mul(2.1)))),
  )
}

/** TUBE — a surface of revolution about the stem, `len` metres up from
 *  `attach`. `ends` closes the two caps: 0 is a cylinder, 1 a rugby ball, and
 *  a cattail wants about a third — square shoulders, a rounded nose. */
const tube = (c: PlantCtx, o: { len: number; radius: number; ends: number }) => {
  const t = c.along
  const f = frameAt(c, c.attach.add(t.mul(o.len).div(c.h.max(0.05))))
  const r = float(o.radius).mul(mix(float(1), t.mul(Math.PI).sin().add(0.15), o.ends))
  return asVec3(f.pos.add(f.right.mul(c.angle.cos().mul(r))).add(f.out.mul(c.angle.sin().mul(r))))
}

/**
 * PAD (ADR 0121) — a lily pad: a shallow horizontal dish about the stem's top,
 * with a NOTCH cut to the centre, which is the one feature that tells a lily
 * pad from a coin. Built on `tube`'s (azimuth, along) grid — `along` is the
 * radius fraction — with the azimuth SQUEEZED so a wedge of `notch` turns is
 * missing and the tube's own seam becomes the notch's two edges.
 *
 * `size` varies per plant off `r4`: a bed of identical discs reads as tiling.
 */
const pad = (c: PlantCtx, o: { r: number; notch: number; cup: number; lift: number }) => {
  const f = partFrame(c)
  const t = c.along
  const ang = c.angle.mul(1 - o.notch)
  const rad = float(o.r).mul(c.r4.mul(0.55).add(0.72)).mul(t)
  // Dished: the rim proud, the middle a touch low, which is what catches two
  // bands of the cel ramp across one pad instead of one flat value.
  const dish = rad.mul(float(o.cup).mul(t.mul(t).sub(0.3)))
  return asVec3(
    f.pos
      .add(f.up.mul(dish.add(o.lift)))
      .add(f.right.mul(ang.cos().mul(rad)))
      .add(f.out.mul(ang.sin().mul(rad))),
  )
}

/** How much of its base width a stem keeps at the tip. A blade that tapers to
 *  a POINT reads as a thorn rather than as grass once the density of ADR 0098
 *  puts enough of them in front of a camera to see one. */
const TIP_WIDTH = 0.14

/** The stem itself: the blade's tapered strip. */
const stem = (c: PlantCtx, taperPow = 2) => {
  const f = frameAt(c, c.along)
  const taper = float(1).sub(c.along.pow(taperPow).mul(1 - TIP_WIDTH))
  return asVec3(f.pos.add(f.right.mul(c.across.mul(c.width).mul(taper))))
}

/** Choose by TAG. Built in JS, so a plant's shader carries only its own
 *  rules — and the test is a window rather than an equality, because the tag
 *  arrives as an interpolated float. */
const byTag = (c: PlantCtx, rules: Array<[number, () => Node<'vec3'>]>): Node<'vec3'> => {
  let out = rules[0]![1]()
  for (let i = 1; i < rules.length; i++) {
    out = asVec3(c.tag.sub(rules[i]![0]).abs().lessThan(0.5).select(rules[i]![1](), out))
  }
  return out
}

const isTag = (c: PlantCtx, tag: number) => c.tag.sub(tag).abs().lessThan(0.5)

// ── the palette ──────────────────────────────────────────────────────

const CREAM = 0xf2efe0
const CHALK = 0xe6e4d4
const BUTTER = 0xefd469
const ROSE = 0xd79aa6
const LILAC = 0xac9fd0
/** A thistle's brush is deeper than a meadow lilac — at `LILAC` it read as a
 *  white asterisk from above, which is the angle a player mostly sees it. */
const THISTLE = 0x8b6fae
/** Radial veins across a lily pad — few and wide, so they read as structure
 *  rather than as a texture at the two metres a player ever sees a pad from. */
const LILY_VEINS = 5
const CRIMSON = 0xbe5a6c
const AMBER = 0xd8a23c
const RUST = 0x8f5730
const SEPIA = 0x5d3f27
const BLEACH = 0xc7b98d

/** One of four by a lot, with hard edges — a drift is one colour. */
const pick4 = (lot: Node<'float'>, a: number, b: number, c2: number, d: number) =>
  asVec3(
    mix(
      mix(asVec3(color(a)), asVec3(color(b)), smoothstep(0.24, 0.26, lot)),
      mix(asVec3(color(c2)), asVec3(color(d)), smoothstep(0.74, 0.76, lot)),
      smoothstep(0.49, 0.51, lot),
    ),
  )

/** FOLIAGE — the ground's own colour, deepened and pulled a little toward a
 *  leaf green so a stem reads as a stem rather than as a stripe of ground
 *  standing on end. Everything that is not a petal is made of this. */
const foliage = (c: PlantCtx, deep = 0.86, cool = 0.16) =>
  asVec3(mix(c.ground.mul(deep), vec3(0.31, 0.44, 0.2), cool))

/** A flower `share` of the time gone over: bleached to straw, STEM AND ALL,
 *  because a plant that has finished flowering dries out entire — which is
 *  also the cheapest dead-stalk in the meadow. A drift where nothing has
 *  gone over reads as a garden centre. */
const spent = (c: PlantCtx, share: number, colour: Node<'vec3'>) =>
  asVec3(mix(colour, asVec3(color(BLEACH)), smoothstep(1 - share, 1 - share + 0.03, c.r5)))

/** A flat lump: `sides` azimuths by `seg` rows from the root, radius by
 *  `c.h` and a sine along its height, wider than tall. The pebble. */
const lump = (c: PlantCtx, o: { squash: number; ends: number }) => {
  const t = c.along
  const f = frameAt(c, float(0))
  const r = c.h.mul(o.squash).mul(mix(float(1), t.mul(Math.PI).sin().add(0.05), o.ends))
  return asVec3(f.pos.add(f.up.mul(t.mul(c.h))).add(f.right.mul(c.angle.cos().mul(r))).add(f.out.mul(c.angle.sin().mul(r))))
}

// ── the species ──────────────────────────────────────────────────────

/**
 * THE FOUR MEADOW SILHOUETTES.
 *
 * Four shapes buy more variety than forty colours, because a meadow reads by
 * silhouette at range and by colour only up close. The shipped field had one
 * shape and four colours, which is the wrong way round.
 */
const blade = (segments: number): Plant => ({
  geometry: () => new PlantMesh().stem(segments).build(),
  height: [0.36, 0.8],
  width: 0.042,
  vigour: 1,
  tilt: 0,
  glow: true,
  shape: (c) => stem(c),
  colour: (c) => c.ground,
})

export const PLANTS: Record<string, Plant> = {
  /**
   * LILY (ADR 0121) — pads on the still water, and a bloom on a few of them.
   *
   * A species OF the surface: the field makes its height the water's DEPTH, so
   * the pad sits at the level whatever the bed does under it, and the wave
   * field bobs and tilts it (`grass.view.ts`, `Ring.floats`).
   *
   * NO STEM GEOMETRY, and that is the point rather than a saving: the stalk of
   * a real pad is a thread under the water and nobody sees it, while a drawn
   * one is a 1 cm ribbon standing on the bed — five hundred of them in a pond
   * read as a green mat ON THE BOTTOM, which is exactly how the first cut was
   * reported. The pad is a `pad` dish; the bloom is five petals and a boss,
   * collapsed into the pad's centre on the four pads in five that carry none.
   * 54 vertices.
   */
  lily: {
    geometry: () => {
      const m = new PlantMesh()
      m.tube(9, 2, 1)
      m.ring(5, (a) => m.disc(a, 1, 0.35))
      m.disc(0, 1, 0.8)
      return m.build()
    },
    height: [0.5, 1.5], width: 0.01, vigour: 0, tilt: 0, glow: false, floats: true,
    shape: (c) => {
      const bloom = smoothstep(0.78, 0.82, c.r5)
      return byTag(c, [
        [TAG.tube, () => pad(c, { r: 0.23, notch: 0.17, cup: 0.28, lift: 0.02 })],
        [
          TAG.disc,
          () => {
            // A petal stands up and out; the boss sits flat in the middle.
            // `select`, not a ternary — `lessThan` is a NODE and every node is
            // truthy in JS, so a ternary would silently pick one branch for
            // every vertex.
            const petalV = disc(c, { size: 0.05, spread: 0.035, lift: 0.07, tilt: 0.62 })
            const bossV = disc(c, { size: 0.035, spread: 0, lift: 0.1, tilt: 0 })
            const open = asVec3(c.param.lessThan(0.5).select(petalV, bossV))
            // Collapsed into the pad's centre on the pads that carry no bloom.
            return asVec3(mix(partFrame(c).pos.add(vec3(0, 0.02, 0)), open, bloom))
          },
        ],
      ])
    },
    colour: (c) => {
      // The pad: a deep waxy green varied per plant, one in eight bronzed (a
      // young pad, or an old one), radial VEINS off the azimuth, and a rim
      // that catches the light.
      // DEEP, and deeper than it looks on paper: a pad faces straight up, so
      // it takes the key's full band off the cel ramp and a mid green comes
      // out mint. Read against the turquoise at three metres.
      const green = asVec3(mix(vec3(0.055, 0.17, 0.06), vec3(0.13, 0.31, 0.11), c.r4))
      const base = asVec3(mix(green, vec3(0.24, 0.15, 0.08), smoothstep(0.86, 0.9, c.r5)))
      const vein = asFloat(c.angle.mul(LILY_VEINS).fract().sub(0.5).abs().mul(2))
      const veined = asVec3(base.mul(mix(float(0.66), float(1.1), smoothstep(0.05, 0.34, vein))))
      const padCol = asVec3(veined.mul(mix(float(1), float(1.16), smoothstep(0.78, 1, c.along))))
      const petal = asVec3(mix(asVec3(color(CREAM)), asVec3(color(ROSE)), smoothstep(0.4, 0.6, c.r4)))
      const flowerCol = asVec3(c.param.lessThan(0.5).select(petal, asVec3(color(BUTTER))))
      return asVec3(isTag(c, TAG.disc).select(flowerCol, padCol))
    },
  },

  /**
   * PEBBLE (ADR 0120) — a stone underfoot, on the grass pipeline: thousands,
   * tier-gated, no collider (a stone this size stops nobody). A squashed lump,
   * RIGID, with its own normal so it rounds under the ramp. 28 vertices.
   */
  pebble: {
    geometry: () => new PlantMesh().tube(6, 3, 0, 1).build(),
    height: [0.05, 0.13], width: 0.05, vigour: 0, tilt: 0.9, glow: false, rigid: true,
    shape: (c) => lump(c, { squash: 1.25, ends: 0.9 }),
    colour: (c) => asVec3(mix(vec3(0.47, 0.49, 0.52), c.ground.mul(0.55), 0.3).mul(c.r4.mul(0.4).add(0.8))),
  },

  /** Grass, at the three ring LODs — the SAME plant at seven, three and one
   *  segment. Every other species here is this plus parts, and the sward's
   *  own colour ramp lives in `grass.view.ts` because it is the field's
   *  statement about the ground rather than the species'. */
  blade: blade(7),
  bladeMid: blade(3),
  bladeFar: blade(1),

  /** DISC — ox-eye daisy, buttercup, chamomile. Six petals round a boss: a
   *  15 cm head, which is a big daisy and a readable one at five metres.
   *  46 vertices. */
  disc: {
    geometry: () => {
      const m = new PlantMesh().stem(2)
      m.ring(6, (a) => m.sweep(2, a, 1))
      m.disc(0, 1)
      return m.build()
    },
    height: [0.26, 0.46], width: 0.011, vigour: 0.3, tilt: 0.45, glow: false,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1)],
        // Petals lift a little then fall away, and curl hard so a flat strip
        // catches two bands of the cel ramp instead of one.
        [TAG.sweep, () => sweep(c, { len: 0.095, wide: 0.03, rise: 0.16, droop: 0.38, curl: 0.55 })],
        [TAG.disc, () => disc(c, { size: 0.03, spread: 0, lift: 0.008, tilt: 0 })],
      ]),
    colour: (c) => spent(c, 0.18, asVec3(isTag(c, TAG.disc).select(asVec3(color(AMBER)), pick4(c.drift, CREAM, BUTTER, CHALK, ROSE)))),
  },

  /** UMBEL — yarrow, cow parsley, hogweed. A flat lace plate held above the
   *  grass: the most legible new shape at range, and the one that says
   *  meadow rather than lawn-with-dots. 48 vertices. */
  umbel: {
    geometry: () => {
      const m = new PlantMesh().stem(3)
      m.ring(7, (a, k) => m.disc(a, 1, 0.45 + (k % 3) * 0.28))
      m.sweep(2, 0.6, 0.34, 0.7)
      m.sweep(2, 3.7, 0.5, 0.55)
      return m.build()
    },
    height: [0.7, 1.4], width: 0.012, vigour: 0.35, tilt: 0.3, glow: true,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1)],
        [TAG.sweep, () => sweep(c, { rel: true, len: 0.26, wide: 0.045, rise: 0.06, droop: 0.5, curl: 0.3 })],
        // A shallow dome rather than a flat plate — the florets out at the rim
        // sit lower, which is what a real umbel does and what stops it reading
        // as a coin balanced on a wire.
        [TAG.disc, () => disc(c, { size: 0.032, spread: 0.09, lift: 0.006, tilt: 0.12 })],
      ]),
    colour: (c) => spent(c, 0.22, asVec3(isTag(c, TAG.disc).select(pick4(c.drift, CREAM, CHALK, ROSE, CREAM), foliage(c)))),
  },

  /** SPIKE — rosebay willowherb, foxglove, mullein. The only vertical accent
   *  in the meadow: everything else here is a horizontal, and a few tall
   *  spikes break that the way a fence post does. 54 vertices. */
  spike: {
    geometry: () => {
      const m = new PlantMesh().stem(4)
      // Florets up the top two thirds, alternating round the stem, smaller
      // toward the tip — a raceme opens from the bottom and is still in bud
      // at the top.
      for (let k = 0; k < 8; k++) m.disc(k * 2.4, 0.36 + (k / 7) * 0.62, 1 - (k / 7) * 0.55)
      m.sweep(2, 1.1, 0.22, 0.8)
      m.sweep(2, 4.2, 0.34, 0.65)
      return m.build()
    },
    height: [0.7, 1.35], width: 0.013, vigour: 0.35, tilt: 0.4, glow: true,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1)],
        [TAG.sweep, () => sweep(c, { rel: true, len: 0.2, wide: 0.032, rise: 0.02, droop: 0.55, curl: 0.25 })],
        // Standing up and facing OUT (`tilt` 0.8), and `param` shrinks them
        // toward the tip, so the spike tapers into bud.
        [TAG.disc, () => disc(c, { size: 0.034, spread: 0.028, lift: 0, tilt: 0.8 })],
      ]),
    colour: (c) => spent(c, 0.16, asVec3(isTag(c, TAG.disc).select(pick4(c.drift, CRIMSON, LILAC, BUTTER, ROSE), foliage(c)))),
  },

  /** GLOBE — red clover, knapweed, scabious. A dense head that reads as one
   *  dot of saturated colour, which is the cheapest way to put pink into a
   *  field of green without painting the field. 50 vertices. */
  globe: {
    geometry: () => {
      const m = new PlantMesh().stem(2)
      m.ring(5, (a) => m.disc(a, 1, 1))
      m.ring(3, (a) => m.disc(a, 1, 0.34), 0.5)
      m.sweep(1, 0.9, 0.42, 0.6)
      m.sweep(1, 3.4, 0.55, 0.5)
      m.sweep(1, 5.6, 0.3, 0.45)
      return m.build()
    },
    height: [0.2, 0.4], width: 0.012, vigour: 0.3, tilt: 0.5, glow: false,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1)],
        [TAG.sweep, () => sweep(c, { rel: true, len: 0.3, wide: 0.1, rise: 0.08, droop: 0.4, curl: 0.45 })],
        // A dome: the outer ring sits lower than the inner one, so a clover
        // head is a head rather than a rosette.
        [
          TAG.disc,
          () => asVec3(disc(c, { size: 0.038, spread: 0.05, lift: 0.03, tilt: 0.75 }).sub(vec3(0, c.param.mul(c.param).mul(0.028), 0))),
        ],
      ]),
    colour: (c) => asVec3(isTag(c, TAG.disc).select(pick4(c.drift, CRIMSON, LILAC, CREAM, ROSE), foliage(c))),
  },

  /**
   * BRACKEN — the single biggest absence in the world.
   *
   * A wood without a fern layer reads as trees standing on a lawn. One
   * instance is ONE FROND, not a plant: the clump field already bunches what
   * the lattice grows, so a fern plant is what a clump of fronds makes —
   * which is both how bracken actually grows and how the field gets a plant
   * for the price of a blade. 80 vertices — the dearest species here, and
   * gated to a wood, where it is the only one.
   */
  fern: {
    geometry: () => {
      const m = new PlantMesh().stem(3)
      // Six pairs up the midrib. A real frond has a dozen or more, but the
      // read is the FRINGED OUTLINE rather than the count, and six pairs of
      // proper pinnae read as bracken where five long ones read as reeds —
      // which is what the first cut looked like.
      for (let k = 0; k < 6; k++) {
        const t = 0.16 + (k / 5) * 0.76
        const len = 1 - (k / 5) * 0.68
        m.sweep(2, 1.28, t, len)
        m.sweep(2, 1.28 + Math.PI, t, len)
      }
      return m.build()
    },
    height: [0.45, 0.95], width: 0.016, vigour: 0.45, tilt: 0.55, glow: true,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1.5)],
        // Long, shallow, heavily drooped and strongly curled: a pinna is a
        // narrow leaflet that hangs, and the curl is what gives a frond a top
        // and an underside under the cel ramp.
        [TAG.sweep, () => sweep(c, { rel: true, len: 0.25, wide: 0.048, rise: 0.2, droop: 0.72, curl: 0.6 })],
      ]),
    // Darker and yellower than the sward, going rust at the tips, which is
    // what bracken does and what stops a wood floor being one green.
    colour: (c) =>
      asVec3(mix(foliage(c, 0.72, 0.3), asVec3(color(RUST)), smoothstep(0.5, 1, c.along).mul(c.r4.mul(0.45).add(0.06)))),
  },

  /**
   * CATTAIL — bulrush. The most recognisable silhouette in wetland: a brown
   * sausage on a bare stalk above strap leaves, and it reads at fifty metres
   * through mist, which is the distance the lowland is usually seen from.
   * 48 vertices.
   */
  cattail: {
    geometry: () => {
      const m = new PlantMesh().stem(3)
      m.tube(5, 3, 0.7)
      m.sweep(3, 0.4, 0.05, 1)
      m.sweep(3, 3.5, 0.09, 0.86)
      return m.build()
    },
    height: [1.2, 2.0], width: 0.014, vigour: 0.4, tilt: 0.4, glow: true,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1)],
        // Straps: long, barely drooping at the base, arching over at the tip.
        // `rise` above `droop` is what makes a leaf arch rather than sag.
        [TAG.sweep, () => sweep(c, { rel: true, len: 0.6, wide: 0.017, rise: 0.5, droop: 0.72, curl: 0.4 })],
        [TAG.tube, () => tube(c, { len: 0.26, radius: 0.042, ends: 0.35 })],
      ]),
    colour: (c) =>
      asVec3(isTag(c, TAG.tube).select(asVec3(mix(asVec3(color(SEPIA)), asVec3(color(RUST)), c.r4.mul(c.r4))), foliage(c, 0.9, 0.1))),
  },

  /**
   * THISTLE — the signature of neglected ground, and a shape nothing else
   * here has: a spiny cup with a purple brush on top. Along the tracks and
   * round the plaza's edge it makes the map say where people used to walk.
   * 78 vertices.
   */
  thistle: {
    geometry: () => {
      const m = new PlantMesh().stem(3)
      m.tube(5, 2, 0.82)
      m.ring(7, (a) => m.sweep(1, a, 0.96, 1))
      m.ring(3, (a) => m.sweep(1, a, 0.99, 0.62), 0.5)
      m.sweep(2, 0.7, 0.3, 0.9)
      m.sweep(2, 3.9, 0.46, 0.75)
      return m.build()
    },
    height: [0.55, 1.15], width: 0.015, vigour: 0.35, tilt: 0.4, glow: true,
    shape: (c) =>
      byTag(c, [
        [TAG.stem, () => stem(c, 1)],
        // One rule, two jobs: the brush stands UP off the cup (a big rise and
        // no droop) and the two low leaves fall away from it, told apart by
        // where they hang rather than by a sixth tag.
        [
          TAG.sweep,
          () =>
            asVec3(
              c.attach
                .greaterThan(0.7)
                .select(
                  sweep(c, { len: 0.085, wide: 0.014, rise: 1.1, droop: 0.05, curl: 0.1 }),
                  sweep(c, { rel: true, len: 0.26, wide: 0.055, rise: 0.05, droop: 0.5, curl: 0.35 }),
                ),
            ),
        ],
        [TAG.tube, () => tube(c, { len: 0.07, radius: 0.044, ends: 0.7 })],
      ]),
    colour: (c) =>
      asVec3(
        c.attach
          .greaterThan(0.7)
          .and(isTag(c, TAG.sweep))
          .select(pick4(c.drift, THISTLE, CRIMSON, THISTLE, 0x9a6ea0), foliage(c, 0.82, 0.05).mul(1.06)),
      ),
  },
}
