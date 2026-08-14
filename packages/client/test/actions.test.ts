import { describe, expect, it, beforeEach } from 'vitest'
import { Buttons } from '@schizo/engine'
import { ActionMap, type RawInput } from '../src/input/map'
import { Bindings } from '../src/input/bindings'
import { STOCK_ACTIONS, STOCK_BINDINGS } from '../src/input/stock'
import type { GamepadReader } from '../src/input/gamepad'

/** A pad that is present but untouched, unless a test says otherwise. */
function fakePad(): GamepadReader & { down: Set<number>; axes: number[] } {
  const down = new Set<number>()
  const axes: number[] = [0, 0, 0, 0]
  return {
    down,
    axes,
    button: (i: number) => down.has(i),
    axisRaw: (i: number) => axes[i] ?? 0,
  } as unknown as GamepadReader & { down: Set<number>; axes: number[] }
}

function harness() {
  const keys = new Set<string>()
  let mouse = 0
  let wheel = 0
  const pad = fakePad()
  const raw: RawInput = {
    key: (c) => keys.has(c),
    mouse: (b) => (mouse & (1 << b)) !== 0,
    wheel: () => wheel,
    pad,
  }
  // localStorage is absent in node; `Bindings` is built to survive that, and
  // this test is also the proof that it does.
  const map = new ActionMap(STOCK_ACTIONS, new Bindings(STOCK_BINDINGS), raw)
  return {
    map,
    pad,
    keys,
    setMouse: (m: number) => (mouse = m),
    setWheel: (w: number) => (wheel = w),
    step: () => map.update(),
  }
}

describe('the stock scheme is complete and unambiguous', () => {
  it('binds every action', () => {
    const b = new Bindings(STOCK_BINDINGS)
    for (const s of STOCK_ACTIONS) {
      expect(b.for(s.id).length, `${s.id} has no binding`).toBeGreaterThan(0)
    }
  })

  it('reaches every non-dev sim verb from a gamepad', () => {
    // A verb bound only to a key is a verb a pad player cannot perform. `fixed`
    // marks the dev-only ones, which are deliberately keyboard-only.
    const b = new Bindings(STOCK_BINDINGS)
    for (const s of STOCK_ACTIONS) {
      if (s.fixed || s.bit === undefined) continue
      const onPad = b.for(s.id).some((x) => x.device === 'pad' || x.device === 'padAxis')
      expect(onPad, `${s.id} is unreachable on a pad`).toBe(true)
    }
  })

  it('never double-binds one input inside a single context', () => {
    const b = new Bindings(STOCK_BINDINGS)
    for (const s of STOCK_ACTIONS) {
      for (const binding of b.for(s.id)) {
        const clash = b.conflicts(s.id, binding, STOCK_ACTIONS)
        expect(clash.map((c) => c.id), `${s.id} on ${binding.device}:${binding.code}`).toEqual([])
      }
    }
  })

  it('lets a menu verb reuse a gameplay input, because contexts cannot overlap', () => {
    // Q holsters while playing and cycles tabs in the menu. That is the whole
    // reason contexts exist, so it must NOT be reported as a conflict.
    const b = new Bindings(STOCK_BINDINGS)
    expect(b.conflicts('tabPrev', { device: 'key', code: 'KeyQ' }, STOCK_ACTIONS)).toEqual([])
  })
})

describe('bits match what the hardcoded sample() produced', () => {
  let h: ReturnType<typeof harness>
  beforeEach(() => {
    h = harness()
  })

  it('maps each key to the bit it always mapped to', () => {
    const cases: Array<[string, number]> = [
      ['KeyF', Buttons.LIGHT],
      ['KeyG', Buttons.THROW],
      ['ShiftLeft', Buttons.BOOST],
      ['KeyE', Buttons.INTERACT],
      ['Space', Buttons.JUMP],
      ['KeyX', Buttons.FLY_TOGGLE],
      ['ControlLeft', Buttons.CROUCH],
      ['KeyC', Buttons.CROUCH],
      ['KeyV', Buttons.EMOTE],
      ['KeyQ', Buttons.HOLSTER],
    ]
    for (const [code, bit] of cases) {
      h.keys.clear()
      h.keys.add(code)
      h.step()
      expect(h.map.bits(), code).toBe(bit)
    }
  })

  it('maps the mouse buttons the way it always did', () => {
    h.setMouse(1) // left
    h.step()
    expect(h.map.bits()).toBe(Buttons.GRAB)
    h.setMouse(4) // right is bit 2 — 1 << 2
    h.step()
    expect(h.map.bits()).toBe(Buttons.AIM)
  })

  it('ors held verbs together', () => {
    h.keys.add('ShiftLeft')
    h.keys.add('KeyF')
    h.setMouse(1)
    h.step()
    expect(h.map.bits()).toBe(Buttons.BOOST | Buttons.LIGHT | Buttons.GRAB)
  })
})

describe('the two domains do not mix', () => {
  it('gives UI actions no path into the sim', () => {
    const h = harness()
    // Tab opens the menu. If a UI action could reach `bits()`, this would be
    // non-zero — and opening the menu would do something to the pawn.
    h.keys.add('Tab')
    h.step()
    expect(h.map.bits()).toBe(0)
    expect(h.map.held('menu')).toBe(true)
  })

  it('mutes every sim verb while a modal context is up', () => {
    const h = harness()
    h.keys.add('Space')
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
    // Pushing `menu` shadows `gameplay` entirely, so a key still physically
    // held stops reaching the sim — the click that confirms a settings row
    // cannot also fire the weapon.
    h.map.contexts.push('menu')
    h.step()
    expect(h.map.bits()).toBe(0)
    h.map.contexts.pop('menu')
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })

  it('never pops the base context', () => {
    const h = harness()
    h.map.contexts.pop('gameplay')
    expect(h.map.contexts.active).toContain('gameplay')
  })
})

describe('edges', () => {
  it('fires `pressed` once per press, however long it is held', () => {
    const h = harness()
    h.keys.add('Tab')
    h.step()
    expect(h.map.pressed('menu')).toBe(true)
    h.step()
    expect(h.map.pressed('menu')).toBe(false)
    expect(h.map.held('menu')).toBe(true)
    h.keys.delete('Tab')
    h.step()
    expect(h.map.released('menu')).toBe(true)
  })

  it('reads the pad through the same actions as the keyboard', () => {
    const h = harness()
    h.pad.down.add(0) // A
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })
})

describe('rebinding', () => {
  it('takes effect immediately and can be reset', () => {
    const h = harness()
    h.map.bindings.set('lights', [{ device: 'key', code: 'KeyL' }])
    h.keys.add('KeyL')
    h.step()
    expect(h.map.bits()).toBe(Buttons.LIGHT)
    h.keys.clear()
    h.keys.add('KeyF')
    h.step()
    expect(h.map.bits()).toBe(0)

    h.map.bindings.reset('lights')
    h.step()
    expect(h.map.bits()).toBe(Buttons.LIGHT)
    expect(h.map.bindings.isDefault('lights')).toBe(true)
  })

  it('shows the right glyph for the active device', () => {
    const h = harness()
    expect(h.map.glyph('lights', 'kbm')).toBe('F')
    expect(h.map.glyph('lights', 'pad')).toBe('D-Left')
    expect(h.map.glyph('interact', 'kbm')).toBe('E')
    expect(h.map.glyph('interact', 'pad')).toBe('X')
    expect(h.map.glyph('sprint', 'kbm')).toBe('L Shift')
    expect(h.map.glyph('fire', 'kbm')).toBe('LMB')
  })
})
