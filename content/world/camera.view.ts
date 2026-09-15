import { AnimState } from '@schizo/engine'
import { schoolMapWanted } from './map-choice'
import {
  HFOV_AIM,
  HFOV_FOOT,
  isHandheld,
  readSettingIndex,
  shot,
  type BrainReport,
  type CameraFrame,
  type SettingSpec,
  type Shot,
  type ShotBook,
} from '@schizo/client'

/** Face back toward the title camera; its opposite view keeps the facade behind. */
export const SCHOOL_TITLE_YAW = -Math.PI * .92

/**
 * THE GAME'S CAMERA, AS SHOTS (ADR 0114).
 *
 * The kit's `CameraBrain` runs whatever this book picks. Every framing the
 * game has is a row below — a distance, a composition, a field of view, how
 * much of the movement juice it admits, how fast it follows — and the
 * `pick` at the bottom is the whole state machine: the subject's animation
 * state names the shot, and a change of name is a change of camera.
 *
 * ── The ownership table ────────────────────────────────────────────────────
 *
 * On foot the centre ray is the aim ray, so the LOOK belongs to the player
 * in every state where they can aim, and the shots there change only what a
 * cinematographer may change without moving the gun: distance, framing, the
 * lens, damping, roll, the post. One shot takes the camera away — DEATH — and
 * it is allowed to because a corpse aims at nothing. The vehicle's recentre
 * is neither: it nudges the player's own look and stays a nudge (ADR 0103).
 *
 *   state                       shot      look     what changes
 *   ─────────────────────────── ───────── ──────── ───────────────────────────
 *   on foot                     foot      player   the composed shoulder orbit
 *   aiming                      aim       player   narrower lens, no punches
 *   hanging                     hang      player   back a step, wall above in frame
 *   mantle / vault              climb     player   the slow vertical follow
 *   wall run / wall climb       wallrun   player   wider lens, lead room, the tilt
 *   flying                      fly       player   widest lens, most lead, further back
 *   swimming                    swim      player   higher over the water
 *   driving                     drive     player   centred (ADR 0104), lead room
 *   ragdoll, alive              tumble    player   centred, far, no juice, no roll
 *   dead                        death     CAMERA   the pull-back, bars, focus on the body
 *   the title screen            title     CAMERA   the slow orbit, bars, focus on the body
 *   the menu's HOME tab         (portrait rig wraps this — content/ui/menu)
 *
 * Two shots own the look, and they are allowed to for the same reason: on
 * the title the HUD feeds the sim neutral frames (ADR 0119), so as on the
 * death shot there is nothing a turned camera could take off the player.
 *
 * ── Two devices, one book ──────────────────────────────────────────────────
 *
 * A phone is not a small desktop. The move thumb owns the left 45 % of a
 * handheld screen, and the desktop composition puts the pawn LOW-LEFT of the
 * crosshair — under that thumb. The handheld PROFILE recomposes every shot:
 * nearer the middle, higher, a step further back, and with most of the
 * punches, dip and roll turned down, because a camera that flinches on a
 * screen you are holding is the definition of motion sickness. Two settings
 * rows let a player move either way: `Camera motion` and `Field of view`.
 *
 * `?cam=handheld` / `?cam=desktop` forces a profile — for looking at the
 * phone composition on a desk, which is the only way it gets looked at.
 */

// ── The profiles ─────────────────────────────────────────────────────────

export interface CameraProfile {
  readonly name: 'desktop' | 'handheld'
  /** Multiplies every shot's stated distance. */
  readonly dist: number
  /** Multiplies the lateral composition (0 centres). */
  readonly frameX: number
  /** Added to the vertical composition (positive lifts the camera, so the
   *  subject sits lower — clear of a thumb at the bottom of the screen). */
  readonly frameY: number
  /** Multiplies the juice, the roll and the lead room. */
  readonly motion: number
}

export const DESKTOP: CameraProfile = { name: 'desktop', dist: 1, frameX: 1, frameY: 0, motion: 1 }
/**
 * FIRST GUESSES for a phone, with the reasoning and not yet the eyes: a
 * quarter further back so the body is not most of a small screen; the
 * shoulder offset cut to a third so the pawn leaves the move thumb's corner;
 * six hundredths of the half-height up for the same reason; and less than
 * half the motion.
 */
