import { afterEach, describe, expect, it } from 'vitest'
import { Buttons } from '@schizo/engine'
import { InputController } from '../src/input/input'

/**
 * THE ASSEMBLED PATH, not the parts.
 *
 * `touch.test.ts` proves `TouchSticks` does the right arithmetic and that a
 * virtual stick reaches `axes()`. Neither of those proves the thing a player
 * actually needs: that a finger on the real `window`, through the real
 * `InputController`, moves `yaw` and fills `InputFrame.move`. That gap is
 * exactly where a wiring bug lives, so it gets its own suite driving the
 * shipped object.
 */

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

/** Enough DOM for InputController's constructor, and a way to fire at window. */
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
  const elListeners = new Map<string, ((e: unknown) => void)[]>()

  stub('window', { addEventListener: listen(win), removeEventListener: () => {}, innerWidth: 1000 })
  stub('document', { ...noop, pointerLockElement: null })
  stub('navigator', { getGamepads: () => [] })

  const fire = (type: string, touches: { id?: number; x: number; y: number }[]): void => {
    for (const fn of win.get(type) ?? [])
      fn({ changedTouches: touches.map((t) => ({ identifier: t.id ?? 0, clientX: t.x, clientY: t.y })) })
  }
  /** The browser's compatibility mouse event, or a real one — same shape. */
  const mouse = (type: string, button: number): void => {
    for (const fn of elListeners.get(type) ?? []) fn({ button, clientX: 0, clientY: 0 })
  }
  const el = {
    addEventListener: listen(elListeners),
    removeEventListener: () => {},
  } as unknown as HTMLElement
  return { el, fire, mouse }
}

describe('a finger reaches the shipped InputController', () => {
  it('turns the camera: a drag on the look half moves `yaw`', () => {
    // The camera reads `input.yaw` directly (createApp's camFrame), so this is
    // literally "does the orbit camera move".
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    const before = input.yaw

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchmove', [{ x: 700, y: 300 }])
    input.pump(0.016)

    expect(input.yaw).not.toBe(before)
  })

  it('walks the pawn: a drag on the move half fills InputFrame.move', () => {
    const { el, fire } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ x: 100, y: 300 }])
    fire('touchmove', [{ x: 100, y: 245 }]) // one radius, straight up = forward
    input.pump(0.016)
    const f = input.sample()

    expect(f.move[2]).toBeLessThan(0) // −Z is forward
  })

  it('shoots WHILE WALKING — the whole point of the tap path', () => {
    // Both thumbs down: one walking, one tapping. The browser synthesizes no
    // mouse event for a secondary touch, so before the tap path this produced
    // no shot at all and firing worked only while standing still.
    const { el, fire } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ id: 1, x: 100, y: 300 }]) // walk, and hold it
    fire('touchmove', [{ id: 1, x: 100, y: 245 }])
    fire('touchstart', [{ id: 2, x: 800, y: 300 }]) // tap to shoot
    fire('touchend', [{ id: 2, x: 800, y: 300 }])
    input.pump(0.016)
    const f = input.sample()

    expect(f.buttons & Buttons.GRAB).not.toBe(0) // `fire` sets GRAB
    expect(f.move[2]).toBeLessThan(0) // and is still walking forward
  })

  it('does not fire twice when the phantom mouse arrives', () => {
    const { el, fire, mouse } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB).not.toBe(0) // the tap's shot

    mouse('mousedown', 0) // the browser's compatibility event, moments later
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB).toBe(0) // and NOT a second one
  })

  it('taps INTERACT instead of firing when the crosshair is on something', () => {
    // A car door, a dropped weapon, a wearable. The app answers the question
    // because it is the only thing that probed the crosshair; the gesture is
    // the same one that shoots.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.tapInteracts = () => true

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    const f = input.sample()

    expect(f.buttons & Buttons.INTERACT).not.toBe(0)
    expect(f.buttons & Buttons.GRAB).toBe(0) // and it did NOT also shoot the door
  })

  it('still shoots when there is nothing to interact with', () => {
    // The zombie case: creatures never reach an interact state, so the tap
    // stays a shot with no rule anywhere naming them.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.tapInteracts = () => false

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    const f = input.sample()

    expect(f.buttons & Buttons.GRAB).not.toBe(0)
    expect(f.buttons & Buttons.INTERACT).toBe(0)
  })

  it('follows a REBOUND interact key rather than a hardcoded one', () => {
    // Touch has no bindings of its own, so it presses the verb's own binding.
    // A thumb that synthesized a literal 'KeyE' would quietly stop working for
    // anyone who moved interact off E.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.tapInteracts = () => true
    input.actions.bindings.set('interact', [{ device: 'key', code: 'KeyF' }])

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)

    expect(input.sample().buttons & Buttons.INTERACT).not.toBe(0)
  })

  it('engages the sim off the first touch, with no pointer lock anywhere', () => {
    // The whole reason `noteTouch` exists: a phone can never satisfy `locked`.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    expect(input.engaged).toBe(false)

    fire('touchstart', [{ x: 100, y: 300 }])
    input.pump(0.016)

    expect(input.engaged).toBe(true)
  })
})
