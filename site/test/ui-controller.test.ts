import { describe, expect, it } from 'vitest'
import { ActionMap, Bindings, classOf, type ActionSpec, type Binding, type GamepadReader } from '@schizo/client'
import { DEAD_SCHEME } from '../../content/ui/bindings.view'
import { buildSettings, type Control } from '../../content/ui/settings/schema.view'
import type { SettingSpec } from '@schizo/client'

/**
 * Can a player who owns only a controller actually play this game?
 *
 * That question does not decompose into "is there gamepad code" — there is,
 * and it is good. It decomposes into a chain of small properties, every one of
 * which is invisible to somebody testing with a keyboard in reach: a verb bound
 * on no pad input, a menu you can open but not leave, a settings control whose
 * only operation is a click. Each is silent, and each strands a pad player
 * exactly as completely as no gamepad code at all would.
 *
 * These are asserted against DEAD's scheme rather than the kit's, because the
 * kit's is already pinned in `packages/client/test/actions.test.ts` and this
 * game is free to add a verb the kit never had. The moment it does, that verb
 * has to answer these same questions.
 *
 * **Not covered here, and deliberately:** the painted shell. `Panel` calls
 * `document.createElement('canvas')` and this suite runs in node, so driving
 * the real menu would mean bolting jsdom and a canvas shim onto a suite that
 * is fast because it has neither. What that leaves to the live pass is written
 * down in STATUS's "Owed to eyes" — navigation FEEL on a stick, and whether
 * the prompts read correctly on real hardware.
 */

const ACTIONS = DEAD_SCHEME.actions
const BINDINGS = new Bindings(DEAD_SCHEME.defaults)

const padBindings = (id: string): readonly Binding[] => BINDINGS.for(id).filter((b) => classOf(b) === 'pad')
const spec = (id: string): ActionSpec => {
  const s = ACTIONS.find((a) => a.id === id)
  if (!s) throw new Error(`no such action: ${id}`)
  return s
}

/** The verbs the menu is DRIVEN by. If one of these is unreachable on a pad,
 *  the menu is a room with no door on that side. */
const MENU_VERBS = ['menu', 'back', 'confirm', 'navUp', 'navDown', 'navLeft', 'navRight', 'tabPrev', 'tabNext']

describe('a controller can reach every verb', () => {
  it('binds every action in the scheme to something', () => {
    for (const s of ACTIONS) {
      expect(BINDINGS.for(s.id).length, `${s.id} has no binding at all`).toBeGreaterThan(0)
    }
  })

  it('puts every non-dev sim verb on the pad', () => {
    // A verb bound only to a key is a verb a pad player cannot perform, and it
    // fails silently — the game simply never does that thing for them. `fixed`
    // marks the dev-only verbs, which are deliberately keyboard-only.
    for (const s of ACTIONS) {
      if (s.fixed || s.bit === undefined) continue
      expect(padBindings(s.id).length, `${s.id} is unreachable on a pad`).toBeGreaterThan(0)
    }
  })

  it('puts every menu verb on the pad', () => {
    for (const id of MENU_VERBS) {
      expect(padBindings(id).length, `${id} is unreachable on a pad`).toBeGreaterThan(0)
    }
  })

  it('leaves no sim-facing verb that only the mouse or keyboard can perform', () => {
    // The wider net, and it is the one that caught something: the sim-verb
    // check above only covers actions carrying a `Buttons` bit, and `reach` —
    // push/pull a held object — is NOT a bit. It is its own `InputFrame` field,
    // so it slipped past every "is this pad-reachable" assertion we had while
    // being just as much a thing the player does. A pad could grab a crate and
    // never move it.
    //
    // Anything that reaches `InputFrame` belongs here, whatever shape it takes.
    for (const id of ['reachIn', 'reachOut']) {
      expect(padBindings(id).length, `${id} is unreachable on a pad`).toBeGreaterThan(0)
    }
  })

  it('reuses LB/RB across contexts rather than spending two more buttons', () => {
    // Reach on LB/RB and tab-cycling on LB/RB is not a conflict, because
    // `tabPrev`/`tabNext` are live only in `menu` and reach only in play. This
    // is the context stack doing the job it exists for, and it is worth pinning
    // — the day someone gives `tabNext` a gameplay context, reach starts
    // firing every time the player cycles a tab, and nothing would say so.
    for (const id of ['reachIn', 'reachOut']) {
      for (const b of padBindings(id)) {
        expect(BINDINGS.conflicts(id, b, ACTIONS).map((c) => c.id), `${id} clashes`).toEqual([])
      }
    }
  })
})