export const HANDHELD: CameraProfile = { name: 'handheld', dist: 1.25, frameX: 0.35, frameY: 0.06, motion: 0.45 }

/** The `Camera motion` row: what each choice multiplies the juice, roll and
 *  lead by. `Still` keeps the tiniest share so a landing still registers. */
export const MOTION_OPTIONS = ['Full', 'Reduced', 'Still'] as const
export const MOTION_SCALE = [1, 0.5, 0.15] as const
/** The `Field of view` row, as degrees added to every shot's horizontal
 *  angle. ±10° is the span between "I can see my flanks" and "the world is
 *  bending", felt on a 16:9 desk. */
export const FOV_OPTIONS = ['Narrow', 'Standard', 'Wide'] as const
export const FOV_ADD = [-10, 0, 10] as const
export const MOTION_KEY = 'camera.motion'
export const FOV_KEY = 'camera.fov'

// ── The shots ────────────────────────────────────────────────────────────

/**
 * Every row states its numbers for the DESKTOP profile at body scale 1; the
 * profile and the two settings are folded in by `buildShots`. Distances are
 * metres; compositions are fractions of the half-viewport (camera.ts
 * `FRAME_X`/`FRAME_Y`); lead is seconds of travel and a cap in metres.
 */
export function buildShots(p: CameraProfile, motion: number, hfovAdd: number): Record<string, Shot> {
  const schoolTitle = typeof location !== 'undefined' && schoolMapWanted(location.search)
  const m = p.motion * motion
  const dist = (d: number | null): number | null => (d === null ? null : d * p.dist)
  const frame = (x: number, y: number): { x: number; y: number } => ({ x: x * p.frameX, y: y + p.frameY })
  const lead = (time: number, max: number): { time: number; max: number } => ({ time: time * m, max: max * m })
  const juice = (fov: number, mo: number): { fov: number; motion: number } => ({ fov: fov * m, motion: mo * m })
  const hfov = (h: number): number => h + hfovAdd
  // Every row rides the profile's distance: a stated distance directly, the
  // player's own zoom through `zoomScale`.
  const row = (name: string, o: Partial<Shot>): Shot => shot(name, { zoomScale: p.dist, ...o })
  return {
    // The composed play camera camera.ts was tuned against: pawn low-left of
    // the crosshair, a tenth of a second of lead so a sprint runs into frame,
    // and the pitch curve so looking down climbs over the body.
    foot: row('foot', {
      blend: 0.5,
      hfov: hfov(HFOV_FOOT),
      frame: frame(0.19, 0.13),
      lead: lead(0.1, 0.35),
      pitchDist: { down: 0.35, up: 0.15 },
      juice: juice(1, 1),
      roll: m,
    }),
    // The narrow lens is the whole aim; the punches go, the dip mostly stays
    // (a landing while aiming still landed), the lead goes (a lead is a
    // parallax the crosshair would have to pay for).
    aim: row('aim', {
      blend: 0.35,
      hfov: hfov(HFOV_AIM),
      frame: frame(0.19, 0.13),
      juice: juice(0.3, 0.7),
      roll: m,
    }),
    // Back a step and composed lower, so the wall ABOVE the hands — the
    // thing a hang is about — is in frame; steadier, because the body is.
    hang: row('hang', {
      blend: 0.5,
      hfov: hfov(HFOV_FOOT),
      dist: dist(3.6),
      shoulder: 0.7,
      frame: frame(0.14, 0.02),
      pitchDist: { down: 0.2, up: 0.1 },
      followY: 14,
      juice: juice(0.6, 0.6),
      roll: 0,
    }),
    // The climb's slow vertical follow (the old app-side 6.5/s), composed a
    // touch higher so the crest the body goes over is where the eye is.
    climb: row('climb', {
      blend: 0.45,
      hfov: hfov(HFOV_FOOT),
      dist: dist(3.4),
      shoulder: 0.7,
      frame: frame(0.14, 0.18),
      followY: 6.5,
      juice: juice(0.6, 0.6),
      roll: 0,
    }),
    // Speed: a wider lens, real lead room, and the tilt the app asks for.
    wallrun: row('wallrun', {
      blend: 0.5,
      hfov: hfov(HFOV_FOOT + 5),
      shoulder: 0.8,
      frame: frame(0.16, 0.13),
      lead: lead(0.18, 0.6),
      followY: 30,
      juice: juice(1, 1),
      roll: m,
    }),
    // The widest lens in the book and the most lead: a flier is read by
    // where it is going, and it is going fast.
    // THE LONGEST TAKEOVER IN THE BOOK, and the reason `Shot.blend` governs
    // one at all. Entering flight is a metre of pull-back, 8° of lens, the
    // shoulder opening up and the lead room tripling, all at once — reported
    // as "too intense", and the measurement agreed: 55 cm of camera in ONE
    // frame. Leaving it takes `LETGO` of this, about 0.7 s.
    fly: row('fly', {
      blend: 1.15,
      hfov: hfov(HFOV_FOOT + 8),
      dist: dist(4.5),
      shoulder: 0.4,
      frame: frame(0.1, 0.16),
      lead: lead(0.3, 1.2),
      pitchDist: { down: 0.2, up: 0.2 },
      followY: 12,
      juice: juice(0.8, 0.8),
      roll: m,
    }),
    // Higher over the water so the surface reads as a surface, and a slow
    // vertical follow so the swell does not become the camera's.
    swim: row('swim', {
      blend: 0.8,
      hfov: hfov(HFOV_FOOT),
      dist: dist(4.2),
      shoulder: 0.6,
      frame: frame(0.12, 0.28),
      lead: lead(0.15, 0.5),
      pitchDist: { down: 0.1, up: 0.4 },
      followY: 10,
      juice: juice(0.5, 0.5),
      roll: 0,
    }),
    // Centred (ADR 0104) with a fifth of a second of lead, so the road
    // ahead is in the frame before the truck is on it.
    drive: row('drive', {
      blend: 0.7,
      hfov: hfov(HFOV_FOOT),
      shoulder: 0,
      frame: frame(0, 0.13),
      lead: lead(0.2, 1.5),
      pitchDist: { down: 0.25, up: 0 },
      juice: juice(1, 1),
      roll: m,
    }),
    // A crash-out, survived: far, centred, no juice and no roll — the body
    // is doing all the moving this shot needs.
    tumble: row('tumble', {
      blend: 0.6,
      hfov: hfov(HFOV_FOOT),
      dist: dist(4.5),
      shoulder: 0,
      frame: frame(0, 0.1),
      followY: 12,
      juice: juice(0.3, 0.3),
      roll: 0,
    }),
    // THE ONE CAMERA-OWNED SHOT. It keeps the player's yaw at the moment of
    // death (no swing to disorient), looks down at the body from a little
    // above, circles it slowly, and dollies out over four seconds; the bars
    // come in and the lens focuses on the corpse. Blends in over most of a
    // second so the world does not cut on the frame you die.
    death: row('death', {
      look: 'camera',
      blend: 0.8,
      hfov: hfov(HFOV_FOOT - 8),
      letterbox: 0.11,
      focus: 'subject',
      juice: juice(0, 0),
      roll: 0,
      camera: {
        from: 'look',
        yawOffset: 0,
        orbitRate: 0.12,
        pitch: -0.42,
        distFrom: 3.2 * p.dist,
        distTo: 6.5 * p.dist,
        distTime: 4,
        height: 0.3,
        damp: 4,
      },
    }),
    // THE TITLE (ADR 0119) — the second camera-owned shot. The body stands
    // on the deck and the camera circles it slowly, a little in front and to
    // one side, pushing in over a minute: long enough to read the plaza and
    // the mist behind, short enough that the picture is never still. A
    // longer lens than play — the aim's, near enough — flattens the world
    // into a backdrop; the shift puts the body left of centre so the list has
    // the right. Nothing of the movement juice, because nothing moves. The
    // takeover OUT of it is the longest in the book on purpose: the swoop
    // from this orbit into the shoulder camera is the first thing play does.
    title: row('title', {
      look: 'camera',
      blend: 1.4,
      hfov: hfov(HFOV_AIM - 2),
      // NO BARS, unlike `death` above (ADR 0119's addendum). They read as
      // furniture on a screen you sit looking at, rather than as a camera —
      // a death shot is over in four seconds and a title is not. What carries
      // the takeover instead is what always did most of it: the lens opening
      // from this near-aim focal length to play's, the orbit handing over to
      // the shoulder across the longest blend in the book, and the focus
      // racking off the subject as it goes.
      focus: 'subject',
      juice: juice(0, 0),
      roll: 0,
      camera: {
        from: schoolTitle ? 'look' : 'facing',
        // Hold the school facade behind the menu instead of orbiting away
        // toward the empty outer ground during a long stay on the title.
        yawOffset: schoolTitle ? Math.PI : Math.PI * .78,
        orbitRate: schoolTitle ? 0 : 0.035,
        pitch: -0.06,
        distFrom: 6.6 * p.dist,
        distTo: 5.0 * p.dist,
        distTime: 75,
        height: 0.05,
        shift: 0.9,
        damp: 1.2,
      },
    }),
  }
}

