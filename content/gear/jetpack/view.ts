import { AnimState, box, cylinder, sphere } from '@schizo/engine'
import type { ParticleEmitter, ViewDef } from '@schizo/client/def'
import { FLAME_JET, flame } from '../../fx/flame.view'
import loopUrl from './jetpack-loop.mp3?url'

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
 * IS THE PACK FIRING? — the one fact both plumes and the smoke ask.
 *
 * Not of the pack. It has no script (that is the design), so its own anim
 * lanes are permanently idle; whether it is thrusting is a fact about the
 * PAWN's legs. `EmitterDriveState.worn` carries the wearer's replicated lanes
 * to a worn item for exactly this (ADR 0077) — nothing new on the wire, and a
 * remote player's pack lights up for free.
 *
 * `AnimState.FLY` is the pawn's own DECLARATION, not an inference from
 * velocity, so thrust lights on the frame the player asks for it rather than
 * once the physics agrees.
 */
const THRUSTING: ParticleEmitter['drive'] = (s) => (s.worn?.animState === AnimState.FLY ? 1 : 0)

/**
 * One thruster. The two differ by which nozzle they hang off and whether they
 * carry the light — spelling the pair out twice put five numbers in two
 * places, where a retune reaches one and the flames go asymmetric.
 *
 * Anchored to the DRAWN nozzle bone, so the offset is nearly zero and the
 * plume rides every lean the pack does. A body-frame offset put it 38 cm out,
 * because a worn item's collider is pinned to the wearer's capsule while the
 * rig draws it on the chest bone (ADR 0079).
 *
 * The jet is −Y in the PACK's frame, not the world's: a pack lying on a deck
 * must fire along its own axis rather than through its own side.
 */
const thruster = (bone: 'nozzleL' | 'nozzleR', light?: false) =>
  flame({
    bone,
    offset: [0, -0.04, 0],
    light,
    // 5.5 m/s over 0.22 s ≈ a 1.2 m plume before drag and buoyancy curl the
    // tail — long enough to read from the third-person camera, short enough
    // not to wash the ground out on a low hover.
    jet: [0, -5.5, 0],
    ramp: FLAME_JET,
    life: 0.22,
    // Birth width comfortably over `|jet| / rate` (2.8 cm), so neighbours
    // overlap and additive blending makes a plume rather than a row of dots.
    size: [0.13, 0.5],
    drive: THRUSTING,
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
    // One light for the pair: two point lights a hand's width apart are one
    // light at twice the cost. The left nozzle is arbitrary but stable.
    thrustL: thruster('nozzleL'),
    thrustR: thruster('nozzleR', false),
    /**
     * THE EXHAUST — grey, slow, and NOT emissive, which is why it is a second
     * emitter rather than more stops on the flame's ramp: additive blending
     * has no dark, so a grey stop would brighten the scene where it should
     * dirty it. Smoke has to be an alpha sprite, and a sprite cannot be both.
     *
     * It still reads as one plume — same nozzle, a fraction of the rate, and
     * it outlives the flame 6×, so fire at the mouth thins into a column that
     * hangs after you pass. `soft` earns its depth sample here where the flame
     * did not: grey alpha DOES seam against the ground on a low hover.
     */
    exhaust: {
      bone: 'nozzleL',
      // Back to the pack's centreline: the bone sits at −SPREAD, so +SPREAD in
      // its frame is the middle, between the two flames.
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
      drive: THRUSTING,
    },
  },
  // Same predicate as the plumes: the pack is silent data, FLY is the pawn's.
  audio: {
    thrust: {
      src: loopUrl,
      refDistance: 8,
      volume: 0.5,
      drive: (s) => ({ gain: s.worn?.animState === AnimState.FLY ? 1 : 0 }),
    },
  },
  /** The studio's ghost-footprint opt-in — `paletteHints` stopped being the
   *  place tool's the day the tool went (ADR 0076) and is the world editor's
   *  now. Everything derives from the prim; nothing to override. */
  paletteHints: {},
} satisfies ViewDef
