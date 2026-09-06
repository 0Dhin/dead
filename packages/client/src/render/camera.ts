import * as THREE from 'three'
import { clamp, ease, qAxisAngle, qFromYawPitch, qMul, qRotate, type V3 } from '@schizo/engine'

/**
 * WoW-style orbit camera with over-the-shoulder framing: the scroll wheel
 * zooms from first-person (distance 0) out to a third-person orbit around the
 * focus. The mouse always steers yaw/pitch, and the camera orientation comes
 * straight from yaw/pitch — never lookAt — so the ray through screen center
 * is always the aim ray regardless of framing. Close in, the camera shifts
 * up-right to put the focus lower-left of the crosshair; the framing eases
 * back to centered as the zoom approaches MAX_DIST. When something sits
 * between the focus and the camera, the view pulls in instantly and eases
 * back out once clear.
 */

const ZOOM_STEP = 1.4
const MAX_DIST = 16
/** Below this the zoom snaps to first person instead of hovering at the ear. */
const FIRST_PERSON_SNAP = 1.0
const ZOOM_SMOOTHING = 9 // 1/s
const COLLISION_MARGIN = 0.25
/**
 * Where the focus sits at closest zoom, as fractions of the half-viewport
 * (0.3 = 30% of the way from center to the screen edge). Positive shifts the
 * camera right/up, so the focus reads lower-left of the crosshair. The world
 * offset scales with distance, so framing converges to first person on its
 * own and holds across FOV/aspect changes.
 */
const FRAME_X = 0.19
const FRAME_Y = 0.13
/**
 * The framing fades across this zoom window: full over-shoulder closer than
 * FRAME_NEAR, dead-centered past FRAME_FAR. Distant play must center — a
 * lingering offset grows to meters of world-space parallax and the aim
 * correction visibly angles the pawn toward the off-side crosshair point.
 */
const FRAME_NEAR = 3
const FRAME_FAR = 8.5
/**
 * The vertical framing keeps this fraction of itself at far zoom: the pawn
 * rides a touch low so the cursor still reads AHEAD of it. Only the lateral
 * offset must reach zero at range — it's what skews yaw and parallax;
 * height offset is pure composition.
 */
const FRAME_Y_FAR = 0.6
/** Aiming converges the orbit to this tight shoulder distance (never past
 *  first person — the pull clamps to the current zoom). */
export const AIM_DIST = 2.1
const AIM_EASE = 8 // 1/s
/** Wall-run camera tilt AWAY from the face (rad ~7°). Roll spins around the
 *  view axis, so the center ray — the aim ray — never moves: still aim-true. */
export const WALLRUN_CAM_ROLL = 0.12
const ROLL_EASE = 7 // 1/s — the tilt leans in with the run, eases back out
/** The pitch (rad) at which a shot's pitch curve is fully applied — a little
 *  under the input's clamp, so the last few degrees hold rather than keep
 *  pulling. */
const PITCH_CURVE_FULL = 1.2
/** How fast a shot's composition slides in (1/s): under the zoom's own ease,
 *  so a framing change reads as the camera re-composing, not flinching. */
const FRAME_EASE = 6

