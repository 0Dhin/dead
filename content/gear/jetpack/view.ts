import { AnimState, box, cylinder, sphere } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { FLAME_JET, flame } from '../../fx/flame.view'

/**
 * The pack's looks: a twelve-prim static skin riding the hidden sim box —
 * the rifle's pattern, and the reason the sim half stays ONE collider.
 *
 * A `pose: 'static'` rig draws its own bones rigidly on the body and hides the
 * physics prim, so detail costs no bodies, no joints, and nothing to scatter
 * when you drop it. `rig.ts` already routes worn items through the wearer's
 * bone socket rather than the capsule — its comment says "a pack rides the run
 * lean" in as many words — so this was the anticipated shape for gear, not a
 * weapon trick borrowed for one.
 *
 * ── COLOUR IS FINDABILITY, and the first cut got it wrong ──
 *
 * The pack was one grey box (`0x6b6f73`) resting on the car park's top deck
 * (`TONE.deck`, `0x8d8a82`). Grey equipment on grey concrete, at night, in the
 * building `docs/architecture.md` warns can read as a black hole — the item
 * that grants a whole new verb was effectively invisible, and the report that
 * found it was "we can't see it in game".
 *
 * So the shell is hazard orange. It is NOT the map's safety yellow
 * (`TONE.lip`): that colour means "you can grab this edge" everywhere on the
 * map, and `content/scenery/kit.ts` is explicit that a new thing must not
 * invent its own version of it. Orange is a neighbouring industrial signal
 * that reads as EQUIPMENT rather than architecture, and it separates hard from
 * every grey on the plaza.
 */

/** Hazard orange — the shell and harness. The one saturated thing on it, and
 *  the whole reason you spot it on a concrete deck at night. */
const SHELL = 0xb4552a
/** Pale gunmetal for the pressure bottles. Its own constant rather than the
 *  weapons' `STEEL`: `content/weapons/kit.ts` is a sibling CATEGORY's kit, and
 *  reaching into one is exactly what P1/P3 refuse. */
const TANK = 0x9aa1a8
/** Heat-stained brass at the throat collars. */
const BRASS = 0xa8813c
/** Scorched steel inside the nozzles — the burnt end, darker than anything
 *  else on the pack so the mouths read as holes rather than caps. */
const SCORCH = 0x2a2b2d
/** Webbing. */
const STRAP = 0x3c3a35

/** m — the bottles' lateral offset. Half the sim box's 0.32 width, less a
 *  bottle radius, so the pair spans the plate without overhanging it. */
const SPREAD = 0.082

/**
 * One thruster. The two differ by which side of the pack they hang off and
 * NOTHING else — spelling the pair out twice put five numbers and a predicate
 * in two places, where a retune reaches one and the flames go asymmetric.
 *
 * ── WHERE THE "AM I FIRING" FACT COMES FROM ──
 *
 * Not from the pack. It has no script (that is the design), so its own anim
 * lanes are permanently idle — whether it is thrusting is a fact about the
 * PAWN's legs. `EmitterDriveState.worn` carries the wearer's replicated lanes
 * to a worn item for exactly this (ADR 0077), so the predicate is one line and
 * needs nothing new on the wire. It also means a REMOTE player's pack lights
 * up for free: `animState` is already on every replica.
 *
 * `AnimState.FLY` is the pawn's own DECLARATION (`pawn.ts` publishes it from
 * `st.flying`), not an inference from velocity — so the thrust lights on the
 * frame the player asks for it rather than once the physics agrees. That lane
 * exists because inferring a hover from velocity was measurably wrong through
 * an entire climb (`client/test/fly-intent.test.ts`).
 *
 * ── WHY THE OFFSET IS NOT THE NOZZLE BONE'S ──
 *
 * An emitter anchors in the SIM BODY's frame, and that body is the hidden
 * collision proxy — a 0.32 × 0.42 × 0.16 box centred on the pack. The drawn
 * nozzles hang below it, so the flame starts at the proxy's underside at the
 * same lateral spread: the same place to within a couple of centimetres, and
 * no rig plumbing.
 *
 * The KNOWN cost, stated rather than discovered later: while worn, the sim
 * body is pinned to the wearer's rigid capsule while the drawn pack rides the
 * chest BONE (`rig.ts` — "the capsule can't lean, bob, fold, or turn its
 * head"), so a hard lean can slide the flame a few centimetres off the nozzle
 * mouths. In a hover — the only time this burns — the pawn is upright and
 * near-still, which is the case it has to be right in.
 *
 * ── AND WHY IT THROWS DOWN ITS OWN AXIS ──
 *
 * −Y in the pack's frame, so it tracks the body's yaw for free. A world-space
 * "down" would be wrong the moment the pack is lying on a deck, which is most
 * of its life: a dropped pack would jet through its own side.
 */
