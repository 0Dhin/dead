import { box, cylinder, profile, qAxisAngle } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK, BLACK_DEEP, STEEL, STEEL_DARK, TORCH_TINT, WeaponFlags } from '../kit'
import { weaponParts } from '../kit.view'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import fireUrl from './fire.wav?url'
import reloadUrl from './reload.wav?url'

// The furniture — laminate, the reddish wood an AKM wears, and the bakelite
// of its magazine and grip. The rifle's own; the shared kit is gunmetal only.
const WOOD = 0x7a4a2c
const BAKELITE = 0x8f4f2a

/**
 * THE RIFLE'S LOOKS — an AKM, to its own proportions (ADR 0113).
 *
 * The first build was a generic "wood and steel" of seventeen boxes: a raked
 * box for a magazine, a straight box for a stock, a bolt handle on a rifle
 * that fires ten rounds a second. Every part was the right SIZE and the whole
 * read as no gun anybody had seen, because a silhouette is made of outlines
 * and a box has one outline. So the gun is drawn to a real blueprint now — the
 * AKM, which is what a wooden full-auto 30-round rifle IS — and the parts a
 * box lies about are `profile` prims: a side outline extruded to its width.
 * The stock drops to its toe, the grip rakes, the magazine curves, the trigger
 * guard is a loop, the muzzle brake is slanted.
 *
 * Laid out in the weapon frame (muzzle −z, up +y, right +x) against the
 * numbers `entity.ts` holds and the tests pin: the muzzle at z −0.47, the grip
 * socket at +0.14, the support hand on the magwell at −0.02, the butt at
 * +0.42, the barrel axis at y 0.03 and a sight line at ~0.095 — an AK's sights
 * sit high, which is also why the head only has to come down a little to
 * find them. Real AKM proportions scaled onto that length: 880 mm overall,
 * the barrel 415 of it, the receiver 190, the gas tube over the front half of
 * the barrel, the front sight right at the muzzle, the tangent rear sight
 * forward on the receiver.
 *
 * Every piece is seated into its neighbour by a few millimetres: a float gap
 * reads at any distance, an overlap never does.
 */
