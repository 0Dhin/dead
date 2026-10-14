/**
 * The character view on HOME.
 *
 * The menu does not render a second copy of the pawn. It moves the REAL camera
 * to frame the real one — which means the body you inspect is the body you
 * play, wearing what it is actually wearing, lit by the light actually falling
 * on it, at whatever size `morph` made it (ADR 0007). A separate portrait
 * scene would be a second definition of the character, free to disagree with
 * the first, and it would need its own copy of the rig, the avatar, the gear
 * and the lighting to do it.
 *
 * It wraps the stock rig rather than replacing it, so everything about how the
 * camera behaves in play is untouched — this only takes over while HOME is
 * open, and eases back out.
 *
 * **It assumes a pawn that is STANDING**, and that is a real limit rather than
 * an oversight waiting to be found. The framing aims at `frame.focus`, which is
 * the pawn's eye; a dead pawn is a ragdoll lying on the floor, so its eye is at
 * ankle height and the portrait points at the ground beside it. It looks like
 * the character view is broken and it is not — it is doing exactly what it was
 * told with a body that is no longer upright. Whatever a death screen turns out
 * to be, it owns this case.
 */

import * as THREE from 'three'
import { DefaultCameraRig, type CameraFrame, type CameraRig, type CameraUpdate } from '@schizo/client'

/** Metres back from the pawn, and up, for the portrait. Framed for a
 *  head-to-knee read at the canonical body size; `setBodyScale` moves it, or a
 *  1.8× body is framed at the chest. */
const PORTRAIT_DIST = 3.1
const PORTRAIT_LIFT = 0.25
/** Degrees off the pawn's facing — a three-quarter view reads as a portrait
 *  where dead-on reads as a mugshot, and it shows the silhouette that the
 *  whole game is staged against. */
const PORTRAIT_YAW = 32
/** Metres the aim point sits to the pawn's screen-right, which pushes the pawn
 *  screen-LEFT into the character well. Tuned by looking at 3.1 m. */
const PORTRAIT_SHIFT = 0.95
/** Seconds to ease in and out. Slow enough to read as a move, fast enough not
 *  to be waiting for it. */
const EASE = 0.28

/**
 * THE FRAMINGS a controller cycles through, in metres for a canonical adult
 * body (the rig scales them — ADR 0007).
 *
 * Three, and the count is the design: two cannot give both "aim down the
 * crosshair" and "see what is around me", and four is a memory test on a
 * button with no label. A pad player learns three and picks by muscle memory,
 * which is the thing a held-button ramp cannot buy — you cannot eyeball a
 * distance while holding a bumper, so you overshoot it.
 *
 * The two non-zero values are read off `camera.ts`'s own framing window rather
 * than guessed at, which is why they are these numbers and not round ones:
 *
 *  · SHOULDER sits just past `FRAME_NEAR` (3), where the over-shoulder offset
 *    is still at ~99.6 % — the composed play camera, pawn low-left of the
 *    crosshair.
 *  · WIDE sits exactly at `FRAME_FAR` (8.5), the distance the framing centres
 *    itself at. So the pawn lands dead centre with a couple of metres of
 *    ground around it, which in a game about being surrounded is the reason
 *    to have this framing at all.
 *
 * FIRST GUESSES, and the honest caveat: at 8.5 m a 1.8 m pawn is ~14 % of
 * screen height at FOV 75 — legible, but small if what you want is to LOOK at
 * your character rather than at your situation. If it reads too far, WIDE is
 * the knob and 5-8.5 is the honest range; below 5 it stops being a survey
 * view and duplicates SHOULDER. Wants eyes.
 */
export const FRAMINGS = [3.2, 8.5] as const

/**
 * NO FIRST PERSON, by order. The orbit snaps to first person below 1 m, and
 * every way in was an accident on a phone: the VIEW double-tap on the look
 * pad cycled SHOULDER → WIDE → FIRST PERSON, so a stray double-tap while
 * looking around dropped the player into their own head with no visible way
 * out. First person is gone from {@link FRAMINGS}, and the wheel / `-` `=`
 * keys stop here instead of snapping through to distance 0. Metres at body
 * scale 1 — just past the orbit's own 1 m snap, so it can never round into it.
 */
const MIN_ZOOM = 1.2

export class MenuCameraRig implements CameraRig {
  /** The play camera this wraps — the game's shot book behind the brain
   *  (ADR 0114), or the kit's stock rig when nothing is handed in. */
  private readonly inner: CameraRig
  private blend = 0
  private scale = 1
  /** Set by the menu shell: 1 while HOME is showing, 0 otherwise. */
  target = 0
  /** Which of {@link FRAMINGS} the framing button last asked for. */
  private framing = 0

