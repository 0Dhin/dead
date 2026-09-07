import { describe, expect, it } from 'vitest'
import { AnimState } from '@schizo/engine'
import type { CameraFrame, CameraSubject } from '@schizo/client'
import { CameraBrain, HFOV_FOOT } from '@schizo/client'
import * as THREE from 'three'
import { DESKTOP, FOV_ADD, GameShotBook, HANDHELD, MOTION_SCALE, buildShots } from '../../content/world/camera.view'

/**
 * THE GAME'S SHOT BOOK (ADR 0114): which state gets which camera, what the
 * handheld profile changes, and that the two settings rows reach the table.
 */

const subject = (o: Partial<CameraSubject> = {}): CameraSubject => ({
  state: AnimState.NORMAL,
  flags: 0,
  driving: false,
  bodyDouble: false,
  dead: false,
  climbing: false,
  vel: [0, 0, 0],
  facingYaw: 0,
  ...o,
})

const frame = (s: Partial<CameraSubject> = {}, aiming = false): CameraFrame => ({
  focus: [0, 1.6, 0],
  subject: subject(s),
  juiceOff: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  dt: 1 / 60,
  minDist: 0,
  aiming,
  roll: 0,
  fovAdd: 0,
  collide: () => null,
})

describe('the ownership table', () => {
  const book = new GameShotBook(DESKTOP, 0, 1)
  const cases: [string, Partial<CameraSubject>, boolean, string, 'player' | 'camera'][] = [
    ['on foot', {}, false, 'foot', 'player'],
    ['aiming', {}, true, 'aim', 'player'],
    ['hanging', { state: AnimState.HANG }, false, 'hang', 'player'],
    ['mantling', { state: AnimState.MANTLE, climbing: true }, false, 'climb', 'player'],
    ['vaulting', { state: AnimState.VAULT, climbing: true }, false, 'climb', 'player'],
    ['wall running', { state: AnimState.WALLRUN }, false, 'wallrun', 'player'],
    ['wall climbing', { state: AnimState.WALLCLIMB }, false, 'wallrun', 'player'],
    ['flying', { state: AnimState.FLY }, false, 'fly', 'player'],
    ['swimming', { state: AnimState.SWIM }, false, 'swim', 'player'],
    ['driving', { driving: true }, false, 'drive', 'player'],
    ['driving while aiming is still driving', { driving: true }, true, 'drive', 'player'],
    ['a crash-out, alive', { state: AnimState.RAGDOLL }, false, 'tumble', 'player'],
    ['a body double, alive', { bodyDouble: true }, false, 'tumble', 'player'],
    ['dead', { state: AnimState.RAGDOLL, dead: true }, false, 'death', 'camera'],
    ['dead, whatever else is true', { driving: true, dead: true }, true, 'death', 'camera'],
  ]
  for (const [label, s, aiming, name, look] of cases) {
    it(`${label} → ${name} (${look} look)`, () => {
      const shot = book.pick(frame(s, aiming))
      expect(shot.name).toBe(name)
      expect(shot.look).toBe(look)
    })
  }

  it('returns the same object while the state holds — a switch is a new name, not a new row', () => {
    expect(book.pick(frame())).toBe(book.pick(frame()))
  })

  it('death and the title are the only shots that own the look', () => {
    // Both are states in which nothing can be aimed — a corpse, and a body
    // the HUD is feeding neutral frames (ADR 0119). A third owner needs the
    // same argument, in an ADR.
    const t = buildShots(DESKTOP, 1, 0)
    const owners = Object.values(t).filter((s) => s.look === 'camera').map((s) => s.name)
    expect(owners.sort()).toEqual(['death', 'title'])
    expect(t.death!.camera).toBeDefined()
    expect(t.death!.letterbox).toBeGreaterThan(0)
    expect(t.death!.focus).toBe('subject')
  })

  it('the title outranks every state while the site says it is up, and lets go when it is not', () => {
    const b = new GameShotBook(DESKTOP, 0, 1)
    b.title = true
    expect(b.pick(frame()).name).toBe('title')
    expect(b.pick(frame()).look).toBe('camera')
    expect(b.pick(frame({ state: AnimState.RAGDOLL, dead: true })).name).toBe('title')
    b.title = false
    expect(b.pick(frame()).name).toBe('foot')
  })
})

