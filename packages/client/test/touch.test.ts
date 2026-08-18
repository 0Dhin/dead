import { describe, expect, it } from 'vitest'
import { TouchSticks } from '../src/input/touch'
import { Engagement } from '../src/input/engagement'
import { GamepadReader } from '../src/input/gamepad'
import { ActionMap } from '../src/input/map'
import { Bindings } from '../src/input/bindings'
import { STOCK_SCHEME } from '../src/input/stock'

/**
 * The two-thumb controls (input/touch.ts). No DOM here — `attach` takes any
 * `addEventListener`, so a plain recorder stands in for `window` and the tests
 * drive the handlers with literal touch points. What that buys is the ability
 * to assert the FEEL rules (relative origin, radial clamp, release centring)
 * as arithmetic, which is the only honest way to check them without a thumb.
 */

/** The shape `TouchSticks.attach` needs, plus a way to fire what it registered. */
const recorder = () => {
  const handlers = new Map<string, (e: unknown) => void>()
  const target = {
    addEventListener: (type: string, fn: unknown) => {
      handlers.set(type, fn as (e: unknown) => void)
    },
  }
  /** `changedTouches` is the only field the device reads. */
  const fire = (type: string, touches: { id?: number; x: number; y: number }[]): void => {
    handlers.get(type)?.({
      changedTouches: touches.map((t) => ({ identifier: t.id ?? 0, clientX: t.x, clientY: t.y })),
    })
  }
  return { target: target as unknown as Window, fire }
}

/** A 1000 px-wide screen: the split lands at 450, so x=100 is the walking half
 *  and x=800 the looking half, with no arithmetic in the test bodies. */
const WIDTH = 1000
const build = () => {
  /** A clock the test drives, so the tap window is exercised without waiting. */
  let clock = 0
  const sticks = new TouchSticks(
    () => WIDTH,
    () => clock,
  )
  const { target, fire } = recorder()
  sticks.attach(target)
  return { sticks, fire, tick: (ms: number) => (clock += ms) }
}

describe('two-thumb controls', () => {
  it('is centred by a tap, and only a DRAG deflects it', () => {
    // The relative origin, which is the whole feel: where the finger lands is
    // zero. Without it a tap anywhere on the walking half is instant full
    // throttle in whatever direction that happened to be from a pad's centre.
    const { sticks, fire } = build()
    fire('touchstart', [{ x: 100, y: 300 }])
    expect(sticks.move).toEqual([0, 0])

    fire('touchmove', [{ x: 100, y: 300 - 55 }]) // one full radius, straight up
    expect(sticks.move[0]).toBeCloseTo(0, 6)
    expect(sticks.move[1]).toBeCloseTo(-1, 6) // −Y is forward, as on a real stick
  })

  it('clamps to a circle, so the diagonals are not faster than the compass', () => {
    // A per-axis clamp would let a corner drag reach √2 — the round-hole /
    // square-peg trap GamepadReader.stick documents for raw axis reads.
    const { sticks, fire } = build()
    fire('touchstart', [{ x: 200, y: 200 }])
    fire('touchmove', [{ x: 200 + 500, y: 200 + 500 }]) // miles past the radius, diagonally
    const [x, y] = sticks.move
    expect(Math.hypot(x, y)).toBeCloseTo(1, 6)
    expect(x).toBeCloseTo(y, 6)
  })

  it('centres the stick when the thumb lifts', () => {
    // A latched deflection after a lift walks the player off a roof.
    const { sticks, fire } = build()
    fire('touchstart', [{ x: 100, y: 300 }])
    fire('touchmove', [{ x: 100, y: 200 }])
    expect(sticks.move[1]).toBeLessThan(0)
    fire('touchend', [{ x: 100, y: 200 }])
    expect(sticks.move).toEqual([0, 0])
  })

  it('keeps the two thumbs independent, by identifier and not by order', () => {
    // Both down at once is the normal case — walking while looking — and the
    // events for them interleave arbitrarily.
    const { sticks, fire } = build()
    fire('touchstart', [{ id: 7, x: 100, y: 300 }]) // left: walk
    fire('touchstart', [{ id: 9, x: 800, y: 300 }]) // right: look

    fire('touchmove', [{ id: 9, x: 850, y: 300 }]) // look only
    expect(sticks.move).toEqual([0, 0]) // the walking thumb did not move
    const [dYaw] = sticks.consumeLook()
    expect(dYaw).toBeCloseTo(50 * 0.005, 6)

    fire('touchmove', [{ id: 7, x: 155, y: 300 }]) // walk only
    expect(sticks.move[0]).toBeCloseTo(1, 6)
    expect(sticks.consumeLook()).toEqual([0, 0]) // and the look thumb did not
  })

  it('consumes the look delta, so one swipe cannot be read as two', () => {
    const { sticks, fire } = build()
    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchmove', [{ x: 900, y: 300 }])
    expect(sticks.consumeLook()[0]).toBeCloseTo(100 * 0.005, 6)
    expect(sticks.consumeLook()).toEqual([0, 0])
  })

  it('accumulates a look drag across moves rather than reading it absolutely', () => {
    // The look origin advances with the finger; the WALK origin is an anchor.
    // Confusing the two gives a look that snaps back to the touch-down point.
    const { sticks, fire } = build()
    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchmove', [{ x: 820, y: 300 }])
    fire('touchmove', [{ x: 840, y: 300 }])
    expect(sticks.consumeLook()[0]).toBeCloseTo(40 * 0.005, 6)
  })

  it('ignores a stray second finger on the walking half', () => {
    // A palm landing on the left must not re-anchor the stick under the thumb
    // that is already steering — that would teleport the player's heading.
    const { sticks, fire } = build()
    fire('touchstart', [{ id: 1, x: 100, y: 300 }])
    fire('touchmove', [{ id: 1, x: 155, y: 300 }])
    fire('touchstart', [{ id: 2, x: 300, y: 300 }]) // the palm
    fire('touchmove', [{ id: 2, x: 300, y: 100 }]) // and it drags
    expect(sticks.move[0]).toBeCloseTo(1, 6) // still the first thumb's push
    expect(sticks.move[1]).toBeCloseTo(0, 6)
  })
})