  /**
   * THE GAME OPENS AT THE SHOULDER, not at first person.
   *
   * The orbit's own field starts at distance 0, and for a while so did the
   * game. That was wrong on a phone first — every way out of first person is a
   * device a phone does not have (the wheel, `Z`, the pad's VIEW button), so
   * it was a state a touch player was simply stuck in — and this constructor
   * used to fix it for handhelds alone.
   *
   * It is wrong everywhere, for a plainer reason: this is a game about a body.
   * The ragdoll, the get-up, the flinch, the dismemberment and the whole
   * standing-doll blend are things you can only see from outside your own
   * head, and a first-person start hides all of it behind a viewmodel until
   * the player thinks to scroll. SHOULDER is the framing `camera.ts` composes
   * for — just past `FRAME_NEAR`, pawn low-left of the crosshair — so opening
   * there is opening on the camera the rest of the system was tuned against.
   *
   * There is no first person any more (see MIN_ZOOM).
   *
   * Stepping the same `framing` index rather than poking a distance keeps one
   * definition of what the framings ARE: the next press steps to WIDE from
   * here, on every device, exactly as a pad already did.
   */
  constructor(inner: CameraRig = new DefaultCameraRig()) {
    this.inner = inner
    this.framing = 0
    this.zoomTo(FRAMINGS[0]!)
  }

  update(camera: THREE.PerspectiveCamera, frame: CameraFrame): CameraUpdate {
    // The stock rig runs FIRST and unconditionally, even at full blend. It
    // owns FOV, collision easing and its own internal state, and a rig that is
    // only ticked half the time comes back from the menu with stale easing —
    // the camera snaps on the frame the menu closes.
    const r = this.inner.update(camera, frame)
    const k = 1 - Math.exp(-(1 / EASE) * Math.max(0, frame.dt))
    this.blend += (this.target - this.blend) * k
    if (this.blend < 0.002) return r
    // Never over a camera-owned shot: the portrait is a menu framing of a
    // body that can stand for it, and a corpse being pulled back from is
    // already the shot the moment asked for.
    if (r.ownsLook) return r

    const yaw = frame.yaw + THREE.MathUtils.degToRad(PORTRAIT_YAW)
    const dist = PORTRAIT_DIST * this.scale
    const want = new THREE.Vector3(
      frame.focus[0] + Math.sin(yaw) * dist,
      frame.focus[1] + PORTRAIT_LIFT * this.scale,
      frame.focus[2] + Math.cos(yaw) * dist,
    )
    camera.position.lerp(want, this.blend)
    // Aim to the RIGHT of the pawn, so the pawn lands on the LEFT of the frame.
    //
    // The HOME tab leaves its left 44% unpainted — the character well — and the
    // world shows through it. Aiming straight at the pawn puts it in the middle
    // of the screen, which is the middle of the DATA column: the body ends up
    // behind the readouts with an empty hole beside it. The offset is lateral in
    // the camera's own frame rather than in world space, so it holds at every
    // portrait yaw.
    const look = new THREE.Vector3(frame.focus[0], frame.focus[1], frame.focus[2])
    const right = new THREE.Vector3().subVectors(look, camera.position).cross(camera.up).normalize()
    look.addScaledVector(right, PORTRAIT_SHIFT * this.scale * this.blend)
    const m = new THREE.Matrix4().lookAt(camera.position, look, camera.up)
    camera.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(m), this.blend)
    // Never first person while the portrait is up, or the body being inspected
    // is the one thing hidden.
    return { ...r, firstPerson: this.blend < 0.5 ? r.firstPerson : false }
  }

  zoom(dir: number): void {
    // Only in play. The wheel belongs to the menu while it is open.
    if (this.target !== 0) return
    this.inner.zoom?.(dir)
    // The orbit snaps to first person below 1 m (MIN_ZOOM). Pull it back out
    // the same call, before a frame can ease toward distance 0.
    const t = this.inner.debug?.()['target']
    if (typeof t === 'number' && t < MIN_ZOOM * this.scale) this.inner.zoomTo?.(MIN_ZOOM)
    // The wheel has moved the orbit somewhere the ring does not know about, so
    // the index is now a lie. Re-seeding it to the LAST means the next framing
    // press wraps to SHOULDER — "put me back on the standard play camera" —
    // instead of stepping to whichever entry happens to be next and looking
    // like the button did nothing. Costs one line and deletes the only
    // confusing interaction between the two devices.
    this.framing = FRAMINGS.length - 1
  }

  zoomTo(dist: number): void {
    if (this.target === 0) this.inner.zoomTo?.(dist)
  }

  /**
   * Step to the next framing and return it — the pad's camera-distance verb.
   *
   * No notice is shown and none is needed: all three transitions move the
   * camera metres, so the feedback is the picture. Returning the distance is
   * for the test that walks the ring, not for the screen.
   */
  cycleFraming(): number {
    this.framing = (this.framing + 1) % FRAMINGS.length
    const d = FRAMINGS[this.framing]!
    this.zoomTo(d)
    return d
  }

  setBodyScale(scale: number): void {
    this.scale = scale
    this.inner.setBodyScale?.(scale)
  }

  debug(): Record<string, unknown> {
    return { ...(this.inner.debug?.() ?? {}), portrait: this.blend.toFixed(2) }
  }
}
