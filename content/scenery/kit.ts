import type { PartDef, PrimGeom, Q4, V3 } from '@schizo/engine'

/**
 * SCENERY — what the plaza is built out of, and the two things every building
 * was copying before this file existed.
 *
 * The folders beside this one are all one kind of thing: fixed, unstreamed
 * geometry with no script and (mostly) no view. P1 makes each of them a
 * copy-portable unit that may not import a sibling, so anything two of them
 * shared had to be re-typed — the prim factory in six files, and nine colour
 * literals across five, one of them in all five. This is the category kit P3
 * says that belongs in.
 *
 * What is NOT here: a building's own wall, cladding and roof. Those are what
 * tell the warehouse from the office at a glance, and a shared "wall grey"
 * would be the four of them becoming one building in four sizes.
 */

/**
 * THE SEEDED GENERATORS the grown scenery shares — in the SIM domain since
 * ADR 0120, because a rock's collider is now built from the same shape its
 * skin is, and the shape is grown from these. mulberry32 and a coherent 3-D
 * value noise; integer hashing and IEEE arithmetic only (D1). `kit.view.ts`
 * re-exports them for the skins that only draw.
 */
export function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hash3 = (ix: number, iy: number, iz: number): number => {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 1274126177)) >>> 0
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const smooth = (t: number): number => t * t * (3 - 2 * t)
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Coherent 3D value noise in [0, 1) — the snake's rock crag, verbatim. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  const ux = smooth(x - ix)
  const uy = smooth(y - iy)
  const uz = smooth(z - iz)
  const c00 = lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux)
  const c10 = lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux)
  const c01 = lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux)
  const c11 = lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux)
  return lerp(lerp(c00, c10, uy), lerp(c01, c11, uy), uz)
}

/**
 * μ for built surfaces.
 *
 * 0.8 throughout, and it is a plaza-wide fact rather than a per-building one:
 * a pawn should not find one shed slipperier than the next, and the vehicles'
 * grip model is tuned against it (`vehicles/kit.ts`).
 */
const FRICTION = 0.8

/**
 * A fixed scenery prim.
 *
 * `rot` is optional because most scenery is axis-aligned; the three files that
 * never rotate anything simply omit it.
 */
export const prim = (geometry: PrimGeom, pos: V3, color: number, rot?: Q4): PartDef => ({
  geometry,
  pos,
  rot,
  fixed: true,
  friction: FRICTION,
  color,
  surface: surfaceOfTone(color),
})

/**
 * What a bullet finds a prim to be made of (schizo ADR 0021's tag, read
 * render-side for sparks/chips/holes). In this palette the TONE already IS
 * the material — steel is steel, planks are wood — so the surface is
 * inferred from it rather than asked for at ninety call sites. A building's
 * own local colour (brick, cladding) falls through to 'concrete', which is
 * what an unrecognised piece of a shed most plausibly is.
 */
export function surfaceOfTone(color: number): string {
  switch (color) {
    case TONE.steel:
    case TONE.steelDark:
    case TONE.lip:
    case TONE.roof:
      return 'metal'
    case TONE.plank:
    case TONE.cargo:
      return 'wood'
    case TONE.glass:
      return 'glass'
    default:
      return 'concrete'
  }
}

/**
 * The tones more than one building uses.
 *
 * ⚠ `steel` and `steelDark` are two names for one role — the warehouse, car
 * park and platform use the first, the office and workshop the second, and
 * both were called `STEEL` in their own files. That reads as drift rather than
 * a decision, but collapsing them is a VISIBLE change to three buildings and
 * wants eyes (RULES C2/C3), so it is recorded here rather than fixed. PLAN
 * carries it.
 */
export const TONE = {
  /** Clerestory ribbons, person doors, stairwell glazing. */
  glass: 0x46525e,
  /** The poured floor inside a shed — warehouse, office, workshop. */
  floor: 0x9b968c,
  /** An outdoor structural deck — the car park's levels, the platform's top.
   *  Lighter and greyer than `floor`: weathered rather than swept. */
  deck: 0x8d8a82,
  /** Blue-grey structure: columns, rafters, posts, rails. */
  steel: 0x64707c,
  /** See the warning above. */
  steelDark: 0x5c6670,
  /** Safety yellow. EVERY grabbable lip, rail and edge on the map wears it —
   *  it is the one colour that means "you can hold this", so it is the one a
   *  new building must not invent its own version of. */
  lip: 0xd7b23a,
  /** Dark roof panels, fascia, roof kit. */
  roof: 0x5f5b54,
  /** Shelf planks and pallet stacks. */
  plank: 0x8a6a43,
  /** Cardboard tan, a shade off the pallets. */
  cargo: 0xb0916b,
} as const
