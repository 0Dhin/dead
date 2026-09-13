import * as THREE from 'three'
import {
  attribute,
  float,
  fract,
  cameraPosition,
  color,
  mix,
  mx_fractal_noise_float,
  positionWorld,
  smoothstep,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
} from 'three/tsl'
import type { ComputeNode, Node } from 'three/webgpu'
import { driveCells, hash2, makeRing, windowFor, type Cull, type Ring as LatticeRing, type RingArgs, type RingShape } from './lattice.view'
import { computeView, type View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { cloudShade, crackAt, dryField, grassOnSlope, groundAlbedo, landSample, liliesAt, makeHeightSampler, pavedWeight, underwaterAt, waterLevel, type TerrainView } from './terrain.view'
import { pressAt, type PressField } from './press.view'
import { GRASS_TIERS, type Quality } from './quality.view'
import { PLANTS, TAG, type PlantCtx } from './plants.view'
import { asFloat, asVec2, asVec3, asVec4 } from './tsl.view'
import { rippleAt, type RippleField } from './ripple.view'

/**
 * THE PLANT FIELD (ADRs 0094, 0098, 0099) — everything that grows in the
 * bowl and is not a tree, drawn nowhere in the sim for a few uniform writes
 * a frame.
 *
 * This file is the FIELD: where a plant stands, whether it exists, and what
 * the ground and the weather do to it. `plants.view.ts` is the SPECIES — the
 * geometry and the colour of the eight things that grow in it.
 *
 * ── The dust's trick, planted ──
 *
 * `dust.view.ts` draws motes as a lattice folded around the camera; a plant
 * is the same idea with the fold done in LATTICE INDICES. Cell `(ix, iz)` of
 * a W×W window whose corner is the camera's own cell owns one, and everything
 * about it — its jitter, height, lean, whether it exists — is a hash of the
 * ABSOLUTE cell it stands in. Walk one cell east and the field does not move,
 * the window over it does.
 *
 * A plant plants itself on the terrain's height texture (four exact texels,
 * bilinear in the shader) and takes the TERRAIN's normal as its own — Breath
 * of the Wild's grass and Ghost of Tsushima's both light blades with the
 * ground's normal, which is what makes a field read as one surface under the
 * cel bands rather than as ten thousand cards. Only things that are OBJECTS
 * rather than surface — a fern frond, a cattail head — tilt off it, and only
 * by their species' `tilt`.
 *
 * ── THE GPU DECIDES HOW MANY (ADR 0098) ──
 *
 * The first cut drew one instance per lattice cell and collapsed the dead
 * ones to a point: 79,028 instances and 917k vertices a frame to put ~19,000
 * blades down, of which ~8,100 were ever in front of the camera. Three leaks,
 * stacked — a square window over a circular ring, a density mask that kills
 * half of what is left, and no view culling at all on a field that casts no
 * shadow and is therefore drawn for exactly one camera.
 *
 * So a COMPUTE walks the lattice. Per cell it decides the plant exists, tests
 * it against the camera's cone, and — if it survives — `atomicAdd`s itself a
 * slot, writes its cell into a record texture, and bumps the `instanceCount`
 * of an indirect draw. The vertex shader reads that cell back and shapes
 * something certainly alive and certainly in view. Three dispatches a ring
 * (arm, scatter, cap), `drawIndexedIndirect`, and the CPU never learns the
 * count.
 *
 * The budget that frees pays for DENSITY — the near ring went from 0.36 m
 * cells to 0.15 m — and for the seven species beyond grass, each gated to a
 * habitat so a ring outside its own ground costs its compute and no draw.
 *
 * ── CLUMPS (ADR 0098) AND DRIFTS (ADR 0099) ──
 *
 * Sucker Punch's first grass "looked like a golf course", and more randomness
 * made it messy rather than natural: real fields are not random, they are
 * CLUMPY. This one had nothing at clump scale — the tuft waves are 8–10 m,
 * the macro patch 40 m, the land map 29–91 m, and under all of that only an
 * uncorrelated per-cell hash. The band a clump lives in was empty.
 *
 * `clumpAt` fills it: a jittered Voronoi whose nearest centre PULLS a root
 * toward it, shares a height and a facing, and thins toward its rim — to a
 * FLOOR, not to nothing (see `CLUMP_FLOOR`, which is a correction). The
 * drifts are the same argument one level up, for KINDS: `driftKind` says
 * which species owns a patch and `driftLot` says its colour, so a drift is
 * one species in one shade instead of confetti.
 *
 * ── What else breaks the uniformity ──
 *
 * The land map is the HABITAT (see `Ring.habitat`): dirt, a stand's floor,
 * the wet lowland, the bloom field, the plaza's own fade band. Over the top
 * of it: tufts, a sum of three sines that raises height and density into
 * meadow swells and splays blades down the analytic gradient of a flank;
 * height zones on a 120 m noise; the ground's dry field bleaching whole
 * swathes; and a 40 m patch field that reaches ZERO, so a meadow has bald
 * ground in it.
 *
 * Wind is a slow fractal field on the world's `windPhase` plus a fast
 * flutter, swelled by a gust; a travelling one-way LEAN bows the field over
 * and lets it spring back. Bodies press it flat through the press field
 * (`press.view.ts`) — one tap — so a trail stays down behind a walker.
 *
 * ── Colour ──
 *
 * A plant's root IS `groundAlbedo`, which is what makes a field thinning with
 * distance land on the same green the bare ground carries on with. That
 * contract used to be spent by the tip: a blade at v = 1 was 22% ground and
 * 78% two hard-coded yellow-greens, and the two LIGHT terms were constants
 * too, so a red moon put cream glints on green transmission. Now the tip is
 * the root's own colour lifted and warmed, and the sheen and the back-scatter
 * are the KEY's colour — a highlight is the light's colour, always.
 * `plants.view.ts` carries the same rule for the species: foliage from the
 * ground, petals from the drift, light from the key.
 *
 * Occlusion at the root is a DEPTH IN THE CANOPY, not a fraction of a plant:
 * see `CANOPY_M`.
 */

export interface Ring extends RingShape {
  /** Which species (`plants.view.ts`). One ring draws one species: the
   *  geometry, the shaping rules and the palette all come with it. */
  plant: keyof typeof PLANTS
  /** Where it grows — the land map's opinion, and the only thing that tells
   *  a fern ring from a cattail ring. Everything else about a ring is size. */
  habitat: (g: GateCtx) => Node<'float'>
  /** Does this ring need the species drift? Two fractal noises, and only the
   *  rings that partition a habitat between species ever read them — so the
   *  three big sward rings pay nothing for a field they do not use. */
  drift?: boolean
  /** Share at quality 1, before the ground's own mask. */
  density: number
  /**
   * The least effective density (`q.grass × GRASS_TIERS[row].density`) this
   * ring is worth building for. Below it: no window, no record texture, no
   * dispatch, no draw — not a thinner ring, no ring. The lever LOW lacked:
   * turning density down used to make the same ~489,000 threads reject more.
   * The ladder is what the meadow loses last — near sward, its flowers, the
   * sward's horizon, each habitat's plant, then the rings inside the mist.
   */
  minGrass: number
  /** m of standing water this species tolerates (ADR 0105). A blade drowns
   *  at the waterline; a cattail is a plant OF the shallows and stands in
   *  half a metre of it, which is where every real reed bed is. */
  wades?: number
  /** A species OF the surface (ADR 0121's lilies): the above-water gate does
   *  not apply, the habitat gate reads `depth` instead, the stem is the depth
   *  so the head sits at the level, and the wave field bobs it. */
  floats?: boolean
}

/** What a habitat gate is handed: the land map at the root, the plaza, the
 *  dry field, and the drift that partitions a habitat between species. */
export interface GateCtx {
  forest: Node<'float'>
  moist: Node<'float'>
  bare: Node<'float'>
  bloom: Node<'float'>
  dry: Node<'float'>
  /** 1 on the tarmac, 0 past its fade — see `pavedWeight`. */
  paved: Node<'float'>
  /** How cracked the tarmac is here, 0…1. */
  crack: Node<'float'>
  /** The species drift, 0…1. Zero on a ring that did not ask for it. */
  drift: Node<'float'>
  /** The water's level over the ground here, in metres — negative on dry
   *  land (hugely so where there is no pool), positive under a surface. */
  depth: Node<'float'>
  /** How thickly the pool here grows lily pads, 0 where none does. */
  lilies: Node<'float'>
}

/** A band of the drift field, with soft edges — at a boundary neither
 *  species is fully on, which is what a real drift edge looks like. */
const band = (g: GateCtx, lo: number, hi: number) =>
  asFloat(smoothstep(lo - 0.06, lo + 0.03, g.drift)).mul(float(1).sub(smoothstep(hi - 0.03, hi + 0.06, g.drift)))

/** What the LAND says about ordinary grass: off the dirt, thin under a
 *  stand. The plaza is a separate question and the two below ask it
 *  differently. */
const swardLand = (g: GateCtx) =>
  float(1).sub(smoothstep(0.2, 0.7, g.bare)).mul(float(1).sub(g.forest.mul(FOREST_THIN)))

/** THE SWARD — where ordinary grass grows, including up through the tarmac
 *  where it has cracked. */
const sward = (g: GateCtx) =>
  swardLand(g).mul(float(1).sub(g.paved.mul(float(1).sub(g.crack.mul(CRACK_GRASS)))))

/** How much grass is standing here, for the CANOPY term — the same thing
 *  minus the tarmac's exception, because a blade in a joint casts no canopy
 *  worth shading. Which also keeps `crackAt` out of every ring's shader: the
 *  canopy is read by all eleven, the crack by the three that are grass. */
const swardCover = (g: GateCtx) => swardLand(g).mul(float(1).sub(g.paved))

/**
 * FOUR RINGS THAT CROSS-FADE BY COUNT, never by size.
 *
 * A ring hands over by dropping blades at random over ten metres while the
 * next ring's come up, with one height distribution everywhere; the first cut
 * shrank every blade to nothing at a ring's edge and drew a visible circle of
 * short grass round the camera. A ring's window (`w × spacing`) is always
 * wider than twice its reach so the window's own edge is never the thing that
 * fades.
 *
 * ── HOW SPARSE A RING MAY BE ──
 *
 * A patch of ground at distance d subtends screen area ∝ 1/d², so blades per
 * screen pixel go as ρ·d²: a ring twice as far out may be four times thinner
 * in the world and look the same. That is the budget, and the ladder spends
 * it — 44 : 11 : 3.3 cells per m² (about 21, 5.3 and 1.6 blades once the
 * density masks are through) at handovers of 15–26 m and 36–53 m.
 *
 * The first cut went 44 : 7.7 : 1.0 and read as a meadow with mown ground
 * behind it. `grass.test.ts` holds the ladder to the ρ·d² rule now, and that
 * is what caught the second cut's mid→far step still being 4.5× when the
 * rest were under 1.5.
 */
export const RINGS: readonly Ring[] = [
  // --- the sward: three rings of blades, the ladder ADR 0098 measured
  //     The near ring IS the meadow: 0.15 m cells out to 26 m, the only ring
  //     a player is ever close enough to read as individual blades. If there
  //     is any grass at all in this world it is this, so it never gates.
  { plant: 'blade', habitat: sward, minGrass: 0, w: 360, spacing: 0.15, density: 1, in0: 0, in1: 0, out0: 15, out1: 26, cap: [256, 176] },
  //     The sward's HORIZON — the first thing that comes back above a phone.
  //     0.4 keeps it off LOW at Full (0.35) and brings it in at LOW/Lush and
  //     at MEDIUM, where a 53 m field is affordable and the ground behind the
  //     near ring stops being a mown edge.
  { plant: 'bladeMid', habitat: sward, minGrass: 0.4, w: 360, spacing: 0.3, density: 0.95, in0: 12, in1: 24, out0: 42, out1: 53, cap: [256, 176] },
  //     The outermost ring in the table, 89 m out, and the deepest inside the
  //     mist — the last thing worth 39,000 threads and the first to go. 0.58
  //     is under MEDIUM's 0.6 and over LOW's richest (0.51), which is exactly
  //     the line "MEDIUM keeps what it has, LOW does not" draws.
  { plant: 'bladeFar', habitat: sward, minGrass: 0.58, w: 346, spacing: 0.55, density: 0.9, in0: 36, in1: 50, out0: 78, out1: 89, cap: [256, 144] },

  // --- the wood floor. Bracken is the biggest absence the field had: a wood
  //     without a fern layer reads as trees standing on a lawn.
  {
    plant: 'fern',
    // …and NOT on bare earth: the plaza's worn skirt carries a high forest
    // field beside it, and bracken standing in mud reads as a mistake.
    habitat: (g) => smoothstep(0.34, 0.68, g.forest).mul(float(1).sub(g.paved)).mul(float(1).sub(smoothstep(0.28, 0.62, g.bare))),
    // The first HABITAT ring back after the sward's horizon: a wood without a
    // fern layer reads as trees standing on a lawn, which is the loudest
    // absence on this list once there is any field at all beyond the near one.
    minGrass: 0.45,
    w: 116, spacing: 0.45, density: 0.85, in0: 0, in1: 0, out0: 19, out1: 25, cap: [128, 96],
  },

  // --- the wet lowland, whose entire flora until now was recoloured grass
  {
    plant: 'cattail',
    habitat: (g) => smoothstep(0.44, 0.72, g.moist).mul(float(1).sub(g.paved)),
    wades: 0.5,
    // The water's edge. Beside the fern because they are the same statement —
    // a habitat with a plant of its own — and the reed bed is the one that
    // says a pool is a pool rather than a puddle on a lawn.
    minGrass: 0.5,
    w: 100, spacing: 0.6, density: 0.5, in0: 0, in1: 0, out0: 22, out1: 29, cap: [128, 96],
  },

  // --- the still water (ADR 0121): pads where a pool says it grows them and
  //     the water is shelf-deep, in patches the drift draws — a species OF the
  //     surface, its stem the depth. Not the ford: the shallows say `lilies` 0.
  {
    plant: 'lily',
    floats: true,
    drift: true,
    // Most of a pool's body, in broad drift patches. The window was twice
    // narrowed and twice reopened against the frame: a lily grows in up to
    // about two metres, so what keeps a pond from being paved is the DRIFT,
    // not the depth — and the first cut's `0.35…0.65` band left four pads in
    // the whole pond.
    habitat: (g) =>
      g.lilies
        .mul(smoothstep(0.2, 0.35, g.depth))
        .mul(float(1).sub(smoothstep(1.5, 2.1, g.depth)))
        .mul(smoothstep(0.15, 0.45, g.drift)),
    minGrass: 0.5,
    w: 120, spacing: 0.55, density: 0.9, in0: 0, in1: 0, out0: 22, out1: 30, cap: [128, 128],
  },

  // --- stones underfoot (ADR 0120). The boulders and the stones you can
  //     stand on are the scatter's; these are the pebbles between them, on
  //     bare ground and the strip above a shore, rigid and colliding with
  //     nothing, by the thousand where a tier can afford them.
  {
    plant: 'pebble',
    habitat: (g) =>
      smoothstep(0.3, 0.7, g.bare)
        .mul(0.8)
        .max(smoothstep(-2.2, -0.3, g.depth).mul(float(1).sub(smoothstep(-0.05, 0.05, g.depth))))
        .mul(float(1).sub(g.paved))
        .mul(float(1).sub(g.forest.mul(0.5))),
    minGrass: 0.5,
    w: 100, spacing: 0.8, density: 0.35, in0: 0, in1: 0, out0: 18, out1: 26, cap: [96, 96],
  },

  // --- worn ground and the tracks. Thistles want a reason to be somewhere,
  //     and disturbed earth is the reason: this is the ring that makes a
  //     dirt track read as a path people wore rather than a brown stripe.
  {
    plant: 'thistle',
    habitat: (g) => smoothstep(0.22, 0.58, g.bare).mul(float(1).sub(g.paved.mul(0.85))),
    // Dirt already reads as dirt without it — this is the ring that makes a
    // track read as WORN, which is a refinement rather than a habitat, so it
    // waits for the tier that can afford refinements.
    minGrass: 0.55,
    w: 100, spacing: 0.55, density: 0.4, in0: 0, in1: 0, out0: 19, out1: 26, cap: [96, 96],
  },

  // --- THE FOUR MEADOW SILHOUETTES, partitioning the bloom field between
  //     them by the drift. Four rings rather than one with four heads: each
  //     gets exactly its own vertex count, and in any given drift three of
  //     the four produce almost nothing, so the draw is nearly free. The
  //     compute is the cost, and a 96² lattice is 9k threads.
  {
    plant: 'disc', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0, 0.28)),
    // THE ONE FLOWER RING A PHONE GETS, and the second thing built after the
    // near sward. A field of nothing but blades is a lawn; one silhouette
    // standing above it is a meadow, and that is the whole difference LOW is
    // buying for 16,384 threads. This band because it is the widest of the
    // four (0…0.28 of the drift) at the highest density, so a phone's meadow
    // is flowered over as much ground as one ring can manage.
    minGrass: 0.2,
    w: 128, spacing: 0.42, density: 0.9, in0: 0, in1: 0, out0: 15, out1: 21, cap: [128, 64],
  },
  {
    plant: 'umbel', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0.28, 0.5)),
    // The partition's inner bands, back together — three of the four produce
    // almost nothing in any given drift, so they are only worth having as a
    // set. 0.55 puts the whole set on at MEDIUM and off below it.
    minGrass: 0.55,
    w: 128, spacing: 0.42, density: 0.62, in0: 0, in1: 0, out0: 17, out1: 23, cap: [128, 64],
  },
  {
    plant: 'spike', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0.5, 0.72)),
    minGrass: 0.55,
    w: 116, spacing: 0.46, density: 0.4, in0: 0, in1: 0, out0: 18, out1: 24, cap: [128, 64],
  },
  {
    plant: 'globe', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0.72, 1)),
    // …except this one, which is the other 28% band at nearly the disc's
    // density: the pair covers over half the drift, so LOW/Lush gets a meadow
    // whose flowers are not all one shape.
    minGrass: 0.5,
    w: 128, spacing: 0.42, density: 0.85, in0: 0, in1: 0, out0: 15, out1: 21, cap: [128, 64],
  },

  // --- THE GUTTER LINE. Willowherb and its kind along the kerb, where water
  //     runs and grit collects — gated on the paved SDF's own FADE BAND,
  //     which is a place no other plant in this table can be told about. It
  //     draws a soft green line round the lot, and it is the one item here
  //     that says people left rather than that grass grows.
  {
    plant: 'spike', drift: true,
    habitat: (g) => asFloat(smoothstep(0.02, 0.2, g.paved)).mul(float(1).sub(smoothstep(0.62, 0.88, g.paved))).mul(float(1).sub(g.forest)),
    // One draw round the edge of one lot. It says people left rather than that
    // grass grows, and a tier that is not drawing the sward's horizon is not
    // in a position to make that point.
    minGrass: 0.58,
    w: 118, spacing: 0.4, density: 0.8, in0: 0, in1: 0, out0: 16, out1: 22, cap: [96, 96],
  },
]

