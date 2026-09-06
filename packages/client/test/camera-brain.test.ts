import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { qFromYawPitch, qRotate, type V3 } from '@schizo/engine'
import type { CameraFrame, CameraSubject } from '../src/api'
import { CameraBrain, HFOV_AIM, HFOV_FOOT, VFOV_MAX, VFOV_MIN, anglesOf, hfovFor, shot, stockBook, travelYaw, vfovFor, type Shot, type ShotBook } from '../src/render/shots'

/**
 * THE CAMERA AS A STACK OF SHOTS (ADR 0114) — the three claims a headless
 * test can hold.
 *
 * The LOOK HAS ONE OWNER: on a player shot the camera's orientation is
 * exactly the input's yaw/pitch on every frame, including the frames a shot
 * change is easing through — a composition may move, the aim ray may not.
 * A camera-owned shot takes the angles, and on the way out hands back the
 * angles it ended on, so the orbit that resumes is looking where the camera
 * was.
 *
 * FIELD OF VIEW IS A POLICY: a shot states a horizontal angle and the
 * vertical one is derived per aspect and clamped, with 16:9 reproducing the
 * stock rig's 75° and 58° exactly.
 *
 * THE STOCK BOOK IS THE OLD RIG: the four shots reproduce what the default
 * camera did before shots existed.
 */

const DT = 1 / 60

const subject = (o: Partial<CameraSubject> = {}): CameraSubject => ({
  state: 0,
  flags: 0,
  driving: false,
  bodyDouble: false,
  dead: false,
  climbing: false,
  vel: [0, 0, 0],
  facingYaw: 0,
  ...o,
})

const frame = (o: Partial<CameraFrame> = {}): CameraFrame => ({
  focus: [0, 1.6, 0],
  subject: subject(),
  juiceOff: [0, 0, 0],
  yaw: 0.4,
  pitch: -0.2,
  dt: DT,
  minDist: 0,
  aiming: false,
  roll: 0,
  fovAdd: 0,
  collide: () => null,
  ...o,
})

const camera = (aspect = 16 / 9): THREE.PerspectiveCamera => new THREE.PerspectiveCamera(75, aspect, 0.05, 2000)

const settle = (brain: CameraBrain, cam: THREE.PerspectiveCamera, f: CameraFrame, frames = 240): void => {
  for (let i = 0; i < frames; i++) brain.update(cam, f)
}

const quatOf = (cam: THREE.Camera): [number, number, number, number] => [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w]

describe('the field of view policy', () => {
  it('reproduces the stock vertical angles at 16:9 and derives the rest', () => {
    expect(vfovFor(HFOV_FOOT, 16 / 9)).toBeCloseTo(75, 6)
    expect(vfovFor(HFOV_AIM, 16 / 9)).toBeCloseTo(58, 6)
    // A phone in landscape narrows the vertical rather than widening the
    // horizontal into a fish-eye…
    expect(vfovFor(HFOV_FOOT, 20 / 9)).toBeGreaterThan(60)
    expect(vfovFor(HFOV_FOOT, 20 / 9)).toBeLessThan(66)
    // …and a portrait window is clamped rather than becoming a keyhole's
    // opposite.
    expect(vfovFor(HFOV_FOOT, 9 / 16)).toBe(VFOV_MAX)
    expect(vfovFor(40, 21 / 9)).toBe(VFOV_MIN)
    // The two conversions are inverses.
    expect(hfovFor(vfovFor(100, 1.5), 1.5)).toBeCloseTo(100, 6)
  })
})

describe('angles', () => {
  it('reads the yaw/pitch back out of the orientation they made', () => {
    for (const yaw of [-2.9, -1, 0, 0.7, 2.2]) {
      for (const pitch of [-1.2, -0.4, 0, 0.5, 1.1]) {
        const a = anglesOf(qFromYawPitch(yaw, pitch))
        expect(a.yaw).toBeCloseTo(yaw, 6)
        expect(a.pitch).toBeCloseTo(pitch, 6)
      }
    }
  })

  it('names the yaw that looks along a travel, and nothing for a standstill', () => {
    const yaw = 1.3
    const f = qRotate(qFromYawPitch(yaw, 0), [0, 0, -1])
    expect(travelYaw([f[0] * 4, 0, f[2] * 4])).toBeCloseTo(yaw, 6)
    expect(travelYaw([0.05, 0, 0.05])).toBeNull()
  })
})

