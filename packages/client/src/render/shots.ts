import * as THREE from 'three'
import { clamp, ease, qAxisAngle, qFromYawPitch, qRotate, type Q4, type V3 } from '@schizo/engine'
import type { CameraFrame, CameraRig, CameraUpdate } from '../api'
import { AIM_DIST, OrbitCamera } from './camera'

/**
 * THE CAMERA IS A STACK OF SHOTS, AND THE LOOK HAS ONE OWNER (ADR 0114).
 *
 * `OrbitCamera` is one camera with knobs. This is the layer that decides,
 * every frame, WHICH camera — a `Shot` is a small record of what a framing
 * wants (a distance, a composition, a field of view, how much of the movement
 * juice it admits, how fast it follows, whether it letterboxes), a `ShotBook`
 * is the game's table of them keyed off the subject's state, and the
 * `CameraBrain` runs the winning shot and blends across the change.
 *
 * ── The one rule ─────────────────────────────────────────────────────────
 *
 * On foot the camera's centre ray IS the aim ray (camera.ts), so a shot that
 * turned the camera would be taking the gun off the player. Every shot
 * therefore names its look owner:
 *
 *  · `player` — the orbit renders from `InputController.yaw/pitch`, exactly
 *    as it always has. The shot may change distance, composition, FOV,
 *    damping, roll and the post, and NEVER the angles. Switching between two
 *    player shots eases each parameter inside the orbit; the orientation is
 *    aim-true on every frame of the change.
 *  · `camera` — the shot computes its own angles (a death orbit, an authored
 *    dolly). Allowed only in states where nothing can be aimed, which the
 *    book is responsible for. Entering one snapshots the pose and BLENDS; on
 *    the way out the brain hands the camera's final angles back to the app
 *    (`CameraUpdate.handback`), which writes them into the look accumulator —
 *    the same single-owner discipline the vehicle chase keeps (ADR 0103). You
 *    come back facing where the camera was; nothing snaps.
 *
 * ── Field of view is a policy, not a number ──────────────────────────────
 *
 * A shot states a HORIZONTAL field of view. The vertical one three wants is
 * derived per aspect ratio and clamped, so a phone in landscape does not turn
 * a 75° vertical into a 120° fish-eye and a portrait window does not turn it
 * into a keyhole. 16:9 reproduces the old numbers exactly — `HFOV_FOOT` is
 * the horizontal angle a 75° vertical had there.
 *
 * View code: no determinism domain, no goldens. Pinned by
 * `packages/client/test/camera-brain.test.ts`.
 */

export type LookOwner = 'player' | 'camera'

/** A camera-owned shot's own angles: where it starts, how it moves. */
export interface OwnedSpec {
  /** Yaw at entry: keep the player's look, sit behind the subject's facing,
   *  or behind its travel. */
  from: 'look' | 'facing' | 'travel'
  /** Added to the entry yaw (rad). */
  yawOffset: number
  /** Circles the subject at this rate (rad/s); 0 holds the angle. */
  orbitRate: number
  /** Look pitch (rad; negative looks DOWN, the input's sign). */
  pitch: number
  /** Distance dollies from `distFrom` to `distTo` over `distTime` seconds
   *  (m at body scale 1). */
  distFrom: number
  distTo: number
  distTime: number
  /** The look target sits this far above the focus (m at body scale 1). */
  height: number
  /**
   * …and this far to the camera's RIGHT (m at body scale 1), so the subject
   * reads left of centre. A truck and a pan together — the orbit keeps its
   * radius and the subject keeps its screen offset at every angle — which is
   * the composition a title or a portrait wants and an orbit about the focus
   * cannot state. 0 (the default) centres, as every shot before it did.
   */
  shift?: number
  /** Position damping (1/s) — low is heavy and cinematic, high is tight. */
  damp: number
}

