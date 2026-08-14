import { qRotate, type EntityInst, type Q4, type SimWorld, type V3 } from '@schizo/engine'

/**
 * vehicleSlip — render-only per-wheel + hull slip, derived PURELY from
 * replicated body velocity (`rb.linvel`/`rb.angvel`), rotation, and geometry:
 * no wire data, no sim mutation (the derived-state discipline of render/audio.ts).
 * The ONE shared source of "is this wheel sliding" for the tire-smoke/dust
 * emitters, the skid-mark decals, and the tire-screech audio (the camera reads
 * hull `lateralSlip` inline).
 *
 * Slip decomposes into LATERAL — the hull sliding sideways (a drift), shared by
 * every wheel — plus per-wheel LONGITUDINAL — wheelspin or lockup, the wheel's
 * contact-surface speed vs the hull's forward speed. A wheel's `slip` combines
 * both, so a handbrake-locked rear (lateral + lockup) smokes harder than a
 * rolling front (lateral only), which reads right.
 *
 * Ground contact is a real per-wheel DOWN-PROBE (`world.raycast`, the same
 * capability the rig's foot-IK uses): cast straight down from the wheel centre,
 * excluding this vehicle, and a hit within `radius + PROBE_MARGIN` is the true
 * contact — its point (where marks/smoke go), its normal (so marks lie flat on
 * slopes), and the struck `surface` tag (so effects key to the terrain). No hit
 * ⇒ the wheel is airborne ⇒ `contact: null`, and nothing is laid or emitted.
 * This replaced the old flat-ground guess (`centre − radius·up`) + the hull
 * vertical-velocity `grounded` heuristic, which laid marks in mid-air at a
 * jump's apex (vy≈0) and off a flipped, slowly-tumbling truck (the wheels'
 * phantom "contact" floated wherever the airborne geometry was). The hull-level
 * `grounded` stays as a coarse read; the per-wheel `grounded` is ground truth.
 */

const AIRBORNE_VY = 3 // |hull vertical speed| (m/s) above which there's no ground contact
const PROBE_MARGIN = 0.35 // m past the wheel bottom a down-probe still counts as contact
const DOWN: V3 = [0, -1, 0]

export interface WheelSlip {
  /** Combined lateral + longitudinal slip speed at the contact patch (m/s). */
  slip: number
  /** True ground point under the wheel (down-probe hit), or null when airborne
   *  — where smoke/marks go. */
  contact: V3 | null
  /** Ground normal at the contact (marks lie flat on slopes), or null airborne. */
  normal: V3 | null
  /** The contacted part's `PartDef.surface` tag ('tarmac'/'dirt'/…), or
   *  undefined (untagged / airborne). */
  surface?: string
  /** This wheel has ground contact (the down-probe hit within reach). */
  grounded: boolean
}

export interface VehicleSlipResult {
  /** Hull horizontal ground speed (m/s). */
  speed: number
  /** Signed hull velocity along its nose (forward +). */
  forwardSpeed: number
  /** Signed hull velocity along its right axis — the sideways slide of a drift. */
  lateralSlip: number
  /** Hull not airborne (has ground contact). */
  grounded: boolean
  wheels: Record<string, WheelSlip>
}

/** Pure hull metrics from linear velocity + rotation (headless-testable). */
export function hullSlip(
  lin: V3,
  rot: Q4,
): { speed: number; forwardSpeed: number; lateralSlip: number; grounded: boolean } {
  const fwd = qRotate(rot, [0, 0, -1])
  const right = qRotate(rot, [1, 0, 0])
  return {
    speed: Math.sqrt(lin[0] * lin[0] + lin[2] * lin[2]),
    forwardSpeed: lin[0] * fwd[0] + lin[2] * fwd[2],
    lateralSlip: lin[0] * right[0] + lin[2] * right[2],
    grounded: Math.abs(lin[1]) < AIRBORNE_VY,
  }
}

/**
 * Pure per-wheel longitudinal slip (headless-testable): |surfaceSpeed −
 * forwardSpeed|. Wheels spin about their local +X and forward roll is NEGATIVE
 * spin (the kit convention: "negative spin about +X rolls toward the nose"), so
 * the surface speed is negated to share the hull's +forward sign — a freely
 * rolling wheel then reads ≈ 0 slip, a locked or spinning wheel reads high.
 */
export function wheelLongSlip(wheelRot: Q4, wheelAngvel: V3, radius: number, forwardSpeed: number): number {
  const axis = qRotate(wheelRot, [1, 0, 0])
  const surfaceSpeed = -(wheelAngvel[0] * axis[0] + wheelAngvel[1] * axis[1] + wheelAngvel[2] * axis[2]) * radius
  return Math.abs(surfaceSpeed - forwardSpeed)
}

/** Read a driven/remote vehicle's slip from replicated state. `wheelNames` are
 *  the wheel part names (the same names the spec/wheelPose use). Returns null if
 *  the hull body isn't present yet. */
export function vehicleSlip(world: SimWorld, ent: EntityInst, wheelNames: string[]): VehicleSlipResult | null {
  const hullId = ent.partIds.values().next().value as number | undefined
  const hull = hullId !== undefined ? world.bodies.get(hullId) : undefined
  if (!hull) return null
  const lv = hull.rb.linvel()
  const { speed, forwardSpeed, lateralSlip, grounded } = hullSlip([lv.x, lv.y, lv.z], hull.currRot)
  const wheels: Record<string, WheelSlip> = {}
  for (const name of wheelNames) {
    const wid = ent.partIds.get(name)
    const rec = wid !== undefined ? world.bodies.get(wid) : undefined
    if (!rec) continue
    const r = rec.geom.kind === 'cylinder' ? rec.geom.r : 0.4
    const av = rec.rb.angvel()
    const longSlip = wheelLongSlip(rec.currRot, [av.x, av.y, av.z], r, forwardSpeed)
    const slip = Math.sqrt(longSlip * longSlip + lateralSlip * lateralSlip)
    // Real ground truth: probe straight down from the wheel centre, past this
    // vehicle. A hit within radius+margin is contact; else the wheel is airborne.
    const c = rec.currPos
    const hit = world.raycast([c[0], c[1], c[2]], DOWN, r + PROBE_MARGIN, ent.id, undefined, {
      excludeSensors: true,
    })
    wheels[name] = hit
      ? { slip, contact: hit.point, normal: hit.normal, surface: hit.surface, grounded: true }
      : { slip, contact: null, normal: null, grounded: false }
  }
  return { speed, forwardSpeed, lateralSlip, grounded, wheels }
}