export default {
  rig: {
    pose: 'static',
    hideParts: ['body'],
    // The charging handle reciprocates on every round — it rides the bolt
    // carrier, on the RIGHT of an AK — and the magazine leaves the well on a
    // reload (`kit.view.ts`). Both ride REPLICATED lanes, so they cycle on a
    // teammate's rifle too. 0.05 m of travel is a third of the real 0.14 and
    // is the whole of the handle's own length, which is what reads at this
    // fidelity; 0.06 s home leaves it seated for 40 ms between rounds at the
    // 6-tick cadence — a reciprocation you can see rather than a blur.
    partMotion: weaponParts({
      fire: ACTION_FIRE,
      reload: ACTION_RELOAD,
      cycle: { bones: ['handle', 'handleKnob'], travel: 0.05, time: 0.06 },
      mag: { bones: ['mag'], drop: 0.14 }, // the magazine's own length — it clears the well
    }),
    bones: {
      // --- THE BARREL GROUP, muzzle back. The bore disc is the bullet's exit,
      // not an ornament; the brake is the AK's slant compensator, a short
      // block cut at an angle, so its front face is a diagonal in side view.
      barrel: { geom: cylinder(0.4, 0.011), pivot: [0, 0.03, -0.26], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: STEEL_DARK },
      brake: { geom: profile([[-0.476, 0.052], [-0.438, 0.052], [-0.438, 0.008], [-0.458, 0.008]], 0.024), pivot: [0, 0, 0], offset: [0, 0, 0], color: STEEL_DARK },
      bore: { geom: cylinder(0.006, 0.006), pivot: [0, 0.03, -0.477], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      // The front sight: a post between two protective ears on its own block,
      // at the muzzle end where an AK carries it.
      sightBlock: { geom: box(0.024, 0.032, 0.03), pivot: [0, 0.032, -0.41], offset: [0, 0, 0], color: BLACK },
      sightF: { geom: box(0.005, 0.05, 0.005), pivot: [0, 0.07, -0.41], offset: [0, 0, 0], color: BLACK_DEEP },
      earL: { geom: box(0.005, 0.046, 0.018), pivot: [-0.012, 0.07, -0.41], offset: [0, 0, 0], color: BLACK },
      earR: { geom: box(0.005, 0.046, 0.018), pivot: [0.012, 0.07, -0.41], offset: [0, 0, 0], color: BLACK },
      // Gas block, and the gas tube it feeds back over the barrel to the
      // receiver — the line that makes an AK's profile at a glance.
      gasBlock: { geom: box(0.026, 0.044, 0.03), pivot: [0, 0.05, -0.3], offset: [0, 0, 0], color: BLACK },
      gasTube: { geom: cylinder(0.17, 0.011), pivot: [0, 0.068, -0.2], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: STEEL_DARK },
      // Two-piece wooden handguard: the upper wraps the gas tube, the lower
      // hangs under the barrel and overlaps the receiver's nose.
      handguardUp: { geom: box(0.036, 0.026, 0.13), pivot: [0, 0.068, -0.19], offset: [0, 0, 0], color: WOOD },
      handguard: { geom: box(0.046, 0.05, 0.17), pivot: [0, 0.008, -0.2], offset: [0, 0, 0], color: WOOD },
      // The cleaning rod, under the barrel, muzzle to handguard.
      rod: { geom: cylinder(0.3, 0.004), pivot: [0, -0.008, -0.31], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: STEEL },
      // --- THE RECEIVER: a stamped box with a rounded dust cover over it,
      // the tangent rear sight forward on it, the ejection port and the
      // charging handle on the right, the long selector lever below that.
      receiver: { geom: box(0.05, 0.062, 0.23), pivot: [0, 0.012, 0], offset: [0, 0, 0], color: BLACK },
      cover: { geom: cylinder(0.2, 0.025), pivot: [0, 0.04, -0.005], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK },
      sightBase: { geom: box(0.034, 0.028, 0.04), pivot: [0, 0.068, -0.1], offset: [0, 0, 0], color: BLACK },
      sightR: { geom: box(0.012, 0.03, 0.028), pivot: [0, 0.088, -0.1], offset: [0, 0, 0], color: BLACK_DEEP },
      port: { geom: box(0.004, 0.02, 0.05), pivot: [0.026, 0.034, -0.02], offset: [0, 0, 0], color: BLACK_DEEP },
      handle: { geom: cylinder(0.04, 0.007), pivot: [0.045, 0.045, 0.005], offset: [0, 0, 0], rot: qAxisAngle([0, 0, 1], Math.PI / 2), color: STEEL },
      handleKnob: { geom: box(0.018, 0.016, 0.02), pivot: [0.062, 0.045, 0.005], offset: [0, 0, 0], color: STEEL_DARK },
      selector: { geom: box(0.004, 0.011, 0.09), pivot: [0.027, 0.004, 0.035], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.12), color: STEEL_DARK },
      // --- THE MAGAZINE: the banana, a bakelite curve hanging from the well
      // and sweeping forward. One outline, rooted a few millimetres up into
      // the receiver. Its release catch sits behind it.
      mag: {
        geom: profile([
          [0.018, -0.012], [-0.058, -0.012], [-0.074, -0.085], [-0.104, -0.16], [-0.124, -0.195],
          [-0.088, -0.21], [-0.052, -0.14], [-0.024, -0.06],
        ], 0.03),
        pivot: [0, 0, 0], offset: [0, 0, 0], color: BAKELITE,
      },
      magRelease: { geom: box(0.014, 0.024, 0.014), pivot: [0, -0.03, 0.032], offset: [0, 0, 0], color: STEEL_DARK },
      // --- THE TRIGGER GROUP: a guard that is a LOOP, the trigger inside it,
      // the bakelite grip raking back under the receiver's tail — the grip
      // socket (`entity.ts`) sits on it.
      guard: {
        geom: profile([
          [0.022, -0.017], [0.022, -0.056], [0.118, -0.056], [0.118, -0.017],
          [0.11, -0.017], [0.11, -0.048], [0.03, -0.048], [0.03, -0.017],
        ], 0.012),
        pivot: [0, 0, 0], offset: [0, 0, 0], color: BLACK,
      },
      trigger: { geom: box(0.008, 0.03, 0.008), pivot: [0, -0.033, 0.068], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.3), color: STEEL_DARK },
      grip: {
        geom: profile([[0.1, -0.014], [0.152, -0.014], [0.18, -0.108], [0.136, -0.112], [0.108, -0.045]], 0.034),
        pivot: [0, 0, 0], offset: [0, 0, 0], color: BAKELITE,
      },
      // --- THE STOCK: the AK's wooden butt, seated into the receiver's tail,
      // its lower line dropping away to the toe, a steel plate on the end at
      // the butt point the mount seats in the shoulder pocket.
      stock: {
        geom: profile([[0.104, 0.032], [0.42, 0.03], [0.424, -0.072], [0.17, -0.05], [0.104, -0.034]], 0.04),
        pivot: [0, 0, 0], offset: [0, 0, 0], color: WOOD,
      },
      buttPlate: { geom: box(0.044, 0.104, 0.008), pivot: [0, -0.021, 0.425], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], 0.04), color: BLACK_DEEP },
      // Torch slung under the handguard's nose (seated up into the wood), warm
      // lens at its mouth — the flashlight the F latch throws.
      torch: { geom: cylinder(0.08, 0.014), pivot: [0, -0.036, -0.31], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      torchLens: { geom: cylinder(0.008, 0.011), pivot: [0, -0.036, -0.355], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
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
    // No pitch/yaw beside it: the pattern owns the whole kick (deleting it
    // falls back to the framework defaults). Feel-tune the WHOLE table live.
    kick: {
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
