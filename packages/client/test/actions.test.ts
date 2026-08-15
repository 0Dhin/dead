import { describe, expect, it, beforeEach } from 'vitest'
import { Buttons } from '@schizo/engine'
import { ActionMap, type RawInput } from '../src/input/map'
import { Bindings } from '../src/input/bindings'
import { STOCK_ACTIONS, STOCK_BINDINGS } from '../src/input/stock'
import { PAD, fakePad } from './fixture-pad'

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
    // Mirrors `InputController.pump()`: poll the pad, THEN latch the edges.
    // Order matters and is the app's.
    step: () => {
      pad.poll()
      map.update()
    },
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
    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })
})

describe('the pad is analog, and the boolean layer has to cope', () => {
  it('reads a trigger as a button only past the threshold', () => {
    // A trigger is an axis wearing a button's clothes. Some drivers only set
    // `pressed` at the very end of the travel, so the reader thresholds
    // `value` instead — which means a half-pull is genuinely not a press.
    const h = harness()
    h.pad.trigger(PAD.RT, 0.3)
    h.step()
    expect(h.map.bits(), 'a light pull fired').toBe(0)
    h.pad.trigger(PAD.RT, 0.6)
    h.step()
    expect(h.map.bits()).toBe(Buttons.GRAB)
  })

  it('deadzones the stick radially, so it has no corners', () => {
    // Per-axis would carve a SQUARE hole out of a round stick: a diagonal push
    // registers while a cardinal one of the same magnitude does not. Both of
    // these have magnitude 0.1, comfortably inside the 0.12 deadzone, so both
    // must read as nothing.
    const pad = fakePad()
    pad.stickTo(0, 0.1, 0)
    expect(pad.stick(0)).toEqual([0, 0])
    pad.stickTo(0, 0.0707, 0.0707)
    expect(pad.stick(0)).toEqual([0, 0])
  })

  it('rescales past the deadzone rather than jumping to it', () => {
    // Without the rescale the output leaps from 0 to `deadzone` the instant the
    // stick crosses — a visible lurch at the start of every movement, which is
    // the exact thing the deadzone was added to remove.
    const pad = fakePad({ curve: 1 })
    pad.stickTo(0, 0.1201, 0)
    const [x] = pad.stick(0)
    expect(x).toBeGreaterThan(0)
    expect(x, 'output jumped to the deadzone value').toBeLessThan(0.01)
  })

  it('reaches full deflection at full push', () => {
    const pad = fakePad()
    pad.stickTo(0, 0, -1)
    const [x, y] = pad.stick(0)
    expect(x).toBeCloseTo(0, 6)
    expect(y).toBeCloseTo(-1, 6)
  })

  it('centres a drifting stick, which a deadzone cannot do', () => {
    // A radial deadzone is a circle about (0,0) and therefore assumes the stick
    // RESTS at (0,0). A worn one does not, and the failure is total rather than
    // gradual: no deadzone value helps, because the deadzone is centred on the
    // wrong point. The real pad this was written against rested at (-0.93,
    // -0.38) — full deflection, permanently.
    const pad = fakePad()
    pad.stickTo(0, 0.18, -0.1)
    expect(Math.hypot(...pad.stick(0)), 'a drifting stick reads as a push').toBeGreaterThan(0)
    pad.calibrate()
    expect(pad.stick(0)).toEqual([0, 0])
    // …and it must still reach full travel away from the offset.
    pad.stickTo(0, -1, -0.1)
    expect(Math.hypot(...pad.stick(0))).toBeCloseTo(1, 3)
  })

  it('does not report a drifting stick as a human holding it', () => {
    // The nastier half, and not cosmetic: `touched` drives the active-device
    // switch AND the engagement latch. An off-centre stick says "a human is
    // holding this" on every frame forever, so the pad steals the prompts from
    // a keyboard player and holds engagement open against them, untouched.
    const pad = fakePad()
    pad.stickTo(0, 0.2, 0)
    pad.poll()
    expect(pad.touched).toBe(true)
    pad.calibrate()
    pad.poll()
    expect(pad.touched, 'a centred rest still reads as input').toBe(false)
  })

  it('auto-centres a mild drift when the pad connects', () => {
    // Set while unplugged and then reconnected, because auto-centring happens
    // on the CONNECT edge — that is the one moment the reading can be trusted
    // to be a resting position rather than a push.
    const pad = fakePad()
    pad.disconnect()
    pad.stickTo(0, 0.08, -0.05)
    pad.reconnect()
    expect(pad.centreOffset, 'a plausible rest was not adopted').toBeGreaterThan(0)
    expect(pad.stick(0)).toEqual([0, 0])
  })

  it('forgets the last pad’s centre when a new one arrives', () => {
    const pad = fakePad()
    pad.disconnect()
    pad.stickTo(0, 0.08, -0.05)
    pad.reconnect()
    expect(pad.centreOffset).toBeGreaterThan(0)
    pad.disconnect()
    pad.stickTo(0, 0, 0)
    pad.reconnect()
    expect(pad.centreOffset, 'an offset rode along from a different pad').toBe(0)
  })

  it('refuses to auto-centre an implausible rest, and can be told to anyway', () => {
    // Adopting a held or broken stick as centre makes the pad unusable in the
    // opposite direction, and looks exactly like the bug it was meant to fix.
    // So the automatic path has a limit and the deliberate one does not — the
    // stick too far gone to auto-centre is the one that most needs rescuing.
    // (-0.93, -0.38) is what the real GameSir pad this was written against
    // actually reported at rest.
    const pad = fakePad()
    pad.disconnect()
    pad.stickTo(0, -0.93, -0.38)
    pad.reconnect()
    expect(pad.centreOffset, 'auto-centre swallowed an implausible rest').toBe(0)
    pad.calibrate()
    expect(pad.centreOffset).toBeGreaterThan(0.9)
    expect(pad.stick(0)).toEqual([0, 0])
    pad.clearCalibration()
    expect(pad.centreOffset).toBe(0)
  })

  it('goes cold when the pad is unplugged mid-hold', () => {
    // The failure this guards is a pad yanked out while a verb is held. The
    // reader must report nothing rather than the last thing it saw — a stuck
    // bit here is a pawn that sprints into the horde by itself.
    const h = harness()
    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
    h.pad.disconnect()
    h.step()
    expect(h.map.bits()).toBe(0)
  })

  it('reports `touched` only for real input, not for merely being plugged in', () => {
    // The active-device switch hangs off this: a pad sitting on the desk must
    // not steal the prompts from the keyboard someone is typing on. That is the
    // common case, not the exotic one.
    const pad = fakePad()
    pad.poll()
    expect(pad.touched).toBe(false)
    pad.stickTo(0, 0.05, 0) // noise, below the raw threshold
    pad.poll()
    expect(pad.touched, 'stick noise counted as input').toBe(false)
    pad.stickTo(0, 0.6, 0)
    pad.poll()
    expect(pad.touched).toBe(true)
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

  it('replaces only the device you rebound, and keeps the other', () => {
    // The bug this pins: `set(action, [captured])` replaced the whole list, so
    // rebinding Jump on the keyboard silently deleted its `A` button. It was
    // invisible because a rebind row shows the glyph for the device you are
    // holding — which is the device you just rebound, so it looked right.
    const h = harness()
    expect(h.map.glyph('jump', 'kbm')).toBe('Space')
    expect(h.map.glyph('jump', 'pad')).toBe('A')

    h.map.bindings.rebind('jump', { device: 'key', code: 'KeyJ' })
    expect(h.map.glyph('jump', 'kbm')).toBe('J')
    expect(h.map.glyph('jump', 'pad'), 'the pad binding was destroyed').toBe('A')

    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits(), 'A stopped jumping').toBe(Buttons.JUMP)
  })

  it('replaces the pad binding without touching the keyboard', () => {
    // R3 is one of the two pad buttons the stock scheme leaves free, so this
    // isolates the replacement from any conflict.
    const h = harness()
    h.map.bindings.rebind('jump', { device: 'pad', code: PAD.R3 })
    expect(h.map.glyph('jump', 'kbm')).toBe('Space')
    expect(h.map.glyph('jump', 'pad')).toBe('R3')
    h.pad.press(PAD.A)
    h.step()
    expect(h.map.bits(), 'A still jumps after being rebound away').toBe(0)
    h.pad.releaseAll()
    h.pad.press(PAD.R3)
    h.step()
    expect(h.map.bits()).toBe(Buttons.JUMP)
  })

  it('lets a player bind onto an occupied button, and can say who else is there', () => {
    // Binding jump onto Y — holster's button — genuinely fires both, and that
    // is allowed: refusing the bind leaves the player staring at a row that
    // ignored them. What the screen owes them is a warning, which is what
    // `conflicts` is for, and it must name the OTHER verb rather than the one
    // they just set.
    const h = harness()
    const clash = h.map.bindings.conflicts('jump', { device: 'pad', code: PAD.Y }, STOCK_ACTIONS)
    expect(clash.map((c) => c.id)).toEqual(['holster'])

    h.map.bindings.rebind('jump', { device: 'pad', code: PAD.Y })
    h.pad.press(PAD.Y)
    h.step()
    expect(h.map.bits(), 'the double-bind the warning is about').toBe(Buttons.JUMP | Buttons.HOLSTER)
  })

  it('counts a mouse button as the keyboard half, not a third device', () => {
    // `fire` ships as LMB + RT. Rebinding it to a key must replace the mouse
    // button, or the player ends up with two bindings they only asked for one
    // of — and the row can only show them one.
    const h = harness()
    h.map.bindings.rebind('fire', { device: 'key', code: 'KeyF' })
    expect(h.map.bindingsFor('fire', 'kbm').map((b) => b.code)).toEqual(['KeyF'])
    expect(h.map.bindingsFor('fire', 'pad').length).toBe(1)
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