describe('a tap on the look half is a shot', () => {
  it('fires on a short, still touch', () => {
    const { sticks, fire, tick } = build()
    fire('touchstart', [{ x: 800, y: 300 }])
    tick(80)
    fire('touchend', [{ x: 803, y: 302 }]) // a thumb is never perfectly still
    expect(sticks.takeTap()).toBe(true)
  })

  it('consumes the tap — one touch is never two shots', () => {
    const { sticks, fire, tick } = build()
    fire('touchstart', [{ x: 800, y: 300 }])
    tick(80)
    fire('touchend', [{ x: 800, y: 300 }])
    expect(sticks.takeTap()).toBe(true)
    expect(sticks.takeTap()).toBe(false)
  })

  it('does NOT fire on a look drag', () => {
    // The one that would ruin it: every camera movement ending in a shot.
    const { sticks, fire, tick } = build()
    fire('touchstart', [{ x: 800, y: 300 }])
    tick(80)
    fire('touchmove', [{ x: 700, y: 300 }])
    fire('touchend', [{ x: 700, y: 300 }])
    expect(sticks.takeTap()).toBe(false)
  })

  it('does NOT fire on a long press that stayed still', () => {
    const { sticks, fire, tick } = build()
    fire('touchstart', [{ x: 800, y: 300 }])
    tick(900) // held far past TAP_MS — a parked thumb, not a press
    fire('touchend', [{ x: 800, y: 300 }])
    expect(sticks.takeTap()).toBe(false)
  })

  it('does NOT fire from the WALKING thumb', () => {
    // A walking thumb is lifted and re-planted constantly to re-centre the
    // stick, and every one of those is a short, still touch. Firing off them
    // would empty a magazine into the floor while crossing a room.
    const { sticks, fire, tick } = build()
    fire('touchstart', [{ x: 100, y: 300 }])
    tick(80)
    fire('touchend', [{ x: 100, y: 300 }])
    expect(sticks.takeTap()).toBe(false)
  })

  it('fires while the other thumb is walking — THE BUG THIS FIXES', () => {
    // The browser synthesizes mouse events only for the PRIMARY touch, so with
    // a thumb already down the old mouse-0 path produced nothing at all and
    // shooting worked only while standing still.
    const { sticks, fire, tick } = build()
    fire('touchstart', [{ id: 1, x: 100, y: 300 }]) // walking, and stays down
    fire('touchmove', [{ id: 1, x: 100, y: 245 }])
    tick(50)
    fire('touchstart', [{ id: 2, x: 800, y: 300 }])
    tick(80)
    fire('touchend', [{ id: 2, x: 800, y: 300 }])

    expect(sticks.takeTap()).toBe(true)
    expect(sticks.move[1]).toBeCloseTo(-1, 6) // still walking forward
  })

  it('stands the phantom mouse down for a moment after a touch', () => {
    // A tap synthesizes mousedown shortly after touchend, and `fire` is bound
    // to mouse 0 — without the window, one tap is two shots.
    const { sticks, fire, tick } = build()
    expect(sticks.synthesizingMouse).toBe(false) // nothing has been touched
    fire('touchstart', [{ x: 800, y: 300 }])
    tick(80)
    fire('touchend', [{ x: 800, y: 300 }])
    expect(sticks.synthesizingMouse).toBe(true)
    tick(800)
    expect(sticks.synthesizingMouse).toBe(false) // a real mouse is its own again
  })
})

