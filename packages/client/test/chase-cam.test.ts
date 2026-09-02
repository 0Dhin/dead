import { afterEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { qAxisAngle, qFromYawPitch, qRotate, type Q4, type V3 } from '@schizo/engine'
import { CHASE_DELAY, CHASE_MIN, CHASE_PITCH, chaseDistance, chaseRecenter } from '../src/render/chase'
import { OrbitCamera } from '../src/render/camera'
import { InputController } from '../src/input/input'

/**
 * The vehicle chase camera: free orbit, and it comes home behind the hull a
 * second after the player lets go.
 *
 * Two halves, tested apart because they fail apart. The arithmetic here is
 * "which way, how far"; the timer half is "what counts as the player letting
 * go" — and that one is only true if it is tested on the SHIPPED
 * InputController, because the bug it guards against (the swing resetting its
 * own idle timer, so the camera never moves) lives in the wiring and not in
 * the maths.
 */

/** Hull heading as a yaw about +Y; 0 faces −Z, the kit's nose direction. */
const hull = (yaw: number): Q4 => qAxisAngle([0, 1, 0], yaw)
/** The look yaw that frames a hull of this heading from behind. */
const behind = (yaw: number): number => yaw

const DT = 1 / 60

describe('the chase recenter', () => {
  it('holds still while the look is fresh — the orbit is the player\'s', () => {
    // The whole delay: a deliberate glance sideways must survive being held.
    for (const idle of [0, 0.3, CHASE_DELAY - 0.01]) {
      const { dYaw, dPitch } = chaseRecenter(2.4, 0.5, hull(0), idle, DT)
      expect(dYaw).toBe(0)
      expect(dPitch).toBe(0)
    }
  })

  it('swings toward the hull heading once the delay passes', () => {
    // Looking 0.8 rad LEFT of a north-facing hull: the nudge must be negative
    // (back toward 0), and it must not overshoot in one frame.
    const { dYaw } = chaseRecenter(0.8, 0, hull(0), CHASE_DELAY + CHASE_DELAY, DT)
    expect(dYaw).toBeLessThan(0)
    expect(dYaw).toBeGreaterThan(-0.8)
  })

  it('goes the SHORT way round the wrap', () => {
    // Looking just past +π at a hull heading just past −π: the two are a few
    // hundredths apart across the seam. Naive subtraction sends the camera
    // most of the way round the compass instead — the bug an unbounded or
    // unwrapped angle produces, and the one wrapYaw exists for.
    const { dYaw } = chaseRecenter(Math.PI - 0.05, 0, hull(-Math.PI + 0.05), 3, DT)
    expect(dYaw).toBeGreaterThan(0) // the short way is FORWARD across the seam
    expect(Math.abs(dYaw)).toBeLessThan(0.05)
  })

  it('converges: a full 180° reversal ends up behind the hull', () => {
    let yaw = Math.PI // looking dead backwards
    let pitch = 0.6 // and at the sky
    for (let t = 0; t < 4; t += DT) {
      const { dYaw, dPitch } = chaseRecenter(yaw, pitch, hull(0), CHASE_DELAY + t, DT)
      yaw += dYaw
      pitch += dPitch
    }
    expect(Math.abs(yaw - behind(0))).toBeLessThan(0.02)
    expect(Math.abs(pitch - CHASE_PITCH)).toBeLessThan(0.02)
  })

  it('starts as a drift, not a whip', () => {
    // The ramp's reason to exist: at the instant the delay expires the swing
    // has no authority, so the worst case — a 180° error, where an
    // exponential ease is fastest — still begins gently. Without the ramp the
    // first frame is dt * RATE * π ≈ 0.13 rad, ~8° in one frame.
    const first = chaseRecenter(Math.PI, 0, hull(0), CHASE_DELAY, DT)
    expect(Math.abs(first.dYaw)).toBeLessThan(0.005)
    const later = chaseRecenter(Math.PI, 0, hull(0), CHASE_DELAY + 1, DT)
    expect(Math.abs(later.dYaw)).toBeGreaterThan(Math.abs(first.dYaw) * 10)
  })

  it('ends up BEHIND the hull, not in front of it', () => {
    // The sign test, and the only one that catches a flipped conversion: every
    // other case here uses a north-facing hull, where "behind" and "in front"
    // are both yaw 0 and a sign error is invisible. Converge from an arbitrary
    // look at four real headings and check the CAMERA's own view direction
    // against the hull's nose — through qFromYawPitch, the same function the
    // orbit builds its basis with, so the assertion is about the shipped
    // convention rather than about this file's arithmetic.
    for (const heading of [0, 0.7, -1.9, 2.9]) {
      const rot = hull(heading)
      const nose = qRotate(rot, [0, 0, -1])
      let yaw = heading + 2 // looking somewhere else entirely
      for (let t = 0; t < 6; t += DT) yaw += chaseRecenter(yaw, 0, rot, CHASE_DELAY + t, DT).dYaw
      const view = qRotate(qFromYawPitch(yaw, 0), [0, 0, -1])
      expect(view[0]).toBeCloseTo(nose[0], 2)
      expect(view[2]).toBeCloseTo(nose[2], 2)
    }
  })

  it('does not chase a vehicle standing on its nose', () => {
    // Pitched 90° up, the hull's nose projects nothing onto the ground plane
    // and its heading is noise. The camera must hold rather than spin while
    // the truck tumbles.
    const { dYaw, dPitch } = chaseRecenter(1.2, 0, qAxisAngle([1, 0, 0], Math.PI / 2), 3, DT)
    expect(dYaw).toBe(0)
    expect(dPitch).toBe(0)
  })
})

describe('the chase distance', () => {
  /** A part list of the shape chaseDistance measures. */
  const parts = (...boxes: [V3, number][]) =>
    boxes.map(([localPos, half]) => ({
      localPos,
      geom: { kind: 'box' as const, he: [half, half, half] as V3 },
    }))

  it('scales with the vehicle — a longer thing is framed from further back', () => {
    const small = chaseDistance(parts([[0, 0, 0], 1]))
    const big = chaseDistance(parts([[0, 0, 0], 1], [[0, 0, 4], 0.5]))
    expect(big).toBeGreaterThan(small)
  })

  it('clears the vehicle it measures', () => {
    // The whole point: the camera must end up OUTSIDE the thing, with room.
    // A flat distance is what put it 0.7 m past a 5 m truck's tailgate.
    const p = parts([[0, 0, 0], 0.85], [[0, 0, -2.7], 0.9], [[0, 0, 2.6], 0.9])
    const reach = Math.max(...p.map((q) => Math.abs(q.localPos[2]) + q.geom.he[2]))
    expect(chaseDistance(p)).toBeGreaterThan(reach + 2)
  })

  it('never talks the camera back inside a small vehicle', () => {
    expect(chaseDistance(parts([[0, 0, 0], 0.2]))).toBe(CHASE_MIN)
  })
})

// --- The framing, on the shipped OrbitCamera ---------------------------------

describe('the vehicle is centred on screen', () => {
  /** Settle the orbit at `minDist` and report the camera relative to focus. */
  const settle = (shoulder: number, minDist: number) => {
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000)
    const orbit = new OrbitCamera()
    orbit.shoulder = shoulder
    const focus: V3 = [0, 0, 0]
    // yaw 0 / pitch 0, so the camera's right axis is world +X and its back
    // axis is world +Z — the lateral offset reads straight off x.
    for (let t = 0; t < 3; t += DT) orbit.update(cam, focus, 0, 0, DT, () => null, minDist)
    return { lateral: cam.position.x, height: cam.position.y, back: cam.position.z }
  }

  it('on foot the framing is over the shoulder — the pawn sits off-crosshair', () => {
    // Not a regression guard on a number, a statement that the on-foot
    // behaviour is UNCHANGED: this is the framing the shoulder cam is for.
    expect(settle(1, 3.5).lateral).toBeGreaterThan(0.5)
  })

  it('driving it is dead centre', () => {
    // The report: "the vehicle isn't central to screen, it's almost to the
    // left and offset, giving the vehicle an odd angle while driving."
    expect(settle(0, 3.5).lateral).toBe(0)
  })

  it('centring costs the vertical composition nothing', () => {
    // The half that must NOT change: the focus still rides a touch low so the
    // road ahead is visible. Only the lateral is the aim-framing number.
    const foot = settle(1, 3.5)
    const drive = settle(0, 3.5)
    expect(drive.height).toBeCloseTo(foot.height, 6)
    expect(drive.back).toBeCloseTo(foot.back, 6)
  })

  it('and at a real chase distance the truck is centred AND clear', () => {
    // Both fixes together, at the distance the truck actually measures.
    const { lateral, back } = settle(0, 7.5)
    expect(lateral).toBe(0)
    expect(back).toBeGreaterThan(7) // outside a 5.5 m truck, not over its bed
  })
})