// ── The book ─────────────────────────────────────────────────────────────

/** Which profile this device gets, unless the URL says otherwise. */
export function detectProfile(): CameraProfile {
  if (typeof location !== 'undefined') {
    const forced = new URLSearchParams(location.search).get('cam')
    if (forced === 'handheld') return HANDHELD
    if (forced === 'desktop') return DESKTOP
  }
  return isHandheld() ? HANDHELD : DESKTOP
}

export class GameShotBook implements ShotBook {
  /** What the post stack reads each frame: the bars, and a focus distance
   *  when the shot wants the lens on the subject (null: autofocus). */
  readonly post = { letterbox: 0, focus: null as number | null }
  /**
   * The title screen is up (ADR 0119). Set by the site at boot and cleared
   * the frame the title leaves; while it is set the book answers `title`
   * whatever the subject is doing, and the brain blends out of it into
   * whichever shot the state names — the swoop into play.
   */
  title = false
  readonly profile: CameraProfile
  private motion: number
  private fov: number
  private shots: Record<string, Shot>
  readonly settings: SettingSpec[]

  constructor(profile: CameraProfile = detectProfile(), motionIndex?: number, fovIndex?: number) {
    this.profile = profile
    // The shipped default is the PROFILE'S: a phone opens on reduced motion.
    // The settings rows below carry the same initial, so "restore defaults"
    // lands here too.
    this.motion = motionIndex ?? readSettingIndex(MOTION_KEY, MOTION_OPTIONS.length, profile.name === 'handheld' ? 1 : 0)
    this.fov = fovIndex ?? readSettingIndex(FOV_KEY, FOV_OPTIONS.length, 1)
    this.shots = buildShots(profile, MOTION_SCALE[this.motion] ?? 1, FOV_ADD[this.fov] ?? 0)
    this.settings = [
      {
        key: MOTION_KEY,
        label: 'Camera motion',
        options: [...MOTION_OPTIONS],
        initial: profile.name === 'handheld' ? 1 : 0,
        onSelect: (i) => this.setMotion(i),
      },
      {
        key: FOV_KEY,
        label: 'Field of view',
        options: [...FOV_OPTIONS],
        initial: 1,
        onSelect: (i) => this.setFov(i),
      },
    ]
  }