describe('the thumb arrives as the left stick', () => {
  /** The scheme, wired to a pad whose left stick IS the given vector. */
  const mapOver = (vector: () => readonly [number, number]) => {
    const pad = new GamepadReader()
    pad.virtual = vector
    const map = new ActionMap(STOCK_SCHEME.actions, new Bindings(STOCK_SCHEME.defaults), {
      key: () => false,
      mouse: () => false,
      pad,
    })
    return { pad, map }
  }

  it('reaches InputFrame.move through the ordinary binding table', () => {
    // THE CLAIM THIS WHOLE DESIGN RESTS ON. Nothing anywhere declares a touch
    // binding; `moveForward` is bound to LY with sign −1 for a gamepad, and a
    // thumb pushed forward has to come out of `axes()` on that same binding.
    // If this breaks, movement has quietly grown a second path into `move` and
    // ADR 0021 is no longer true.
    const { map } = mapOver(() => [0, -1])
    map.update()
    const [x, , z] = map.axes()
    expect(z).toBeCloseTo(-1, 6) // forward
    expect(x).toBeCloseTo(0, 6)
  })

  it('steers a vehicle too, with nothing added for it', () => {
    // `steerLeft`/`steerRight` are bound to the same LX. A mode owns its
    // inputs, so touch support for a mode is a thing you get by existing.
    const { map } = mapOver(() => [1, 0])
    map.contexts.push('vehicle')
    map.update()
    expect(map.held('steerRight')).toBe(true)
  })

  it('does not pretend a pad is in the room', () => {
    // `touched` drives aim assist, rumble and the flip to the pad settings
    // page. A thumb is none of those things.
    const { pad } = mapOver(() => [1, 0])
    pad.poll()
    expect(pad.touched).toBe(false)
    expect(pad.connected).toBe(false)
  })

  it('yields to a real stick when the thumb is centred', () => {
    // The hook returns the virtual reading only while it is non-zero, so a pad
    // plugged in beside a touchscreen is not shouted down by a resting thumb.
    const { pad } = mapOver(() => [0, 0])
    expect(pad.stick(0)).toEqual([0, 0])
  })
})

describe('a thumb engages the sim', () => {
  it('latches, and survives the gap between one thumb and the next', () => {
    // The same shape as the pad latch, for the same reason: there is no
    // pointer lock on a phone, so without this the camera would move and the
    // pawn would not — with every symptom pointing at the touch code.
    const e = new Engagement()
    expect(e.engaged).toBe(false)
    e.noteTouch()
    expect(e.engaged).toBe(true)
  })

  it('is handed back by taking pointer lock', () => {
    // A hybrid laptop tapped once must not stay touch-engaged behind the
    // mouse's back — the trap ADR 0018 records for the pad latch.
    const e = new Engagement()
    e.noteTouch()
    e.setLocked(true)
    e.setLocked(false)
    expect(e.engaged).toBe(false)
  })

  it('is suspended by focus loss and returns on its own', () => {
    const e = new Engagement()
    e.noteTouch()
    e.dropFocus()
    expect(e.engaged).toBe(false)
    expect(e.blurred).toBe(true) // engaged in principle — not "no device"
    e.regainFocus()
    expect(e.engaged).toBe(true)
  })
})