/**
 * WHERE FLOWERS ARE, shared by the four meadow rings.
 *
 * The `bloom` field is RARE — measured over the map off the plaza, it is
 * above 0.5 on half a percent of the ground — and the shipped flowers were
 * gated on it alone, which is most of why nobody ever saw one. Split four
 * ways between archetypes it would be nothing at all.
 *
 * So bloom says where flowers are THICK, and `BLOOM_FLOOR` says how thinly
 * they are scattered everywhere else. Which is also the truer statement: a
 * meadow is not flowerless between its drifts, it is a few buttercups per
 * square metre with a blaze of them where the ground suits.
 */
const BLOOM_FLOOR = 0.42
const bloomAt = (g: GateCtx) =>
  asFloat(mix(float(BLOOM_FLOOR), float(1), smoothstep(0.18, 0.55, g.bloom)))
    .mul(float(1).sub(g.dry.mul(0.8)))
    .mul(float(1).sub(g.paved))
    .mul(float(1).sub(g.forest))
    .mul(float(1).sub(smoothstep(0.3, 0.7, g.bare)))

/** Blade and plant size now live per species in `plants.view.ts` — the
 *  height range, the half-width, and how much of that width survives to the
 *  tip. (A blade that tapers to a POINT reads as a thorn rather than as
 *  grass once there are enough of them to see up close, which the density of
 *  ADR 0098 was the first version of this field to put in front of a
 *  camera.) What stays here is what the FIELD does to every species: the
 *  zone, the swell, the moisture and the clump.
 *
 * ── SPECIES DRIFTS (ADR 0099) ──
 *
 * The variety problem was never count, it was distribution. A flower used to
 * roll its own colour from four with its own hash, so a patch of a hundred
 * was a hundred independent coin flips — an even mix, everywhere, forever.
 * Real meadows come in DRIFTS: buttercup here, clover there, willowherb
 * along the ditch. This is the clump field's argument one level up, for
 * KINDS instead of blades.
 *
 * `driftKind` picks which species owns a patch and `driftLot` picks its
 * colour, at two scales so a drift of one species is not also a drift of one
 * shade. Adjacency in the field IS adjacency on the ground — a species whose
 * band neighbours yours is the species you border — so the band order in
 * `RINGS` is an artistic choice rather than an arbitrary one. */
