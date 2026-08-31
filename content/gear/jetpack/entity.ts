import { box, defineEntity } from '@schizo/engine'

/**
 * THE JETPACK — dead's first worn item, and the thing that grants flight
 * (ADR 0076).
 *
 * ── WHAT IT IS, MECHANICALLY ──
 *
 * Nothing. It is a box with an `attach` spec and no script at all. Wearing it
 * is the engine's ordinary gear pin (`EntityInst.gear`, an op-replicated fact,
 * pose DERIVED on every replica — a worn item costs zero bandwidth at rest);
 * flight is the pawn's own, gated on `PlayerState.canFly`; and the rule that
 * joins the two — "the pack grants it" — lives in `content/pawn/entity.ts`
 * beside this world's other combat rules, because that is a decision about
 * THIS game and not about what a jetpack is.
 *
 * That split is the whole design. The pack does not know it flies, the pawn
 * does not know what a jetpack is, and the one line that knows both is a
 * world rule you can read in one place.
 *
 * ── WHY ONE PART ──
 *
 * A pack with sculpted nozzles would be three prims, and an unjointed
 * multi-part item SCATTERS when you drop it — which is why the kit's own gear
 * fixture is a single box and says so. Holding it together would mean two
 * fixed joints and three bodies for a silhouette, paid on every replica, for
 * an item you mostly see from behind your own shoulder. Detail belongs in a
 * model skin over the one collider (the deagle's route), and that is owed
 * rather than done — see STATUS.
 *
 * ── THE MASS IS NOT DECORATION ──
 *
 * schizo ADR 0016: pick the real target mass, derive the density. 12 kg is a
 * loaded pack with tanks — heavy enough that `CARRY_MAX_MASS` (30) still lets
 * you pick it up off the floor and carry it, which is how you find one before
 * you know what it is.
 */

/** m — the pack's box. Matches the `back` slot's expectations: the slot's
 *  `boneOffset` z of 0.2 lands the straps on the shirt for a ~0.14 deep pack,
 *  and the sling's `whenWorn` rule swings a slung rifle onto a pack this wide. */
const W = 0.32
const H = 0.42
const D = 0.16

/** 12 kg over 0.32 × 0.42 × 0.16 m³ = 0.0215 m³. */
const DENSITY = 12 / (W * H * D)

/** Scorched steel and heat-stained brass — reads as equipment rather than
 *  cargo at the distance you find one, which is the only job the colour has
 *  until a model skin exists. */
const PACK_STEEL = 0x6b6f73

export default defineEntity({
  attach: { fits: ['pack'] },
  parts: {
    body: {
      geometry: box(W, H, D),
      density: DENSITY,
      friction: 0.7,
      color: PACK_STEEL,
    },
  },
})