export interface Shot {
  readonly name: string
  readonly look: LookOwner
  /**
   * Seconds this shot takes to TAKE OVER: the camera slides from wherever it
   * was into whatever this shot solves, on a smoothstep, so a change of
   * framing starts and ends at zero velocity instead of stepping into a new
   * exponential at full speed.
   *
   * It governs the shot being ENTERED, and — at {@link LETGO} of its value —
   * the one being left, because what you are going to is the framing you will
   * be living in, while the one you are leaving only has to let go. Flight
   * asks for the longest of both: entering it is a metre of pull-back and 8°
   * of lens at once, and it was the transition that read as a lurch.
   */
  readonly blend: number
  /** Horizontal field of view (deg). */
  readonly hfov: number
  /** Orbit distance override (m at body scale 1); null keeps the player's
   *  own zoom. Never applied to a player sitting in first person. */
  readonly dist: number | null
  /** Floor under the orbit distance (m at body scale 1). */
  readonly minDist: number
  /** Multiplies the player's own zoom when `dist` is null — a profile's
   *  "further back" for the shots that keep the player's distance. */
  readonly zoomScale: number
  /** Scale on the over-the-shoulder LATERAL framing (ADR 0104): 1 on foot. */
  readonly shoulder: number
  /** Where the subject sits at close zoom, as fractions of the half-viewport
   *  (camera.ts `FRAME_X/Y`). Positive moves the camera right and up, so the
   *  subject reads lower-left of the crosshair. */
  readonly frame: { readonly x: number; readonly y: number }
  /** Lead room: the focus runs `time` seconds ahead along the subject's
   *  velocity, capped at `max` metres, so a moving body walks INTO empty
   *  frame rather than out of it. */
  readonly lead: { readonly time: number; readonly max: number }
  /** The pitch curve: distance grows by `down` (fraction) at full look-down
   *  and shrinks by `up` at full look-up — the camera climbs over a pawn you
   *  are looking down at rather than filling the frame with its back. */
  readonly pitchDist: { readonly down: number; readonly up: number }
  /** Vertical follow rate (1/s): 40 is glued, 6.5 is the climb's lag. */
  readonly followY: number
  /** How much of the movement juice this shot admits: the FOV punches and
   *  the landing dip/shake separately (a comfort profile turns both down). */
  readonly juice: { readonly fov: number; readonly motion: number }
  /** Scale on the camera roll the app asks for (wall-run tilt, drift lean). */
  readonly roll: number
  /** Bars, as a fraction of the height masked top AND bottom. */
  readonly letterbox: number
  /** What the depth of field focuses on: the world under the crosshair, or
   *  the subject itself. */
  readonly focus: 'auto' | 'subject'
  /** Required when `look` is `camera`. */
  readonly camera?: OwnedSpec
}

/** A shot with every field defaulted to the on-foot orbit. */
export function shot(name: string, o: Partial<Shot> = {}): Shot {
  return {
    name,
    look: 'player',
    blend: 0.6,
    hfov: HFOV_FOOT,
    dist: null,
    minDist: 0,
    zoomScale: 1,
    shoulder: 1,
    frame: { x: 0.19, y: 0.13 },
    lead: { time: 0, max: 0 },
    pitchDist: { down: 0, up: 0 },
    followY: 40,
    juice: { fov: 1, motion: 1 },
    roll: 1,
    letterbox: 0,
    focus: 'auto',
    ...o,
  }
}

/** What the brain did this frame — for the book (which drives the post
 *  stack from it) and the stats line. */
export interface BrainReport {
  shot: string
  /** 0…1 through the current pose blend; 1 when settled. */
  blend: number
  /** Eased letterbox fraction. */
  letterbox: number
  /** Metres from the camera to the subject when the shot focuses on it;
   *  null leaves the autofocus alone. */
  focus: number | null
  /** Metres from the camera to the (lagged, led) focus. */
  dist: number
  ownsLook: boolean
}

export interface ShotBook {
  /** The shot for this frame. Called every frame; return the SAME object
   *  while the shot has not changed — a new name is a switch. */
  pick(f: CameraFrame): Shot
  /** Told what the brain did, after every update. */
  observe?(r: BrainReport): void
}

// ---------------------------------------------------------------------------
// Field of view policy
// ---------------------------------------------------------------------------

/** The vertical angle is clamped to this window whatever the aspect asks
 *  for: under 50° a wide phone becomes a keyhole, over 95° a portrait window
 *  becomes a fish-eye — and the orbit's framing maths reads `camera.fov`, so
 *  it stays exact through both. */
