/**
 * THE PALETTE — what this world's land and water are MADE OF, as data.
 *
 * `mood.view.ts` holds the LIGHT as a table and argues, at length, why: a look
 * written as literals at the point of use is fine while there is one look and
 * becomes a diff nobody can read the moment there are two. The SURFACES were
 * the other half of that same argument and had never been made: every colour
 * the ground and the water are was a module constant in the shader that draws
 * them, so "what does a marsh look like" had no answer that was not an edit to
 * `terrain.view.ts` and `water.view.ts`.
 *
 * So the same shape, one level down. A `Palette` is what a BIOME is:
 *
 *   `ground` — the greens, the rock, the earth, and the bed under a pool
 *   `water`  — the body's two stops, how fast it turns, and how much of the
 *              picture is the mirror
 *
 * ── WHY THE NUMBERS AND NOT JUST THE COLOURS ──
 *
 * Because "what colour is this water" is not the question. A Caribbean lagoon
 * and a peat pool differ far more in `absorb` — how many metres of it you can
 * see through — than in any hex. Water's colour is what is LEFT after the
 * depth has taken the rest, so the absorption is the identity and the hex is
 * the residue. The rule for what belongs here: a field is in the palette if a
 * different biome would answer it differently, and stays in the shader if it
 * is about HOW the thing is drawn. `absorb` is here; the ripple's scale is not.
 *
 * ── WHY IT IS A MODULE CONSTANT AND NOT A PARAMETER ──
 *
 * Because that is already how this world says everything else about itself:
 * `content/world/terrain.ts` exports `TERRAIN` and six files import it. The
 * colours are read once, when the node graphs are built, and baked — there is
 * nothing per-frame to thread and nothing to rebuild. A second environment is
 * a second literal here and a second `PALETTE` line; a world with two
 * different waters in it (a mere and a peat bog) is the next step and wants
 * the water block on a per-pool uniform, which is `TerrainStamp.lilies`'
 * shape and is deliberately not paid for until something needs it.
 *
 * No `three` in this file, on purpose and for the reason `mood.view.ts` has
 * none: every value is a plain number or an sRGB hex, so
 * `site/test/palette.test.ts` can walk it in node and assert the things that
 * must be true of a biome.
 *
 * And `.view.ts`, which is load-bearing rather than cosmetic: a plain `.ts`
 * under `content/` is the DETERMINISM DOMAIN, so the checker would fold every
 * hex here into the CONTENT stamp and a colour tweak would refuse to join a
 * running hub. A palette is a picture, not sim state.
 */

/** The land: every colour `groundAlbedo` mixes between, and the bed under a
 *  pool. Widths, scales and thresholds are NOT here — see the header. */
export interface GroundPalette {
  /** The lot's tarmac, and the moss that is taking it. */
  paved: number
  moss: number
  /** The two greens the field mixes on the macro noise — a warm yellow-green
   *  and a cooler blue-green — plus the pale mottle and the wet lowland. */
  grassWarm: number
  grassCool: number
  grassPale: number
  grassWet: number
  /** Bare earth, its crumbly pale, the forest floor's litter, and wet mud. */
  dirt: number
  dirtPale: number
  litter: number
  mud: number
  /** Sun-bleached straw for the dry swathes. */
  straw: number
  /** Rock where the slope breaks, in two values so the macro noise shows. */
  rockDark: number
  rockLight: number
  /** What the high rim bleaches toward. */
  alpine: number
  /** THE BED under a pool: silt at the waterline, and what it becomes with
   *  depth — plus the metres over which it gets there. A clear tarn's bed
   *  stays visible for two of them; a peat pool's is gone in a hand. */
  bed: number
  bedDeep: number
  bedDeepM: number
  /** The pale silt mottle either side of the waterline. */
  silt: number
  /** WEED under the surface — the dark ragged beds a lowland pool grows on
   *  its shelf, and how much of that shelf they take. Nothing draws a weed
   *  bed as geometry: it is the bed's own colour going dark in patches, which
   *  is what it looks like through half a metre of water anyway. */
  weed: number
  weedCover: number
  /** How far the ground darkens where it is wet — the strip above the line. */
  wetDarken: number
}

/** The water: what it IS. How it is DRAWN is `water.view.ts`. */
export interface WaterPalette {
  /** The body's two stops — over the shelf, and past `deepFrom`. Both are
   *  LIT by the mood and leaned toward the sky's own hues in the graph. */
  shallow: number
  deep: number
  /** What the bed loses coming up through the water — a cast, not a colour. */
  seenTint: number
  /** Foam at the shore. A lake's is white; a pond's is a dirty wrack line. */
  foam: number
  /** SCUM — the algal film a still, rich pool grows on its shallows, and how
   *  much of them it takes (0 none … 1 paved with it). The single most
   *  "pond" thing on the surface, and it is one noise. */
  scum: number
  scumCover: number
  /**
   * How far the body borrows the SKY's own hue — the deep from `sky`, the
   * shelf from `horizon`.
   *
   * A palette field and not a constant because what it does depends entirely
   * on how saturated the body is, which is the biome's business. At 0.3 (the
   * lagoon's) a saturated turquoise stays turquoise and merely warms or cools
   * with the hour. A near-neutral dark body has no hue of its own to defend,
   * so 0.3 of a noon sky IS its hue — seen from the air the first cut of this
   * palette came out slate BLUE, which is the exact failure it was written to
   * end.
   */
  skyLean: number
  /**
   * ABSORPTION per metre — the identity of the water, see the header. The
   * body reaches `deep` as `1 − e^(−(depth − deepFrom)·absorb)`: at 0.95 a
   * lagoon still shows its floor at two metres, at 1.9 a lowland pool is
   * gone in one.
   */
  absorb: number
  deepFrom: number
  /** The shelf: the metres of depth over which the bed seen through the
   *  surface gives way, and how much of it the shelf colour may take. */
  shelfM: number
  shelfShow: number
  /** Alpha on the tier with no scene copy, at the shelf and in the deep. */
  alphaShallow: number
  alphaDeep: number
  /** How much of a grazing look is the mirror, and how far the mirror is
   *  tinted by the body (coloured glass). The murkier the water the MORE of
   *  the picture the mirror is — you cannot see in, so the surface is all
   *  there is — and the LESS it should be tinted, because a dark body has
   *  little colour to lend and tinting hard just makes a grey plate. */
  reflectMax: number
  reflectTint: number
  /** Light on the bed, by day. Turbid water scatters it out before it lands. */
  caustics: number
  /** The shore's foam: how far in the band reaches (m), how opaque it gets,
   *  and how far it whitens the surface under it. */
  foamDepth: number
  foamAlpha: number
  foamMix: number
}