describe('the menu opens and — the part that is easy to miss — closes', () => {
  it('makes every menu verb live in the menu context', () => {
    // `menu` is EXCLUSIVE: while it is pushed nothing below it is read. So an
    // action that drives the menu but forgot to list `menu` among its contexts
    // is dead exactly when it is needed, and perfectly alive in testing right
    // up until you open the screen it belongs to.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    map.contexts.push('menu')
    for (const id of MENU_VERBS) {
      expect(map.contexts.live(spec(id)), `${id} is not live in the menu`).toBe(true)
    }
  })

  it('leaves at least two ways out', () => {
    // `back` and `menu` both close it. Two, because `back` is rebindable and a
    // player who binds it somewhere unfortunate should not be sealed in.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    map.contexts.push('menu')
    for (const id of ['back', 'menu']) {
      expect(map.contexts.live(spec(id))).toBe(true)
      expect(padBindings(id).length, `${id} cannot be pressed on a pad`).toBeGreaterThan(0)
    }
  })

  it('mutes every sim verb while the menu is up, however it is bound', () => {
    // The pad version of "a click that confirms a settings row must not also
    // fire the weapon": A confirms, and A is also jump.
    const map = new ActionMap(ACTIONS, BINDINGS, stubRaw())
    expect(padBindings('confirm').some((b) => padBindings('jump').some((j) => j.code === b.code))).toBe(true)
    map.contexts.push('menu')
    map.update()
    expect(map.bits()).toBe(0)
  })

  it('never gives two live actions the same pad input in one context', () => {
    // Sharing across contexts is the whole point — A jumps in play and confirms
    // in the menu. Sharing WITHIN one is a double-fire the player cannot
    // diagnose, because both verbs happen and neither looks broken.
    for (const s of ACTIONS) {
      for (const b of padBindings(s.id)) {
        const clash = BINDINGS.conflicts(s.id, b, ACTIONS)
        expect(clash.map((c) => c.id), `${s.id} on pad:${b.code}`).toEqual([])
      }
    }
  })
})

describe('every settings control is operable without a pointer', () => {
  const cats = buildSettings(fakeSpecs(), new ActionMap(ACTIONS, BINDINGS, stubRaw()))
  const controls: Control[] = cats.flatMap((c) => c.groups.flatMap((g) => [...g.controls]))

  it('has controls to operate', () => {
    expect(controls.length).toBeGreaterThan(0)
  })

  it('adjusts every value control with left/right alone', () => {
    // Left/Right on a focused control adjusts it rather than moving away from
    // it — the console convention, and the only thing that makes a slider
    // usable with a stick, since there is no second axis to drag.
    //
    // This watches what `set` is CALLED with rather than reading the value
    // back, because node has no localStorage: the store's writers no-op by
    // design (`ui-settings.test.ts` pins that they survive it), so a read-back
    // would report every persisted control as immovable and tell us nothing
    // about the adjustment path. What is under test here is the path.
    for (const c of controls) {
      if (c.kind === 'rebind') continue
      let got: unknown = undefined
      const before = c.get()
      const spy = { ...c, set: (v: never) => (got = v) } as Control
      // Exactly what `MenuShell.adjust` does for one nudge right.
      if (spy.kind === 'toggle') spy.set(!spy.get())
      else if (spy.kind === 'choice') spy.set((spy.get() + 1) % spy.options.length)
      else if (spy.kind === 'slider') spy.set(Math.min(spy.max, spy.get() + spy.step))
      expect(got, `${c.id} produced no new value`).toBeDefined()
      expect(got, `${c.id} did not move`).not.toBe(before)
    }
  })

  it('never leaves a slider that one nudge cannot move', () => {
    // A step that rounds away against its own range is a control the player
    // pushes and watches do nothing. Both ends, because a slider at its max
    // must still answer to a nudge LEFT.
    for (const c of controls) {
      if (c.kind !== 'slider') continue
      expect(c.step, `${c.id} has a zero step`).toBeGreaterThan(0)
      expect(c.max - c.min, `${c.id} has no range`).toBeGreaterThanOrEqual(c.step)
      expect(c.format(c.min)).not.toBe(c.format(c.min + c.step))
    }
  })

  it('leaves no control kind that only a mouse can work', () => {
    // The four kinds map onto the four things a pad can do to a focused row:
    // toggle it, step it, slide it, or capture into it. A fifth kind would
    // need a fifth answer, and the honest place to notice that is here.
    const kinds = new Set(controls.map((c) => c.kind))
    for (const k of kinds) expect(['toggle', 'choice', 'slider', 'rebind']).toContain(k)
  })
})

// --- helpers -------------------------------------------------------------

/** A pad that reads as present but untouched — enough to build an ActionMap
 *  when the test is about the TABLE rather than about device state. */
function stubRaw() {
  const pad = { button: () => false, axisRaw: () => 0 } as unknown as GamepadReader
  return { key: () => false, mouse: () => false, wheel: () => 0, pad }
}

function fakeSpecs(): SettingSpec[] {
  return [
    { key: 'gfx', label: 'Graphics', options: ['off', 'low', 'medium', 'high'], initial: 2, onSelect: () => {} },
  ]
}