describe('a player shot never touches the aim', () => {
  it('keeps the orientation at the input angles through a shot change', () => {
    // Two player shots with very different compositions and distances; the
    // switch must move the camera POSITION and never its orientation.
    const near = shot('near', { dist: 2, frame: { x: 0.3, y: 0.3 } })
    const far = shot('far', { dist: 8, frame: { x: 0, y: 0 }, shoulder: 0 })
    let which: Shot = near
    const book: ShotBook = { pick: () => which }
    const brain = new CameraBrain(book)
    brain.zoomTo(5)
    const cam = camera()
    const f = frame({ yaw: 0.9, pitch: -0.3 })
    settle(brain, cam, f)
    const q = qFromYawPitch(0.9, -0.3)
    const before = cam.position.clone()
    which = far
    let moved = 0
    for (let i = 0; i < 120; i++) {
      brain.update(cam, f)
      const c = quatOf(cam)
      for (let k = 0; k < 4; k++) expect(Math.abs(c[k] - q[k])).toBeLessThan(1e-6)
      moved = Math.max(moved, cam.position.distanceTo(before))
    }
    expect(moved, 'the switch did not move the camera').toBeGreaterThan(1)
  })

  it('leads a moving subject along its travel and no further than the cap', () => {
    const lead = shot('lead', { dist: 4, lead: { time: 0.5, max: 0.6 }, shoulder: 0, frame: { x: 0, y: 0 } })
    const brain = new CameraBrain({ pick: () => lead })
    brain.zoomTo(4)
    const cam = camera()
    const still = frame({ yaw: 0, pitch: 0 })
    settle(brain, cam, still)
    const restZ = cam.position.z
    // Running toward −Z at 6 m/s: 0.5 s of that is 3 m, capped to 0.6.
    const running = frame({ yaw: 0, pitch: 0, subject: subject({ vel: [0, 0, -6] }) })
    settle(brain, cam, running)
    expect(restZ - cam.position.z).toBeCloseTo(0.6, 2)
  })

  it('lags the vertical follow at the shot\'s rate', () => {
    const slow = shot('slow', { followY: 4, dist: 4 })
    const brain = new CameraBrain({ pick: () => slow })
    brain.zoomTo(4)
    const cam = camera()
    settle(brain, cam, frame({ pitch: 0 }))
    const y0 = cam.position.y
    // The focus jumps a metre; one frame at 4/s follows a fifteenth of it.
    brain.update(cam, frame({ pitch: 0, focus: [0, 2.6, 0] }))
    expect(cam.position.y - y0).toBeGreaterThan(0.03)
    expect(cam.position.y - y0).toBeLessThan(0.1)
  })

  it('admits only the shot\'s share of the landing dip', () => {
    const calm = shot('calm', { juice: { fov: 0, motion: 0.25 }, dist: 4, followY: 400 })
    const brain = new CameraBrain({ pick: () => calm })
    brain.zoomTo(4)
    const cam = camera()
    settle(brain, cam, frame({ pitch: 0 }))
    const y0 = cam.position.y
    settle(brain, cam, frame({ pitch: 0, juiceOff: [0, -0.4, 0] }), 60)
    expect(y0 - cam.position.y).toBeCloseTo(0.1, 2)
    // …and the FOV punch is refused entirely.
    const fov = cam.fov
    settle(brain, cam, frame({ pitch: 0, fovAdd: 6 }), 60)
    expect(cam.fov).toBeCloseTo(fov, 3)
  })
})

