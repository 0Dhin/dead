import { box, cylinder, sphere } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'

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
  /** The studio's ghost-footprint opt-in — `paletteHints` stopped being the
   *  place tool's the day the tool went (ADR 0076) and is the world editor's
   *  now. Everything derives from the prim; nothing to override. */
  paletteHints: {},
} satisfies ViewDef