describe('the handheld profile', () => {
  const desk = buildShots(DESKTOP, 1, 0)
  const hand = buildShots(HANDHELD, 1, 0)
  it('moves every shot toward the middle, up, back and calmer', () => {
    for (const name of Object.keys(desk)) {
      const d = desk[name]!
      const h = hand[name]!
      expect(h.frame.x, `${name} lateral`).toBeLessThanOrEqual(d.frame.x)
      expect(h.frame.y, `${name} vertical`).toBeGreaterThanOrEqual(d.frame.y)
      if (d.dist !== null) expect(h.dist!, `${name} distance`).toBeGreaterThan(d.dist)
      else expect(h.zoomScale, `${name} zoom scale`).toBeGreaterThan(d.zoomScale)
      expect(h.juice.motion, `${name} motion`).toBeLessThanOrEqual(d.juice.motion)
      expect(h.juice.fov, `${name} fov punch`).toBeLessThanOrEqual(d.juice.fov)
      expect(h.roll, `${name} roll`).toBeLessThanOrEqual(d.roll)
    }
    // The pawn leaves the move thumb's corner: under half the desktop offset.
    expect(hand.foot!.frame.x).toBeLessThan(desk.foot!.frame.x * 0.5)
  })

  it('does not touch the field of view — the aspect policy already does that', () => {
    expect(hand.foot!.hfov).toBe(desk.foot!.hfov)
  })
})

describe('the settings rows', () => {
  it('scale the motion and add to the lens, and the book rebuilds on a pick', () => {
    const book = new GameShotBook(DESKTOP, 0, 1)
    const full = book.shotNamed('foot')!
    book.setMotion(2)
    const still = book.shotNamed('foot')!
    expect(still.juice.motion).toBeCloseTo(full.juice.motion * MOTION_SCALE[2], 6)
    expect(still.lead.max).toBeCloseTo(full.lead.max * MOTION_SCALE[2], 6)
    book.setFov(2)
    expect(book.shotNamed('foot')!.hfov).toBeCloseTo(HFOV_FOOT + FOV_ADD[2], 6)
    book.setFov(0)
    expect(book.shotNamed('foot')!.hfov).toBeCloseTo(HFOV_FOOT + FOV_ADD[0], 6)
    expect(book.settings.map((s) => s.label)).toEqual(['Camera motion', 'Field of view'])
    // A phone opens on reduced motion; a desk on full.
    expect(new GameShotBook(HANDHELD, undefined, undefined).settings[0]!.initial).toBe(1)
    expect(new GameShotBook(DESKTOP, undefined, undefined).settings[0]!.initial).toBe(0)
  })

  it('reports the bars and the focus to the post stack', () => {
    const book = new GameShotBook(DESKTOP, 0, 1)
    book.observe({ shot: 'death', blend: 1, letterbox: 0.11, focus: 4.2, dist: 4.2, ownsLook: true })
    expect(book.post.letterbox).toBe(0.11)
    expect(book.post.focus).toBe(4.2)
    book.observe({ shot: 'foot', blend: 1, letterbox: 0, focus: null, dist: 3, ownsLook: false })
    expect(book.post.focus).toBeNull()
  })
})