export const VFOV_MIN = 50
export const VFOV_MAX = 95
/** The aspect the old vertical numbers were tuned against. */
export const REF_ASPECT = 16 / 9

const rad = (d: number): number => (d * Math.PI) / 180
const deg = (r: number): number => (r * 180) / Math.PI

/** Vertical FOV (deg) that shows `hfov` degrees across a viewport of this
 *  aspect, clamped to the comfort window. */
export function vfovFor(hfov: number, aspect: number): number {
  const a = Math.max(0.2, aspect)
  return clamp(deg(2 * Math.atan(Math.tan(rad(hfov) / 2) / a)), VFOV_MIN, VFOV_MAX)
}

/** Horizontal FOV (deg) a vertical one shows at an aspect — the inverse, for
 *  stating the old vertical numbers in the new unit. */
export function hfovFor(vfov: number, aspect = REF_ASPECT): number {
  return deg(2 * Math.atan(Math.tan(rad(vfov) / 2) * aspect))
}

/** The stock rig's 75° vertical at 16:9, as a horizontal angle (≈107.5°). */
export const HFOV_FOOT = hfovFor(75)
/** …and its 58° aim-down-sights (≈89.2°). */
export const HFOV_AIM = hfovFor(58)

// ---------------------------------------------------------------------------
// Angles
// ---------------------------------------------------------------------------

/** The look yaw/pitch whose `qFromYawPitch` is this orientation — how a
 *  camera-owned pose is handed back to the input's accumulator. */
export function anglesOf(q: Q4): { yaw: number; pitch: number } {
  const f = qRotate(q, [0, 0, -1])
  return { yaw: Math.atan2(-f[0], -f[2]), pitch: Math.asin(clamp(f[1], -1, 1)) }
}

/** Yaw that looks along a horizontal velocity, or null when it is too small
 *  to mean anything. */
export function travelYaw(v: V3, min = 0.3): number | null {
  return Math.hypot(v[0], v[2]) < min ? null : Math.atan2(-v[0], -v[2])
}

