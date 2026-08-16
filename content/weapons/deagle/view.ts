import { box, cylinder, qAxisAngle } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK, BLACK_DEEP, STEEL, STEEL_DARK, TORCH_TINT, WeaponFlags } from '../kit'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import fireUrl from './fire.wav?url'
import reloadUrl from './reload.wav?url'

/**
 * The deagle's looks: a ~16-prim two-tone build — stainless slide assembly
 * over a black frame — as a static skin riding the hidden sim box. Cylinders
 * are y-axis prims — barrel/bore carry a 90° x-rot onto the muzzle axis. Grip
 * children (panels, mag base) parent to the grip so they inherit its rake.
 */
export default {
  rig: {
    pose: 'static',
    hideParts: ['body'],
    bones: {
      slide: { geom: box(0.05, 0.058, 0.3), pivot: [0, 0.052, -0.02], offset: [0, 0, 0], color: STEEL },
      // Rear grasp serrations: a hair wider AND taller than the slide, darker.
      serration: { geom: box(0.054, 0.062, 0.07), pivot: [0, 0.052, 0.095], offset: [0, 0, 0], color: STEEL_DARK },
      // Ejection port: dark inset on the slide's RIGHT flank.
      port: { geom: box(0.008, 0.026, 0.06), pivot: [0.023, 0.06, -0.055], offset: [0, 0, 0], color: BLACK_DEEP },
      rib: { geom: box(0.03, 0.022, 0.28), pivot: [0, 0.092, -0.03], offset: [0, 0, 0], color: STEEL_DARK },
      // Round protruding barrel + the dark bore at its mouth.
      barrel: { geom: cylinder(0.05, 0.017), pivot: [0, 0.052, -0.178], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: STEEL_DARK },
      bore: { geom: cylinder(0.012, 0.01), pivot: [0, 0.052, -0.2], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      // Frame runs the slide's full footprint back to the grip — no gaps at
      // either end (was 0.19 long: air showed under the muzzle and ahead of
      // the grip).
      frame: { geom: box(0.046, 0.045, 0.23), pivot: [0, 0, -0.055], offset: [0, 0, 0], color: BLACK },
      // Dust cover fills the frame's nose flush to the slide front.
      dust: { geom: box(0.04, 0.024, 0.09), pivot: [0, -0.028, -0.125], offset: [0, 0, 0], color: BLACK },
      // Hammer tucked at the slide's tail; trigger rooted INTO the frame.
      hammer: { geom: box(0.014, 0.028, 0.016), pivot: [0, 0.072, 0.128], offset: [0, 0.006, 0.004], rot: qAxisAngle([1, 0, 0], 0.5), color: BLACK_DEEP },
      trigger: { geom: box(0.01, 0.036, 0.012), pivot: [0, -0.028, -0.012], offset: [0, -0.014, 0], rot: qAxisAngle([1, 0, 0], -0.25), color: STEEL_DARK },
      guard: { geom: box(0.034, 0.012, 0.075), pivot: [0, -0.058, 0], offset: [0, 0, 0], color: BLACK_DEEP },
      // The grip rakes back (bottom toward +Z) — bones carry a base rotation.
      // Pivot pulled in to meet the frame's tail under the serrations.
      grip: {
        geom: box(0.042, 0.125, 0.06),
        pivot: [0, -0.005, 0.082],
        offset: [0, -0.055, 0.008],
        rot: qAxisAngle([1, 0, 0], -0.3),
        color: BLACK_DEEP,
      },
      // Lighter side panels + the mag baseplate ride the grip's rake.
      panelL: { geom: box(0.006, 0.088, 0.046), parent: 'grip', pivot: [-0.023, 0, 0], offset: [0, -0.052, 0.01], color: BLACK },
      panelR: { geom: box(0.006, 0.088, 0.046), parent: 'grip', pivot: [0.023, 0, 0], offset: [0, -0.052, 0.01], color: BLACK },
      magBase: { geom: box(0.046, 0.016, 0.064), parent: 'grip', pivot: [0, -0.118, 0.008], offset: [0, 0, 0], color: STEEL_DARK },
      sightF: { geom: box(0.012, 0.018, 0.018), pivot: [0, 0.112, -0.155], offset: [0, 0, 0], color: BLACK_DEEP },
      sightR: { geom: box(0.03, 0.016, 0.016), pivot: [0, 0.11, 0.1], offset: [0, 0, 0], color: BLACK_DEEP },
      // Rail torch under the dust cover (seated up into it, no float gap),
      // warm lens disc at its mouth — the flashlight the F latch throws.
      torch: { geom: cylinder(0.07, 0.014), pivot: [0, -0.052, -0.15], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      torchLens: { geom: cylinder(0.008, 0.011), pivot: [0, -0.052, -0.19], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: TORCH_TINT },
    },
  },
  // The flashlight beam (F latch → the gun's own animFlags bit — every
  // replica lights up for free, vehicle-lamp pattern / ADR 0011: built once,
  // dimmed on toggle). Narrower than the truck's headlight — a gun-mounted
  // torch is a spot you SWEEP, not a pool you drive over — and aimed straight
  // down the barrel (dir -Z, no dip) so what the crosshair is on is what the
  // beam is on. Offset puts the source just past the torch lens AND the
  // muzzle, so the gun's own housing never blocks or catches the cone.
  // Shadows ON: in this night world the beam IS the scene while wielded, and
  // a cone that pours through a zombie reads as broken (the headlight test's
  // reasoning) — the depth pass only costs while the light is actually on.
  lamps: [
    {
      parts: ['body'], // the one sim part (hidden — the beam is the point; tint is a no-op)
      color: TORCH_TINT,
      when: { flag: WeaponFlags.LIGHT },
      beam: {
        angle: 0.36,
        distance: 40,
        // A TORCH IS CARRIED, AND THAT IS WHAT SETS THESE TWO. The falloff
        // was the headlights' 1.15 and the level was dialled at working
        // range — fine for a lamp bolted to a bumper, wrong for one held
        // 20 cm from a hand and half a metre from a hip, because 1/d^1.15
        // is a cliff at those distances. Reported as the wielder being
        // blown out in third person, and the arithmetic agrees: at 38/1.15
        // the hand took **187** where a body at 8 m took 3.5, a 54× spread
        // across one picture. No tone map survives that.
        //
        // 10/0.5 is the SAME light where it is doing its job and a ninth of
        // it on the wielder: 3.5 at 8 m (unchanged, to the second decimal),
        // 20 instead of 187 at the hand, and the ground pool at ~1.75 m
        // drops 20 → 7.6, which is what stops it reading as a white hole
        // punched in the tarmac. The far end gains a little (2.2 at 20 m
        // against 1.2) — a flatter falloff is what a torch beam looks like
        // anyway, and `distance` still closes it out at 40.
        intensity: 10,
        decay: 0.5,
        penumbra: 0.5,
        dir: [0, 0, -1],
        offset: [0, -0.052, -0.21],
        tint: TORCH_TINT,
        shadow: true,
        // …and the beam can see the hand that holds it. See
        // LampBeam.shadowNear: at the 0.5 default the arm is INSIDE the
        // shadow camera's near plane, so it cannot occlude, and the cone
        // goes through it to light the body behind — which is most of what
        // "the light is coming from the wrong way" was.
        shadowNear: 0.05,
        // Quarter of the default 1024 fill per frame, and the silhouette
        // SOFTENS into a bigger blur — the spook, cheaper. (The depth pass
        // draws every instanced pool unculled; resolution is the one
        // per-beam cost knob — see LampBeam.mapSize.)
        mapSize: 512,
      },
    },
  ],
  // The bang: a one-shot on the SAME fire edge every replica
  // already derives the flash/tracer from — remote guns just sound, no wire.
  // Synthesized placeholder (crack + body + thump; the generator script was
  // not kept) — replace with a recorded .50AE when one exists. See ASSETS.md.
  audio: {
    fire: { src: fireUrl, refDistance: 18, volume: 0.9, onAction: ACTION_FIRE },
    reload: { src: reloadUrl, refDistance: 5, volume: 0.8, onAction: ACTION_RELOAD },
  },
} satisfies ViewDef
