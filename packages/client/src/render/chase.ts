import { clamp, qRotate, type Q4 } from '@schizo/engine'

/**
 * THE CHASE RECENTER — a driven vehicle's camera drifts back behind the hull
 * once the player stops steering the view.
 *
 * Driving is the one mode where the look thumb has a second job. On foot the
 * camera is aim: you point it because pointing it IS the verb. In a vehicle
 * nothing fires (the `vehicle` context is exclusive and binds no trigger —
 * input/stock.ts), so the look is pure sightseeing, and every glance sideways
 * leaves the player driving blind until they manually wind the camera back.
 * Every third-person driving game answers this the same way: the orbit is
 * free, and it comes home on its own.
 *
 * **It is a nudge to the player's look, not a camera override.** The yaw the
 * orbit renders from is `InputController.yaw`, so a rig that quietly held its
 * own recentred angle would diverge from the look accumulator and snap on
 * dismount. This returns deltas for {@link InputController.addLook} instead —
 * the same sanctioned path recoil uses — which means the look angle stays
 * single-owner, you step out of the truck facing where the camera was, and a
 * world that swaps in its own `CameraRig` inherits the behaviour for free.
 *
 * View code: no determinism domain, no goldens.
 * [ADR 0094](../../../../docs/decisions/0094-the-camera-comes-home-behind-the-vehicle.md)
 */

/**
 * Look-idle (s) before the swing begins. Long enough to hold a deliberate
 * glance — check a mirror, look at what you just drove past — and short enough
 * that it reads as the camera helping rather than the camera lagging.
 */
export const CHASE_DELAY = 1.0
/** Exponential convergence rate (1/s) once the swing is at full authority. */
export const CHASE_RATE = 2.6
/**
 * The swing's authority fades in across this window (s). Without it the rate
 * steps from 0 to full on one frame, and an exponential ease is fastest where
 * the error is largest — so a player looking dead backwards gets whipped
 * round at the instant the timer expires. Fading in makes the start of the
 * swing a drift regardless of how far it has to travel.
 */
export const CHASE_RAMP = 0.6
/**
 * The pitch the chase pose comes home to (rad; negative looks DOWN, matching
 * the mousemove sign in input.ts). A shade above level, so the camera reads
 * over the roof at the road ahead rather than at the sky or the bonnet.
 *
 * Recentring pitch at all is a feel call: "behind the vehicle" is a yaw
 * statement, but a look left parked at +40° of pitch is still not the chase
 * pose, and coming home on one axis only leaves the camera half-corrected.
 */
export const CHASE_PITCH = -0.09
/**
 * Below this the hull's heading is noise. A vehicle standing on its nose or
 * its roof projects almost nothing onto the ground plane, so `atan2` of what
 * is left is arbitrary and swings hard from frame to frame — the camera would
 * spin while the truck tumbled. Hold the look still instead and let the
 * player watch the crash.
 */
const HEADING_MIN = 0.15

/** No swing this frame. */
const HOLD = { dYaw: 0, dPitch: 0 }

/**
 * Shortest signed way round from `a` to 0 — the same periodic identity as
 * input.ts's `wrapYaw`, kept local rather than hoisted: it is one line of
 * arithmetic, the engine has no angle module to put it in, and adding one to
 * the sim's math surface to serve a single client file is the wrong altitude.
 */
const shortest = (a: number): number => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2

/**
 * How far to nudge the look this frame so it eases back behind `hullRot`.
 *
 * `lookIdle` is seconds since the PLAYER last moved the look
 * ({@link InputController.lookIdle}) — not since anything moved it, which is
 * the distinction that lets the swing drive the look without cancelling
 * itself. Any real look input zeroes it and the camera is the player's again
 * on that frame, which is what keeps the orbit genuinely free.
 */
export function chaseRecenter(
  yaw: number,
  pitch: number,
  hullRot: Q4,
  lookIdle: number,
  dt: number,
): { dYaw: number; dPitch: number } {
  if (lookIdle < CHASE_DELAY) return HOLD
  // The hull's nose is local −Z (the kit convention; vehicleSlip.ts reads it
  // the same way), and the camera looks along its own −Z — so the yaw that
  // frames the vehicle from behind is the yaw whose view direction IS the
  // nose direction. Same conversion the aim assist uses for a target bearing.
  const fwd = qRotate(hullRot, [0, 0, -1])
  if (Math.hypot(fwd[0], fwd[2]) < HEADING_MIN) return HOLD
  const t = clamp((lookIdle - CHASE_DELAY) / CHASE_RAMP, 0, 1)
  const k = Math.min(1, dt * CHASE_RATE * t * t * (3 - 2 * t))
  return {
    dYaw: shortest(Math.atan2(-fwd[0], -fwd[2]) - yaw) * k,
    dPitch: (CHASE_PITCH - pitch) * k,
  }
}