  setMotion(i: number): void {
    this.motion = Math.max(0, Math.min(MOTION_OPTIONS.length - 1, i))
    this.rebuild()
  }

  setFov(i: number): void {
    this.fov = Math.max(0, Math.min(FOV_OPTIONS.length - 1, i))
    this.rebuild()
  }

  private rebuild(): void {
    this.shots = buildShots(this.profile, MOTION_SCALE[this.motion] ?? 1, FOV_ADD[this.fov] ?? 0)
  }

  /** The row for a name — the tests read the table through this. */
  shotNamed(name: string): Shot | undefined {
    return this.shots[name]
  }

  pick(f: CameraFrame): Shot {
    const s = f.subject
    const t = this.shots
    if (this.title) return t.title!
    if (s.dead) return t.death!
    if (s.state === AnimState.RAGDOLL || s.bodyDouble) return t.tumble!
    if (s.driving) return t.drive!
    if (f.aiming) return t.aim!
    switch (s.state) {
      case AnimState.HANG:
        return t.hang!
      case AnimState.MANTLE:
      case AnimState.VAULT:
        return t.climb!
      case AnimState.WALLRUN:
      case AnimState.WALLCLIMB:
        return t.wallrun!
      case AnimState.FLY:
        return t.fly!
      case AnimState.SWIM:
        return t.swim!
      default:
        return t.foot!
    }
  }

  observe(r: BrainReport): void {
    this.post.letterbox = r.letterbox
    this.post.focus = r.focus
  }
}

/** The one book the site wires, and the post stack reads. */
export const shotBook = new GameShotBook()