export class OrbitCamera {
  private targetDist = 0
  private dist = 0
  private collidedDist: number | null = null
  /** RMB aim-down-sights: set per frame; the pull eases in and out. */
  aiming = false
  private aimW = 0
  /** Target roll about the view axis (rad), set per frame — +tips the head
   *  LEFT (use for a RIGHT-side wall-run). Eased internally. */
  roll = 0
  private rollW = 0
  /**
   * Scale on the over-the-shoulder LATERAL offset, set per frame. 1 is the
   * on-foot framing; 0 centres the focus horizontally.
   *
   * The two halves of the framing are not the same kind of number, and this
   * file already says so: the lateral offset is the AIM one — it is what skews
   * yaw and parallax, which is why it must reach zero at range — and the
   * height offset is pure composition. So a mode with no crosshair to keep
   * clear wants the lateral gone and the composition kept, and this scales
   * only the lateral (ADR 0104). Driving is that mode: the `vehicle` context
   * binds no trigger, and a 0.89 m shoulder shift on a 2 m-wide truck reads as
   * the vehicle sitting off to one side at an angle, because it is.
   */
  shoulder = 1
  /** The eased copy. −1 until the first frame: a camera being placed for
   *  the first time has nothing to ease FROM, and a vehicle rig whose first
   *  frame drifted in from the on-foot shoulder would swing the hull across
   *  the screen on mount. */
  private sh = -1
  /**
   * Where the focus sits at close zoom — the shot's composition (ADR 0114),
   * set per frame in the same units as `FRAME_X`/`FRAME_Y` and EASED here, so
   * a shot change slides the subject across the frame rather than cutting it.
   * The defaults are the on-foot numbers the constants describe.
   */
  frameX = FRAME_X
  frameY = FRAME_Y
  private fx = FRAME_X
  private fy = FRAME_Y
  /**
   * A shot's distance (m at body scale 1), or null for the player's own zoom.
   * Never applied to a player in first person: a hang that forced a
   * first-person player out to third and back would be the camera fighting a
   * choice they made, and first person loses nothing by staying.
   */
  distOverride: number | null = null
  /**
   * Multiplies the PLAYER'S OWN zoom (the wheel's distance, the framing
   * presets) — the handheld profile's "a quarter further back" for the shots
   * that keep the player's distance. A shot's own `distOverride` is stated
   * absolutely and does not ride it.
   */
  zoomScale = 1
  /**
   * The pitch curve: the distance grows by `pitchDown` at full look-down and
   * shrinks by `pitchUp` at full look-up (fractions), so looking down climbs
   * the camera over the pawn instead of filling the frame with its back, and
   * looking up brings it in under the thing being looked at. Aim-true: only
   * the distance moves, never the angles.
   */
  pitchDown = 0
  pitchUp = 0

  /**
   * Body scale of whatever this camera is following (ADR 0007) — 1 for the
   * canonical adult. Every zoom distance is a length, so they all ride it:
   * held at 1, a 1.8× character frames its own chest at the distance that
   * frames a normal pawn head-to-toe, and a small one is a speck. Set it when
   * the followed character changes; the framing offsets already scale with
   * distance, so they follow for free.
   */
  bodyScale = 1

  /** Wheel input; dir +1 zooms out, -1 zooms in. */
  zoom(dir: number): void {
    const step = ZOOM_STEP * this.bodyScale
    this.targetDist = clamp(this.targetDist + dir * step, 0, MAX_DIST * this.bodyScale)
    if (this.targetDist < FIRST_PERSON_SNAP * this.bodyScale) this.targetDist = 0
  }

  /**
   * Go to an ABSOLUTE orbit distance — the framing-preset half of the zoom,
   * where {@link zoom} is the incremental half.
   *
   * It exists because a BUTTON is not a wheel. A wheel is an impulse device, so
   * one click is one step and a player converges on the distance they want by
   * watching it move; a pad has no impulse input, and a held button crossing
   * the whole 0-16 m range is something you overshoot rather than aim. The same
   * asymmetry `InputFrame.reach` already has, answered the same way: give the
   * pad its own verb rather than making it emulate a wheel badly.
   *
   * `dist` is a length AT BODY SCALE 1 and is scaled here, exactly as
   * `ZOOM_STEP` and `MAX_DIST` are — a preset that skipped it would frame a
   * 1.8x character's chest where it frames a normal pawn head-to-toe (ADR
   * 0007). The first-person snap applies for the reason it applies to the
   * wheel: there is nothing to see hovering at the ear.
   */
  setDistance(dist: number): void {
    const d = clamp(dist, 0, MAX_DIST) * this.bodyScale
    this.targetDist = d < FIRST_PERSON_SNAP * this.bodyScale ? 0 : d
  }

  /** Live zoom internals for the HUD stats line / dev console. The camera has
   *  had "the wheel is dead" reports where zoom() ran fine but the DISPLAYED
   *  distance was pinned elsewhere (a latched collidedDist, the aim pull) —
   *  these numbers say instantly which stage is wedged. */
  debug(): { target: number; dist: number; collided: number | null; aimW: number } {
    return { target: this.targetDist, dist: this.dist, collided: this.collidedDist, aimW: this.aimW }
  }