const smooth = (t: number): number => {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

// ---------------------------------------------------------------------------
// The camera-owned solver
// ---------------------------------------------------------------------------

/** Collision margin for an owned pose, and the closest it may be pulled. */
const OWNED_MARGIN = 0.25
const OWNED_MIN = 0.5

class OwnedSolver {
  private yaw = 0
  private t = 0
  private readonly pos = new THREE.Vector3()
  private readonly m = new THREE.Matrix4()
  private readonly tgt = new THREE.Vector3()

  enter(spec: OwnedSpec, f: CameraFrame, camera: THREE.Camera): void {
    this.t = 0
    const base =
      spec.from === 'look' ? f.yaw
      : spec.from === 'facing' ? f.subject.facingYaw
      : (travelYaw(f.subject.vel) ?? f.yaw)
    this.yaw = base + spec.yawOffset
    this.pos.copy(camera.position)
  }

  update(camera: THREE.PerspectiveCamera, spec: OwnedSpec, focus: V3, f: CameraFrame, dt: number, scale: number): void {
    this.t += dt
    this.yaw += spec.orbitRate * dt
    const k = smooth(this.t / Math.max(1e-3, spec.distTime))
    const dist = (spec.distFrom + (spec.distTo - spec.distFrom) * k) * scale
    const target: V3 = [focus[0], focus[1] + spec.height * scale, focus[2]]
    const back = qRotate(qFromYawPitch(this.yaw, spec.pitch), [0, 0, 1])
    // The lateral shift rides the camera's own right axis — the yaw's, not
    // the world's — so it holds through the orbit. `back` is the camera's +Z;
    // its right is +X in the same frame.
    if (spec.shift) {
      const right = qRotate(qFromYawPitch(this.yaw, 0), [1, 0, 0])
      target[0] += right[0] * spec.shift * scale
      target[2] += right[2] * spec.shift * scale
    }
    const hit = f.collide(target, back, dist + OWNED_MARGIN)
    const d = hit !== null ? Math.max(OWNED_MIN, hit - OWNED_MARGIN) : dist
    const damp = Math.min(1, dt * spec.damp)
    this.pos.x += (target[0] + back[0] * d - this.pos.x) * damp
    this.pos.y += (target[1] + back[1] * d - this.pos.y) * damp
    this.pos.z += (target[2] + back[2] * d - this.pos.z) * damp
    camera.position.copy(this.pos)
    this.tgt.set(target[0], target[1], target[2])
    this.m.lookAt(camera.position, this.tgt, camera.up)
    camera.quaternion.setFromRotationMatrix(this.m)
  }
}

// ---------------------------------------------------------------------------
// The brain
// ---------------------------------------------------------------------------

const FOV_EASE = 8 // 1/s — fast-in for the launch punch; the juice decays slow-out
const LEAD_EASE = 5 // 1/s — lead room arrives as a drift, not a step
const JUICE_EASE = 6 // 1/s — a shot's comfort takes over the punches gently
const LETTERBOX_EASE = 3 // 1/s — bars slide, they do not cut
const BLEND_MIN = 0.05 // s — a zero blend is still a frame, never a divide
/** How much of a shot's own blend governs LEAVING it (the rest is the
 *  incoming shot's). Under 1 because a framing has more say in how it is
 *  entered than in how it is left — without it, every return to the on-foot
 *  shot would inherit the slowest exit in the book, and un-aiming would
 *  wallow. */
const LETGO = 0.6
/**
 * The fastest a takeover may dolly (m/s). A shot's stated blend is a FEEL
 * number, chosen against the framing it describes; it says nothing about how
 * far the camera happens to be standing when the shot is called for. Dying at
 * six metres and aiming on the respawn is a 4.4 m move, and at the aim's own
 * 0.35 s that is 14 m/s — smooth, and still a whip. So the duration has a
 * floor in the distance: no takeover crosses the world faster than this,
 * however short the shot asked to be.
 *
 * 6 m/s is a fast jog. Above it the world smears; below it the tuned
 * transitions (every one of them under a metre and a half) never notice this
 * clause at all.
 */
const MAX_DOLLY = 6

export class CameraBrain implements CameraRig {
  readonly orbit = new OrbitCamera()
  private cur: Shot | null = null
  private from: { off: V3; q: Q4; fov: number; turns: boolean } | null = null
  private blendT = 0
  private blendDur = 1
  private readonly owned = new OwnedSolver()
  private lagY = Number.NaN
  private readonly lead: V3 = [0, 0, 0]
  private juiceFov = 1
  private juiceMotion = 1
  private letterboxW = 0
  private lookOverride: { yaw: number; pitch: number } | null = null
  private scale = 1
  private readonly q = new THREE.Quaternion()
  readonly report: BrainReport = { shot: '', blend: 1, letterbox: 0, focus: null, dist: 0, ownsLook: false }

  constructor(private readonly book: ShotBook) {}

  /** The shot in charge this frame (null before the first update). */
  get current(): Shot | null {
    return this.cur
  }

  setBodyScale(scale: number): void {
    this.scale = scale
    this.orbit.bodyScale = scale
  }

  zoom(dir: number): void {
    this.orbit.zoom(dir)
  }

  zoomTo(dist: number): void {
    this.orbit.setDistance(dist)
  }

  debug(): Record<string, unknown> {
    return { shot: this.cur?.name ?? '', blend: this.report.blend, ...this.orbit.debug() }
  }

  update(camera: THREE.PerspectiveCamera, f: CameraFrame): CameraUpdate {
    const dt = Math.max(0, f.dt)
    const next = this.book.pick(f)
    const prev = this.cur
    let handback: { yaw: number; pitch: number } | undefined
    if (prev === null || next.name !== prev.name) {
      if (prev !== null) {
        // THE TAKEOVER (ADR 0114). EVERY change of shot, not only a change of
        // look owner: remember where the camera IS and slide from there into
        // whatever the new shot solves. Without it each parameter stepped into
        // its own exponential at full speed and the frame LURCHED — measured
        // entering the jetpack, 55 cm in one frame at 60 Hz.
        const w: V3 = [
          camera.position.x - f.focus[0],
          camera.position.y - f.focus[1],
          camera.position.z - f.focus[2],
        ]
        const q: Q4 = [camera.quaternion.x, camera.quaternion.y, camera.quaternion.z, camera.quaternion.w]
        const owner = prev.look !== next.look
        if (owner && next.look === 'player') {
          // Hand the camera's angles back to the look: this frame's orbit
          // solves from them so nothing snaps, and the app writes them into
          // the accumulator for every frame after.
          handback = anglesOf(q)
          this.lookOverride = handback
        }
        this.from = {
          // Held in the LOOK's frame rather than the world's, and relative to
          // the raw focus: a takeover has to survive the subject moving AND
          // the player turning through it, or the snapshot stays put in world
          // space and the slide reads as the camera hanging back.
          //
          // …in the frame of the yaw the orbit will solve from NEXT, which is
          // why the handback above is computed first. A handback CHANGES that
          // number without the view having turned at all — it is bookkeeping,
          // the camera is exactly where it was — so measuring the snapshot
          // against the old yaw swung it round the body by the whole
          // difference: 4.4 m in one frame, on the second frame of every
          // recovery from the death shot.
          off: qRotate(qAxisAngle([0, 1, 0], -(handback?.yaw ?? f.yaw)), w),
          q,
          fov: camera.fov,
          // ORIENTATION is blended only across a change of look owner. Two
          // player shots share one orientation — the input's — so easing
          // toward a stale copy of it would lag the aim through the change,
          // which is the one thing a player shot may never do.
          turns: owner,
        }
        this.blendT = 0
        // An ESTIMATE of the dolly, and only ever used to lengthen the
        // takeover: where the camera is now against the distance the new shot
        // nominally wants. The solve has not run yet — collision, the aim pull
        // and the pitch curve are all still ahead of it — so this is the
        // radial term and nothing else, which is the term that dominates.
        const floor = Math.max(f.minDist, next.minDist * this.scale)
        let want =
          next.dist !== null ? next.dist * this.scale : (this.orbit.debug().target as number) * next.zoomScale
        // The aim pull is the orbit's, not the shot's, and it is the longest
        // move in the book: aiming from a shot that stands well back — getting
        // up from a ragdoll, say — is metres. Counting it here is the
        // difference between a floor that fires and one that never does.
        if (f.aiming) want = Math.min(want, AIM_DIST * this.scale)
        want = Math.max(floor, want)
        const dolly = Math.abs(this.report.dist - want)
        this.blendDur = Math.max(BLEND_MIN, next.blend, prev.blend * LETGO, dolly / MAX_DOLLY)
      }
      if (next.look === 'camera' && next.camera) this.owned.enter(next.camera, f, camera)
      this.cur = next
    }
    const s = next

    // THE YAW THE CAMERA IS SOLVED FROM THIS FRAME — the input's, or, on the
    // one frame a camera-owned shot hands the look back, the angles it ended
    // on (the app writes those into the accumulator only AFTER this returns,
    // so `f.yaw` is still the old number here). Read once, because the orbit
    // and the takeover's snapshot must agree about it: measured disagreeing,
    // the snapshot swung 4.4 m round the body on the frame of a handback.
    const lookYaw = this.lookOverride?.yaw ?? f.yaw
    const lookPitch = this.lookOverride?.pitch ?? f.pitch
    this.lookOverride = null

    // The takeover's clock, read by the LENS below as well as by the pose, so
    // the two arrive together — a lens that finished early while the camera
    // was still sliding is half the lurch on its own.
    let bt = 1
    if (this.from !== null) {
      this.blendT += dt
      bt = smooth(this.blendT / this.blendDur)
    }

    // The focus: vertically lagged at the shot's rate, led along the
    // subject's travel, and carrying the shot's share of the dip and shake.
    const focus: V3 = [f.focus[0], f.focus[1], f.focus[2]]
    this.lagY = Number.isNaN(this.lagY) ? focus[1] : ease(this.lagY, focus[1], dt, s.followY)
    focus[1] = this.lagY
    const v = f.subject.vel
    let lx = v[0] * s.lead.time
    let lz = v[2] * s.lead.time
    const ll = Math.hypot(lx, lz)
    if (ll > s.lead.max) {
      lx *= s.lead.max / ll
      lz *= s.lead.max / ll
    }
    this.lead[0] = ease(this.lead[0], lx, dt, LEAD_EASE)
    this.lead[2] = ease(this.lead[2], lz, dt, LEAD_EASE)
    this.juiceFov = ease(this.juiceFov, s.juice.fov, dt, JUICE_EASE)
    this.juiceMotion = ease(this.juiceMotion, s.juice.motion, dt, JUICE_EASE)
    focus[0] += this.lead[0] + f.juiceOff[0] * this.juiceMotion
    focus[1] += f.juiceOff[1] * this.juiceMotion
    focus[2] += this.lead[2] + f.juiceOff[2] * this.juiceMotion

    // FOV first: the orbit's framing reads the live camera.fov, so the lens
    // must land before the position solve. Through a takeover it rides the
    // same smoothstep the pose does; otherwise it is the exponential ease the
    // juice punches want (fast in, and they decay slow out themselves).
    const wantFov = vfovFor(s.hfov, camera.aspect) + f.fovAdd * this.juiceFov
    if (this.from !== null) {
      camera.fov = this.from.fov + (wantFov - this.from.fov) * bt
      camera.updateProjectionMatrix()
    } else if (Math.abs(camera.fov - wantFov) > 0.01) {
      camera.fov += (wantFov - camera.fov) * Math.min(1, dt * FOV_EASE)
      camera.updateProjectionMatrix()
    }

    let firstPerson = false
    if (s.look === 'player') {
      const o = this.orbit
      o.aiming = f.aiming
      o.roll = f.roll * s.roll
      o.shoulder = s.shoulder
      o.frameX = s.frame.x
      o.frameY = s.frame.y
      o.distOverride = s.dist
      o.zoomScale = s.zoomScale
      o.pitchDown = s.pitchDist.down
      o.pitchUp = s.pitchDist.up
      firstPerson = o.update(camera, focus, lookYaw, lookPitch, dt, f.collide, Math.max(f.minDist, s.minDist * this.scale))
      // Blending INTO first person would dolly the lens through the head:
      // that one is a cut.
      if (firstPerson) this.from = null
    } else if (s.camera) {
      this.owned.update(camera, s.camera, focus, f, dt, this.scale)
    }

    if (this.from !== null) {
      if (bt >= 1) {
        this.from = null
      } else {
        const w = qRotate(qAxisAngle([0, 1, 0], lookYaw), this.from.off)
        const fx = f.focus[0] + w[0]
        const fy = f.focus[1] + w[1]
        const fz = f.focus[2] + w[2]
        camera.position.set(
          fx + (camera.position.x - fx) * bt,
          fy + (camera.position.y - fy) * bt,
          fz + (camera.position.z - fz) * bt,
        )
        if (this.from.turns) {
          this.q.set(this.from.q[0], this.from.q[1], this.from.q[2], this.from.q[3]).slerp(camera.quaternion, bt)
          camera.quaternion.copy(this.q)
        }
        firstPerson = false
      }
    }

    this.letterboxW = ease(this.letterboxW, s.letterbox, dt, LETTERBOX_EASE)
    const dist = Math.hypot(camera.position.x - focus[0], camera.position.y - focus[1], camera.position.z - focus[2])
    const r = this.report
    r.shot = s.name
    r.blend = bt
    r.letterbox = this.letterboxW
    r.focus = s.focus === 'subject' ? dist : null
    r.dist = dist
    r.ownsLook = s.look === 'camera'
    this.book.observe?.(r)
    return { firstPerson, ownsLook: r.ownsLook, handback }
  }
}

// ---------------------------------------------------------------------------
// The stock book — what the kit's default rig did before shots existed
// ---------------------------------------------------------------------------

/** Four shots that reproduce the stock shoulder camera exactly at 16:9: the
 *  orbit on foot, the 58° aim, the climb's slow vertical follow, and the
 *  centred vehicle framing (ADR 0104). A game replaces the whole book. */
export function stockBook(): ShotBook {
  const foot = shot('foot')
  const aim = shot('aim', { hfov: HFOV_AIM, juice: { fov: 0, motion: 1 } })
  const climb = shot('climb', { followY: 6.5 })
  const drive = shot('drive', { shoulder: 0 })
  return {
    pick: (f) => (f.subject.driving ? drive : f.aiming ? aim : f.subject.climbing ? climb : foot),
  }
}