export interface Palette {
  /** The `?palette=`-shaped name, for an ADR and a test to quote. */
  id: string
  ground: GroundPalette
  water: WaterPalette
}

/**
 * THE MEADOW — a temperate lowland bowl gone to seed, which is the only world
 * this game has: rolling grass over an abandoned plaza, birch and pine in
 * stands, ash paths, a stone rim.
 *
 * ── The water in it, and why it changed (ADR 0127) ──
 *
 * It was a Breath of the Wild lagoon: `0x3ec4b4` over `0x1a4f95` at 0.95/m of
 * absorption. Seen from the air at noon the mere read as a Caribbean atoll
 * dropped in an English field — a saturated cyan ring round a sapphire middle
 * — and the reason is not the hexes, it is the ABSORPTION. At 0.95/m a shelf
 * two metres deep still shows its floor, so the bright shallow survives all
 * the way out to the drop and paints the ring. Hyrule's lakes are that clear
 * because Hyrule is a fantasy-tropical place; a lowland pool in a meadow is
 * eutrophic — algae, silt, leaf tannin — and you cannot see a hand into it.
 *
 * So the depth ramp's JOB is inverted here. It used to add saturation and
 * swing the hue from cyan to blue, which is an OCEAN's behaviour and comes
 * from pure water's absorption spectrum over tens of metres a 3.4 m pond
 * never accumulates. Now it takes saturation and value AWAY: the first hand
 * is bed, the shelf is a dull olive, and the middle is a near-black green the
 * eye cannot enter. Which means the picture is carried by the MIRROR — hence
 * `reflectMax` up and `reflectTint` down — and that is exactly what a pond
 * looks like: you do not see water, you see the sky lying on it.
 */
export const MEADOW: Palette = {
  id: 'meadow',
  ground: {
    // The old slab's tone, kept so the buildings still sit on the lot they
    // were built on.
    paved: 0x4a5548,
    moss: 0x5b6a41,
    // The cel ramp's lifted shade (0.45) is what makes the cool green read as
    // shadowed grass rather than as mud.
    grassWarm: 0x7fa142,
    grassCool: 0x4f7d3a,
    grassPale: 0x9fae58,
    grassWet: 0x4a6d3c,
    dirt: 0x7a6448,
    dirtPale: 0x968060,
    litter: 0x4f5a34,
    mud: 0x5a4f3a,
    // An olive tan rather than gold: at 0xc9b35c the dry swathes read as
    // painted yellow lakes from the air.
    straw: 0xb3a566,
    rockDark: 0x605c56,
    rockLight: 0x8b857a,
    alpine: 0xb8b9ae,
    // The bed is a dark silt, cooler than the mud the land map already
    // paints. It goes to `bedDeep` inside a metre now rather than two: what
    // is under a eutrophic pool at knee depth is already invisible, and a bed
    // that stayed legible to 2.2 m was half of what made the shelf read as a
    // lagoon floor.
    bed: 0x4d5a4a,
    bedDeep: 0x2f3d3c,
    bedDeepM: 1,
    silt: 0x9a8f78,
    // Weed: darker and greener than the bed, on a bit over half the shelf.
    // Ragged dark shapes under the surface are what says a pool is ALIVE —
    // a clean bed is a swimming pool's.
    weed: 0x2c3a24,
    weedCover: 0.55,
    wetDarken: 0.72,
  },
  water: {
    shallow: 0x6d7a49,
    deep: 0x212b23,
    seenTint: 0x9aa668,
    foam: 0xdcd6c2,
    scum: 0x4e5b2b,
    scumCover: 0.34,
    skyLean: 0.1,
    absorb: 1.9,
    deepFrom: 0.15,
    shelfM: 0.35,
    shelfShow: 0.55,
    alphaShallow: 0.62,
    alphaDeep: 0.97,
    reflectMax: 0.6,
    reflectTint: 0.3,
    caustics: 0.1,
    foamDepth: 0.16,
    foamAlpha: 0.55,
    foamMix: 0.6,
  },
}

/**
 * The palette this world wears. A second environment is a second literal
 * above and this line pointing at it — the same way `TERRAIN` is the recipe
 * this world is built from and a different world is a different recipe.
 */
export const PALETTE: Palette = MEADOW
