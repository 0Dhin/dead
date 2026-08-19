import { box, cylinder, qAxisAngle } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK, BLACK_DEEP, STEEL, STEEL_DARK, TORCH_TINT, WeaponFlags } from '../kit'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import modelUrl from './combatPistol.glb?url'
import fireUrl from './fire.wav?url'
import reloadUrl from './reload.wav?url'

/**
 * The gun's looks: the COMBAT PISTOL, as a GLB skin over the same hidden sim
 * box. It replaces a ~16-prim two-tone build — stainless slide over a black
 * frame — which was a good prim gun and is not a modelled one.
 *
 * ── The fit, and how it was arrived at ───────────────────────────────────
 *
 * Geometrically, not by eye, because the two frames disagree about
 * everything. The model is authored barrel-along-+X with the grip hanging
 * -Y; the sim box (entity.ts) is muzzle--Z, sights-+Y, origin at the collider
 * centre. So the rotation is a quarter turn about +Y, which sends +X to -Z
 * and leaves up alone.
 *
 * The offset is then solved rather than dialled: the model's `Gun_Muzzle`
 * node sits at (0.100, 0.029, -0.016) in its own space, which the rotation
 * carries to (-0.016, 0.029, -0.100), and `MUZZLE` — where entity.ts starts
 * every shot ray, tracer and flash — is (0, 0.052, -0.185). The offset is the
 * difference. **That alignment is the one that has to be right**: a gun whose
 * drawn barrel does not end where the bullets leave is wrong in a way players
 * read instantly, and it is the thing a nudged-by-eye placement gets wrong.
 *
 * Scale is 1 and that is not a coincidence — the model is 0.196 m from
 * backstrap to muzzle, which is a real pistol. The sim box is 0.31 m long
 * because a collider is generous, not because the gun was.
 *
 * `hideParts` is the box; there are no other parts.
 *
 * ── What it does when it fires ───────────────────────────────────────────
 *
 * The GLB carries its own `EmoteShoot` — slide cycling, hammer, trigger — and
 * it runs off `ACTION_FIRE`, the SAME edge the bang already plays on. One
 * trigger pull, one sequence bump, and the sound and the slide are the same
 * event on every replica by construction rather than by two clocks agreeing.
 *
 * The reload clip that shipped in the asset is deliberately not here, and is
 * stripped from the GLB rather than merely unreferenced.
 */
export default {
  /**
   * THE PRIM BUILD STAYS, and stops being drawn.
   *
   * It is not dead weight. The rig is what PLACES a held weapon — seated in
   * the chest frame in third person (ADR 0024), in camera space in first
   * (ADR 0025) — and it only runs for an entity that declares one; without it
   * the model would ride the raw streamed transform and be plainly wrong in
   * first person. The bones are also the gun's only headless SHAPE, which is
   * what `site/test/first-person.test.ts` and `pistol-hold.test.ts` measure
   * to know it is in frame and clear of the near plane. And it is still the
   * load-time fallback: prims draw until the GLB resolves, which is the model
   * skin's contract.
   *
   * So `models.ts` hides the bones through the rig once the skin binds — they
   * are posed and measurable, and drawn at zero scale.
   */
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
  model: {
    src: modelUrl,
    hideParts: [],
    rot: qAxisAngle([0, 1, 0], Math.PI / 2),
    offset: [0.0155, 0.023, -0.085],
    // The slide, on the same replicated action edge the bang rides. Array
    // form (`{ name, onAction }[]`) is the shape ModelSkin.clips settled on
    // when the two pistol branches merged — it lets one clip answer to more
    // than one action, which the record form could not express.
    clips: [{ name: 'EmoteShoot', onAction: ACTION_FIRE }],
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
