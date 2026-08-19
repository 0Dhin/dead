import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The handheld display rules (site/display.ts). Three invariants, and the
 * first is the one that protects everybody who is NOT on a phone.
 *
 * There is no jsdom in this repo and this is not worth adding one for — the
 * module touches five globals and never holds a reference across a call, so a
 * hand-rolled stub is both sufficient and a good deal more legible than a
 * simulated browser. What it cannot check is the thing no headless test can:
 * whether a real Android actually grants the request. That is a phone job.
 *
 * Each test imports the module FRESH (`vi.resetModules`) because its "already
 * armed" latch is module state — one page load, one latch. Sharing one import
 * across tests would let the second one inherit the first one's arming, which
 * is not a situation a browser can ever be in.
 */

interface Listener {
  type: string
  fn: (e?: unknown) => void
  capture: boolean
}

const saved = new Map<string, PropertyDescriptor | undefined>()

const stub = (name: string, value: unknown): void => {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

beforeEach(() => {
  // The module arms a 30 s give-up timer; fake timers keep it from holding the
  // run open, and cost nothing since no test depends on it firing.
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  for (const [name, desc] of saved) {
    if (desc) Object.defineProperty(globalThis, name, desc)
    else delete (globalThis as Record<string, unknown>)[name]
  }
  saved.clear()
})

/** A fake handheld (or, with `coarse: false`, a desktop). Returns the handles
 *  a test needs to drive it: the listeners the module attached, and spies on
 *  the two platform calls whose ORDER is the whole contract. */
const fakeBrowser = (coarse: boolean) => {
  const listeners: Listener[] = []
  const requestFullscreen = vi.fn(() => Promise.resolve())
  const lock = vi.fn(() => Promise.resolve())
  let fullscreenElement: unknown = null

  const target = {
    addEventListener: (type: string, fn: (e?: unknown) => void, capture?: boolean) => {
      listeners.push({ type, fn, capture: capture === true })
    },
    removeEventListener: (type: string, fn: (e?: unknown) => void, capture?: boolean) => {
      const i = listeners.findIndex(
        (l) => l.type === type && l.fn === fn && l.capture === (capture === true),
      )
      if (i >= 0) listeners.splice(i, 1)
    },
  }

  stub('matchMedia', (q: string) => ({ matches: coarse && q === '(pointer: coarse)' }))
  stub('navigator', { maxTouchPoints: coarse ? 5 : 0 })
  stub('screen', { orientation: { lock } })
  stub('window', { ...target })
  stub('document', {
    ...target,
    get fullscreenElement() {
      return fullscreenElement
    },
    documentElement: { requestFullscreen },
    visibilityState: 'visible',
  })

  /** Every listener registered for `type`, in registration order. */
  const fire = (type: string): void => {
    for (const l of [...listeners]) if (l.type === type) l.fn()
  }

  return {
    listeners,
    requestFullscreen,
    lock,
    fire,
    /** What the browser does when the request is actually granted. */
    grantFullscreen: () => {
      fullscreenElement = { tag: 'html' }
      fire('fullscreenchange')
    },
    /** A fresh page load against this fake — the module included. */
    load: async (): Promise<void> => {
      vi.resetModules()
      const { installMobileDisplay } = await import('../display')
      installMobileDisplay()
    },
  }
}

describe('handheld display', () => {
  it('does nothing at all on a precise pointer', async () => {
    // The protection for desktop and for a touchscreen LAPTOP: a game that
    // grabbed fullscreen on the first click there would be taking a decision
    // that belongs to the player, who has a key for it.
    const b = fakeBrowser(false)
    await b.load()
    expect(b.listeners).toHaveLength(0)
    expect(b.requestFullscreen).not.toHaveBeenCalled()
  })

  it('arms the two RELEASE gestures on a handheld', async () => {
    // touchend/click, not touchstart: Android only honours the request from a
    // release, and a press that never releases is not activation.
    const b = fakeBrowser(true)
    await b.load()
    const armed = b.listeners.filter((l) => l.type === 'touchend' || l.type === 'click')
    expect(armed.map((l) => l.type).sort()).toEqual(['click', 'touchend'])
    expect(armed.every((l) => l.capture)).toBe(true) // capture, or the game's own handlers can stop it first
  })

  it('locks landscape only once fullscreen is really granted, and then stops asking', async () => {
    // The invariant with teeth. Reading `fullscreenElement` straight after the
    // request can report the OLD state, so the lock hangs off the event, and
    // the listeners stay armed across a refused touch instead of retiring on a
    // stale read.
    const b = fakeBrowser(true)
    await b.load()

    b.fire('touchend')
    expect(b.requestFullscreen).toHaveBeenCalledWith({ navigationUI: 'hide' })
    expect(b.lock).not.toHaveBeenCalled() // not granted yet — nothing to lock against

    b.fire('touchend') // a second touch, still windowed: still trying
    expect(b.requestFullscreen).toHaveBeenCalledTimes(2)

    b.grantFullscreen()
    expect(b.lock).toHaveBeenCalledWith('landscape')

    // Granted, so the arming is spent: no touchend/click listener is left on
    // the document for the rest of the session.
    expect(b.listeners.filter((l) => l.type === 'touchend' || l.type === 'click')).toHaveLength(0)
  })
})
