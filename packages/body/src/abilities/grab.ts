import {
  Buttons,
  DT,
  carryAnchorFor,
  clamp,
  qRotate,
  vAdd,
  vClampLen,
  vScale,
  vSub,
  type BodyCap,
  type Ctx,
  type InputFrame,
  type Q4,
  type V3,
} from '@schizo/engine'
import { type PlayerState } from '../state'
import { canCarry } from '../shared'

/**
 * Grab beam: a spring-damper at the grabbed point, never a hard snap.
 * Wielding owns LMB (fire) — the beam and carry wait for empty hands. A NEAR,
 * loose, light prop is picked UP (carry to the chest anchor); everything else
 * stays the beam.
 *
 * It used to say "the build tool" there, and that was the honest description:
 * the in-game place/delete/grab tools were what this existed for. They are
 * gone (ADR 0076) and this is not — `st.canGrab` is the gate now, so the beam
 * is a power a world hands out rather than something every bare hand has. A
 * kit pawn built with the default `grab: 'always'` has it unconditionally, as
 * it always did.
 */
export const runGrab = (
  ctx: Ctx,
  st: PlayerState,
  body: BodyCap,
  inp: InputFrame,
  fwd: V3,
  yawQ: Q4,
  eye: V3,
  pressed: (b: number) => boolean,
): void => {
  const {
    BEAM_REF_MASS,
    CARRY_DAMPING,
    CARRY_MAX_ACCEL,
    CARRY_STIFFNESS,
    GRAB_DAMPING,
    GRAB_MAX_ACCEL,
    GRAB_RANGE,
    GRAB_STIFFNESS,
    THROW_REF_MASS,
    THROW_SPEED,
  } = st.t
  if (st.canGrab && !st.weapon && (inp.buttons & Buttons.GRAB) !== 0) {
    if (!st.held) {
      // Sensors (ghosted pawns riding seats/ragdolls) are not grabbable.
      const hit = ctx.raycast(eye, fwd, GRAB_RANGE, { excludeSensors: true })
      // Don't yank a weapon out of another player's hands — it's hard-pinned
      // to their pawn, so a grab would only fight the pin (other objects are
      // fair game; a soft beam tug over a crate is fine).
      if (hit && hit.body.isDynamic() && !(hit.body.wieldable() && hit.body.heldByOther())) {
        const carry = canCarry(st.t, hit)
        st.held = {
          ref: hit.ref,
          dist: clamp(hit.distance, 1.2, GRAB_RANGE),
          // Carrying holds the CENTER (reads as held in both hands, not
          // dangled by a corner).
          local: carry ? [0, 0, 0] : hit.body.pointToLocal(hit.point),
          mode: carry ? 'carry' : 'beam',
          anchor: carry ? carryAnchorFor(hit.body.boundRadius()) : [0, 0, 0],
        }
      }
    }
    const cap = st.held ? ctx.body(st.held.ref) : null
    if (st.held && cap) {
      let target: V3
      let stiffness = GRAB_STIFFNESS
      let damping = GRAB_DAMPING
      let maxAccel = GRAB_MAX_ACCEL
      if (st.held.mode === 'carry') {
        // Ride the chest anchor in the yaw frame — stable while you look
        // around, moves with you, and the rig's arms reach for it.
        target = vAdd(body.position(), qRotate(yawQ, st.held.anchor))
        stiffness = CARRY_STIFFNESS
        damping = CARRY_DAMPING
        maxAccel = CARRY_MAX_ACCEL
      } else {
        st.held.dist = clamp(st.held.dist + inp.reach * 0.6, 1.2, GRAB_RANGE)
        target = vAdd(eye, vScale(fwd, st.held.dist))
      }
      const anchor = cap.pointToWorld(st.held.local)
      const err = vSub(target, anchor)
      const vel = cap.velocityAt(anchor)
      // Mass-aware beam (see BEAM_REF_MASS): scaling the WHOLE spring-damper
      // output (not just the clamp) keeps stiffness and damping in ratio — a
      // weakened spring stays critically damped instead of going wobbly.
      // Carry is exempt: it's gated to CARRY_MAX_MASS, already in-hands.
      const heavy = st.held.mode === 'carry' ? 1 : Math.min(1, BEAM_REF_MASS / cap.mass())
      const accel = vScale(vClampLen(vSub(vScale(err, stiffness), vScale(vel, damping)), maxAccel), heavy)
      // impulse = force·DT = (mass·accel)·DT — per-tick integration, explicit.
      cap.applyImpulseAt(vScale(accel, cap.mass() * DT), anchor)
      cap.dampAngular(st.held.mode === 'carry' ? 0.86 : 0.96)
      if (pressed(Buttons.THROW)) {
        // Launch speed fades with mass (see THROW_REF_MASS): the impulse still
        // scales by mass so the SPEED lands where the fade says.
        const toss = THROW_SPEED * Math.min(1, THROW_REF_MASS / cap.mass())
        cap.applyImpulse(vScale(fwd, toss * cap.mass()))
        st.held = null
      }
    } else {
      st.held = null
    }
  } else {
    st.held = null
  }
}