  /**
   * Position the camera for this frame. `collide` returns the distance to the
   * first obstruction behind the focus, or null. `minDist` > 0 forces third
   * person (vehicles). Returns true when rendering first-person.
   */
  update(
    camera: THREE.PerspectiveCamera,
    focus: V3,
    yaw: number,
    pitch: number,
    dt: number,
    collide: (origin: V3, dir: V3, maxDist: number) => number | null,
    minDist = 0,
  ): boolean {
    const own = this.targetDist
    const shotDist = this.distOverride !== null && own > 0 ? this.distOverride * this.bodyScale : own * this.zoomScale
    const curve = 1 + this.pitchDown * clamp(-pitch / PITCH_CURVE_FULL, 0, 1) - this.pitchUp * clamp(pitch / PITCH_CURVE_FULL, 0, 1)
    const target = Math.max(shotDist * curve, minDist)
    this.dist = ease(this.dist, target, dt, ZOOM_SMOOTHING)
    this.fx = ease(this.fx, this.frameX, dt, FRAME_EASE)
    this.fy = ease(this.fy, this.frameY, dt, FRAME_EASE)
    // …and so does the shoulder, which is the same kind of number and was the
    // only one of the three applied RAW. Measured on the jetpack: entering
    // flight drops it 1 → 0.4 and the camera jumped 55 cm in ONE frame (33 m/s
    // — a cut, not a move), because 0.6 of a 0.88 m offset arrived at once.
    // Before shots, `shoulder` only ever changed on mounting a vehicle, where
    // the focus jumps to the hull on the same frame and hid it (ADR 0114).
    this.sh = this.sh < 0 ? this.shoulder : ease(this.sh, this.shoulder, dt, FRAME_EASE)
    if (target === 0 && this.dist < 0.05) this.dist = 0
    this.aimW = ease(this.aimW, this.aiming ? 1 : 0, dt, AIM_EASE)

    this.rollW = ease(this.rollW, this.roll, dt, ROLL_EASE)
    const q =
      Math.abs(this.rollW) > 1e-4
        ? qMul(qFromYawPitch(yaw, pitch), qAxisAngle([0, 0, 1], this.rollW))
        : qFromYawPitch(yaw, pitch)
    camera.quaternion.set(q[0], q[1], q[2], q[3])

    const firstPerson = target === 0 && this.dist < 0.35
    if (firstPerson) {
      camera.position.set(focus[0], focus[1], focus[2])
      this.collidedDist = null
      return true
    }

    // Aim pull: framing runs on the pulled distance, zoom state is untouched
    // — release RMB and the orbit eases back to where it was.
    const dist = this.dist + (Math.min(this.dist, AIM_DIST) - this.dist) * this.aimW

    // Framing offset in camera space: full at close zoom, smoothstepped to
    // dead-center across the FRAME_NEAR..FRAME_FAR window. Converting the
    // screen fraction to world units through distance and FOV keeps the
    // on-screen position exact.
    // …across a window that is itself a pair of DISTANCES, so it scales with
    // the body exactly as `dist` already does (ADR 0007). Left fixed, a 1.8×
    // character orbits out to 28.8 m against a window ending at 8.5 and is
    // therefore dead-centred from almost its first zoom step, losing the
    // over-shoulder framing entirely — the same class of bug as the zoom
    // distances beside it, which do scale.
    const near = FRAME_NEAR * this.bodyScale
    const far = FRAME_FAR * this.bodyScale
    const u = clamp((dist - near) / (far - near), 0, 1)
    const over = 1 - u * u * (3 - 2 * u) // 1 over-shoulder → 0 centered
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * dist
    // `shoulder` scales the lateral only — see the field. The vertical keeps
    // its own far-zoom floor, because composition is wanted in every mode.
    const ox = this.fx * over * this.sh * halfH * camera.aspect
    const oy = this.fy * (FRAME_Y_FAR + (1 - FRAME_Y_FAR) * over) * halfH
    const right = qRotate(q, [1, 0, 0])
    const up = qRotate(q, [0, 1, 0])
    const back = qRotate(q, [0, 0, 1])
    const off: V3 = [
      right[0] * ox + up[0] * oy + back[0] * dist,
      right[1] * ox + up[1] * oy + back[1] * dist,
      right[2] * ox + up[2] * oy + back[2] * dist,
    ]
    const len = Math.max(Math.hypot(off[0], off[1], off[2]), 1e-6)

    // Pull in instantly when blocked; ease back out once the path clears.
    // Colliding along the full offset (not just straight back) keeps the
    // shoulder shift from clipping through walls; the whole framing shrinks
    // toward the focus proportionally.
    const dir: V3 = [off[0] / len, off[1] / len, off[2] / len]
    const hit = collide(focus, dir, len + COLLISION_MARGIN)
    const allowed = hit !== null ? Math.max(0.3, hit - COLLISION_MARGIN) : Infinity
    if (allowed < len) {
      this.collidedDist = allowed
    } else if (this.collidedDist !== null) {
      this.collidedDist = ease(this.collidedDist, Math.min(len, allowed), dt, 5)
      if (len - this.collidedDist < 0.05) this.collidedDist = null
    }
    const s = (this.collidedDist ?? len) / len

    camera.position.set(focus[0] + off[0] * s, focus[1] + off[1] * s, focus[2] + off[2] * s)
    return false
  }
}