const DRIFT_KIND_M = 17
const DRIFT_LOT_M = 11
/** How much grass gets through a crack in the tarmac, and how short it stays
 *  there. The plaza is a lot people left, not a lawn: a suggestion of green
 *  in the joints, not a meadow over the deck. */
const CRACK_GRASS = 0.5
const CRACK_SHORT = 0.55
/** Height zones: the 120 m field's tall meadows and cropped ground. */
const ZONE_M = 120
const ZONE_LO = 0.55
const ZONE_HI = 1.55
/** The land map's say: how thin a stand's floor is, how much a bare patch
 *  thins, how the wet lowland lengthens a blade, and where it turns to reed. */
const FOREST_THIN = 0.65
const MOIST_TALL = 0.35
const REED_FROM = 0.68
const REED_TALL = 1.1
const REED = 0x6f7d3b
/**
 * CLUMPS — the field the meadow did not have (ADR 0098).
 *
 * A jittered Voronoi: centres sit one per `CLUMP_M` cell, wandering by
 * `CLUMP_JITTER` of a cell so the grid never shows. A blade takes the nearest
 * centre and then:
 *
 *  - slides `CLUMP_PULL` of the way toward it. This is the whole trick — the
 *    lattice decides WHICH cells fire (so coverage stays uniform in the
 *    statistical sense) and the pull decides WHERE they land, which is what
 *    puts blades shoulder to shoulder without adding any.
 *  - dies off between `CLUMP_CORE` and `CLUMP_EDGE` metres from it, so the
 *    ground between clumps is bare rather than thinly grassed.
 *  - shares the clump's height lot and its lean, because blades that grew
 *    together grew the same way.
 *
 * `CLUMP_BALD` of clumps grow nothing at all. That is the smallest of the
 * three scales at which this world now has no grass: a bald clump (~1 m), a
 * patch (40 m) and the land map's dirt (29–91 m).
 */
