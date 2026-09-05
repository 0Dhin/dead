import { ease, smoothstep, type SimWorld } from '@schizo/engine'
import { blendAngle, solveTwoBone } from './ik'
import type { PoseCtx } from './ctx'
import type { RigInst } from './types'
import {
  ANKLE_H, BRACE_LEG_GATE, CLEARANCE, DROP_RELEASE, DROP_TAKE, HEEL_UP, IDLE_STEP_DIST, IDLE_STEP_TIME,
  MIDLINE_FOOT, PLANT_RAY, ROCKER_HEEL, ROCKER_TOE, RUN_LIFT, RUN_SINK, RUN_TUCK, SPREAD_MAX,
  SINK_EASE, STANCE_ADJUST_CHANCE, STANCE_RUN, STANCE_WALK, STOP_STEP_HEIGHT, STRAFE_LIFT, STRAFE_SWAY, STRAFE_SWAY_FULL,
  STRAFE_SWAY_MIN, TOE_OFF, WALK_REF, WALK_SINK,
  fract,
} from './tuning'

/**
 * Foot-plant IK (moved verbatim from rig.ts pose()): heel-strike plants, swing
 * prediction, idle re-steps, reach backstop, rocker, and the two-bone leg
 * solve. Mutates the sway/bob it was handed (strafe weight-shift, walking
 * sink, reach drop) — the caller reassigns from the return. Takes the shared
 * PoseCtx BY REFERENCE (docs/performance.md — no per-frame allocations); every
 * `this.ctx.*` in the original is now `ctx.*`.
 */
/** The biped's capsule half-heights (m), standing and crouched — the ray-miss
 *  ground fallback needs them (feet plant at the capsule bottom). Formerly
 *  imported from fy content; now a driver param (RigRenderer.bipedDims) so
 *  any world's pawn can supply its own. */
export interface CapsuleDims { half: number; halfCrouched: number }

