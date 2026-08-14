/**
 * The body model — size & shape as data.
 *
 * ONE canonical humanoid (the 1.75 m pawn, matching the rig's BoneDef pivots
 * and the pawn tuning) plus a per-region MORPH → derived `BodyDims` that every
 * layer reads: the sim capsule + mass, the movement tuning, the rig skeleton,
 * the standing doll, and the world interactions (seat, cliff-hang). Nothing
 * hard-codes 1.75 m; it reads dims derived from the live morph.
 *
 * This mechanic existed in the ancestor (schizo ADR 0006), was deleted at the
 * schizo fork (its schizo ADR 0025 — "one body size", machinery for games we are not
 * building), and is back deliberately ([ADR 0007](../../../docs/decisions/0007-bodies-come-in-sizes.md)).
 * What survived the deletion was the anthropometry below, which was always the
 * useful part and is why coming back was a port rather than a rewrite.
 *
 * Determinism domain (imported by sim/def code): IEEE-exact arithmetic only —
 * no Math.sin/cos/random/Date. `deriveBodyDims` is a pure function of the
 * morph, so every replica computes identical dims from the same replicated
 * morph. See docs/determinism.md.
 */

import type { V3 } from './math'

/** A per-region scale. `len` runs the segment along the limb; `wid` swells it
 *  sideways (girth). Both default 1. */
export interface RegionScale {
  len: number
  wid: number
}

/**
 * Per-region body morph. `height`/`girth` are GLOBAL multipliers layered on
 * top of the per-region scales, so a world can drive one axis (tall/short via
 * `height`, fat/skinny via `girth`) or sculpt each region. Everything defaults
 * to 1 = the canonical body; a partial morph is completed by `normalizeMorph`.
 */
export interface BodyMorph {
  height: number
  girth: number
  torso: RegionScale
  arm: RegionScale
  leg: RegionScale
  /** Head is ~uniform; its `wid` also widens the neck/head sideways. */
  head: RegionScale
  hand: RegionScale
  foot: RegionScale
}

export type PartialMorph = Partial<{
  height: number
  girth: number
  torso: Partial<RegionScale>
  arm: Partial<RegionScale>
  leg: Partial<RegionScale>
  head: Partial<RegionScale>
  hand: Partial<RegionScale>
  foot: Partial<RegionScale>
}>

/** The region names, in one place — iterated by `normalizeMorph`, the identity
 *  check, and the rig's bone→region map, so adding a region is one edit. */
export const MORPH_REGIONS = ['torso', 'arm', 'leg', 'head', 'hand', 'foot'] as const
export type MorphRegion = (typeof MORPH_REGIONS)[number]

const R1 = (): RegionScale => ({ len: 1, wid: 1 })

export const DEFAULT_MORPH: BodyMorph = {
  height: 1,
  girth: 1,
  torso: R1(),
  arm: R1(),
  leg: R1(),
  head: R1(),
  hand: R1(),
  foot: R1(),
}

/**
 * Supported morph range — every axis (global height/girth and per-region
 * len/wid) is clamped here so out-of-range content or a bad spawn param can't
 * produce a degenerate body (a 0-height capsule, a 10× giant that clips every
 * ceiling). A world can narrow it by clamping before it hands a morph in; this
 * is the safety floor the body model enforces regardless.
 */
export const MORPH_RANGE = { min: 0.5, max: 2.0 } as const

const clampAxis = (x: number): number =>
  // NaN-safe: the comparison form (rather than Math.min/max) sends a NaN axis
  // to 1 instead of propagating it into the capsule and killing the body.
  x >= MORPH_RANGE.min ? (x <= MORPH_RANGE.max ? x : MORPH_RANGE.max) : x < MORPH_RANGE.min ? MORPH_RANGE.min : 1

const region = (base: Partial<RegionScale> | undefined): RegionScale => ({
  len: clampAxis(base?.len ?? 1),
  wid: clampAxis(base?.wid ?? 1),
})

/** Complete a partial morph to a full one (all regions present, defaults 1),
 *  clamped to the supported range. Content authors and the spawn param both
 *  pass partials; every consumer (sim, tuning, doll, rig, seat, avatar) reads
 *  the result, so the clamp is enforced in exactly one place. */
export function normalizeMorph(m: PartialMorph | undefined): BodyMorph {
  const out = {
    height: clampAxis(m?.height ?? 1),
    girth: clampAxis(m?.girth ?? 1),
  } as BodyMorph
  for (const k of MORPH_REGIONS) out[k] = region(m?.[k])
  return out
}

/** Is this the canonical body (every axis exactly 1)? The whole feature's
 *  byte-identity gate: consumers short-circuit on it and return their
 *  unscaled originals, so a default pawn never touches a scaled code path. */
export function isIdentityMorph(m: BodyMorph): boolean {
  if (m.height !== 1 || m.girth !== 1) return false
  for (const k of MORPH_REGIONS) {
    if (m[k].len !== 1 || m[k].wid !== 1) return false
  }
  return true
}