describe('a camera-owned shot', () => {
  const owned = shot('death', {
    look: 'camera',
    blend: 0.5,
    camera: { from: 'look', yawOffset: 0, orbitRate: 0, pitch: -0.4, distFrom: 4, distTo: 4, distTime: 1, height: 0, damp: 1000 },
  })
  const foot = shot('foot', { dist: 3 })

  it('takes the look, looks at the subject, and hands the angles back on exit', () => {
    let which: Shot = foot
    const brain = new CameraBrain({ pick: () => which })
    brain.zoomTo(3)
    const cam = camera()
    const f = frame({ yaw: 0.5, pitch: -0.1 })
    settle(brain, cam, f)
    which = owned
    let owns = false
    for (let i = 0; i < 120; i++) owns = brain.update(cam, f).ownsLook === true
    expect(owns).toBe(true)
    // Above and behind the focus, looking down at it: the camera's forward
    // passes through the focus.
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion)
    const to = new THREE.Vector3(0, 1.6, 0).sub(cam.position).normalize()
    expect(fwd.dot(to)).toBeGreaterThan(0.999)
    expect(cam.position.y).toBeGreaterThan(1.6 + 1)
    // Back to the player: the ONE frame of handback names the camera's own
    // angles, and the orbit's orientation on that frame is those angles.
    which = foot
    const out = brain.update(cam, f)
    expect(out.handback).toBeDefined()
    const h = out.handback!
    expect(h.pitch).toBeCloseTo(-0.4, 2)
    const q = qFromYawPitch(h.yaw, h.pitch)
    const c = quatOf(cam)
    for (let k = 0; k < 4; k++) expect(Math.abs(c[k] - q[k])).toBeLessThan(1e-3)
    expect(brain.update(cam, f).handback).toBeUndefined()
  })

  it('blends in — the camera moves continuously across the switch', () => {
    let which: Shot = foot
    const brain = new CameraBrain({ pick: () => which })
    brain.zoomTo(3)
    const cam = camera()
    const f = frame({ yaw: 0, pitch: 0 })
    settle(brain, cam, f)
    which = owned
    let prev = cam.position.clone()
    let maxStep = 0
    for (let i = 0; i < 60; i++) {
      brain.update(cam, f)
      maxStep = Math.max(maxStep, cam.position.distanceTo(prev))
      prev = cam.position.clone()
    }
    // Four metres of dolly over half a second is 13 cm a frame at most —
    // a cut would be metres.
    expect(maxStep).toBeLessThan(0.3)
    expect(brain.report.shot).toBe('death')
  })
})

describe('the stock book', () => {
  it('is the old default rig: shoulder on foot, the 58° aim, centred in a vehicle', () => {
    const brain = new CameraBrain(stockBook())
    brain.zoomTo(4)
    const cam = camera()
    settle(brain, cam, frame({ pitch: 0 }))
    expect(cam.fov).toBeCloseTo(75, 1)
    expect(brain.current?.name).toBe('foot')
    settle(brain, cam, frame({ pitch: 0, aiming: true }))
    expect(cam.fov).toBeCloseTo(58, 1)
    expect(brain.current?.name).toBe('aim')
    settle(brain, cam, frame({ yaw: 0, pitch: 0, subject: subject({ driving: true }), minDist: 7 }))
    expect(brain.current?.name).toBe('drive')
    // Centred: the camera sits straight behind the focus on the yaw line.
    expect(Math.abs(cam.position.x)).toBeLessThan(1e-6)
    expect(cam.position.z).toBeGreaterThan(6.9)
    settle(brain, cam, frame({ yaw: 0, pitch: 0, subject: subject({ climbing: true }) }))
    expect(brain.current?.name).toBe('climb')
  })

  it('still reaches first person at zoom zero', () => {
    const brain = new CameraBrain(stockBook())
    brain.zoomTo(0)
    const cam = camera()
    let fp = false
    for (let i = 0; i < 120; i++) fp = brain.update(cam, frame()).firstPerson
    expect(fp).toBe(true)
    expect(cam.position.y).toBeCloseTo(1.6, 6)
  })
})

describe('the frame helpers stay pure', () => {
  it('a V3 focus is never mutated by the brain', () => {
    const brain = new CameraBrain(stockBook())
    const cam = camera()
    const focus: V3 = [1, 2, 3]
    brain.update(cam, frame({ focus, subject: subject({ vel: [3, 0, 0] }), juiceOff: [0.1, 0.1, 0.1] }))
    expect(focus).toEqual([1, 2, 3])
  })
})