const CLUMP_M = 0.9
const CLUMP_JITTER = 0.8
const CLUMP_PULL = 0.3
const CLUMP_CORE = 0.32
const CLUMP_EDGE = 0.78
const CLUMP_BALD = 0.1
/**
 * …and how much grass grows BETWEEN clumps.
 *
 * This was zero in the first cut and it was the wrong answer, visibly: the
 * meadow went from a uniform lawn to islands of grass on bald earth, which is
 * a different failure and not a smaller one. A clump is a DENSER PART OF A
 * SWARD, not a plant standing on its own — so the falloff runs to a floor and
 * the genuinely bare ground comes from the two places that should own it, a
 * bald clump (~1 m, 10% of them) and the macro patch field (40 m). "Sometimes
 * no grass at all" means sometimes, not between every tuft.
 */
const CLUMP_FLOOR = 0.35
/** The height a clump agrees on (× on the blade's own lot), and how far a
 *  blade's facing is pulled onto its clump's: 0 is a free-for-all, 1 is a
 *  comb. Angles are not mixed — the blade's own lot becomes a SPREAD about
 *  the clump's yaw, because mixing two angles wraps and a blade at 0.02 and
 *  one at 6.26 would average to pointing the other way. */
const CLUMP_HEIGHT = 0.5
const CLUMP_YAW = 0.7
/** Tufts: T = Σ amp·sin(p·k), k in 1/m — wavelengths of ~8, 9 and 10 m. The
 *  MEADOW's swell, one octave up from the clumps. ONE definition, used for
 *  the height, the density and the splay. */
const TUFT_WAVES: Array<{ amp: number; kx: number; kz: number }> = [
  { amp: 0.5, kx: 0.5, kz: 0.37 },
  { amp: 0.3, kx: -0.43, kz: 0.61 },
  { amp: 0.2, kx: 0.58, kz: 0.34 },
]
/** + height at a swell's crown; density in the hollows (a floor, because the
 *  clumps below now own the small-scale thinning); outward tip splay on a
 *  flank (m). */
const TUFT_HEIGHT = 0.45
const TUFT_GAP_DENSITY = 0.55
/** How hard the wave field's gradient tilts a FLOATING species (ADR 0121).
 *  The water's own normal uses `RIPPLE_GAIN` 2.2; a pad is a rigid plate on
 *  the surface rather than the surface, so it takes about half of it. */
const FLOAT_TILT = 1.1
const TUFT_SPLAY = 0.16
/** A blade's own forward arc at the tip (m) and how tip-heavy it is. */
const CURVE = 0.16
const CURVE_POW = 1.8
/** Wind: the slow field's tip travel (m), spatial scale (1/m) and drift on
 *  the wind phase; the flutter's amplitude, wavelength and speed; the gust
 *  swell's speed and wavelength; the one-way lean's amplitude, its front's
 *  speed and wavelength, and how peaky it is (higher = rarer, harder). */
const WIND_AMP = 0.16
const WIND_SCALE = 0.045
const WIND_DRIFT = 0.9
const FLUTTER_AMP = 0.05
const FLUTTER_K = 0.9
const FLUTTER_SPEED = 2.6
const GUST_SPEED = 0.22
const GUST_K = 0.05
const LEAN_AMP = 0.34
const LEAN_SPEED = 0.9
const LEAN_K = 0.07
const LEAN_POW = 2.5
/** The most a blade's tip may travel sideways, as a fraction of its height. */
const MAX_BEND = 0.85
/** The wind's direction on the ground, the dust's own drift normalised. */
/** Exported: the water's ripples are drawn along the same wind. */
export const WIND_DIR = new THREE.Vector2(0.857, -0.514)
/** Press: how flat a fully pressed blade lies, and the per-blade sprawl mixed
 *  under the field's gradient so a blade dead-centre in a trail — where the
 *  gradient is zero — lies in a stable direction instead of flailing. */
const FLAT_MAX = 0.9
const PRESS_BIAS = 0.25
/**
 * THE TIP IS THE ROOT, LIFTED — not a constant to mix toward (ADR 0098).
 *
 * A blade used to end up 78% two fixed yellow-greens, which threw away the
 * one contract that makes this field work (a blade's root is the ground's own
 * colour) exactly where the blade is most visible, and left the meadow
 * arguing with every mood that is not a summer afternoon. The tip is now
 * derived: the root's colour raised in value, warmed, and taken a little of
 * the way toward its own luminance so it pales rather than saturates.
 */
const TIP_LIFT = 1.45
const TIP_WARM = new THREE.Vector3(1.06, 1.0, 0.72)
const TIP_PALE = 0.3
/** How much of the tip colour the blade reaches, and the extra lift on the
 *  last tenth — the sheen band. */
const TIP_MIX = 0.55
const SHEEN_LIFT = 1.3
const SHEEN_MIX = 0.45
const STRAW_LOW = 0x857a3c
const STRAW_TIP = 0xcfb96a
const STRAW_MIX = 0.7
/** Clump hue: a clump's own lot swings its colour warm↔cool by this much.
 *  It used to be a 6 m noise field, which cost an fbm and cut across clumps;
 *  on the clump it costs nothing and reads as one plant. */
const HUE_SWING = 0.3
/**
 * CANOPY OCCLUSION — a depth in metres, scaled by how much grass is standing
 * here (ADR 0098).
 *
 * The old term darkened the bottom 30% OF EACH BLADE to 60% brightness. Two
 * faults, and together they are the dark stripe: it scaled with the blade, so
 * it was 6 cm on a short one and 37 cm on a tall one where real occlusion is
 * the same absolute depth on every blade in a clump; and it ignored density,
 * so an isolated blade with nothing above it got the full cut — which made
 * the artefact WORST exactly where the field was sparsest.
 *
 * So: `CANOPY_M` is how far light gets into a sward, the term is scaled by
 * the local cover, and it is a mix toward the shade the hemisphere fill is
 * giving rather than a multiply toward black — the cel material's own header
 * makes the point that BotW shadows read as colour, not darkness. It fades
 * out by `CANOPY_FADE`, because dark shading on sub-pixel geometry is an
 * aliasing generator and nothing at that range can read it anyway.
 */
