import { box, cylinder, profile, qAxisAngle } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK, BLACK_DEEP, STEEL, STEEL_DARK, TORCH_TINT, WeaponFlags } from '../kit'
import { weaponParts } from '../kit.view'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import fireUrl from './fire.wav?url'
import reloadUrl from './reload.wav?url'

/**
 * THE DEAGLE'S LOOKS — a Desert Eagle Mark XIX, to its own proportions
 * (ADR 0113). Two-tone: a stainless slide assembly over a black frame.
 *
 * The first build was sixteen boxes that said "pistol" and no more. What says
 * "Desert Eagle" is outline: the slide's flat top rib running the whole
 * length, the stepped chin under its nose where the short dust cover ends,
 * the squared trigger guard with its forward hook, the tall straight-backed
 * grip, the hammer spur, the safety levers on the slide's flanks. Those are
 * `profile` prims now — a side outline extruded to its width — and the rest
 * is the boxes and cylinders it always was.
 *
 * In the weapon frame (muzzle −z, up +y, right +x), against the numbers
 * `entity.ts` and the tests pin: the muzzle at z −0.185 on a barrel axis at
 * y 0.052, the `slide` and `barrel` bones on that axis (the pistol test reads
 * the barrel line off the two), the grip socket where it was. A real Mark XIX
 * with the 6-inch barrel is 269 mm long by 150 tall; this one is 0.30 by
 * 0.19, a shade over for a game's biggest pistol.
 */
