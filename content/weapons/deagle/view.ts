import { box, cylinder, qAxisAngle } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK, BLACK_DEEP, STEEL, STEEL_DARK, TORCH_TINT, WeaponFlags } from '../kit'
import { weaponParts } from '../kit.view'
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
    // The slide cycles on every shot and the magazine drops on a reload
    // (`kit.view.ts`) — this gun has had a modelled slide assembly since it was
    // built and it has never once moved. The whole assembly travels together:
    // `serration`, `port` and `rib` are SIBLINGS of `slide`, not children, so
    // each has to be named or the slide would leave its own furniture behind.
    // 0.032 m is a .50AE's real travel and reads at this scale; 0.09 s home is
    // slower than the rifle's bolt, which is what a big pistol looks like.
    partMotion: weaponParts({
      fire: ACTION_FIRE,
      reload: ACTION_RELOAD,
      cycle: { bones: ['slide', 'serration', 'port', 'rib'], travel: 0.032, time: 0.09 },
      // A pistol's magazine lives inside the grip; the baseplate is the only
      // part of it a prim build shows, so the baseplate IS the magazine here.
      mag: { bones: ['magBase'], drop: 0.06 },
    }),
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
      torchLens: { geom: cylinder(0.008, 0.011), pivot: [0, -0.052, -0.19], offset: [0, 0, 0], rot: qAxisAngle([1, 0, 0], Math.PI / 2), color: BLACK_DEEP },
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
  // the heaviest buzz. First pass reasoned against the rifle/pistol below;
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
