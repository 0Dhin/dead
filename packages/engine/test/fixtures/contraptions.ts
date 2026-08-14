import {
  box,
  cone,
  cylinder,
  dCos,
  dSin,
  defineEntity,
  fixedJoint,
  qAxisAngle,
  revolute,
  type JointDef,
  type PartDef,
} from '@schizo/engine'

/** Cylinder prim whose axis points along Z instead of Y (see PartDef.geomRot). */
const zAxisGeomRot = qAxisAngle([1, 0, 0], Math.PI / 2)
/** Cone prim with tip along +Z (default cone points +Y). */
const zFwdGeomRot = qAxisAngle([1, 0, 0], -Math.PI / 2)

/**
 * Motor-driven wind turbine: concrete base, tubular tower, nacelle housing
 * that actually bridges tower→rotor, nose cone, and three blades.
 * Proves joints + motors run entirely from a content script.
 *
 * Layout (entity origin at ground center):
 *   base/plinth → pole (tower) → collar → nacelle (+fin)
 *   nacelle —revolute→ hub —weld→ nose + blades
 */
export const windmill = defineEntity({
  parts: (() => {
    // Keep blade COM radius at 1.55 — vehicles.test asserts it.
    const bladeR = 1.55
    const towerH = 6.4
    const hubY = towerH + 0.05
    const hubZ = 1.35
    const nacelleZ = 0.42

    const parts: Record<string, PartDef> = {
      // Ground pad + short plinth so the mast doesn't spear the ground.
      base: {
        geometry: cylinder(0.28, 0.9),
        pos: [0, 0.14, 0],
        fixed: true,
        color: 0x7d8288,
      },
      plinth: {
        geometry: cylinder(0.42, 0.5),
        pos: [0, 0.38, 0],
        fixed: true,
        color: 0x6a7078,
      },
      // Tubular mast — reads as a real tower instead of a skinny box pole.
      pole: {
        geometry: cylinder(towerH, 0.26),
        pos: [0, towerH / 2, 0],
        fixed: true,
        color: 0x8b939c,
      },
      // Flaring collar where the nacelle seats on the tower.
      collar: {
        geometry: cylinder(0.3, 0.4),
        pos: [0, towerH - 0.04, 0],
        fixed: true,
        color: 0x9aa3ad,
      },
      // Housing that bridges the tower top to the rotor axis — this is what
      // was missing before (hub floated 0.6m in front of a bare pole tip).
      nacelle: {
        geometry: box(0.78, 0.72, 1.9),
        pos: [0, hubY, nacelleZ],
        fixed: true,
        color: 0xd6dbe0,
      },
      // Vertical tail fin for silhouette / "machine" read.
      fin: {
        geometry: box(0.06, 0.72, 0.55),
        pos: [0, hubY + 0.18, -0.58],
        fixed: true,
        color: 0xc5ccd3,
      },
      // Hub heavy relative to blades: >10:1 mass ratios across joints make
      // the impulse solver flex the welds visibly.
      hub: {
        geometry: cylinder(0.48, 0.4),
        pos: [0, hubY, hubZ],
        geomRot: zAxisGeomRot,
        density: 6,
        color: 0x4a525a,
      },
      // Nose cone welded to the hub (light — pure silhouette).
      nose: {
        geometry: cone(0.55, 0.36),
        pos: [0, hubY, hubZ + 0.42],
        geomRot: zFwdGeomRot,
        density: 1.2,
        color: 0xd6dbe0,
      },
    }
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3
      // Long thin blade — inner tip clears the hub (r 0.4) so contacts
      // don't fight the motor (regression covered by vehicles.test).
      // Slightly proud of the hub face so blades never clip the nacelle.
      parts[`blade${i}`] = {
        geometry: box(0.3, 2.7, 0.07),
        pos: [-dSin(a) * bladeR, hubY + dCos(a) * bladeR, hubZ + 0.14],
        rot: qAxisAngle([0, 0, 1], a),
        density: 1.5,
        color: 0xf2efe8,
      }
    }
    return parts
  })(),
  joints: (() => {
    const bladeR = 1.55
    const hubZ = 1.35
    const nacelleZ = 0.42

    const joints: Record<string, JointDef> = {
      // Revolute parented to the nacelle so the housing is the structural root.
      spin: revolute('nacelle', 'hub', {
        anchorA: [0, 0, hubZ - nacelleZ],
        anchorB: [0, 0, 0],
        axis: 'z',
      }),
      nose: fixedJoint('hub', 'nose', [0, 0, 0.42], [0, 0, 0]),
    }
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3
      joints[`weld${i}`] = fixedJoint(
        'hub',
        `blade${i}`,
        [-dSin(a) * bladeR, dCos(a) * bladeR, 0.14],
        [0, 0, 0],
      )
    }
    return joints
  })(),
  onTick(ctx) {
    // Slightly stronger motor than the old bare rotor — nose + longer blades
    // add inertia, but we still target 1.6 rad/s (vehicles.test).
    ctx.motor('spin').velocity(1.6, 4000)
  },
})

/** Passive seesaw — a joints demo with no script at all. */
export const seesaw = defineEntity({
  parts: {
    base: { geometry: box(0.5, 0.85, 1.1), pos: [0, 0.425, 0], fixed: true, color: 0x6b6259 },
    // ~40 kg real (schizo ADR 0016): a thick playground beam. The old 0.26 kg plank
    // teleported skyward the moment an 80 kg pawn stepped on one end.
    plank: { geometry: box(4.2, 0.14, 0.9), pos: [0, 0.95, 0], density: 76, friction: 0.8, color: 0xb59b6a },
  },
  joints: {
    hinge: revolute('base', 'plank', {
      anchorA: [0, 0.525, 0],
      anchorB: [0, -0.07, 0],
      axis: 'z',
      limits: [-0.45, 0.45],
    }),
  },
})

/** The contraptions collection — the root registry spreads this into `entities`. */
export const contraptions = { windmill, seesaw }
