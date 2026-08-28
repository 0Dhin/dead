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

  it('HOLDS the trigger while the thumb is down — the machine gun', () => {
    // A tap is one shot per tap, which is the pistol's cadence and not the
    // rifle's: `content/weapons/rifle` is full-auto and reads a HELD `use`,
    // and a phone has no fire button to hold instead. So the thumb is the
    // trigger for as long as it is down.
    const { el, fire } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ x: 800, y: 300 }])
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB, 'the first frame').not.toBe(0)
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB, 'and it stays down').not.toBe(0)
  })

  it('lets go when the WINDOW goes away, and stays let go on the way back', () => {
    // THE INTERRUPT NOBODY DELIVERS. `touchcancel` is wired to the same
    // handler as `touchend`, so a system gesture comes back through the normal
    // path. `blur` does not: the OS switches away with both thumbs down and no
    // touch event is ever sent, so the last reading stays latched. Before
    // `TouchSticks.release`, refocusing resumed a player walking forward with
    // the trigger held — and the stale move finger still held its
    // one-finger-per-half slot, so a fresh thumb on the walk half did nothing.
    const { el, fire } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ id: 1, x: 100, y: 300 }]) // walk…
    fire('touchmove', [{ id: 1, x: 100, y: 245 }])
    fire('touchstart', [{ id: 2, x: 800, y: 300 }]) // …and hold the trigger
    input.pump(0.016)
    expect(input.sample().move[2], 'walking before the switch').toBeLessThan(0)
    expect(input.sample().buttons & Buttons.GRAB, 'firing before the switch').not.toBe(0)

    fire('blur', [])
    input.pump(0.016)
    expect(input.sample().move[2], 'the stick centred on blur').toBe(0)
    expect(input.sample().buttons & Buttons.GRAB, 'the trigger let go on blur').toBe(0)

    // The half that actually bites: blur used to clear the on-screen buttons
    // and nothing else, so the reading came BACK on focus.
    fire('focus', [])
    input.pump(0.016)
    expect(input.sample().move[2], 'and did not come back on focus').toBe(0)
    expect(input.sample().buttons & Buttons.GRAB, 'nor did the trigger').toBe(0)

    // …and the freed slot takes a new thumb, rather than the ghost keeping it.
    fire('touchstart', [{ id: 3, x: 100, y: 300 }])
    fire('touchmove', [{ id: 3, x: 100, y: 245 }])
    input.pump(0.016)
    expect(input.sample().move[2], 'a fresh thumb walks again').toBeLessThan(0)
  })

  it('lets go when the thumb lifts', () => {
    // A latched trigger empties the magazine at the floor, which is the same
    // failure a latched stick has and the reason `touchend` centres it.
    const { el, fire } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ x: 800, y: 300 }])
    input.pump(0.016)
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    // The release is still a tap by travel, and a press the trigger already
    // held does not ALSO fire a shot on the way out.
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB).toBe(0)
  })

  it('keeps firing while the thumb drags to aim', () => {
    // The trade this makes, pinned so nobody "fixes" it by accident: the
    // looking thumb is the aiming thumb, so tracking a target while shooting
    // it has to keep the trigger down. Cancelling the shot on the first slide
    // is the alternative, and it means you cannot track anything.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    const before = input.yaw

    fire('touchstart', [{ x: 800, y: 300 }])
    input.pump(0.016)
    fire('touchmove', [{ x: 700, y: 300 }])
    input.pump(0.016)

    expect(input.yaw, 'still aiming').not.toBe(before)
    expect(input.sample().buttons & Buttons.GRAB, 'still firing').not.toBe(0)
  })

  it('does not hose a car door: a press that BEGAN on something usable never fires', () => {
    // The tap means INTERACT there (ADR 0035), and holding the thumb on it
    // must not empty a magazine into the door first. Classified once, on the
    // way down, so a press cannot change its mind halfway.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.tapInteracts = () => true

    fire('touchstart', [{ x: 800, y: 300 }])
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB).toBe(0)
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB).toBe(0)

    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.INTERACT).not.toBe(0)
  })

  it('does not fire from the WALKING thumb', () => {
    // The left half is a stick and nothing else. A held trigger there would
    // mean shooting for the whole time you are moving.
    const { el, fire } = fakeDom()
    const input = new InputController(el)

    fire('touchstart', [{ x: 100, y: 300 }])
    input.pump(0.016)

    expect(input.sample().buttons & Buttons.GRAB).toBe(0)
  })

  it('gives a finger the INTERFACE first, and that finger drives nothing else', () => {
    // The menu button sits in the top-left corner, which is the walking half.
    // Without the claim, pressing it anchors the move stick — and while the
    // menu is open every finger is claimed, so none of them may steer, look or
    // shoot behind it.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    const claimed: number[][] = []
    input.onPointerPress = (x, y) => {
      claimed.push([x, y])
      return true
    }
    const before = input.yaw

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchmove', [{ x: 700, y: 260 }])
    input.pump(0.016)
    const f = input.sample()

    expect(claimed).toEqual([[800, 300]])
    expect(input.yaw, 'no look').toBe(before)
    expect(f.move, 'no walk').toEqual([0, 0, 0])
    expect(f.buttons & Buttons.GRAB, 'no shot').toBe(0)
  })

  it('sends a claimed tap to the UI by POSITION, and a dragged one not at all', () => {
    // `onPointer` is the same hook a click goes through, so a finger and a
    // cursor cannot do different things to the same row — and a drag that
    // scrolled a list must not also activate whatever it ended on.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.onPointerPress = () => true
    const taps: number[][] = []
    input.onPointer = (x, y) => {
      taps.push([x, y])
      return true
    }

    fire('touchstart', [{ x: 40, y: 40 }])
    fire('touchend', [{ x: 42, y: 41 }]) // still: a press
    expect(taps).toEqual([[42, 41]])

    fire('touchstart', [{ x: 40, y: 40 }])
    fire('touchend', [{ x: 40, y: 200 }]) // travelled: a drag
    expect(taps, 'the drag activated nothing').toEqual([[42, 41]])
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

  it('on the combat pad, FIRE is a mark and a look drag does not shoot', () => {
    // The looking-thumb trigger is the thing a phone cannot live with: you
    // cannot turn without emptying the magazine. usePad is the HUD's "the
    // marks are up" latch; without it this suite keeps the old path.
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.touch.usePad = true
    input.onPadAt = (x) => (x > 900 ? 'fire' : x < 80 ? 'jump' : null)

    fire('touchstart', [{ id: 1, x: 950, y: 240 }]) // FIRE
    fire('touchstart', [{ id: 2, x: 800, y: 300 }]) // look
    fire('touchmove', [{ id: 2, x: 700, y: 300 }])
    input.pump(0.016)
    const looking = input.sample()
    expect(looking.buttons & Buttons.GRAB, 'fire from the mark').not.toBe(0)
    expect(input.yaw, 'and the other thumb still looks').not.toBe(0)

    fire('touchend', [{ id: 2, x: 700, y: 300 }])
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB, 'look lift must not drop fire').not.toBe(0)

    fire('touchstart', [{ id: 3, x: 40, y: 240 }]) // JUMP
    input.pump(0.016)
    const both = input.sample()
    expect(both.buttons & Buttons.GRAB).not.toBe(0)
    expect(both.buttons & Buttons.JUMP).not.toBe(0)

    fire('touchend', [{ id: 1, x: 950, y: 240 }])
    input.pump(0.016)
    const jumped = input.sample()
    expect(jumped.buttons & Buttons.GRAB, 'lifting fire dropped jump').toBe(0)
    expect(jumped.buttons & Buttons.JUMP).not.toBe(0)
  })

  it('on the combat pad a look tap INTERACTS and does not shoot', () => {
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.touch.usePad = true
    input.tapInteracts = () => true

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    const f = input.sample()
    expect(f.buttons & Buttons.INTERACT).not.toBe(0)
    expect(f.buttons & Buttons.GRAB).toBe(0)
  })

  it('on the combat pad a look tap with nothing to use is not a shot', () => {
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.touch.usePad = true

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    expect(input.sample().buttons & Buttons.GRAB).toBe(0)
  })

  it('on the combat pad, tapping AIM latches ADS and does not fire', () => {
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.touch.usePad = true
    input.touch.aimTapToggle = true
    input.onPadAt = () => 'aim'

    fire('touchstart', [{ x: 800, y: 200 }])
    fire('touchend', [{ x: 800, y: 200 }])
    input.pump(0.016)
    const f = input.sample()
    expect(f.buttons & Buttons.AIM, 'ADS latched').not.toBe(0)
    expect(f.buttons & Buttons.GRAB, 'AIM must not pull the trigger').toBe(0)
  })

  it('on the combat pad a look double-tap asks for a camera framing', () => {
    const { el, fire } = fakeDom()
    const input = new InputController(el)
    input.touch.usePad = true

    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    input.pump(0.016)
    fire('touchstart', [{ x: 800, y: 300 }])
    fire('touchend', [{ x: 800, y: 300 }])
    expect(input.touch.takeFraming()).toBe(true)
    expect(input.sample().buttons & Buttons.GRAB).toBe(0)
  })
})

/**
 * The one line that IS the touch interact path (ADR 0035 addendum, restored by
 * ADR 0071) — lost once through a merge with every test green, because the
 * seam's two halves each have suites and nothing asserted the join.
 *
 * createApp needs WebGPU to construct, so the pin is a source scan: crude, and
 * exactly as crude as the failure it catches.
 */
describe('the tap-interact wiring', () => {
  it('createApp assigns tapInteracts from the aim system', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../src/createApp.ts', import.meta.url), 'utf8')
    expect(src).toMatch(/input\.tapInteracts\s*=\s*\(\)\s*=>\s*aim\.interactable/)
  })
})