/** How far an outward-tilted normal leans off the terrain's, before the
 *  species' own `tilt` scales it. */
const TILT_SPREAD = 1.15
const CANOPY_M = 0.11
const CANOPY_DARK = 0.52
const CANOPY_FADE = 24
/** Back-scatter glow and tip sheen, both day-gated and clamped so a field of
 *  aligned tips can never blow out into bloom. The leaf's own transmission is
 *  green-biased (that much is chlorophyll and stays a constant); what it
 *  transmits is the KEY's colour. */
const TRANSLUCENCY = 0.22
const LEAF_TRANSMIT = new THREE.Vector3(0.55, 0.7, 0.2)
const TIP_SHEEN = 0.12
const SHEEN_GUST = 0.6
const GLOW_MAX = 0.28
/** No blades above this altitude — the rim's alpine bleach starts there. */
const ALT_BARE_LO = 30
const ALT_BARE_HI = 44
/**
 * Macro patchiness: a 40 m field that reaches ZERO on its low tail.
 *
 * It used to be `mix(0.5, 1, …)` — a floor, not a fade — so open meadow could
 * never be bare: the thinnest ground anywhere the land map did not paint dirt
 * still grew about 1.7 blades per square metre. The edges are asymmetric on
 * purpose (the fade is short and sits low in the distribution), so most of
 * the meadow is untouched and a tenth of it is bald.
 */
const PATCH_M = 40
const PATCH_LO = -0.55
const PATCH_HI = 0.05
export interface Grass {
  update(dt: number): void
  /** The preset's share and the Grass row's own reach and density. */
  setTier(q: Quality, row: number): void
  /** The mood's wind, as the same multiple the dust and mist use. */
  setWind(scale: number): void
}

const hex = (h: number): Node<'vec3'> => asVec3(color(h))
const LUMA = new THREE.Vector3(0.299, 0.587, 0.114)