export function footPlant(
  ctx: PoseCtx,
  world: SimWorld, inst: RigInst, dt: number,
  runFrac: number, sprintFrac: number, speed: number, latFrac: number, swingN: number,
  cr: number, stride: number, vx: number, vz: number, faceX: number, faceZ: number,
  swayX: number, bobY: number,
): { swayX: number; bobY: number } {
  const rig = inst.rig
  const ent = inst.ent
  // Body-size scale (size mechanic): foot spread/clearance/plant reach track LEG
  // length, pelvis sink tracks body HEIGHT. Both are 1 at identity (byte-
  // identical goldens); the two-bone leg solve already reads the scaled bone
  // lengths off the pivots, so this only scales the world-space feel constants.
  const stanceFrac = STANCE_WALK + (STANCE_RUN - STANCE_WALK) * runFrac
  const cycle = inst.phase / (Math.PI * 2)
  const moving = speed > 0.25
  // Strafe weight-shift: rock the pelvis laterally over the stance foot each
  // step (same phase as the pelvis roll) so a side-step reads as weighted
  // alternating steps, not a flat glide. Strafe-only; forward walk untouched.
  // …banded out under a walking pace: the rock is a stride's, and a body
  // decelerating to a stop has no stride left to rock over. Left unbanded it
  // was 33 mm of pelvis on the frame the gait let go (ADR 0112).
  if (moving) swayX += STRAFE_SWAY * Math.abs(latFrac) * Math.sin(inst.phase) * smoothstep((speed - STRAFE_SWAY_MIN) / (STRAFE_SWAY_FULL - STRAFE_SWAY_MIN))
  // Walking crouch: a straight-standing leg has zero reach headroom, so
  // the pelvis rides slightly low while moving (real gaits do the same).
  // Pelvis sink is a height (ADR 0007).
  // Scaled by the IK's own weight: the sink exists to give the leg solve reach
  // headroom, and at weight 0 there is no solve to give it to. Unscaled, it
  // landed in full on the first frame the IK came back — 46 mm of pelvis at
  // the top of a mantle, before the legs had any say (ADR 0112).
  // …and EASED (`SINK_EASE`): the speed it reads collapses 40 % a tick when
  // the sim stops, and the pelvis followed it up 27 mm in a frame. A stride
  // that outruns the ease for a few frames is caught by the reach backstop
  // below, which is what the backstop is for.
  const wantSink = moving
    ? (WALK_SINK + 0.05 * swingN + RUN_SINK * runFrac) * inst.body.height * Math.min(1, speed / WALK_REF) * inst.ikBlend
    : 0
  inst.sink = ease(inst.sink, wantSink, dt, SINK_EASE)
  bobY -= inst.sink

  // Pelvis world with the CURRENT eased angles — legs hang off this.
  const rootName = rig.bones.thighL.parent!
  const rootBone = rig.bones[rootName]
  const pa = inst.angles[rootName]
  ctx.boneLocal(rootBone, pa, swayX, bobY, ctx.mLocal)
  ctx.mPelvis.multiplyMatrices(ctx.mRoot, ctx.mLocal)
  ctx.mPelvisInv.copy(ctx.mPelvis).invert()

  // Ray-miss fallback for foot plants: the capsule bottom — which the
  // crouch collider raises (center sinks, half shrinks), so blend by the
  // crouch weight or crouched feet would target ~0.28m underground.
  const groundFallbackY = ctx.vA.y - (inst.body.half + cr * (inst.body.halfCrouched - inst.body.half))
  let drop = 0

  // Moving-platform support: a plant is a fixed point on the GROUND, but on a
  // driven truck's bed / a lift the ground itself moves — so advect each
  // planted foot by the support's velocity, keeping it fixed relative to the
  // PLATFORM instead of the world. Without this the stance foot skates back
  // and the idle foot shuffles in place. One probe below the body; static
  // ground is not dynamic → zero → planted feet behave exactly as before.
  let supDX = 0, supDY = 0, supDZ = 0
  // Only probe when a foot is actually planted (airborne feet don't advect) —
  // saves the raycast for jumping/falling characters.
  if (inst.footL.planted || inst.footR.planted) {
    const support = world.raycast([ctx.vA.x, ctx.vA.y + 0.4 * inst.body.height, ctx.vA.z], [0, -1, 0], PLANT_RAY * inst.body.height, ent.id, undefined, {
      excludeSensors: true,
    })
    if (support && support.body.isDynamic()) {
      const sv = support.body.velocityAt(support.point)
      supDX = sv[0] * dt
      supDY = sv[1] * dt
      supDZ = sv[2] * dt
    }
  }

  for (const side of ['L', 'R'] as const) {
    const foot = side === 'L' ? inst.footL : inst.footR
    // Ride the platform: carry the planted point along with the moving support.
    if (foot.planted && (supDX !== 0 || supDY !== 0 || supDZ !== 0)) {
      foot.plant.x += supDX
      foot.plant.y += supDY
      foot.plant.z += supDZ
    }
    const thighDef = rig.bones[`thigh${side}`]
    const shinDef = rig.bones[`shin${side}`]
    const footDef = rig.bones[`foot${side}`]
    if (!thighDef || !shinDef || !footDef) continue

    // Hip in world.
    ctx.vB.set(thighDef.pivot[0], thighDef.pivot[1], thighDef.pivot[2]).applyMatrix4(ctx.mPelvis)
    const hipX = ctx.vB.x
    const hipY = ctx.vB.y
    const hipZ = ctx.vB.z

    // Heel strike at u=0: L strikes at phase π/2, R half a cycle later.
    const u = fract(cycle - (side === 'L' ? 0.25 : 0.75))
    if (u < foot.prevU) foot.released = false // new cycle
    foot.prevU = u

    // FIRST FRAME BACK UNDER THE IK — and the reason a running landing used to
    // kick one leg straight out. `hasTarget` is cleared whenever the IK lets go
    // (airborne, seated, ragdolling, far — the `wantIK` reset in rig.ts), and
    // everything this foot remembers about its swing is then from BEFORE the
    // gap: `lift` is a world point the body has since flown metres away from,
    // and `swingFrom` can sit AHEAD of `u`, which takes the swing's smoothstep
    // negative and EXTRAPOLATES the target away from the ground point instead
    // of interpolating toward it. Either way the solve is handed a target far
    // outside the leg's reach, clamps to it, and draws one locked leg pointing
    // at nothing — measured at 8.7 m of over-reach on a running drop from 14 m,
    // against 0.085 m for a healthy stride, and held for 10–25 frames.
    // So the swing restarts from where the foot IS: the last drawn ankle, which
    // is a real position, costs no raycast, and (with `s` starting at 0) makes
    // the first IK target the pose the air left behind — no pop to blend away.
    if (!foot.hasTarget) {
      const drawn = inst.posed ? inst.boneWorld.get(`foot${side}`) : undefined
      if (drawn !== undefined) {
        const e = drawn.elements
        foot.lift.set(e[12], e[13] - ANKLE_H * inst.body.leg, e[14])
      } else {
        foot.lift.set(hipX, groundFallbackY, hipZ) // never drawn yet — the capsule's own floor
      }
      foot.swingFrom = u
      foot.released = false
    }

    if (moving) {
      foot.stepT = -1
      const inStance = u < stanceFrac && !foot.released
      if (inStance) {
        if (!foot.planted) {
          // Heel strike: freeze the plant where the swing arc ended.
          const sx = foot.hasTarget ? foot.target.x : hipX
          const sz = foot.hasTarget ? foot.target.z : hipZ
          ctx.groundAt(world, ent.id, sx, hipY, sz, groundFallbackY, foot.plant, foot.normal, inst.carryId, inst.body.leg)
          foot.planted = true
        }
        // Out of reach behind us? Release early (rolls into swing) —
        // geometry decides liftoff, phase only schedules strikes.
        const rx = foot.plant.x - hipX
        const rz = foot.plant.z - hipZ
        if (Math.sqrt(rx * rx + rz * rz) > (SPREAD_MAX + 0.06) * inst.body.leg && u > 0.12) {
          foot.lift.copy(foot.plant)
          foot.planted = false
          foot.released = true
          foot.swingFrom = u
        } else {
          foot.target.copy(foot.plant)
        }
      }
      if (!inStance || foot.released) {
        if (foot.planted) {
          foot.lift.copy(foot.plant)
          foot.planted = false
          foot.swingFrom = Math.max(u, stanceFrac)
        }
        // Predicted landing: ahead along travel, capped by leg reach.
        const aheadT = (stanceFrac * (stride / Math.max(speed, 0.5))) * 0.5
        const ahead = Math.min(speed * aheadT, SPREAD_MAX * inst.body.leg)
        const inv = 1 / Math.max(speed, 0.01)
        let predX = hipX + vx * inv * ahead
        let predZ = hipZ + vz * inv * ahead
        // Ran into a wall (braced ahead): the impact bounces the velocity, so
        // the prediction would aim the swing foot BEHIND the hip and kick the
        // leg back. Project out that backward component (foot lands under/beside
        // the hip — a catch, not a back-kick). Gated by the brace, so backpedal
        // (no wall ahead) is untouched.
        if (inst.brace.blend > BRACE_LEG_GATE) {
          const ox = predX - hipX
          const oz = predZ - hipZ
          const along = ox * faceX + oz * faceZ
          if (along < 0) {
            predX -= along * faceX
            predZ -= along * faceZ
          }
        }
        ctx.groundAt(world, ent.id, predX, hipY, predZ, groundFallbackY, ctx.vG, ctx.vN, inst.carryId, inst.body.leg)
        const span = Math.max(0.05, 1 - foot.swingFrom)
        const uS = Math.min(1, (u - foot.swingFrom) / span)
        const s = uS * uS * (3 - 2 * uS)
        foot.target.copy(foot.lift).lerp(ctx.vG, s)
        const arc = Math.sin(Math.PI * uS)
        // Swing clearances are LEG lengths (ADR 0007): a big body lifts its
        // feet proportionally, instead of skimming the floor with a fixed 5 cm.
        foot.target.y +=
          (CLEARANCE + (0.08 + RUN_LIFT * (runFrac + sprintFrac * 0.6)) * swingN +
            STRAFE_LIFT * Math.abs(latFrac)) * arc * inst.body.leg
        // Recovery tuck: mid-swing, draw the foot IN under the hip so the
        // shin folds (heel toward the hip) — a driven run knee, not a stiff
        // pendulum. Run-scaled, and nil at the landing (arc → 0) so the
        // plant prediction is untouched.
        const tuck = RUN_TUCK * inst.body.leg * (runFrac + sprintFrac * 0.5) * arc
        foot.target.x += (hipX - foot.target.x) * tuck
        foot.target.z += (hipZ - foot.target.z) * tuck
        foot.normal.copy(ctx.vN)
      }
    } else {
      // Idle: plant under the hip; drift or turning re-steps the foot.
      ctx.groundAt(world, ent.id, hipX, hipY, hipZ, groundFallbackY, ctx.vG, ctx.vN, inst.carryId, inst.body.leg)
      const other = side === 'L' ? inst.footR : inst.footL
      if (!foot.planted && foot.stepT < 0) {
        // THE FOOT THE STRIDE LEFT IN THE AIR (ADR 0112). This planted it
        // under the hip on the frame the gait let go — and a body stopping
        // from a run lets go with one foot mid-swing, so that foot crossed
        // half a metre in a sixtieth of a second: measured 559 mm back and
        // 170 mm down on a sprint stop, the "teleports into the idle" report.
        //
        // So the foot lands where it IS. A low foot plants on the ground under
        // itself and the drift rule below walks it home on the next frame, one
        // foot at a time; a foot still in the air takes the idle's own step
        // down from where it hangs. `lift` is the last drawn ankle when the
        // IK has just come back (the `hasTarget` restart above), and the last
        // swing target otherwise — either is a real position.
        const from = foot.hasTarget ? foot.target : foot.lift
        ctx.groundAt(world, ent.id, from.x, hipY, from.z, groundFallbackY, foot.plant, foot.normal, inst.carryId, inst.body.leg)
        foot.planted = true
        // …and a foot left behind steps home NOW rather than waiting a frame
        // for the drift rule: for that one frame it would be a planted foot
        // out of reach, and the backstop below would drop the pelvis to it.
        if (from.y - foot.plant.y > STOP_STEP_HEIGHT * inst.body.leg || foot.plant.distanceTo(ctx.vG) > IDLE_STEP_DIST * inst.body.leg) {
          foot.lift.copy(from)
          foot.stepT = 0
        }
      } else if (foot.planted && foot.stepT < 0 && other.stepT < 0) {
        // Re-step when drifted — or when the plant ended up on the WRONG
        // side of the body (turning in place rotates the hips over
        // world-fixed plants; without this the legs cross).
        ctx.vT.copy(foot.plant).applyMatrix4(ctx.mPelvisInv)
        const wrongSide = side === 'L' ? ctx.vT.x > -0.02 : ctx.vT.x < 0.02
        // …and the STANCE ADJUST. A weight transfer does not move a foot — that
        // is not what people do — but it is when the freed foot gets the chance
        // to, and a body that stands for a minute without ever re-placing one
        // reads as a statue: measured, the old idle moved a foot 0.9 cm in 28 s.
        // The step target is the ground under this hip, so an adjust is exactly
        // as big as the shift that freed it (~5.5 cm), not a stride.
        // OCCASIONAL, or a metronome: every transfer would tap a foot down
        // every 15 s forever. Render-side randomness is fine here and the
        // studio pins it, so a scrub still replays identically.
        const freed = side === 'L' ? inst.stance > 0 : inst.stance < 0
        const transfer = inst.stance !== foot.stanceSeen
        if (transfer) foot.stanceSeen = inst.stance
        const adjust = transfer && freed && Math.random() < STANCE_ADJUST_CHANCE
        if (adjust || foot.plant.distanceTo(ctx.vG) > IDLE_STEP_DIST * inst.body.leg || wrongSide) {
          foot.stepT = 0
          foot.lift.copy(foot.plant)
        }
      }
      if (foot.stepT >= 0) {
        foot.stepT += dt / IDLE_STEP_TIME
        if (foot.stepT >= 1) {
          foot.plant.copy(ctx.vG)
          foot.normal.copy(ctx.vN)
          foot.stepT = -1
          foot.target.copy(foot.plant)
        } else {
          const s = foot.stepT * foot.stepT * (3 - 2 * foot.stepT)
          foot.target.copy(foot.lift).lerp(ctx.vG, s)
          foot.target.y += CLEARANCE * inst.body.leg * Math.sin(Math.PI * foot.stepT)
        }
      } else {
        foot.target.copy(foot.plant)
      }
    }
    foot.hasTarget = true

    // Reach backstop (before the solve): a still-stretched STANCE leg
    // pulls the pelvis down a little (the rocker + early release should
    // do most of the work — this only catches slopes/steps).
    ctx.vT.copy(foot.target)
    ctx.vT.y += ANKLE_H * inst.body.leg
    ctx.vB.set(ctx.vT.x - hipX, ctx.vT.y - hipY, ctx.vT.z - hipZ)
    const reach = ctx.vB.length()
    // Both guards are LENGTHS (ADR 0007). The leg reaches its own foot target
    // with well under a centimetre to spare at the canonical size, so a body
    // whose limbs grew while these did not gets a backstop that engages later
    // and gives back less — and the foot stops touching the floor.
    const maxD = -shinDef.pivot[1] - footDef.pivot[1] - 0.015 * inst.body.leg
    // A foot mid-STEP is not a stance leg — its target is in the air on its
    // way home, and dropping the pelvis to reach it is exactly the pop a step
    // exists to avoid.
    if (foot.planted && foot.stepT < 0 && reach > maxD) {
      drop = Math.max(drop, Math.min(0.12 * inst.body.leg, (reach - maxD) * 0.9))
    }
  }

  // …EASED, quickly down and gently back.
  //
  // `drop` is computed from PLANTED feet only, so it steps whenever a foot
  // leaves or meets the ground: measured on a standing body re-placing a foot,
  // 8 mm of pelvis in one frame as the foot lifted and 4 mm back as it landed,
  // which pops the whole body. Both are the requirement changing all at once
  // rather than the body doing anything.
  //
  // TAKEN faster than it is given back: a foot that has just planted wants its
  // reach promptly, and lagging that side leaves the leg a few millimetres
  // over-extended for a frame or two — the solve clamps and the foot floats by
  // that much, which is 4 mm and invisible. Releasing can be lazier still,
  // since a pelvis lower than the reach demanded is never a foot off the floor.
  //
  // Assigned back, because `drop` is used TWICE and the two must agree: the
  // pelvis sinks by it here, and the leg solve below adds it back to the target
  // so the foot stays where it was. Easing one and not the other is the pelvis
  // moving under a leg that did not expect it.
  drop = ease(inst.drop, drop, dt, drop > inst.drop ? DROP_TAKE : DROP_RELEASE)
  inst.drop = drop
  bobY -= drop

  for (const side of ['L', 'R'] as const) {
    const foot = side === 'L' ? inst.footL : inst.footR
    const thighDef = rig.bones[`thigh${side}`]
    const shinDef = rig.bones[`shin${side}`]
    const footDef = rig.bones[`foot${side}`]
    if (!thighDef || !shinDef || !footDef) continue
    const L1 = -shinDef.pivot[1]
    const L2 = -footDef.pivot[1]
    const u0 = foot.prevU // this frame's cycle position (set above)

    // Ankle target in pelvis space (pelvis matrix pre-drop; the drop
    // shows up as extra relative height on the target).
    ctx.vT.copy(foot.target)
    ctx.vT.y += ANKLE_H * inst.body.leg
    // Foot ROCKER: heel-strike and toe-off raise the ankle along the
    // plant, extending effective reach exactly where the leg needs it.
    const w0 = u0 / Math.max(0.05, stanceFrac)
    // …banded out with the strafe rock above: a stop freezes the phase with
    // one foot on its toes, and the frame the gait let go took the whole
    // rocker off it at once — 92 mm of shin on a walk stop (ADR 0112).
    if (moving && foot.planted) {
      const heel = Math.max(0, 1 - w0 / 0.15)
      const toe = Math.max(0, (w0 - 0.6) / 0.4)
      ctx.vT.y += (ROCKER_HEEL * heel * heel + ROCKER_TOE * toe * toe) * inst.body.leg *
        smoothstep((speed - STRAFE_SWAY_MIN) / (STRAFE_SWAY_FULL - STRAFE_SWAY_MIN))
    }
    ctx.vT.applyMatrix4(ctx.mPelvisInv)
    // Feet never cross the body midline — legs cannot pass through
    // each other no matter where the plant ended up.
    // Stance half-width is a HIP separation, so it rides the body's radius —
    // a wide body plants wider, a tall thin one does not.
    const midline = MIDLINE_FOOT * inst.body.radius
    if (side === 'L') ctx.vT.x = Math.min(ctx.vT.x, -midline)
    else ctx.vT.x = Math.max(ctx.vT.x, midline)

    // Per-side roll range: generous outward, barely inward.
    const ik = solveTwoBone(
      ctx.vT.x - thighDef.pivot[0],
      ctx.vT.y - thighDef.pivot[1] + drop,
      ctx.vT.z - thighDef.pivot[2],
      L1, L2, -1,
      side === 'L' ? -0.85 : -0.1,
      side === 'L' ? 0.1 : 0.85,
      0.2 * inst.body.leg,
      inst.body.leg,
    )

    // Foot: flat on the plant normal, with push-off / heel-strike accents.
    ctx.vN.copy(foot.normal).transformDirection(ctx.mPelvisInv)
    const slopeP = Math.atan2(ctx.vN.z, Math.max(0.2, ctx.vN.y))
    let fx = -((pa?.x ?? 0) + ik.pitch + ik.bend) + slopeP
    if (moving) {
      // Pitch accents match the rocker: toes-down rolling off, toes-up
      // reaching for the strike.
      if (foot.planted) {
        fx -= TOE_OFF * swingN * Math.max(0, (w0 - 0.6) / 0.4)
        fx += HEEL_UP * 0.6 * swingN * Math.max(0, 1 - w0 / 0.15)
      } else {
        const span = Math.max(0.05, 1 - foot.swingFrom)
        const uS = Math.min(1, (u0 - foot.swingFrom) / span)
        fx += HEEL_UP * swingN * Math.max(0, uS - 0.6) / 0.4
      }
    }

    // ALL THREE AXES of the thigh, twist included — a leg the IK is planting is
    // the IK's whole leg, not two of its three components.
    //
    // The twist is the one nothing else in the rig writes: the procedural gait
    // states a thigh as `{x, z}` and every overlay does the same, so for years
    // the y stayed 0 and leaving it out cost nothing. A CLIP is not so tidy —
    // `applyClipToRig` writes a hip as a full quaternion — and an authored twist
    // that the solve could not reach simply stayed on the bone. Measured on the
    // drawn pose: 35.8° of hip twist at a run and 64.9° crouched on the pawn,
    // 15.5–18° on every zombie since its walk was authored. A leg twisted about
    // its own axis bends its knee sideways, which reads as "the legs are wrong"
    // rather than as a retarget bug, and no amount of tuning the clip helps
    // because the IK is drawing the leg either way.
    //
    // `ik.twist` is 0 here — the leg solve takes no swivel — so this writes the
    // zero it always meant. The ARM IK has always passed all three; this is the
    // leg catching up. A body past the IK's reach (`ikBlend` → 0 in the far LOD
    // band) still keeps its authored legs, twist and all, which is the one place
    // that whole quaternion was ever wanted.
    blendAngle(inst.angles, `thigh${side}`, inst.ikBlend, ik.pitch, ik.roll, ik.twist)
    blendAngle(inst.angles, `shin${side}`, inst.ikBlend, ik.bend)
    blendAngle(inst.angles, `foot${side}`, inst.ikBlend, fx)
  }
  return { swayX, bobY }
}