const thruster = (side: 'nozzleL' | 'nozzleR', light: boolean) =>
  flame({
    // AT THE DRAWN NOZZLE (ADR 0079). It used to be a body-frame offset, and
    // the flame visibly hung away from the pack: while worn, the sim body is
    // pinned to the wearer's rigid CAPSULE (`PLAYER_SLOTS.back` anchors it
    // 0.38 m behind the capsule centre) while the rig draws the pack on the
    // chest BONE. Those are tens of centimetres apart — the earlier note here
    // called it "a couple of centimetres", which was wrong, and wrong in the
    // direction of not looking.
    //
    // The bone is the nozzle this file already models, so the offset is zero:
    // the flame starts exactly at the mouth, and follows every lean and bob the
    // pack does because it is riding the same transform.
    bone: side,
    offset: [0, -0.04, 0],
    // ONE light for the pair. Two point lights 16 cm apart are one light at
    // twice the cost, and the left nozzle is an arbitrary but stable choice —
    // the asymmetry is invisible at a 7 m range.
    light: light ? undefined : false,
    // 7 m/s over a 0.26 s life ≈ a 1.8 m plume before drag and buoyancy curl
    // the tail — long enough to read from the third-person camera, short
    // enough not to wash the ground out on a low hover.
    jet: [0, -5.5, 0],
    ramp: FLAME_JET,
    life: 0.22,
    // Overlapping at birth — see the builder's own note. The first pass ran
    // 0.11 against a 6.4 cm birth spacing, which is where "circles too spaced
    // apart" came from even after the beading fix.
    size: [0.13, 0.5],
    drive: (s) => (s.worn?.animState === AnimState.FLY ? 1 : 0),
  })

export default {
  rig: {
    pose: 'static',
    hideParts: ['body'],
    bones: {
      // The backplate is the piece against the wearer, so it sits at -z: the
      // `back` slot's socket puts the pack behind the chest and reaches the
      // straps ~0.085 back TOWARD the shirt (see PLAYER_SLOTS). Everything
      // else stacks outward from here.
      plate: { geom: box(0.29, 0.36, 0.055), pivot: [0, 0, -0.045], offset: [0, 0, 0], color: SHELL },
      strapL: { geom: box(0.042, 0.33, 0.028), pivot: [-0.1, 0.0, -0.085], offset: [0, 0, 0], color: STRAP },
      strapR: { geom: box(0.042, 0.33, 0.028), pivot: [0.1, 0.0, -0.085], offset: [0, 0, 0], color: STRAP },
      // Twin bottles, domed. A cylinder's default axis is Y, so an upright
      // tank needs no rotation — the rifle's barrel rotates because it lies
      // along Z, not because cylinders start sideways.
      tankL: { geom: cylinder(0.26, 0.068), pivot: [-SPREAD, 0.04, 0.035], offset: [0, 0, 0], color: TANK },
      tankR: { geom: cylinder(0.26, 0.068), pivot: [SPREAD, 0.04, 0.035], offset: [0, 0, 0], color: TANK },
      capL: { geom: sphere(0.068), pivot: [-SPREAD, 0.17, 0.035], offset: [0, 0, 0], color: TANK },
      capR: { geom: sphere(0.068), pivot: [SPREAD, 0.17, 0.035], offset: [0, 0, 0], color: TANK },
      // The band that makes two bottles read as one pack rather than as two
      // things strapped near each other.
      band: { geom: box(0.235, 0.05, 0.15), pivot: [0, 0.075, 0.03], offset: [0, 0, 0], color: SHELL },
      collarL: { geom: cylinder(0.045, 0.06), pivot: [-SPREAD, -0.125, 0.035], offset: [0, 0, 0], color: BRASS },
      collarR: { geom: cylinder(0.045, 0.06), pivot: [SPREAD, -0.125, 0.035], offset: [0, 0, 0], color: BRASS },
      // Nozzles hang below the bottles and BELOW the sim box, which is fine —
      // the box is a collision proxy for a dropped pack, not the silhouette.
      // They are what says "this thrusts" from behind, which is the only angle
      // the wearer ever sees it from.
      nozzleL: { geom: cylinder(0.085, 0.048), pivot: [-SPREAD, -0.19, 0.035], offset: [0, 0, 0], color: SCORCH },
      nozzleR: { geom: cylinder(0.085, 0.048), pivot: [SPREAD, -0.19, 0.035], offset: [0, 0, 0], color: SCORCH },
    },
  },
  emitters: {
    thrustL: thruster('nozzleL', true),
    thrustR: thruster('nozzleR', false),
    /**
     * THE EXHAUST — grey, slow, and NOT emissive, which is the whole reason it
     * is a second emitter rather than more stops on the flame's ramp.
     *
     * Additive blending has no dark: a "smoke" stop on an additive ramp still
     * ADDS light and would brighten the scene where it should dirty it
     * (`content/fx/flame.view.ts` says so at the ramp). Smoke has to be a
     * normal alpha sprite, and a sprite cannot be both.
     *
     * It reads as one plume anyway because it is fed from the same nozzles at
     * a fraction of the rate, and outlives the flame by 5× — so what you see
     * is fire at the mouth thinning into a column that hangs after you pass.
     * `soft` earns its depth sample here where the flame did not: grey alpha
     * DOES show a hard seam where it cuts the ground on a low hover.
     */
    exhaust: {
      // The smoke rides a nozzle too — a trail that starts where the flame
      // does not is two effects, not one plume.
      bone: 'nozzleL',
      offset: [SPREAD, -0.1, 0],
      jet: [0, -2.2, 0],
      rate: 14,
      life: 1.4,
      size: [0.16, 0.75],
      color: 0x6e6a66,
      opacity: 0.13,
      soft: true,
      buoyancy: 0.5,
      spread: 0.4,
      turbulence: 0.5,
      spin: 0.8,
      sizeJitter: 0.4,
      drive: (s) => (s.worn?.animState === AnimState.FLY ? 1 : 0),
    },
  },
  /** The studio's ghost-footprint opt-in — `paletteHints` stopped being the
   *  place tool's the day the tool went (ADR 0076) and is the world editor's
   *  now. Everything derives from the prim; nothing to override. */
  paletteHints: {},
} satisfies ViewDef