// --- The timer, on the shipped object ---------------------------------------

const saved = new Map<string, PropertyDescriptor | undefined>()
const stub = (name: string, value: unknown): void => {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}
afterEach(() => {
  for (const [name, desc] of saved) {
    if (desc) Object.defineProperty(globalThis, name, desc)
    else delete (globalThis as Record<string, unknown>)[name]
  }
  saved.clear()
})

/** Enough DOM for InputController's constructor, and a way to drag at window. */
const fakeDom = () => {
  const win = new Map<string, ((e: unknown) => void)[]>()
  const listen =
    (into: Map<string, ((e: unknown) => void)[]>) =>
    (type: string, fn: unknown): void => {
      const list = into.get(type) ?? []
      list.push(fn as (e: unknown) => void)
      into.set(type, list)
    }
  const noop = { addEventListener: () => {}, removeEventListener: () => {} }
  stub('window', { addEventListener: listen(win), removeEventListener: () => {}, innerWidth: 1000 })
  stub('document', { ...noop, pointerLockElement: null })
  stub('navigator', { getGamepads: () => [] })
  const fire = (type: string, touches: { id?: number; x: number; y: number }[]): void => {
    for (const fn of win.get(type) ?? [])
      fn({ changedTouches: touches.map((t) => ({ identifier: t.id ?? 0, clientX: t.x, clientY: t.y })) })
  }
  const el = { addEventListener: listen(new Map()), removeEventListener: () => {} } as unknown as HTMLElement
  return { el, fire }
}