// --- Camera "juice" (M4): an FOV punch on launch/sprint plus a landing dip +
// shake, all DERIVED from the pawn's vertical velocity and horizontal speed
// (render-only, no stream). The aim cursor is screen-center and orientation-
// based, so an FOV punch never moves the crosshair, and the shoulder framing
// reads live camera.fov so it stays exact. Feed the pawn kinematics each frame;
// add the returned FOV to the camera's target FOV and the offset to the focus.
const FOV_PUNCH = 6 // deg added on a jump launch — fast IN (the fov ease), slow OUT
const FOV_PUNCH_OUT = 3.2 // 1/s the punch target decays (the "slow out")
const FOV_SPRINT = 5 // deg widened at full sprint
const JUICE_SPRINT_LO = 7 // speed the sprint widen starts (≈ RUN_SPEED)
const JUICE_SPRINT_HI = 11 // …and reaches full (≈ SPRINT_SPEED)
const JUICE_SOFT_VY = 4 // landing |vy| below which there's no dip
const JUICE_HARD_VY = 11 // …and at which the dip/shake are full
const DIP_KICK = 3.6 // downward impulse into the dip spring at full severity (m/s)
const DIP_FREQ = 15 // dip spring angular frequency (rad/s)
const DIP_ZETA = 0.45 // …damping ratio (<1 → a slight overshoot back up = alive)
const SHAKE_AMOUNT = 0.04 // camera shake magnitude at full severity (m) — subtle thud
const SHAKE_DECAY = 11 // 1/s shake envelope decay (a quick settle)
const LAUNCH_VY = 3 // vy that counts as a launch (punch trigger)
// Ceiling on accumulated per-shot punches (deg). Full-auto reaches an
// equilibrium of kick-rate/FOV_PUNCH_OUT — ~4.7° for a 1.5°-per-shot rifle —
// which reads as sustained-fire intensity; the cap only exists so a burst of
// overlapping heavy shots cannot fish-eye the picture.
const FIRE_PUNCH_MAX = 8

// --- Vehicle "juice" (createApp feeds these while driving; the on-foot juice
// is skipped there). A speed-scaled FOV widen reads as pace; a drift-lean roll
// banks the camera into a slide (GTA-style). Reuses the sprint-widen + roll
// shapes, keyed on the vehicle instead of the pawn.
const VEH_FOV = 8 // deg widened at high vehicle speed
const VEH_FOV_LO = 4 // ground speed (m/s) the widen starts
const VEH_FOV_HI = 14 // …and reaches full
export const DRIFT_ROLL_GAIN = 0.02 // rad of camera bank per m/s of lateral slip
export const DRIFT_ROLL_MAX = 0.12 // cap on the drift lean (rad, ≈ WALLRUN_CAM_ROLL)