export function makeGrass(view: View, terrain: TerrainView, press: PressField, cull: Cull, ripple: RippleField | null = null): Grass {
  const hm = terrain.heightMap
  const look = terrain.look
  const uDensity = uniform(0)
  const uWindScale = uniform(1)
  const uTime = uniform(0)
  /** The camera, for the compute — which has no `cameraPosition` of its own,
   *  and must agree with the draw to the metre or blades pop at the rim. */
  const uCam = cull.cam

  const groundAt = makeHeightSampler(terrain)

  const hash22 = (p: Node<'vec2'>) =>
    fract(vec2(p.dot(vec2(127.1, 311.7)), p.dot(vec2(269.5, 183.3))).sin().mul(43758.5453))

  /** The tuft field and its gradient at a ground point. */
  const tuftAt = (xz: Node<'vec2'>) => {
    let t: Node<'float'> = float(0)
    let gx: Node<'float'> = float(0)
    let gz: Node<'float'> = float(0)
    for (const w of TUFT_WAVES) {
      const ph = xz.x.mul(w.kx).add(xz.y.mul(w.kz))
      t = t.add(ph.sin().mul(w.amp))
      const c = ph.cos().mul(w.amp)
      gx = gx.add(c.mul(w.kx))
      gz = gz.add(c.mul(w.kz))
    }
    return { t, gx, gz }
  }

  /**
   * The clump a point belongs to: a jittered Voronoi at `CLUMP_M`, F1 over the
   * 3×3 neighbourhood (the jitter cannot carry a centre further than one
   * cell). Nine hashes and nine distances — cheaper, as it happens, than one
   * of the five fractal noises this field was already paying for per vertex.
   *
   * The lot is hashed from the WINNING CENTRE rather than from its cell, so it
   * costs one hash instead of nine.
   */
  const clumpAt = (xz: Node<'vec2'>) => {
    const cell = xz.div(CLUMP_M).floor()
    let bestD: Node<'float'> = float(1e9)
    let bestC: Node<'vec2'> = vec2(0, 0)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = cell.add(vec2(dx, dz))
        const j = hash22(c).sub(0.5).mul(CLUMP_JITTER)
        const centre = c.add(vec2(0.5, 0.5)).add(j).mul(CLUMP_M)
        const d = xz.sub(centre).length()
        const closer = d.lessThan(bestD)
        // Distance is a minimum reduction. Keep the winning-centre test
        // against the OLD minimum so ties still retain the first centre,
        // without generating a second conditional chain for the distance.
        bestD = asFloat(bestD.min(d))
        // Keep normal selection here: r185's uniformFlow caches an unwritten
        // property when this centre is reused for placement and density.
        // That zero centre hashes to zero and silently hides the meadow.
        bestC = asVec2(closer.select(centre, bestC))
      }
    }
    const lot = asFloat(hash2(bestC.mul(11.7)))
    const lot2 = asFloat(hash2(bestC.mul(4.3).add(vec2(19.1, 2.7))))
    // Full inside the core, down to `CLUMP_FLOOR` by the rim — and one clump
    // in `CLUMP_BALD` grows nothing at all, floor included, which is where the
    // metre-scale bare ground comes from.
    const alive = smoothstep(CLUMP_BALD, CLUMP_BALD + 0.04, lot)
    const fall = float(1).sub(smoothstep(CLUMP_CORE, CLUMP_EDGE, bestD))
    const weight = asFloat(mix(float(CLUMP_FLOOR), float(1), fall)).mul(alive)
    return { centre: bestC, weight: asFloat(weight), lot, lot2 }
  }

  /**
   * EVERYTHING A BLADE IS, from the local cell it owns — one definition,
   * called twice.
   *
   * The compute reads `.want` (and nothing else) to decide the blade exists;
   * the vertex shader reads the rest to shape it. Both walk the same
   * expression, so the two can never disagree about where a blade stands —
   * which matters, because the compute writes a cell and the draw rebuilds a
   * blade from it a pass later.
   */
  const bladeAt = (ring: Ring, a: RingArgs) => {
    // `halfW` rather than `ring.w / 2`: the window follows the Grass row's
    // reach now (`windowFor`), and the compute and the draw read the same
    // uniform so they cannot disagree about which absolute cell this is.
    const ix = a.camCell.x.add(a.lx).sub(a.halfW)
    const iz = a.camCell.y.add(a.lz).sub(a.halfW)
    const cell = vec2(ix, iz)
    const r1 = hash2(cell)
    const r2 = hash2(cell.add(vec2(7.3, 1.1)))
    const r3 = hash2(cell.add(vec2(3.9, 9.7)))
    const r4 = hash2(cell.add(vec2(17.2, 5.5)))
    // A FIFTH lot, because the first four are spoken for — see `PlantCtx`.
    const r5 = hash2(cell.add(vec2(2.6, 28.1)))
    // Where the lattice puts it, and where its clump pulls it to. Density is
    // judged at the LATTICE position — that is the one that is uniform over
    // area, and the pull must not be allowed to change how many blades exist.
    const latticeXZ = vec2(ix.add(r1).mul(ring.spacing), iz.add(r2).mul(ring.spacing))
    const clump = clumpAt(latticeXZ)
    const rootXZ = asVec2(mix(latticeXZ, clump.centre, CLUMP_PULL))
    const ground = groundAt(rootXZ)
    const tuft = tuftAt(rootXZ)
    const land = landSample(terrain.land, rootXZ)
    const forest = asFloat(land.r)
    const moist = asFloat(land.g)
    const bare = asFloat(land.b)
    const bloom = asFloat(land.a)

    // --- the ring's share at this distance, measured on the lattice position
    //     so the compute's cull and this agree
    const d = latticeXZ.sub(uCam.xz).length()
    const fade = smoothstep(ring.in0, ring.in1 + 1e-3, d).mul(
      float(1).sub(smoothstep(float(ring.out0).mul(cull.reach), float(ring.out1).mul(cull.reach), d)),
    )
    // --- THE BASE: what the ground and the clump say, before any species has
    //     an opinion. Every ring pays this and only this in common.
    const patches = asFloat(smoothstep(PATCH_LO, PATCH_HI, mx_fractal_noise_float(rootXZ.mul(1 / PATCH_M), 2, 2, 0.5)))
    const gaps = asFloat(mix(float(TUFT_GAP_DENSITY), float(1), smoothstep(-0.5, 0.3, tuft.t)))
    const high = float(1).sub(smoothstep(ALT_BARE_LO, ALT_BARE_HI, ground.h))
    const inside = smoothstep(0, 1, rootXZ.x.sub(hm.origin.x))
      .mul(smoothstep(0, 1, hm.origin.x.add(hm.size.x).sub(rootXZ.x)))
      .mul(smoothstep(0, 1, rootXZ.y.sub(hm.origin.y)))
      .mul(smoothstep(0, 1, hm.origin.y.add(hm.size.y).sub(rootXZ.y)))
    const base = asFloat(
      grassOnSlope(ground.normal.y).mul(patches).mul(gaps).mul(clump.weight).mul(high).mul(inside),
    )

    // --- THE HABITAT: the land map's opinion, which is what tells a fern
    //     ring from a cattail ring. Built per ring, in JS, so a sward ring's
    //     shader never contains a bloom test and a fern's never contains a
    //     crack one.
    const paved = asFloat(pavedWeight(terrain.paved, rootXZ))
    const crack = asFloat(crackAt(rootXZ))
    const dry = asFloat(dryField(rootXZ))
    // SPREAD, not scaled. A two-octave fractal noise is roughly normal about
    // zero with a standard deviation near 0.4, so the obvious `n * 0.5 + 0.5`
    // lands almost everything between 0.25 and 0.75 — and the first cut of
    // this did exactly that, which left the two outer drift bands empty and
    // the two inner ones sharing the whole map. A smoothstep over the body of
    // the distribution puts real mass at both ends, which is what a band
    // partition needs.
    const spread = (n: Node<'float'>) => asFloat(smoothstep(-0.42, 0.42, n))
    const drift = ring.drift
      ? spread(asFloat(mx_fractal_noise_float(rootXZ.mul(1 / DRIFT_KIND_M).add(vec2(5.1, 23.7)), 2, 2, 0.5)))
      : float(0)
    const driftLot = ring.drift
      ? spread(asFloat(mx_fractal_noise_float(rootXZ.mul(1 / DRIFT_LOT_M).add(vec2(41.3, 9.4)), 2, 2, 0.5)))
      : float(0)
    const level = waterLevel(terrain.water, rootXZ)
    const depth = asFloat(level.sub(ground.h))
    const lilies = asFloat(liliesAt(terrain.water, rootXZ))
    const gate: GateCtx = { forest, moist, bare, bloom, dry, paved, crack, drift, depth, lilies }
    const habitat = asFloat(ring.habitat(gate))

    /** How much grass is standing HERE, whatever this ring grows — what the
     *  canopy term is scaled by, and the honest answer to "is this plant in a
     *  sward or on its own". So it is the GRASS's cover, not the ring's. */
    const cover = asFloat(base.mul(swardCover(gate)))
    // Nothing grows under a pool's surface (ADR 0105). The land map already
    // paints the bed as mud and the shore as wet — this is the one fact it
    // cannot carry, a byte being a fraction and not a waterline.
    // A floating species is gated by its habitat's `depth` instead — and pays
    // none of the sward's base (the slope break, the tuft patches and gaps,
    // the clump's share): a pad is not a tuft of anything, and the first cut
    // drew none because the bed's patches and the drift left no cell for it.
    const aboveWater = ring.floats === true ? float(1) : asFloat(float(1).sub(underwaterAt(terrain.water, rootXZ, ground.h.add(ring.wades ?? 0))))
    const stand = ring.floats === true ? asFloat(high.mul(inside)) : base
    const want = uDensity.mul(ring.density).mul(fade).mul(stand).mul(habitat).mul(aboveWater)

    return {
      cell, r1, r2, r3, r4, r5, rootXZ, ground, tuft, clump, cover, moist, bloom, want, depth,
      paved, dry, driftLot, alive: r3.lessThan(want),
    }
  }

  /** A ring that exists: its lattice machinery and its one mesh. */
  interface Built {
    lat: LatticeRing
    mesh: THREE.Mesh
  }
  /**
   * The rings ever asked for, by table index. Built LAZILY from `setTier` — a
   * phone that boots LOW constructs two, not eleven, and so compiles no
   * pipeline for the nine it will not draw — and never torn down: the set
   * only grows, so there is nothing to leak, and a hidden ring costs its JS
   * objects and nothing on the GPU (three uploads and compiles on first USE).
   */
  const built: Array<Built | undefined> = new Array<Built | undefined>(RINGS.length)

  const buildRing = (t: number): Built => {
    const ring = RINGS[t]!
    const species = PLANTS[ring.plant]!
    const geo = species.geometry()
    // Everything about placing it — the fold, the cone, the atomics, the
    // record, the indirect draw — is `lattice.view.ts`. What this ring
    // supplies is the gate.
    const lat = makeRing(ring, geo, cull, (a) => bladeAt(ring, a).alive)
    lat.arm.name = `grass-arm-${t}-${ring.plant}`
    lat.scatter.name = `grass-scatter-${t}-${ring.plant}`
    lat.cap.name = `grass-cap-${t}-${ring.plant}`
    const b = bladeAt(ring, lat)
    const { rootXZ, ground, tuft, clump, cover, r1, r2, r4, moist } = b
    // A floating species rides the wave field: the root bobs by its height and
    // (below) tilts by its gradient.
    const rip = ring.floats === true && ripple !== null ? asVec4(rippleAt(ripple, rootXZ)) : null
    const bob = rip !== null ? asFloat(rip.r) : float(0)
    const root = vec3(rootXZ.x, ground.h.add(bob), rootXZ.y)
    const N = ground.normal
    // No wind, no curve, no splay on a stone or a pad — and NO PRESS on
    // either. The press term is `upright = 1 − flat`, a SHORTENING: it lies a
    // blade down by taking height out of its stem. A floating species' "stem"
    // is the water's depth, so any press at all sank the pad off the surface
    // toward the bed — half a metre in a pond, which is exactly how the pads
    // came to be reported as sitting on the bottom (the water sheet then
    // composited over them, and lifting them only pushed them back up toward
    // the line). A pad is pressed by being shoved sideways, not by drowning.
    const limber = species.rigid === true || species.floats === true ? float(0) : float(1)
    const pressable = species.rigid === true || species.floats === true ? float(0) : float(1)

    // --- the plant's size: its own lot, the clump's, the zone, the swell, the land
    const v = attribute<'vec3'>('position', 'vec3').y
    const side = attribute<'vec3'>('position', 'vec3').x
    const tag = attribute<'vec3'>('position', 'vec3').z
    const partA = attribute<'vec3'>('aPart', 'vec3')
    const zone = asFloat(
      mix(
        float(ZONE_LO),
        float(ZONE_HI),
        smoothstep(-0.4, 0.5, mx_fractal_noise_float(rootXZ.mul(1 / ZONE_M).add(vec2(13.7, 3.1)), 2, 2, 0.5)),
      ),
    )
    const reed = smoothstep(REED_FROM, REED_FROM + 0.12, moist)
    const swell = asFloat(tuft.t.max(0))
    const [hMin, hMax] = species.height
    /**
     * THE FIELD'S OPINION OF HEIGHT, and how much of it a species takes.
     *
     * Zone, clump, swell, moisture and reed together span better than four
     * times. That is right for grass — it is what makes tall meadows and
     * cropped ground — and wrong for anything carrying a flower: applied in
     * full it grew cow parsley two and a half metres tall. So a species takes
     * `vigour` of it, and the result is CLAMPED, because a product of five
     * noises has a tail however you scale it.
     */
    const modul = asFloat(
      zone
        .mul(clump.lot2.sub(0.5).mul(CLUMP_HEIGHT).add(1))
        .mul(swell.mul(TUFT_HEIGHT).add(1))
        .mul(moist.mul(MOIST_TALL).add(1))
        .mul(reed.mul(REED_TALL).add(1)),
    )
    const base = asFloat(mix(float(hMin), float(hMax), r4))
      .mul(asFloat(mix(float(1), modul, species.vigour)).clamp(species.vigour < 1 ? 0.7 : 0.3, species.vigour < 1 ? 1.3 : 4))
      // Anything growing out of a crack in the tarmac stays short. It has a
      // few centimetres of grit to live in, and a full-height blade coming
      // through a slab reads as the tarmac being a decal.
      .mul(float(1).sub(b.paved.mul(CRACK_SHORT)))
    // Yaw: the clump's facing, with the plant's own lot as a spread about it.
    // Grass that grew together grew the same way, and a clump all facing
    // differently reads as a pincushion rather than as a plant.
    const yaw = clump.lot.mul(6.2831853).add(r2.sub(0.5).mul(6.2831853 * (1 - CLUMP_YAW)))
    const widthAxis = vec3(yaw.cos(), 0, yaw.sin())
    const bladeFwd = vec3(yaw.sin().negate(), 0, yaw.cos())
    const width = float(species.width).mul(float(1).sub(reed.mul(0.35)))

    // --- wind: slow field + flutter, swelled by the gust; a one-way lean front
    const along = rootXZ.x.mul(WIND_DIR.x).add(rootXZ.y.mul(WIND_DIR.y))
    const field = mx_fractal_noise_float(
      rootXZ.mul(WIND_SCALE).add(vec2(WIND_DIR.x, WIND_DIR.y).mul(look.windPhase.mul(WIND_DRIFT * WIND_SCALE))),
      2,
      2,
      0.5,
    )
    const gust = uTime.mul(GUST_SPEED).add(along.mul(GUST_K)).sin().mul(0.35).add(0.65)
    const flutter = along.mul(FLUTTER_K).add(uTime.mul(FLUTTER_SPEED)).sin().mul(FLUTTER_AMP)
    const leanPulse = uTime.mul(LEAN_SPEED).add(along.mul(LEAN_K)).sin().mul(0.5).add(0.5).pow(LEAN_POW)
    const lean = leanPulse.mul(LEAN_AMP)
    const windBend = field.mul(0.5).add(0.5).mul(WIND_AMP).add(flutter).mul(gust).add(lean).mul(uWindScale).mul(limber)
    const windDir = vec3(WIND_DIR.x, 0, WIND_DIR.y)

    // --- press: one tap, flatten and lie away from whatever pressed
    const pr = pressAt(press, rootXZ)
    const flat = pr.r.mul(FLAT_MAX).mul(pressable)
    const biasA = r1.mul(6.2831853)
    const grad = vec3(pr.g, 0, pr.b).negate().add(vec3(biasA.cos(), 0, biasA.sin()).mul(PRESS_BIAS))
    const pushDir = grad.div(grad.length().max(0.0001))

    // --- splay off the swell's crown
    const splayLen = vec2(tuft.gx, tuft.gz).length()
    const splayDir = vec3(tuft.gx, 0, tuft.gz).div(splayLen.max(0.0001)).negate()
    const splay = splayDir.mul(splayLen.mul(2).clamp(0, 1).mul(TUFT_SPLAY)).mul(limber)

    // --- THE STEM, and its DERIVATIVE.
    //
    // Everything a species hangs off the stem needs to know which way the
    // stem is pointing where it hangs, or a head sits flat to the sky while
    // its stem leans away underneath it — which is exactly what the shipped
    // flowers did. `stemDir` is the analytic derivative of `stemAt`, which is
    // both exact and cheaper than the two extra `stemAt` calls a finite
    // difference would cost.
    // A floating species is as tall as the water is deep: its head sits at the
    // level whatever the bed does under it.
    const h = ring.floats === true ? asFloat(b.depth.max(0.05)) : base
    const upright = float(1).sub(flat)
    const bend = windBend.mul(h).min(h.mul(MAX_BEND))
    const stemAt = (t: Node<'float'>) =>
      asVec3(
        root
          .add(vec3(0, h.mul(t).mul(upright), 0))
          .add(pushDir.mul(h.mul(t).mul(0.92).mul(flat)))
          .add(windDir.mul(bend.mul(t.mul(t))).mul(upright))
          .add(bladeFwd.mul(t.pow(CURVE_POW).mul(CURVE).mul(h)).mul(upright).mul(limber))
          .add(splay.mul(t.mul(t)).mul(h).mul(upright)),
      )
    const stemDir = (t: Node<'float'>) => {
      const d0 = vec3(0, h.mul(upright), 0)
        .add(pushDir.mul(h.mul(0.92).mul(flat)))
        .add(windDir.mul(bend.mul(t).mul(2)).mul(upright))
        .add(bladeFwd.mul(t.pow(CURVE_POW - 1).mul(CURVE_POW * CURVE).mul(h)).mul(upright).mul(limber))
        .add(splay.mul(t).mul(2).mul(h).mul(upright))
      return asVec3(d0.div(d0.length().max(1e-4)))
    }

    const plant: PlantCtx = {
      across: asFloat(side),
      along: asFloat(v),
      tag: asFloat(tag),
      angle: asFloat(partA.x),
      attach: asFloat(partA.y),
      param: asFloat(partA.z),
      stemAt,
      stemDir,
      h,
      width,
      fwd: asVec3(bladeFwd),
      r4: asFloat(r4),
      r5: asFloat(b.r5),
      drift: asFloat(b.driftLot),
      ground: asVec3(varying(groundAlbedo(terrain.paved, look, terrain.land, root, N))),
    }
    const p = species.shape(plant)

    // --- colour. The species owns its own palette; what the FIELD owns is
    //     the canopy shade, the press bruise and the light.
    const dry = asFloat(varying(b.dry))
    const vTip = asFloat(varying(v))
    const vFlat = asFloat(varying(flat))
    const vLean = asFloat(varying(leanPulse))
    const vReed = asFloat(varying(reed))
    // The canopy term: a depth in METRES above the ground, scaled by how much
    // grass is actually standing here, faded out before it can alias.
    const vAbove = asFloat(varying(p.y.sub(root.y)))
    const vCover = asFloat(varying(cover.mul(float(1).sub(smoothstep(0, CANOPY_FADE, root.sub(uCam).length())))))
    let col = asVec3(varying(species.colour(plant)))
    if (ring.plant.startsWith('blade')) {
      // The sward's own ramp: the ground's colour at the root, lifted, warmed
      // and paled toward the tip — derived, never a constant (ADR 0098).
      const groundCol = plant.ground
      const lifted = asVec3(groundCol.mul(TIP_LIFT).mul(vec3(TIP_WARM.x, TIP_WARM.y, TIP_WARM.z)))
      const tipCol = asVec3(mix(lifted, vec3(lifted.dot(vec3(LUMA.x, LUMA.y, LUMA.z))), TIP_PALE))
      const lit = asVec3(mix(groundCol, tipCol, smoothstep(0.05, 0.9, vTip).mul(TIP_MIX)))
      const sheened = asVec3(mix(lit, tipCol.mul(SHEEN_LIFT), smoothstep(0.88, 1, vTip).mul(SHEEN_MIX)))
      const tint = asVec3(mix(vec3(0.88, 1.0, 1.16), vec3(1.09, 1.0, 0.8), asFloat(varying(clump.lot))))
      const hued = asVec3(sheened.mul(asVec3(mix(vec3(1, 1, 1), tint, HUE_SWING))))
      const straw = asVec3(mix(hex(STRAW_LOW), hex(STRAW_TIP), smoothstep(0.1, 0.9, vTip)))
      const reedy = asVec3(mix(hued, hex(REED), vReed.mul(0.7)))
      col = asVec3(mix(reedy, straw, dry.mul(STRAW_MIX)))
    }
    // Canopy occlusion: toward the hue the fill is giving rather than toward
    // black — the same argument the cel ramp's lifted shade band makes.
    const occ = asFloat(float(1).sub(smoothstep(0, CANOPY_M, vAbove))).mul(vCover)
    col = asVec3(mix(col, col.mul(asVec3(look.shadeTint)).mul(CANOPY_DARK), occ))
    // Pressed plants read darker: shadowed, bruised.
    col = col.mul(float(1).sub(vFlat.mul(0.3)))

    // --- back-scatter and sheen, both the KEY's colour and both sun-gated
    const viewDir = cameraPosition.sub(positionWorld).normalize()
    const transVec = look.sunDir.add(vec3(0, 0.4, 0)).negate()
    const back = viewDir.dot(transVec).clamp(0, 1).pow(1.4)
    const leaf = asVec3(mix(col, vec3(LEAF_TRANSMIT.x, LEAF_TRANSMIT.y, LEAF_TRANSMIT.z), 0.5))
    const translucency = leaf.mul(asVec3(look.keyColor)).mul(back).mul(vTip).mul(TRANSLUCENCY)
    const halfV = look.sunDir.add(viewDir).normalize()
    const sheen = halfV.y
      .clamp(0, 1)
      .pow(20)
      .mul(smoothstep(0.65, 1, vTip))
      .mul(TIP_SHEEN)
      .mul(vLean.mul(SHEEN_GUST).add(0.4))
    const glow = translucency
      .add(asVec3(look.keyColor).mul(sheen))
      .mul(look.day)
      .mul(cloudShade(look, positionWorld.xz))
      .clamp(0, GLOW_MAX)

    // THE NORMAL: the terrain's, leaned out by the species' own `tilt` (whose
    // declaration in `plants.view.ts` says why it is mostly zero). Which way
    // OUT is depends on the part: a tube leans along its azimuth, everything
    // else across its own width.
    const around = asVec3(widthAxis.mul(partA.x.cos()).add(bladeFwd.mul(partA.x.sin())))
    const tiltDir = asVec3(tag.sub(TAG.tube).abs().lessThan(0.5).select(around, widthAxis.mul(side)))
    // A FLOATING species takes the WATER's normal, not the bed's: a pad on a
    // sloping bed lit by that slope reads as a tile stuck to the bottom. Flat,
    // tilted by the wave field's own gradient where something has passed.
    const normal =
      ring.floats === true
        ? asVec3(vec3(rip !== null ? asFloat(rip.b).mul(-FLOAT_TILT) : float(0), 1, rip !== null ? asFloat(rip.a).mul(-FLOAT_TILT) : float(0)).normalize())
        : species.tilt > 0
          ? asVec3(mix(N, N.add(tiltDir.mul(TILT_SPREAD)).normalize(), species.tilt))
          : N

    const mat = makeCelMaterial({ colorNode: col, rimStrength: 0 })
    const m = mat as unknown as { positionNode: unknown; normalNode: unknown; emissiveNode: unknown }
    m.positionNode = p
    m.normalNode = transformNormalToView(normal)
    m.emissiveNode = species.glow ? glow : vec3(0, 0, 0)
    mat.side = THREE.DoubleSide

    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false // the window is camera-relative inside the shader
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.visible = false
    view.scene.add(mesh)
    return { lat, mesh }
  }

  /** The rings this tier draws and the dispatch lists over them — built in
   *  `setTier`, not per frame (that was three arrays a frame for a list that
   *  changes on a menu click). */
  let active: LatticeRing[] = []
  let arms: ComputeNode[] = []
  let scatters: ComputeNode[] = []
  let caps: ComputeNode[] = []

  let tierDensity = 0
  return {
    update(dt): void {
      if (active.length === 0) return
      uTime.value += dt
      driveCells(active, uCam.value)
      // Arm every ring's arguments, scatter into them, then clamp. Each stage
      // is ONE call with every ring in it — the renderer's array form puts
      // them in a single pass — and the three stages are three passes, because
      // a pass boundary is the ordering guarantee the cap depends on.
      computeView(view, arms)
      computeView(view, scatters)
      computeView(view, caps)
    },
    setTier(q: Quality, row: number): void {
      const g = GRASS_TIERS[Math.min(GRASS_TIERS.length - 1, Math.max(0, row))]!
      // The effective density decides three things: how many blades a ring
      // grows, which rings exist (`Ring.minGrass`), and whether there is a
      // field at all.
      tierDensity = q.grass * g.density
      uDensity.value = tierDensity
      cull.reach.value = g.reach
      // `press.enabled` is NOT set here — the water reads the field too, and
      // `environment.view.ts` owns the answer where both readers are visible.
      active = []
      for (let t = 0; t < RINGS.length; t++) {
        const wanted = tierDensity > 0 && RINGS[t]!.minGrass <= tierDensity
        let b = built[t]
        if (wanted && b === undefined) {
          b = buildRing(t)
          built[t] = b
        }
        if (b === undefined) continue
        b.mesh.visible = wanted
        if (!wanted) continue
        // The window follows the row's reach, so `Sparse` walks fewer cells
        // rather than rejecting more of them.
        b.lat.setWindow(windowFor(RINGS[t]!.w, g.reach))
        active.push(b.lat)
      }
      arms = active.map((r) => r.arm)
      scatters = active.map((r) => r.scatter)
      caps = active.map((r) => r.cap)
    },
    setWind(scale: number): void {
      uWindScale.value = scale
    },
  }
}
