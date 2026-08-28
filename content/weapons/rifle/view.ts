import { box, cylinder, qAxisAngle, sphere } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK, BLACK_DEEP, STEEL, STEEL_DARK, TORCH_TINT, WeaponFlags } from '../kit'
import { weaponParts } from '../kit.view'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import fireUrl from './fire.wav?url'
import reloadUrl from './reload.wav?url'

// Wooden furniture — the rifle's own; the shared kit is gunmetal only.
const WOOD = 0x5a4632

/**
 * The rifle's looks: a ~17-prim wood-and-steel build as a static skin riding
 * the hidden sim box. Round barrel with a tapered muzzle, bolt handle with a
 * sphere knob off the right of the receiver, one raked magazine, three-piece
 * shaped wooden stock with a dark butt plate.
 */
export default {
  rig: {
    pose: 'static',
    hideParts: ['body'],
    // The bolt reciprocates on every round and the magazine leaves the well on
    // a reload (`kit.view.ts`). Both ride REPLICATED lanes, so they cycle on a
    // teammate's rifle too. Travel is the modelled length, not a real one: the
    // bolt prim is 0.055 long and 0.05 of travel is the whole of it clearing
    // the port, which is what reads at this fidelity. 0.06 s home leaves it
    // seated for 40 ms between rounds at the 6-tick cadence — a reciprocation
    // you can see rather than a blur.
    //
    // `magPlate` is a CHILD of `mag` and is deliberately not listed: it rides
    // its parent, and moving both would drop it twice.
    partMotion: weaponParts({
      fire: ACTION_FIRE,
      reload: ACTION_RELOAD,
      cycle: { bones: ['bolt', 'knob'], travel: 0.05, time: 0.06 },
      mag: { bones: ['mag'], drop: 0.14 }, // 0.12 of magazine — it clears the well
    }),
    bones: {
      // Barrel runs to a FLAT muzzle with a dark bore disc — the bullet's
      // exit, not an ornament (a cone tip read as a spike).
      barrel: { geom: cylinder(0.44, 0.016), pivot: [0, 0.03, -0.25], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: STEEL_DARK },
      bore: { geom: cylinder(0.01, 0.009), pivot: [0, 0.03, -0.472], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      // Sights ride HIGH, and that is geometry rather than styling: the mount
      // seats the plate in the shoulder pocket, which leaves the eye roughly
      // 16 cm above the bore. Every centimetre the sight line gains is a
      // centimetre the neck does not have to give (see the stock's drop below,
      // and WieldMount.weldPitch).
      sightF: { geom: box(0.012, 0.04, 0.012), pivot: [0, 0.075, -0.43], offset: [0, 0, 0], color: BLACK_DEEP },
      receiver: { geom: box(0.06, 0.095, 0.34), pivot: [0, 0.01, 0], offset: [0, 0, 0], color: BLACK },
      // Ejection port inset + the bolt handle out the right side, knob down-back.
      port: { geom: box(0.006, 0.03, 0.07), pivot: [0.031, 0.025, -0.03], offset: [0, 0, 0], color: BLACK_DEEP },
      bolt: { geom: cylinder(0.055, 0.011), pivot: [0.055, 0.03, 0.03], offset: [0, 0, 0], rot: qAxisAngle([0, 0, 1], Math.PI / 2), color: STEEL },
      knob: { geom: sphere(0.017), pivot: [0.088, 0.018, 0.04], offset: [0, 0, 0], color: STEEL },
      sightR: { geom: box(0.026, 0.026, 0.03), pivot: [0, 0.085, 0.08], offset: [0, 0, 0], color: BLACK_DEEP },
      // Magazine: ONE raked box rooted up into the receiver (a two-segment
      // "curve" left seams and float gaps), capped by a slightly proud
      // baseplate that rides its rake.
      mag: { geom: box(0.036, 0.12, 0.055), pivot: [0, -0.03, -0.055], offset: [0, -0.055, 0], rot: qAxisAngle([1, 0, 0], 0.25), color: BLACK_DEEP },
      magPlate: { geom: box(0.042, 0.018, 0.062), parent: 'mag', pivot: [0, -0.112, 0], offset: [0, 0, 0], color: BLACK },
      // Guard + trigger rooted INTO the receiver's underside — no float gap.
      guard: { geom: box(0.03, 0.01, 0.07), pivot: [0, -0.052, 0.05], offset: [0, 0, 0], color: BLACK_DEEP },
      trigger: { geom: box(0.01, 0.032, 0.01), pivot: [0, -0.036, 0.055], offset: [0, -0.012, 0], rot: qAxisAngle([1, 0, 0], -0.2), color: STEEL_DARK },
      // Wooden furniture, every piece seated into its neighbor: forend under
      // the barrel overlapping the receiver's nose; wrist dropping out of the
      // receiver's tail; comb running the top line from receiver to butt; the
      // butt catching both, capped by a dark plate.
      //
      // The stock has DROP now — a high comb over a heel that falls away — and
      // a shorter pull than it had. Both are load-bearing, not decoration: the
      // comb is what the cheek lands on when the head comes down to the sights
      // (`WieldMount.weldPitch`), the drop is the 5 cm of that trip the rifle
      // pays instead of the neck, and the shorter pull is what brings the grip
      // back inside a bent firing elbow once the plate is in the pocket. The
      // sim box is left alone: it is a collision proxy for a thrown gun, and
      // its mass and throw are tuned against the length it has.
      forend: { geom: box(0.052, 0.052, 0.3), pivot: [0, -0.005, -0.24], offset: [0, 0, 0], color: WOOD },
      wrist: { geom: box(0.046, 0.06, 0.155), pivot: [0, -0.02, 0.225], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.22), color: WOOD },
      comb: { geom: box(0.044, 0.055, 0.23), pivot: [0, 0.05, 0.275], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.05), color: WOOD },
      butt: { geom: box(0.052, 0.14, 0.075), pivot: [0, -0.05, 0.375], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.06), color: WOOD },
      buttPlate: { geom: box(0.054, 0.145, 0.014), parent: 'butt', pivot: [0, 0, 0.042], offset: [0, 0, 0], color: BLACK_DEEP },
      // Torch slung under the forend's nose (seated up into the wood), warm
      // lens at its mouth — the flashlight the F latch throws.
      torch: { geom: cylinder(0.08, 0.015), pivot: [0, -0.045, -0.34], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      torchLens: { geom: cylinder(0.008, 0.012), pivot: [0, -0.045, -0.385], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
    },
  },
  // Crack + clack (combat HIT-4/5): one-shots on the rifle's own action lane
  // — remote rifles sound for free. Synthesized placeholders.
  audio: {
    fire: { src: fireUrl, rateJitter: 0.05, refDistance: 20, volume: 0.85, onAction: ACTION_FIRE },
    reload: { src: reloadUrl, refDistance: 6, volume: 0.8, onAction: ACTION_RELOAD },
  },
  // The carbine's shot (ViewDef.shot): small and FAST — the Destiny lesson is
  // that an auto weapon reads powerful through cadence, not per-round violence,
  // and a pistol-sized kick re-triggered 10×/s is unfightable. The per-shot
  // camera climb is a third of the deagle's; the FOV punch stacks toward a
  // sustained-fire widen instead of spiking. Feel-tune live.
  shot: {
    flash: { size: 0.9 },
    light: { intensity: 3.5, range: 6 },
    // The LEARNABLE burst path (ShotSpec.kick.pattern, rad per shot): a hard
    // front-loaded climb for four rounds, a drift right, a pull back left,
    // then a settled gentle S the tail clamps on. Total drift over a 12-round
    // burst ≈ 7° up, ±0.3° laterally — enough to learn, not a treadmill.
    // `pitch`/`yaw` stay as the fallback numbers; the pattern owns the kick
    // while it exists. Feel-tune the WHOLE table live, not one entry.
    kick: {
      pitch: 0.008,
      yaw: 0.0035,
      fov: 0.7,
      pattern: [
        [0.011, 0], [0.013, 0.001], [0.013, 0.002], [0.012, 0.003],
        [0.010, 0.0045], [0.009, 0.005], [0.008, 0.0025], [0.008, -0.002],
        [0.008, -0.0045], [0.008, -0.005], [0.008, -0.002], [0.008, 0.002],
      ],
    },
    rumble: { strong: 0.16, weak: 0.5, ms: 55 },
    casing: { size: 1.25 }, // rifle brass runs longer than pistol
    hole: { size: 1 },
  },
  // Torch lens answers the F latch; the beam stays the head lamp (deagle has
  // the why).
  lamps: [{ parts: ['torchLens'], color: TORCH_TINT, when: { flag: WeaponFlags.LIGHT } }],
} satisfies ViewDef
