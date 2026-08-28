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
