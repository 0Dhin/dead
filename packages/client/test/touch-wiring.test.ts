import { afterEach, describe, expect, it } from 'vitest'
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

  stub('window', { addEventListener: listen(win), removeEventListener: () => {}, innerWidth: 1000 })
  stub('document', { ...noop, pointerLockElement: null })
  stub('navigator', { getGamepads: () => [] })

  const fire = (type: string, touches: { id?: number; x: number; y: number }[]): void => {
    for (const fn of win.get(type) ?? [])
      fn({ changedTouches: touches.map((t) => ({ identifier: t.id ?? 0, clientX: t.x, clientY: t.y })) })
  }
  const el = { ...noop } as unknown as HTMLElement
  return { el, fire }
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