describe('no change of shot lurches', () => {
  /**
   * THE TAKEOVER (ADR 0114). Every change of framing slides on a smoothstep,
   * so the camera starts and ends a change at REST and never crosses the
   * world faster than a shot could ask for.
   *
   * This is a regression test with a story. The shoulder offset was the one
   * composition number applied raw, and entering the jetpack dropped it 1 →
   * 0.4: measured 55 cm of camera in a single frame at 60 Hz, reported as the
   * transition being "too intense". The same sweep then found a 4.4 m jump on
   * the frame after the death shot handed the look back, because the
   * snapshot was held against a yaw the handback had just renumbered.
   *
   * So the claim is measured over EVERY ordered pair of shots, on both
   * profiles, rather than over the one transition that was complained about.
   */
  const STATES: [string, Partial<CameraSubject>, boolean, boolean?][] = [
    ['foot', {}, false],
    ['aim', {}, true],
    ['hang', { state: AnimState.HANG }, false],
    ['climb', { state: AnimState.MANTLE, climbing: true }, false],
    ['wallrun', { state: AnimState.WALLRUN }, false],
    ['fly', { state: AnimState.FLY }, false],
    ['swim', { state: AnimState.SWIM }, false],
    ['drive', { driving: true }, false],
    ['tumble', { state: AnimState.RAGDOLL }, false],
    ['death', { state: AnimState.RAGDOLL, dead: true }, false],
    // The fourth field is the book's own flag (ADR 0119): the title is not a
    // subject state, it is the site saying so. Leaving it is the swoop into
    // play, and that swoop is held to the same limit as every other change.
    ['title', {}, false, true],
  ]
  /** cm the camera may move in one 60 Hz frame. `MAX_DOLLY` (6 m/s) through a
   *  smoothstep's 1.5× peak is 15 cm; the margin is for the aim pull and the
   *  vertical follow riding along. A raw switch measured 55. */
  const STEP_CM = 18
  /** …and cm/frame² of CHANGE in that step, which is what a lurch actually
   *  is: a step is a smooth glide, a jump is not. The pre-fix number was 440. */
  const ACCEL_CM = 6

  for (const profile of [DESKTOP, HANDHELD]) {
    it(`slides, on ${profile.name}, out of every shot and into every other`, () => {
      const worst: { pair: string; step: number; accel: number } = { pair: '', step: 0, accel: 0 }
      for (const [an, a, aAim, aTitle] of STATES) {
        for (const [bn, b, bAim, bTitle] of STATES) {
          if (an === bn) continue
          // The title is only ever LEFT, and left for a shot the standing
          // body names: it precedes everything (nothing enters it), and it
          // outranks death in `pick`, so the frame it lets go the subject is
          // the body that stood through it — not a corpse. Those two pairs
          // are not transitions the book can make, and the one it cannot is
          // the one that would fail this: two camera-owned solvers handing
          // over at four metres' distance.
          if (bTitle || (aTitle && bn === 'death')) continue
          const book = new GameShotBook(profile, 0, 1)
          const brain = new CameraBrain(book)
          brain.zoomTo(3.2)
          book.title = aTitle === true
          const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
          // The look, owned the way the app owns it: a handback is written
          // into the accumulator AFTER the rig returns, never before.
          let yaw = 0.4
          const at = (sub: Partial<CameraSubject>, aiming: boolean): CameraFrame => ({
            ...frame(sub, aiming),
            yaw,
            pitch: -0.3,
            minDist: bn === 'drive' ? 7 : 0,
          })
          for (let i = 0; i < 400; i++) {
            const u = brain.update(cam, at(a, aAim))
            if (u.handback) yaw = u.handback.yaw
          }
          let prev = cam.position.clone()
          let last = 0
          // Never `bTitle` — every pair INTO the title was skipped above.
          book.title = false
          for (let i = 0; i < 300; i++) {
            const u = brain.update(cam, at(b, bAim))
            if (u.handback) yaw = u.handback.yaw
            const step = cam.position.distanceTo(prev) * 100
            const accel = Math.abs(step - last)
            if (step > worst.step) { worst.step = step; worst.pair = `${an}→${bn}` }
            if (accel > worst.accel) worst.accel = accel
            last = step
            prev = cam.position.clone()
          }
        }
      }
      expect(worst.step, `${worst.pair} moved ${worst.step.toFixed(1)} cm in one frame`).toBeLessThan(STEP_CM)
      expect(worst.accel, `a step changed by ${worst.accel.toFixed(1)} cm in one frame — that is a jump`).toBeLessThan(ACCEL_CM)
    }, 60_000)
  }

  it('starts a takeover at rest — the jetpack, which is what was reported', () => {
    const brain = new CameraBrain(new GameShotBook(DESKTOP, 0, 1))
    brain.zoomTo(3.2)
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
    for (let i = 0; i < 400; i++) brain.update(cam, frame({}))
    const first = cam.position.clone()
    brain.update(cam, frame({ state: AnimState.FLY }))
    // The frame flight begins: under a millimetre. It was 55 cm.
    expect(cam.position.distanceTo(first) * 100).toBeLessThan(0.1)
    expect(brain.current?.name).toBe('fly')
  })
})
