import * as THREE from 'three'
import { IndirectStorageBufferAttribute, StorageTexture } from 'three/webgpu'
import {
  Fn,
  If,
  atomicAdd,
  atomicAnd,
  atomicMin,
  attribute,
  cameraPosition,
  color,
  float,
  fract,
  instanceIndex,
  int,
  ivec2,
  mix,
  mx_fractal_noise_float,
  positionWorld,
  smoothstep,
  storage,
  texture,
  textureStore,
  transformNormalToView,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { ComputeNode, Node } from 'three/webgpu'
import type { View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { cloudShade, crackAt, dryField, grassOnSlope, groundAlbedo, landSample, pavedWeight, type TerrainView } from './terrain.view'
import { pressAt, type PressField } from './press.view'
import { GRASS_TIERS, type Quality } from './quality.view'
import { PLANTS, TAG, type PlantCtx } from './plants.view'
import { asFloat, asVec2, asVec3 } from './tsl.view'

/**
 * THE GRASS (ADR 0094, rebuilt in ADR 0098) — a field of blades that is
 * nowhere in the sim and costs the CPU a few uniform writes a frame.
 *
 * ── The dust's trick, planted ──
 *
 * `dust.view.ts` draws motes as a lattice folded around the camera; a blade
 * is the same idea with the fold done in LATTICE INDICES. Cell `(ix, iz)` of
 * a W×W window whose corner is the camera's own cell owns a blade, and
 * everything about it — its jitter, height, lean, whether it exists — is a
 * hash of the ABSOLUTE cell it stands in. Walk one cell east and the field
 * does not move, the window over it does.
 *
 * A blade plants itself on the terrain's height texture (four exact texels,
 * bilinear in the shader) and takes the TERRAIN's normal as its own —
 * Breath of the Wild's grass and Ghost of Tsushima's both light blades with
 * the ground's normal, which is what makes a field read as one surface under
 * the cel bands rather than as ten thousand cards.
 *
 * ── THE GPU DECIDES HOW MANY (ADR 0098) ──
 *
 * The first cut drew one instance per lattice cell and collapsed the dead
 * ones to a point. Measured: 79,028 instances and 917k vertices a frame to
 * put ~19,000 blades on the ground, of which ~8,100 were ever in front of
 * the camera. Three leaks, stacked — a square window over a circular ring, a
 * density mask that kills half of what is left, and no view culling at all
 * on a field that does not cast shadows and is therefore drawn for exactly
 * one camera.
 *
 * So the lattice is walked by a COMPUTE now. Per cell it decides the blade
 * exists, tests it against the camera's cone, and — if it survives —
 * `atomicAdd`s itself a slot, writes its cell into a record texture, and
 * bumps the `instanceCount` of an indirect draw. The vertex shader reads its
 * cell out of that texture and shapes a blade that is certainly alive and
 * certainly in view. Three dispatches a tier (arm, scatter, cap); the draw is
 * `drawIndexedIndirect` and the CPU never learns the count.
 *
 * The budget freed is spent on DENSITY: the near ring went from 0.36 m cells
 * to 0.15 m, which is 5.75× the lattice, and still draws fewer vertices than
 * the old one did.
 *
 * ── CLUMPS (ADR 0098) ──
 *
 * Sucker Punch's first grass "looked like a golf course", and more randomness
 * made it messy rather than natural: real fields are not random, they are
 * CLUMPY. Ours had nothing at clump scale at all — the tuft waves below are
 * 8–10 m, the macro patch is 40 m, the land map is 29–91 m, and under all of
 * that the only variation was an uncorrelated per-cell hash at 0.36 m. The
 * band between 0.4 m and 8 m, which is exactly where a clump lives, was
 * empty.
 *
 * `clumpAt` fills it: a jittered Voronoi at `CLUMP_M`, whose nearest centre
 * PULLS the blade's root toward it (this is the part that physically bunches
 * blades), sets a shared height and lean, hands out the colour lot, and
 * thins to nothing at the clump's rim so the ground between clumps is
 * genuinely bare. One clump in seven grows nothing at all.
 *
 * ── What else breaks the uniformity ──
 *
 * The land map says where: dirt has no grass, a stand's floor has little,
 * the wet lowland grows tall and reedy, flowers keep to their patches.
 * Tufts: a sum of three sine waves raises height and density into meadow
 * swells, and blades on a swell's flank splay outward down its analytic
 * gradient. Height zones: a 120 m noise makes tall meadows and cropped
 * ground. Straw: the ground's dry field bleaches whole swathes. Patches: a
 * 40 m field that now reaches ZERO, so a meadow has bald ground in it.
 *
 * Wind is a slow fractal field on the world's `windPhase` plus a fast
 * flutter, swelled by a gust; a travelling one-way LEAN bows the field over
 * and lets it spring back. Bodies press it flat through the press field
 * (`press.view.ts`) — one tap — so a trail stays down behind a walker.
 *
 * ── Colour, and why none of it is a constant any more ──
 *
 * A blade's root IS `groundAlbedo`, which is what makes blades thinning with
 * distance land on the same green the bare ground carries on with. That
 * contract used to be spent by the tip: at v = 1 a blade was 22% ground and
 * 78% two hard-coded yellow-greens, and the two LIGHT terms — back-scatter
 * and the tip sheen — were constants too, so a red moon put cream glints on
 * green transmission. Now the tip is the root's own colour lifted and
 * warmed, the sheen is the KEY's colour (a highlight is the light's colour,
 * always), and the back-scatter is the key transmitted through the leaf. The
 * field follows a mood instead of fighting it.
 *
 * Occlusion at the root is a DEPTH IN THE CANOPY, not a fraction of a blade:
 * see `CANOPY_M`.
 */

export interface Ring {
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
  /** Cells per side of the window, metres per cell. */
  w: number
  spacing: number
  /** Share at quality 1, before the ground's own mask. */
  density: number
  /** Coming up over `[in0, in1]` m from the camera, gone over `[out0, out1]`. */
  in0: number
  in1: number
  out0: number
  out1: number
  /** The record texture's size, in blades. Must exceed what the ring can
   *  produce with the cone cull OFF (a camera pointing straight down) at the
   *  richest Grass row, or `atomicMin` clips the field. */
  cap: [number, number]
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
}

/** A band of the drift field, with soft edges — at a boundary neither
 *  species is fully on, which is what a real drift edge looks like. */
const band = (g: GateCtx, lo: number, hi: number) =>
  asFloat(smoothstep(lo - 0.06, lo + 0.03, g.drift)).mul(float(1).sub(smoothstep(hi - 0.03, hi + 0.06, g.drift)))

/** THE SWARD — where ordinary grass grows: off the rock, off the dirt, thin
 *  under a stand, and through the tarmac only where it has cracked. */
const sward = (g: GateCtx) =>
  float(1)
    .sub(smoothstep(0.2, 0.7, g.bare))
    .mul(float(1).sub(g.forest.mul(FOREST_THIN)))
    .mul(float(1).sub(g.paved.mul(float(1).sub(g.crack.mul(CRACK_GRASS)))))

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
  { plant: 'blade', habitat: sward, w: 360, spacing: 0.15, density: 1, in0: 0, in1: 0, out0: 15, out1: 26, cap: [256, 176] },
  { plant: 'bladeMid', habitat: sward, w: 360, spacing: 0.3, density: 0.95, in0: 12, in1: 24, out0: 42, out1: 53, cap: [256, 176] },
  { plant: 'bladeFar', habitat: sward, w: 346, spacing: 0.55, density: 0.9, in0: 36, in1: 50, out0: 78, out1: 89, cap: [256, 144] },

  // --- the wood floor. Bracken is the biggest absence the field had: a wood
  //     without a fern layer reads as trees standing on a lawn.
  {
    plant: 'fern',
    // …and NOT on bare earth: the plaza's worn skirt carries a high forest
    // field beside it, and bracken standing in mud reads as a mistake.
    habitat: (g) => smoothstep(0.34, 0.68, g.forest).mul(float(1).sub(g.paved)).mul(float(1).sub(smoothstep(0.28, 0.62, g.bare))),
    w: 116, spacing: 0.45, density: 0.85, in0: 0, in1: 0, out0: 19, out1: 25, cap: [128, 96],
  },

  // --- the wet lowland, whose entire flora until now was recoloured grass
  {
    plant: 'cattail',
    habitat: (g) => smoothstep(0.44, 0.72, g.moist).mul(float(1).sub(g.paved)),
    w: 100, spacing: 0.6, density: 0.5, in0: 0, in1: 0, out0: 22, out1: 29, cap: [128, 96],
  },

  // --- worn ground and the tracks. Thistles want a reason to be somewhere,
  //     and disturbed earth is the reason: this is the ring that makes a
  //     dirt track read as a path people wore rather than a brown stripe.
  {
    plant: 'thistle',
    habitat: (g) => smoothstep(0.22, 0.58, g.bare).mul(float(1).sub(g.paved.mul(0.85))),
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
    w: 128, spacing: 0.42, density: 0.9, in0: 0, in1: 0, out0: 15, out1: 21, cap: [128, 64],
  },
  {
    plant: 'umbel', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0.28, 0.5)),
    w: 128, spacing: 0.42, density: 0.62, in0: 0, in1: 0, out0: 17, out1: 23, cap: [128, 64],
  },
  {
    plant: 'spike', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0.5, 0.72)),
    w: 116, spacing: 0.46, density: 0.4, in0: 0, in1: 0, out0: 18, out1: 24, cap: [128, 64],
  },
  {
    plant: 'globe', drift: true,
    habitat: (g) => bloomAt(g).mul(band(g, 0.72, 1)),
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
const WIND_DIR = new THREE.Vector2(0.857, -0.514)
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
/**
 * THE CONE CULL — grass is drawn for ONE camera, so it may be culled to one.
 *
 * The field casts no shadows (`castShadow = false`), which is what makes this
 * legal: there is no second pass that needs the blades this one throws away.
 * The test is a cone in the horizontal plane rather than a real frustum,
 * because the numbers that matter are cheap ones — the azimuth spread of the
 * camera's four corner rays, measured on the CPU each frame, plus a margin.
 *
 * `CULL_MARGIN` covers what the cone approximation and the blade's own bend
 * do not: a blade rooted just outside the cone can lean up to 0.85 of its
 * height into view. `CULL_KEEP` keeps everything very near the camera, where
 * the azimuth of a root is unstable and the saving is nil. A camera looking
 * straight down (the studio's plan view) has no meaningful azimuth at all and
 * turns the test off — `driveCull` sets the cosine to −1.
 */
const CULL_MARGIN = 0.35
const CULL_KEEP = 4
/** Below this the camera's forward has no azimuth worth testing. */
const CULL_FLAT = 0.15
/** The indirect draw's five u32s: WebGPU's `drawIndexedIndirect` arguments,
 *  `[indexCount, instanceCount, firstIndex, baseVertex, firstInstance]`. */
const DRAW_ARGS = 5
const ARG_INDEX_COUNT = 0
const ARG_INSTANCE_COUNT = 1

export interface Grass {
  update(dt: number): void
  /** The preset's share and the Grass row's own reach and density. */
  setTier(q: Quality, row: number): void
  /** The mood's wind, as the same multiple the dust and mist use. */
  setWind(scale: number): void
}

/** The record a surviving blade leaves for the vertex shader: its LOCAL cell
 *  in the window, which is all the shader needs to rebuild it (and the only
 *  thing that fits a half float — an absolute cell at the map's edge is over
 *  2048 and stops being exact). RG of an RGBA16F, loaded never sampled. */
function recordTexture(w: number, h: number): StorageTexture {
  const t = new StorageTexture(w, h)
  t.type = THREE.HalfFloatType
  t.format = THREE.RGBAFormat
  t.generateMipmaps = false
  // A Texture's default is to flip on upload; a storage texture is written by
  // coordinate and read by coordinate, and those must agree.
  t.flipY = false
  t.minFilter = THREE.NearestFilter
  t.magFilter = THREE.NearestFilter
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.ClampToEdgeWrapping
  return t
}

const hex = (h: number): Node<'vec3'> => asVec3(color(h))
const LUMA = new THREE.Vector3(0.299, 0.587, 0.114)

export function makeGrass(view: View, terrain: TerrainView, press: PressField): Grass {
  const hm = terrain.heightMap
  const look = terrain.look
  const uDensity = uniform(0)
  const uReach = uniform(1)
  const uWindScale = uniform(1)
  const uTime = uniform(0)
  /** The camera, for the compute — which has no `cameraPosition` of its own,
   *  and must agree with the draw to the metre or blades pop at the rim. */
  const uCam = uniform(new THREE.Vector3())
  const uFwd = uniform(new THREE.Vector2(0, 1))
  const uCos = uniform(-1)
  const heightTex = texture(hm.texture)

  /** Four exact texels, bilinear — the grid's column-major layout is width nz
   *  (along z) by height nx (along x), see `HeightMap`. Returns the height and
   *  the two slopes so the normal costs nothing extra. Reads go through the
   *  node (`.load`), never `textureLoad(node.value, …)`: that bakes the
   *  placeholder texture in and a rebind never reaches it — the field floated. */
  const groundAt = (xz: Node<'vec2'>) => {
    const fx = xz.x.sub(hm.origin.x).div(hm.size.x).mul(hm.samples.x.sub(1))
    const fz = xz.y.sub(hm.origin.y).div(hm.size.y).mul(hm.samples.y.sub(1))
    const jx = fx.floor().clamp(0, hm.samples.x.sub(2))
    const iz = fz.floor().clamp(0, hm.samples.y.sub(2))
    const tx = fx.sub(jx).clamp(0, 1)
    const tz = fz.sub(iz).clamp(0, 1)
    const j0 = int(jx)
    const i0 = int(iz)
    const h00 = heightTex.load(ivec2(i0, j0)).r
    const h01 = heightTex.load(ivec2(i0.add(1), j0)).r
    const h10 = heightTex.load(ivec2(i0, j0.add(1))).r
    const h11 = heightTex.load(ivec2(i0.add(1), j0.add(1))).r
    const hx0 = asFloat(mix(h00, h10, tx))
    const hx1 = asFloat(mix(h01, h11, tx))
    const h = asFloat(mix(hx0, hx1, tz))
    const cellX = hm.size.x.div(hm.samples.x.sub(1))
    const cellZ = hm.size.y.div(hm.samples.y.sub(1))
    const dhdx = asFloat(mix(h10.sub(h00), h11.sub(h01), tz)).div(cellX)
    const dhdz = hx1.sub(hx0).div(cellZ)
    return { h: h.add(hm.baseY), normal: vec3(dhdx.negate(), 1, dhdz.negate()).normalize() }
  }

  const hash2 = (p: Node<'vec2'>) => fract(p.dot(vec2(127.1, 311.7)).sin().mul(43758.5453))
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
        bestD = asFloat(closer.select(d, bestD))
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
  const bladeAt = (tier: Ring, camCell: Node<'vec2'>, lx: Node<'float'>, lz: Node<'float'>) => {
    const ix = camCell.x.add(lx).sub(tier.w / 2)
    const iz = camCell.y.add(lz).sub(tier.w / 2)
    const cell = vec2(ix, iz)
    const r1 = hash2(cell)
    const r2 = hash2(cell.add(vec2(7.3, 1.1)))
    const r3 = hash2(cell.add(vec2(3.9, 9.7)))
    const r4 = hash2(cell.add(vec2(17.2, 5.5)))
    // A FIFTH lot, and it has to be: `r3` is the aliveness roll, so every
    // plant that exists has an r3 below its own `want` — a heavily biased
    // number that read as "four flowers in five have gone over" the first
    // time it was used for anything else.
    const r5 = hash2(cell.add(vec2(2.6, 28.1)))
    // Where the lattice puts it, and where its clump pulls it to. Density is
    // judged at the LATTICE position — that is the one that is uniform over
    // area, and the pull must not be allowed to change how many blades exist.
    const latticeXZ = vec2(ix.add(r1).mul(tier.spacing), iz.add(r2).mul(tier.spacing))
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
    const ring = smoothstep(tier.in0, tier.in1 + 1e-3, d).mul(
      float(1).sub(smoothstep(float(tier.out0).mul(uReach), float(tier.out1).mul(uReach), d)),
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
    const drift = tier.drift
      ? spread(asFloat(mx_fractal_noise_float(rootXZ.mul(1 / DRIFT_KIND_M).add(vec2(5.1, 23.7)), 2, 2, 0.5)))
      : float(0)
    const driftLot = tier.drift
      ? spread(asFloat(mx_fractal_noise_float(rootXZ.mul(1 / DRIFT_LOT_M).add(vec2(41.3, 9.4)), 2, 2, 0.5)))
      : float(0)
    const habitat = asFloat(tier.habitat({ forest, moist, bare, bloom, dry, paved, crack, drift }))

    /** How much grass is standing HERE — the SWARD's own cover, whatever
     *  this ring grows. It is what the canopy term is scaled by, and the
     *  honest answer to "is this plant in a sward or on its own", so it has
     *  to be the grass's habitat rather than the ring's. */
    const cover = asFloat(base.mul(sward({ forest, moist, bare, bloom, dry, paved, crack, drift })))
    const want = uDensity.mul(tier.density).mul(ring).mul(base).mul(habitat)

    return {
      cell, r1, r2, r3, r4, r5, rootXZ, ground, tuft, clump, cover, moist, bloom, want,
      paved, dry, driftLot, alive: r3.lessThan(want),
    }
  }

  const meshes: THREE.Mesh[] = []
  const arms: ComputeNode[] = []
  const scatters: ComputeNode[] = []
  const caps: ComputeNode[] = []
  /** One per tier: `floor(camera / spacing)`, driven on the CPU so the compute
   *  and the draw index the same lattice. */
  const camCells = RINGS.map(() => uniform(new THREE.Vector2()))

  for (let t = 0; t < RINGS.length; t++) {
    const tier = RINGS[t]!
    const camCell = camCells[t]!
    const species = PLANTS[tier.plant]!
    const geo = species.geometry()
    const [cw, ch] = tier.cap
    const capacity = cw * ch
    const indexCount = geo.getIndex()!.count
    const rec = recordTexture(cw, ch)
    const recNode = texture(rec)

    // --- the indirect draw's arguments, on the GPU. `instanceCount` starts at
    //     zero so a frame that has not run the compute yet draws nothing
    //     rather than garbage.
    const args = new Uint32Array(DRAW_ARGS)
    args[ARG_INDEX_COUNT] = indexCount
    const indirect = new IndirectStorageBufferAttribute(args, 1)
    const ind = storage(indirect, 'uint', DRAW_ARGS).toAtomic()

    // --- ARM: zero the count, one thread. The other four arguments are
    //     written once into `args` above and never touched again, so this is
    //     the only field that needs clearing between frames.
    //
    //     AND-WITH-ZERO RATHER THAN `atomicStore`, and that is a workaround
    //     rather than a flourish: r185 emits every `AtomicFunctionNode` as an
    //     expression (`let x = atomicStore(&p, 0u)`), and WGSL's `atomicStore`
    //     is the one atomic builtin that returns nothing — so the shader will
    //     not compile. `atomicAnd` returns the old value, compiles, and
    //     `x & 0` is `0`. Revisit when three emits void atomics as statements;
    //     `grass-indirect.test.ts` pins the shape so the day it changes is a
    //     failing test rather than a silent one.
    arms.push(
      Fn(() => {
        atomicAnd(ind.element(ARG_INSTANCE_COUNT), uint(0)).toStack()
      })().compute(1) as unknown as ComputeNode,
    )

    // --- SCATTER: one thread per lattice cell. The two cheap tests (is it in
    //     the ring, is it in the cone) gate everything expensive, so most
    //     threads cost a length and a dot.
    scatters.push(
      Fn(() => {
        const idx = int(instanceIndex)
        If(idx.lessThan(tier.w * tier.w), () => {
          const lx = float(idx.mod(tier.w))
          const lz = float(idx.div(tier.w))
          const ix = camCell.x.add(lx).sub(tier.w / 2)
          const iz = camCell.y.add(lz).sub(tier.w / 2)
          const r1 = hash2(vec2(ix, iz))
          const r2 = hash2(vec2(ix, iz).add(vec2(7.3, 1.1)))
          const latticeXZ = vec2(ix.add(r1).mul(tier.spacing), iz.add(r2).mul(tier.spacing))
          const to = latticeXZ.sub(uCam.xz)
          const d = to.length()
          const inRing = d
            .greaterThan(tier.in0 - 1e-3)
            .and(d.lessThan(float(tier.out1).mul(uReach)))
          const facing = to.div(d.max(1e-4)).dot(uFwd)
          const seen = facing.greaterThan(uCos).or(d.lessThan(CULL_KEEP))
          If(inRing.and(seen), () => {
            If(bladeAt(tier, camCell, lx, lz).alive, () => {
              const slot = atomicAdd(ind.element(ARG_INSTANCE_COUNT), uint(1))
              If(slot.lessThan(uint(capacity)), () => {
                const s = int(slot)
                textureStore(rec, ivec2(s.mod(cw), s.div(cw)), vec4(lx, lz, 0, 1)).toStack()
              })
            })
          })
        })
      })().compute(tier.w * tier.w) as unknown as ComputeNode,
    )

    // --- CAP: the atomic counted every survivor, including any past the
    //     record texture's last texel. Clamp, or the draw would read slots
    //     nothing wrote.
    caps.push(
      Fn(() => {
        atomicMin(ind.element(ARG_INSTANCE_COUNT), uint(capacity)).toStack()
      })().compute(1) as unknown as ComputeNode,
    )

    // --- the blade, rebuilt from the cell the compute left in the record
    const slot = int(instanceIndex)
    const recTexel = recNode.load(ivec2(slot.mod(cw), slot.div(cw)))
    const b = bladeAt(tier, camCell, asFloat(recTexel.r), asFloat(recTexel.g))
    const { rootXZ, ground, tuft, clump, cover, r1, r2, r4, moist } = b
    const root = vec3(rootXZ.x, ground.h, rootXZ.y)
    const N = ground.normal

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
    const windBend = field.mul(0.5).add(0.5).mul(WIND_AMP).add(flutter).mul(gust).add(lean).mul(uWindScale)
    const windDir = vec3(WIND_DIR.x, 0, WIND_DIR.y)

    // --- press: one tap, flatten and lie away from whatever pressed
    const pr = pressAt(press, rootXZ)
    const flat = pr.r.mul(FLAT_MAX)
    const biasA = r1.mul(6.2831853)
    const grad = vec3(pr.g, 0, pr.b).negate().add(vec3(biasA.cos(), 0, biasA.sin()).mul(PRESS_BIAS))
    const pushDir = grad.div(grad.length().max(0.0001))

    // --- splay off the swell's crown
    const splayLen = vec2(tuft.gx, tuft.gz).length()
    const splayDir = vec3(tuft.gx, 0, tuft.gz).div(splayLen.max(0.0001)).negate()
    const splay = splayDir.mul(splayLen.mul(2).clamp(0, 1).mul(TUFT_SPLAY))

    // --- THE STEM, and its DERIVATIVE.
    //
    // Everything a species hangs off the stem needs to know which way the
    // stem is pointing where it hangs, or a head sits flat to the sky while
    // its stem leans away underneath it — which is exactly what the shipped
    // flowers did. `stemDir` is the analytic derivative of `stemAt`, which is
    // both exact and cheaper than the two extra `stemAt` calls a finite
    // difference would cost.
    const h = base
    const upright = float(1).sub(flat)
    const bend = windBend.mul(h).min(h.mul(MAX_BEND))
    const stemAt = (t: Node<'float'>) =>
      asVec3(
        root
          .add(vec3(0, h.mul(t).mul(upright), 0))
          .add(pushDir.mul(h.mul(t).mul(0.92).mul(flat)))
          .add(windDir.mul(bend.mul(t.mul(t))).mul(upright))
          .add(bladeFwd.mul(t.pow(CURVE_POW).mul(CURVE).mul(h)).mul(upright))
          .add(splay.mul(t.mul(t)).mul(h).mul(upright)),
      )
    const stemDir = (t: Node<'float'>) => {
      const d0 = vec3(0, h.mul(upright), 0)
        .add(pushDir.mul(h.mul(0.92).mul(flat)))
        .add(windDir.mul(bend.mul(t).mul(2)).mul(upright))
        .add(bladeFwd.mul(t.pow(CURVE_POW - 1).mul(CURVE_POW * CURVE).mul(h)).mul(upright))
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
      flat: asFloat(flat),
      right: asVec3(widthAxis),
      fwd: asVec3(bladeFwd),
      r1: asFloat(r1),
      r2: asFloat(r2),
      r3: asFloat(b.r3),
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
    if (tier.plant.startsWith('blade')) {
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

    /**
     * THE NORMAL, and why it is mostly the ground's.
     *
     * A field lit by ONE normal is what makes it read as a surface under the
     * cel bands rather than as ten thousand cards (ADR 0094), so grass keeps
     * the terrain's outright. But a fern frond and a cattail head are objects
     * rather than surfaces, and a little of their own normal is what gives
     * them roundness — Sucker Punch's outward-tilted normals, at `tilt`,
     * which is small enough that a meadow does not turn to noise.
     */
    const around = asVec3(widthAxis.mul(partA.x.cos()).add(bladeFwd.mul(partA.x.sin())))
    const tiltDir = asVec3(tag.sub(TAG.tube).abs().lessThan(0.5).select(around, widthAxis.mul(side)))
    const normal = species.tilt > 0 ? asVec3(mix(N, N.add(tiltDir.mul(TILT_SPREAD)).normalize(), species.tilt)) : N

    const mat = makeCelMaterial({ colorNode: col, rimStrength: 0 })
    const m = mat as unknown as { positionNode: unknown; normalNode: unknown; emissiveNode: unknown }
    m.positionNode = p
    m.normalNode = transformNormalToView(normal)
    // Back-scatter is a LEAF thing: light through a thin blade. A petal is
    // already the brightest thing in the frame and a glowing one blows out.
    m.emissiveNode = species.tilt > 0.4 ? vec3(0, 0, 0) : glow
    mat.side = THREE.DoubleSide

    // The count is the indirect buffer's, not this — but three still wants a
    // number here, and a zero would take the object out of the render list
    // before the buffer was ever read.
    geo.instanceCount = capacity
    geo.setIndirect(indirect)
    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false // the window is camera-relative inside the shader
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.visible = false
    view.scene.add(mesh)
    meshes.push(mesh)
  }

  terrain.onRebind = () => {
    heightTex.value = terrain.heightMap.texture
  }

  const fwd = new THREE.Vector3()
  const corner = new THREE.Vector3()

  /**
   * The cone the compute culls to: the widest azimuth any of the camera's four
   * corner rays reaches, plus `CULL_MARGIN`.
   *
   * Corners rather than the horizontal field of view, because a camera that is
   * PITCHED spreads wider on the ground than its own fov suggests — the cone's
   * intersection with the ground plane is not the cone. Any ray too close to
   * vertical means the azimuth is meaningless (a plan view), and the test
   * turns itself off rather than guessing.
   */
  const driveCull = (): void => {
    const cam = view.camera
    uCam.value.copy(cam.position)
    cam.getWorldDirection(fwd)
    if (Math.hypot(fwd.x, fwd.z) < CULL_FLAT) {
      uCos.value = -1
      return
    }
    uFwd.value.set(fwd.x, fwd.z).normalize()
    const ty = Math.tan((cam.fov * Math.PI) / 360)
    const tx = ty * cam.aspect
    let spread = 0
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        corner.set(sx * tx, sy * ty, -1).applyQuaternion(cam.quaternion)
        if (Math.hypot(corner.x, corner.z) < CULL_FLAT) {
          uCos.value = -1
          return
        }
        const dot = (corner.x * uFwd.value.x + corner.z * uFwd.value.y) / Math.hypot(corner.x, corner.z)
        spread = Math.max(spread, Math.acos(Math.min(1, Math.max(-1, dot))))
      }
    }
    uCos.value = Math.cos(Math.min(Math.PI, spread + CULL_MARGIN))
  }

  let tierDensity = 0
  return {
    update(dt): void {
      if (tierDensity <= 0) return
      uTime.value += dt
      driveCull()
      for (let t = 0; t < RINGS.length; t++) {
        const s = RINGS[t]!.spacing
        camCells[t]!.value.set(Math.floor(uCam.value.x / s), Math.floor(uCam.value.z / s))
      }
      // Arm every tier's arguments, scatter into them, then clamp. Each stage
      // is ONE call with all four tiers in it — the renderer's array form puts
      // them in a single pass — and the three stages are three passes, because
      // a pass boundary is the ordering guarantee the cap depends on.
      view.renderer.compute(arms)
      view.renderer.compute(scatters)
      view.renderer.compute(caps)
    },
    setTier(q: Quality, row: number): void {
      const g = GRASS_TIERS[Math.min(GRASS_TIERS.length - 1, Math.max(0, row))]!
      tierDensity = q.grass * g.density
      uDensity.value = tierDensity
      uReach.value = g.reach
      press.enabled = tierDensity > 0
      for (const m of meshes) m.visible = tierDensity > 0
    },
    setWind(scale: number): void {
      uWindScale.value = scale
    },
  }
}