/** A region's two scale axes: ALONG the segment and ACROSS it. `height`
 *  lengthens and `girth` widens, independently — which is what makes "lanky"
 *  and "stocky" expressible, and why `{height: 2}` is a stretched body rather
 *  than a giant (a giant asks for both). */
export interface MorphAxis {
  len: number
  wid: number
}

/** This region's axes under a morph. */
export const morphAxis = (m: BodyMorph, r: MorphRegion): MorphAxis => ({
  len: m.height * m[r].len,
  wid: m.girth * m[r].wid,
})

/**
 * Scale a vector living in a segment's own frame — a box's half-extents, a
 * joint anchor, a bone pivot, a doll-track offset.
 *
 * Every humanoid segment's LENGTH runs down Y except the FOOT, which points
 * forward, so its length is Z and `footAxis` swaps them. Getting that backwards
 * gives a tall character flippers.
 *
 * Lives HERE, in the engine, because the sim's doll and the renderer's
 * skeleton both need it and neither can import the other (`@schizo/body`
 * imports `@schizo/client`, so the arrow only points one way). It was written
 * twice, once on each side, before it was noticed — and two copies of this is
 * not a tidiness problem: if they ever drift the DRAWN body and the PHYSICAL
 * body scale differently, and every limb parts from its own physics part.
 */
export const scaleByAxis = (v: V3, a: MorphAxis, footAxis = false): V3 =>
  footAxis
    ? [v[0] * a.wid, v[1] * a.wid, v[2] * a.len]
    : [v[0] * a.wid, v[1] * a.len, v[2] * a.wid]

/**
 * Canonical segment stack (metres), authored so an IDENTITY morph reproduces
 * the current pawn EXACTLY: legs + torso + head sum to CAPSULE_HEIGHT (1.75),
 * hip at 0.53H, shoulder at 0.818H, eye at 0.936H (Drillis–Contini, the same
 * canon the rig cites). Reproduces EYE_HEIGHT 0.76, radius 0.32, CROUCH 1.2.
 *
 * NOTE the 3.5 mm discrepancy this pins, inherited from fy and deliberately
 * NOT corrected (schizo ADR 0025's closing note): the comments cite shoulder
 * 0.818H and eye 0.936H, the authored lengths give 0.816H and 0.934H. The
 * rig's bone pivots and the tuning's EYE_HEIGHT were both authored against the
 * numbers as built, so "fixing" the canon would move the character to match a
 * comment. `body.test.ts` pins the as-built values.
 */
const CANON = {
  legLen: 0.9275, // feet → hip (0.53H)
  torsoLen: 0.5005, // hip → shoulder (0.818H − 0.53H)
  headStack: 0.322, // shoulder → head-top (1.0H − 0.818H)
  eyeAboveShoulder: 0.2065, // shoulder → eye (0.936H − 0.818H), → EYE 0.76 from centre
  armReach: 0.67, // upperArm 0.33 + foreArm 0.255 + hand 0.085 (rig pivots)
  radius: 0.32, // capsule radius
  crouchRatio: 1.2 / 1.75, // CROUCH_HEIGHT / CAPSULE_HEIGHT — the fold keeps this
  // Real-mass distribution (fractions of BASE_MASS) — mass scales per region so
  // a big torso is heavy but a big head barely is. Roughly anthropometric, and
  // deliberately coarser than the doll's own 13-segment budget: this is the
  // CAPSULE's mass, one number, and it only has to be right in aggregate.
  massFrac: { torso: 0.5, arm: 0.12, leg: 0.3, head: 0.08 },
}

/** The base mass (kg) an identity-morph pawn weighs — the real-mass budget. */
export const BASE_MASS = 80

/** The mass-fraction sum at identity — the denominator that makes an identity
 *  body weigh exactly BASE_MASS. Written as the same expression `deriveDimsRaw`
 *  evaluates, so the two can never drift apart. */
const MASS_SCALE_REF =
  CANON.massFrac.torso + CANON.massFrac.arm + CANON.massFrac.leg + CANON.massFrac.head

/**
 * Everything the sim / tuning / doll / interactions need, derived from a morph.
 * All heights are from the FEET unless named `*FromCentre` (the capsule-centre
 * frame the tuning and rig use, since the capsule centre is the body origin).
 */
export interface BodyDims {
  capsuleHeight: number
  capsuleHalf: number
  capsuleRadius: number
  crouchHeight: number
  capsuleHalfCrouched: number
  /** Eye offset above the capsule CENTRE (== tuning EYE_HEIGHT at identity). */
  eyeFromCentre: number
  hipHeight: number // feet → hip
  shoulderHeight: number // feet → shoulder
  armReach: number // shoulder → fingertip along the arm
  legLength: number // hip → sole
  /** Mass (kg), summed from per-region volumes × the real-mass budget. */
  mass: number
  /**
   * SCALE FACTORS relative to the canonical body — every one is EXACTLY 1 at
   * the identity morph (each is a ratio of same-form expressions, so the
   * division is x/x), which is what lets `baseConstant × factor` reproduce the
   * current pawn byte-for-byte and keeps the golden digests still. Consumers
   * scale their own constants:
   *   length ← × its factor,  duration ← × √heightFactor,  speed ← factor^feel.
   */
  heightFactor: number // total-height scale (per-region weighted)
  radiusFactor: number // girth × torso width
  armFactor: number // arm reach scale
  legFactor: number // leg length scale
  eyeFactor: number // eye-height scale
  crouchFactor: number // crouch-height scale
}