export default {
  rig: {
    pose: 'static',
    hideParts: ['body'],
    // The slide cycles on every shot and the magazine drops on a reload
    // (`kit.view.ts`). The whole assembly travels together — everything that
    // rides the slide is named, or it would leave its furniture behind. 0.032
    // m is a .50AE's real travel and reads at this scale; 0.09 s home is
    // slower than the rifle's bolt, which is what a big pistol looks like.
    partMotion: weaponParts({
      fire: ACTION_FIRE,
      reload: ACTION_RELOAD,
      cycle: { bones: ['slide', 'rib', 'serration', 'port', 'sightF', 'sightR', 'safetyL', 'safetyR'], travel: 0.032, time: 0.09 },
      // A pistol's magazine lives inside the grip; the baseplate is the only
      // part of it a prim build shows, so the baseplate IS the magazine here.
      mag: { bones: ['magBase'], drop: 0.06 },
    }),
    bones: {
      // --- THE SLIDE ASSEMBLY, stainless. The slide's outline: a long flat
      // slab whose nose is cut up at the bottom (the chin the short dust cover
      // leaves), the scope rib along its top, the grasping serrations at its
      // tail. `slide` keeps a pivot on the barrel axis — the test reads the
      // barrel line from it.
      slide: {
        // Outline stated about the pivot, which sits ON the barrel axis: the
        // pistol test reads the barrel line as barrel − slide.
        geom: profile([[-0.15, 0.027], [0.15, 0.027], [0.15, -0.027], [-0.068, -0.027], [-0.086, -0.012], [-0.15, -0.012]], 0.05),
        pivot: [0, 0.052, -0.02], offset: [0, 0, 0], color: STEEL,
      },
      rib: { geom: box(0.026, 0.016, 0.27), pivot: [0, 0.087, -0.035], offset: [0, 0, 0], color: STEEL_DARK },
      serration: { geom: box(0.053, 0.06, 0.05), pivot: [0, 0.052, 0.1], offset: [0, 0, 0], color: STEEL_DARK },
      port: { geom: box(0.006, 0.026, 0.06), pivot: [0.025, 0.06, -0.06], offset: [0, 0, 0], color: BLACK_DEEP },
      // Round barrel proud of the slide's nose, the dark bore at its mouth.
      barrel: { geom: cylinder(0.034, 0.016), pivot: [0, 0.052, -0.178], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: STEEL_DARK },
      bore: { geom: cylinder(0.012, 0.01), pivot: [0, 0.052, -0.192], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      // The ambidextrous safety levers on the slide's flanks, the slide stop
      // on the frame's left.
      safetyL: { geom: box(0.006, 0.012, 0.03), pivot: [-0.028, 0.06, 0.088], offset: [0, 0, 0], color: BLACK_DEEP },
      safetyR: { geom: box(0.006, 0.012, 0.03), pivot: [0.028, 0.06, 0.088], offset: [0, 0, 0], color: BLACK_DEEP },
      slideStop: { geom: box(0.005, 0.01, 0.04), pivot: [-0.019, 0.032, 0.0], offset: [0, 0, 0], color: BLACK_DEEP },
      // Sights on the rib: a blade up front, a notch at the back.
      sightF: { geom: box(0.008, 0.016, 0.012), pivot: [0, 0.102, -0.158], offset: [0, 0, 0], color: BLACK_DEEP },
      sightR: { geom: box(0.028, 0.016, 0.018), pivot: [0, 0.102, 0.105], offset: [0, 0, 0], color: BLACK_DEEP },
      // --- THE FRAME, black: dust cover, then the grip dropping out of it with
      // its front raked and its backstrap near straight — one outline, seated
      // up under the slide. The grip panels ride its flanks, the magazine's
      // baseplate closes its bottom.
      frame: {
        geom: profile([
          [-0.136, 0.028], [0.132, 0.028], [0.14, -0.06], [0.12, -0.166], [0.068, -0.16],
          [0.04, -0.004], [-0.136, -0.004],
        ], 0.032),
        pivot: [0, 0, 0], offset: [0, 0, 0], color: BLACK,
      },
      panelL: { geom: box(0.006, 0.098, 0.05), pivot: [-0.019, -0.09, 0.096], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.17), color: BLACK_DEEP },
      panelR: { geom: box(0.006, 0.098, 0.05), pivot: [0.019, -0.09, 0.096], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.17), color: BLACK_DEEP },
      magBase: { geom: box(0.036, 0.012, 0.064), pivot: [0, -0.168, 0.094], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.06), color: STEEL_DARK },
      // The squared trigger guard with the forward hook — a loop, hung from
      // the frame's underside with the trigger inside it.
      guard: {
        geom: profile([
          [-0.06, -0.002], [-0.068, -0.038], [-0.056, -0.06], [0.04, -0.06], [0.046, -0.002],
          [0.036, -0.012], [0.03, -0.052], [-0.048, -0.052], [-0.055, -0.014],
        ], 0.012),
        pivot: [0, 0, 0], offset: [0, 0, 0], color: BLACK_DEEP,
      },
      trigger: { geom: box(0.008, 0.032, 0.01), pivot: [0, -0.03, -0.012], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], -0.25), color: STEEL_DARK },
      // The hammer spur, cocked, behind the slide's tail.
      hammer: { geom: box(0.012, 0.03, 0.014), pivot: [0, 0.075, 0.136], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], 0.45), color: BLACK_DEEP },
      // Rail torch under the dust cover (seated up into it, no float gap),
      // warm lens disc at its mouth — the flashlight the F latch throws.
      torch: { geom: cylinder(0.07, 0.014), pivot: [0, -0.016, -0.1], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
      torchLens: { geom: cylinder(0.008, 0.011), pivot: [0, -0.016, -0.139], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
    },
  },
  // The bang: a one-shot on the SAME fire edge every replica
  // already derives the flash/tracer from — remote guns just sound, no wire.
  // Synthesized placeholder (crack + body + thump; the generator script was
  // not kept) — replace with a recorded .50AE when one exists. See ASSETS.md.
  audio: {
    fire: { src: fireUrl, rateJitter: 0.05, refDistance: 18, volume: 0.9, onAction: ACTION_FIRE },
    reload: { src: reloadUrl, refDistance: 5, volume: 0.8, onAction: ACTION_RELOAD },
  },
  // What a .50AE shot looks and feels like (ViewDef.shot) — the heavy end of
  // the roster: the biggest flash and muzzle light, the hardest camera climb,
  // the heaviest buzz. First pass reasoned against the other two guns;
  // feel-tune live in the studio, not from a test.
  shot: {
    flash: { size: 1.6 },
    light: { intensity: 6, range: 7 },
    kick: { pitch: 0.026, yaw: 0.004, fov: 2 },
    rumble: { strong: 0.45, weak: 0.7, ms: 90 },
    casing: { size: 1.1 },
    hole: { size: 1.3 }, // a .50 leaves a .50-sized hole
  },
  // The torch lens answers the F latch (the gun's own streamed LIGHT bit) —
  // dark glass until thrown, warm while on. The BEAM stays the pawn's head
  // lamp: two overlapping spots per armed pawn is a real-light bill for no
  // extra read. A tossed lit gun glows without throwing light — revisit if
  // that ever reads wrong live.
  lamps: [{ parts: ['torchLens'], color: TORCH_TINT, when: { flag: WeaponFlags.LIGHT } }],
} satisfies ViewDef