export interface Juice { fovAdd: number; offX: number; offY: number; offZ: number }

export class CameraJuice {
  private prevVy = 0
  private inited = false
  private punch = 0
  private dipPos = 0
  private dipVel = 0
  private shake = 0
  private shakeClock = 0

  /** Feed the pawn's vertical velocity, horizontal speed, dt, and the camera's
   *  right/up world axes (for screen-aligned shake). Returns the FOV add and the
   *  world-space focus offset (dip + shake) to apply before the orbit solve. */
  update(vy: number, speed: number, dt: number, right: V3, up: V3): Juice {
    if (!this.inited) { this.prevVy = vy; this.inited = true }
    // Launch: a quick jump in vy raises the FOV target (the app's fov ease is
    // the fast-in; the punch decay below is the slow-out).
    if (this.prevVy < 1.5 && vy > LAUNCH_VY) this.punch = FOV_PUNCH
    // Landing: the fall arrests (vy was well negative, now ~0) → dip + shake,
    // scaled by how hard we came down (same severity curve as the rig).
    if (this.prevVy < -JUICE_SOFT_VY && vy > -2) {
      const sev = clamp((Math.abs(this.prevVy) - JUICE_SOFT_VY) / (JUICE_HARD_VY - JUICE_SOFT_VY), 0, 1)
      this.dipVel -= DIP_KICK * sev
      this.shake = Math.max(this.shake, SHAKE_AMOUNT * sev)
    }
    this.prevVy = vy

    this.punch = ease(this.punch, 0, dt, FOV_PUNCH_OUT)
    const sprint = clamp((speed - JUICE_SPRINT_LO) / (JUICE_SPRINT_HI - JUICE_SPRINT_LO), 0, 1) * FOV_SPRINT

    // Damped-spring dip (semi-implicit Euler): kicks down, overshoots up, settles.
    // The integration step must stay under the spring's stability bound
    // (~2/DIP_FREQ ≈ 0.13s): a throttled/hidden tab delivers strings of
    // clamped 0.25s frames, and an unstable explicit spring EXPLODES to
    // NaN — which rides the focus into the camera and blanks the render
    // permanently. Cap the spring's own dt; everything else handles big
    // frames fine.
    const sdt = Math.min(dt, 0.05)
    this.dipVel += (-DIP_FREQ * DIP_FREQ * this.dipPos - 2 * DIP_ZETA * DIP_FREQ * this.dipVel) * sdt
    this.dipPos += this.dipVel * sdt
    if (!Number.isFinite(this.dipPos + this.dipVel)) this.dipPos = this.dipVel = 0 // never let a bad frame poison the camera

    this.shake *= Math.max(0, 1 - SHAKE_DECAY * dt)
    this.shakeClock += dt
    const sx = this.shake * Math.sin(this.shakeClock * 40)
    const sy = this.shake * Math.sin(this.shakeClock * 33 + 1.7)
    return {
      fovAdd: this.punch + sprint,
      offX: right[0] * sx + up[0] * sy,
      offY: this.dipPos + right[1] * sx + up[1] * sy,
      offZ: right[2] * sx + up[2] * sy,
    }
  }

  /** A per-shot FOV punch (deg, from the weapon's ShotSpec.kick.fov): rides
   *  the same fast-in/slow-out spring as the jump punch, so a shot flinches
   *  the frame without ever moving the crosshair (aim is orientation-based).
   *  Additive — full-auto stacks toward an equilibrium that reads as
   *  sustained fire — and capped so it cannot fish-eye. */
  firePunch(deg: number): void {
    this.punch = Math.min(this.punch + deg, FIRE_PUNCH_MAX)
  }

  /** FOV widen for a driven vehicle — the sprint-widen shape keyed on vehicle
   *  ground speed (no launch/dip/shake; those are on-foot concepts). The rig's
   *  FOV ease smooths it in and out. */
  driveVehicle(speed: number): number {
    return clamp((speed - VEH_FOV_LO) / (VEH_FOV_HI - VEH_FOV_LO), 0, 1) * VEH_FOV
  }
}