function deriveDimsRaw(morph: BodyMorph): {
  capsuleHeight: number
  capsuleRadius: number
  crouchHeight: number
  eyeFromCentre: number
  hipHeight: number
  shoulderHeight: number
  armReach: number
  legLength: number
  mass: number
} {
  const h = morph.height
  const legH = CANON.legLen * h * morph.leg.len
  const torsoH = CANON.torsoLen * h * morph.torso.len
  const headH = CANON.headStack * h * morph.head.len
  const capsuleHeight = legH + torsoH + headH
  const shoulderHeight = legH + torsoH
  const g2 = morph.girth * morph.girth
  const vol = (r: RegionScale): number => r.len * r.wid * r.wid
  // Normalised by the identity sum, NOT used raw. The fractions are authored
  // to add to 1 and in IEEE they add to 0.9999999999999999, so the raw form
  // made an identity pawn weigh 79.99999999999999 kg — a byte-identity break
  // that `anatomy.test.ts` caught and that would have desynced nothing and
  // ruined everything, since the mass budget feeds every impulse reaction.
  // Dividing by the same expression evaluated at identity is exactly 1 there.
  const massScale =
    (CANON.massFrac.torso * vol(morph.torso) +
      CANON.massFrac.arm * vol(morph.arm) +
      CANON.massFrac.leg * vol(morph.leg) +
      CANON.massFrac.head * vol(morph.head)) /
    MASS_SCALE_REF
  return {
    capsuleHeight,
    capsuleRadius: CANON.radius * morph.girth * morph.torso.wid,
    crouchHeight: capsuleHeight * CANON.crouchRatio,
    eyeFromCentre: shoulderHeight + CANON.eyeAboveShoulder * h * morph.head.len - capsuleHeight / 2,
    hipHeight: legH,
    shoulderHeight,
    armReach: CANON.armReach * h * morph.arm.len,
    legLength: legH,
    mass: BASE_MASS * massScale * h * g2,
  }
}

// Canonical reference dims (identity morph) — computed once, the denominators
// for the exact-1-at-identity factors.
const REF = deriveDimsRaw(DEFAULT_MORPH)

/**
 * A gear-slot anchor scaled to a body's size (ADR 0007): a slot anchor is a
 * spot ON a body, so lateral/fore-aft ride the shell and vertical rides
 * height. ONE definition, two consumers — the engine's worn-gear pin and the
 * pawn's stow flight — because the stow flight's whole contract is that it
 * lands the weapon where the pin will hold it, and two copies of this
 * expression is how that contract silently breaks. Exactly the identity at
 * factors 1, so the goldens never move.
 */
export const scaleSlotAnchor = (anchor: V3, dims: BodyDims): V3 => [
  anchor[0] * dims.radiusFactor,
  anchor[1] * dims.heightFactor,
  anchor[2] * dims.radiusFactor,
]

/** Memoized per morph OBJECT (they never mutate after spawn — runtime
 *  grow/shrink is deferred, ADR 0007), because the common case is every pawn
 *  sharing the one `DEFAULT_MORPH` reference and several callers are per-tick
 *  or per-frame (the gear pin, the camera). Same pattern as the doll's
 *  `bodyLayout` cache. The returned object is SHARED — read it, never write. */
const dimsCache = new WeakMap<BodyMorph, BodyDims>()

export function deriveBodyDims(morph: BodyMorph): BodyDims {
  const hit = dimsCache.get(morph)
  if (hit) return hit
  const r = deriveDimsRaw(morph)
  const dims: BodyDims = {
    capsuleHeight: r.capsuleHeight,
    capsuleHalf: r.capsuleHeight / 2,
    capsuleRadius: r.capsuleRadius,
    crouchHeight: r.crouchHeight,
    capsuleHalfCrouched: r.crouchHeight / 2,
    eyeFromCentre: r.eyeFromCentre,
    hipHeight: r.hipHeight,
    shoulderHeight: r.shoulderHeight,
    armReach: r.armReach,
    legLength: r.legLength,
    mass: r.mass,
    heightFactor: r.capsuleHeight / REF.capsuleHeight,
    radiusFactor: r.capsuleRadius / REF.capsuleRadius,
    armFactor: r.armReach / REF.armReach,
    legFactor: r.legLength / REF.legLength,
    eyeFactor: r.eyeFromCentre / REF.eyeFromCentre,
    crouchFactor: r.crouchHeight / REF.crouchHeight,
  }
  dimsCache.set(morph, dims)
  return dims
}

/** The canonical body — `deriveBodyDims(DEFAULT_MORPH)`, folded once. Still the
 *  right thing to read wherever the code means "a default adult" rather than "a
 *  particular character's body": the seat cushion heights, the golden fixtures,
 *  the renderer's fallback dims for a rig whose entity carries no morph. */
export const BODY: BodyDims = deriveBodyDims(DEFAULT_MORPH)