describe('look-idle answers to the player and to nothing else', () => {
  it('advances while nobody is looking', () => {
    const { el } = fakeDom()
    const input = new InputController(el)
    input.pump(0.5)
    input.pump(0.5)
    expect(input.lookIdle).toBeCloseTo(1, 5)
  })

  it('a real drag on the look half zeroes it', () => {
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.pump(2) // well past the delay: the camera would be swinging
    expect(input.lookIdle).toBeGreaterThan(CHASE_DELAY)

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchmove', [{ x: 700, y: 300 }])
    input.pump(DT)

    expect(input.lookIdle).toBe(0) // …and the orbit is the player's again
  })

  it('the swing does NOT cancel itself — addLook is not a look input', () => {
    // The failure this guards: recoil, the aim pull and the chase swing all
    // move the look through addLook. If the timer watched the ANGLE, the
    // swing's own first nudge would reset it and the camera would creep one
    // frame's worth per second, forever.
    const { el } = fakeDom()
    const input = new InputController(el)
    input.pump(2)
    const before = input.lookIdle

    input.addLook(-0.05, 0.01) // exactly what createApp feeds the swing
    expect(input.yaw).not.toBe(0) // it really did move the look
    expect(input.lookIdle).toBe(before) // and the timer did not notice
  })
})
