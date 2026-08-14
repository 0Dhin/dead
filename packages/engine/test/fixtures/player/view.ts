import { box, qAxisAngle, qMul, slot } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'

/**
 * FROZEN player view (rig) — split from player.ts by the M1 sim/view def
 * split; the data is byte-for-byte fy's. Consumed by the M2 golden-pose
 * tests; the engine mechanism tests never read it.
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
export const playerView: ViewDef = {
  rig: {
    pose: 'biped',
    hideParts: ['body'],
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
  },
}
