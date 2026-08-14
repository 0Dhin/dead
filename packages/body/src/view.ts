import { box, qAxisAngle, qMul, slot } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
// The tone LANE vocabulary, from the sim module that owns it — the doll
// tracks below are the render half of that contract, and the two naming the
// same lanes is the whole reason the blend weight can be read rather than
// guessed. (View may import sim; the one-way rule runs the other direction.)
import { ToneLane } from './muscle'

/**
 * The pawn's view (rig) — split from fy's player.ts by the M1 sim/view def
 * split; the data is byte-for-byte fy's.
 *
 * Render-only prim-bone character (replaces the capsule visual).
 * Skeleton: box torso/head over capsule limbs with elbows and feet; the
 * biped pose driver owns these bone names.
 * Anatomically proportioned 1.75m adult (Drillis–Contini segment canon):
 * shoulder 0.818H=1.43m · elbow 0.630H=1.10 · wrist 0.485H=0.85 ·
 * hip 0.530H=0.93 · knee 0.285H=0.50 · ankle 0.039H=0.07 · eye 0.936H=1.64 ·
 * head 0.13H≈0.23 (a 7.5-head figure) · foot 0.152H=0.27.
 * Pivots ARE the joints; all y's are relative to the capsule center.
 */
export const pawnView = (): ViewDef => ({
  // NOTE: no `moves`. The traversal a pawn can perform is declared by CONTENT
  // (`content/pawn/view.ts`), not here — ADR 0005. If this module named
  // STOCK_MOVES, every game would pull hang/vault/wallrun into its bundle
  // through `pawnView()` no matter what it declared, and `moves: []` would be
  // a runtime flag rather than a way to leave code out. Measured: declaring it
  // here and overriding in content made the bundle 27 bytes BIGGER.
  rig: {
    pose: 'biped',
    // The capsule + the standing doll's THIRTEEN ghosted parts (schizo ADR 0026 R2) —
    // the rig IS the pawn's visual; the doll shows only through `doll` below.
    // Miss one here and it draws as a bare box floating inside the character.
    hideParts: [
      'body', 'pelvis', 'torso', 'head',
      'armL', 'armR', 'foreArmL', 'foreArmR',
      'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
    ],
    bones: {
      pelvis: { geom: box(0.34, 0.17, 0.22), pivot: [0, 0.03, 0], offset: [0, 0.055, 0], color: slot(1) },
      // Two-part spine: the belly takes a share of the lean, the chest the
      // counter-rotation — one hinge reads stiff, two read alive.
      belly: { geom: box(0.31, 0.19, 0.21), parent: 'pelvis', pivot: [0, 0.145, 0], offset: [0, 0.095, 0], color: slot(0) },
      chest: { geom: box(0.38, 0.25, 0.24), parent: 'belly', pivot: [0, 0.19, 0], offset: [0, 0.125, 0], color: slot(0) },
      neck: { geom: box(0.11, 0.09, 0.12), parent: 'chest', pivot: [0, 0.235, 0], offset: [0, 0.04, 0], color: 0x2e343a },
      head: { geom: box(0.24, 0.235, 0.26), parent: 'neck', pivot: [0, 0.075, 0], offset: [0, 0.12, 0], color: slot(0) },
      eyeL: { geom: box(0.045, 0.055, 0.02), parent: 'head', pivot: [-0.055, 0.088, -0.135], offset: [0, 0, 0], color: 0x14181c },
      eyeR: { geom: box(0.045, 0.055, 0.02), parent: 'head', pivot: [0.055, 0.088, -0.135], offset: [0, 0, 0], color: 0x14181c },
      shoulderL: { geom: box(0.15, 0.12, 0.15), parent: 'chest', pivot: [-0.22, 0.192, 0], offset: [0, 0.01, 0], color: slot(0) },
      shoulderR: { geom: box(0.15, 0.12, 0.15), parent: 'chest', pivot: [0.22, 0.192, 0], offset: [0, 0.01, 0], color: slot(0) },
      armL: { geom: box(0.11, 0.33, 0.12), parent: 'chest', pivot: [-0.22, 0.192, 0], offset: [0, -0.165, 0], color: slot(0) },
      armR: { geom: box(0.11, 0.33, 0.12), parent: 'chest', pivot: [0.22, 0.192, 0], offset: [0, -0.165, 0], color: slot(0) },
      foreArmL: { geom: box(0.095, 0.25, 0.105), parent: 'armL', pivot: [0, -0.33, 0], offset: [0, -0.125, 0], color: slot(2) },
      foreArmR: { geom: box(0.095, 0.25, 0.105), parent: 'armR', pivot: [0, -0.33, 0], offset: [0, -0.125, 0], color: slot(2) },
      // Hands: palm + separate index (trigger work) + three-finger block +
      // splayed thumb. The palm keeps the hand[LR] name — arm IK and pose
      // code address the wrist through it. In BONE space the palm faces -z
      // with thumbs on the outer edge (R: +x, L: -x); the base rot turns
      // each hand a quarter inward, so hanging arms rest palms-to-thighs,
      // thumbs forward — the relaxed stance, not the anatomical-chart one.
      handL: {
        geom: box(0.084, 0.085, 0.05), parent: 'foreArmL', pivot: [0, -0.255, 0], offset: [0, -0.0425, 0],
        rot: qAxisAngle([0, 1, 0], -Math.PI / 2), color: slot(2),
      },
      handR: {
        geom: box(0.084, 0.085, 0.05), parent: 'foreArmR', pivot: [0, -0.255, 0], offset: [0, -0.0425, 0],
        rot: qAxisAngle([0, 1, 0], Math.PI / 2), color: slot(2),
      },
      indexL: { geom: box(0.024, 0.06, 0.03), parent: 'handL', pivot: [-0.028, -0.085, 0], offset: [0, -0.03, 0], color: slot(2) },
      indexR: { geom: box(0.024, 0.06, 0.03), parent: 'handR', pivot: [0.028, -0.085, 0], offset: [0, -0.03, 0], color: slot(2) },
      fingersL: { geom: box(0.05, 0.066, 0.03), parent: 'handL', pivot: [0.014, -0.085, 0], offset: [0, -0.033, 0], color: slot(2) },
      fingersR: { geom: box(0.05, 0.066, 0.03), parent: 'handR', pivot: [-0.014, -0.085, 0], offset: [0, -0.033, 0], color: slot(2) },
      thumbL: {
        geom: box(0.028, 0.052, 0.032), parent: 'handL', pivot: [-0.042, -0.038, -0.006], offset: [0, -0.026, 0],
        rot: qMul(qAxisAngle([0, 0, 1], -0.6), qAxisAngle([1, 0, 0], 0.3)), color: slot(2),
      },
      thumbR: {
        geom: box(0.028, 0.052, 0.032), parent: 'handR', pivot: [0.042, -0.038, -0.006], offset: [0, -0.026, 0],
        rot: qMul(qAxisAngle([0, 0, 1], 0.6), qAxisAngle([1, 0, 0], 0.3)), color: slot(2),
      },
      thighL: { geom: box(0.15, 0.43, 0.17), parent: 'pelvis', pivot: [-0.095, 0.023, 0], offset: [0, -0.215, 0], color: slot(1) },
      thighR: { geom: box(0.15, 0.43, 0.17), parent: 'pelvis', pivot: [0.095, 0.023, 0], offset: [0, -0.215, 0], color: slot(1) },
      shinL: { geom: box(0.12, 0.4, 0.14), parent: 'thighL', pivot: [0, -0.43, 0], offset: [0, -0.2, 0], color: 0x2e343a },
      shinR: { geom: box(0.12, 0.4, 0.14), parent: 'thighR', pivot: [0, -0.43, 0], offset: [0, -0.2, 0], color: 0x2e343a },
      footL: { geom: box(0.1, 0.07, 0.26), parent: 'shinL', pivot: [0, -0.43, 0.02], offset: [0, -0.033, -0.065], color: 0x23282d },
      footR: { geom: box(0.1, 0.07, 0.26), parent: 'shinR', pivot: [0, -0.43, 0.02], offset: [0, -0.033, -0.065], color: 0x23282d },
    },
    // Standing-doll tracks (schizo ADR 0026 R2): drawn bone → doll part, with the
    // bone PIVOT in the part frame (both skeletons authored upright in the
    // entity frame — offset = rest pivot − part center, muscle.ts anatomy vs
    // the pivots above) and per-zone flinch weights [head, chest, legs]
    // mirroring the sim's tone dips (doll.ts). The PELVIS is deliberately
    // untracked: the sim pins it to the capsule, and the rig's pelvis owns
    // the gait bob — blending it would erase the bob for nothing. Bones the
    // doll doesn't track (neck, hands+fingers, shoulder caps, eyes) follow
    // their blended ancestors through FK, and take the RAGDOLL_LIMP pose
    // while the doll owns the body. The two-part spine both reads the one
    // torso: the belly leans with it, the chest lands on it.
    //
    // These offsets are hand-derived (bone pivot in the entity frame MINUS
    // the doll part's centre) and are the fourth place the humanoid's
    // anatomy is written down, after `BODY`, `dollParts` and the bone table
    // above. Nothing in the type system relates them, so
    // `anatomy.test.ts` re-derives every one of them from the other two and
    // fails on a millimetre — a wrong offset here is a limb that floats
    // beside the body the moment physics shows through.
    // `stagger` weights (R3) mirror the sim's window: upper body mostly
    // doll (that's where the stumble lives), legs mostly rig — the capsule
    // keeps the footwork and the foot IK keeps planting.
    doll: {
      // Each bone names the TONE LANE that governs it (muscle.ts ToneLane) —
      // the blend weight is 1 − that lane. This replaced a per-zone flinch
      // triple plus a stagger scalar per bone: 65 hand-tuned numbers whose
      // whole job was to guess the per-region dips the sim was already
      // computing, and which had to be re-tuned in lockstep with them.
      //
      // The sim's tone says everything they did and several things they
      // could not — a side hit softens the NEAR arm harder than the far one,
      // a stumble keeps the legs firmer than the torso — because those are
      // decisions doll.ts makes per region, per octant, per tick.
      //
      // The pelvis is the one exception, and `weight: 0` is why the field
      // exists: the rig owns it (it carries the gait bob, and the sim pins it
      // to the carrier regardless), so it joins only for a full RAGDOLL,
      // where the lane below overrides every track to 1 anyway.
      pelvis: { part: 'pelvis', offset: [0, -0.055, 0], region: ToneLane.SPINE, weight: 0 },
      belly: { part: 'torso', offset: [0, -0.22, 0], region: ToneLane.SPINE },
      chest: { part: 'torso', offset: [0, -0.03, 0], region: ToneLane.SPINE },
      head: { part: 'head', offset: [0, -0.12, 0], region: ToneLane.HEAD },
      armL: { part: 'armL', offset: [0.04, 0.165, 0], region: ToneLane.ARM_L },
      armR: { part: 'armR', offset: [-0.04, 0.165, 0], region: ToneLane.ARM_R },
      // Forearms and feet joined the doll with the 13-part anatomy. Before it,
      // they were untracked and rode their parent through FK — which is why a
      // tumbling body's elbows and ankles were rigid. A distal segment rides
      // its limb's lane, exactly as its muscle does (muscle.ts applyPose).
      foreArmL: { part: 'foreArmL', offset: [0.04, 0.17, 0], region: ToneLane.ARM_L },
      foreArmR: { part: 'foreArmR', offset: [-0.04, 0.17, 0], region: ToneLane.ARM_R },
      thighL: { part: 'thighL', offset: [0, 0.215, 0], region: ToneLane.LEG_L },
      thighR: { part: 'thighR', offset: [0, 0.215, 0], region: ToneLane.LEG_R },
      shinL: { part: 'shinL', offset: [0, 0.214, 0], region: ToneLane.LEG_L },
      shinR: { part: 'shinR', offset: [0, 0.214, 0], region: ToneLane.LEG_R },
      footL: { part: 'footL', offset: [0, 0.033, 0.065], region: ToneLane.LEG_L },
      footR: { part: 'footR', offset: [0, 0.033, 0.065], region: ToneLane.LEG_R },
    },
  },
})

