import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ActionMap, Bindings, STOCK_ACTIONS, STOCK_BINDINGS, type SettingSpec } from '@schizo/client'
import type { GamepadReader } from '@schizo/client'
import { buildSettings, type Control } from '../../content/ui/settings/schema.view'
import { DEFAULTS, KEY, settings } from '../../content/ui/settings/store.view'

/**
 * The settings tree, asserted headlessly.
 *
 * Worth doing because a settings screen's bugs are STRUCTURAL — a control
 * bound to a key nothing reads, a category that silently has nothing in it, a
 * slider whose steps drift off its own range — and every one of those is
 * invisible by looking. What you see is a plausible screen.
 */

function fakeMap(): ActionMap {
  const pad = { button: () => false, axisRaw: () => 0 } as unknown as GamepadReader
  return new ActionMap(STOCK_ACTIONS, new Bindings(STOCK_BINDINGS), {
    key: () => false,
    mouse: () => false,
    wheel: () => 0,
    pad,
  })
}

function fakeSpecs(): SettingSpec[] {
  return [
    {
      key: 'gfx',
      label: 'Graphics',
      options: ['off', 'low', 'medium', 'high'],
      initial: 2,
      onSelect: () => {},
    },
  ]
}

const allControls = (cats: ReturnType<typeof buildSettings>): Control[] =>
  cats.flatMap((c) => c.groups.flatMap((g) => [...g.controls]))

describe('the settings frame', () => {
  const cats = buildSettings(fakeSpecs(), fakeMap())

  it('builds every category, including the empty ones', () => {
    // Empty categories are BUILT and marked rather than hidden: a category
    // that appears the day its first control lands moves every category below
    // it, and a player who learned where Controls sits finds HUD there.
    expect(cats.map((c) => c.id)).toEqual(['gameplay', 'graphics', 'audio', 'controls', 'keybinds', 'hud'])
    for (const c of cats) {
      if (c.groups.length === 0) expect(c.empty, `${c.id} is empty and unmarked`).toBeTruthy()
    }
  })

  it('builds Graphics from the specs the world declared, not from its own list', () => {
    // ADR 0016: the framework — and this menu — stay ignorant of what a preset
    // MEANS. If this ever hardcodes 'medium', the menu and the dev sidebar have
    // become two sources of truth for one setting.
    const gfx = cats.find((c) => c.id === 'graphics')
    const control = gfx?.groups[0]?.controls[0]
    expect(control?.kind).toBe('choice')
    if (control?.kind === 'choice') expect([...control.options]).toEqual(['off', 'low', 'medium', 'high'])
  })

  it('gives every control a unique id', () => {
    const ids = allControls(cats).map((c) => c.id)
    expect(new Set(ids).size, 'duplicate control ids').toBe(ids.length)
  })

  it('keeps every slider default inside its own range, on a step boundary', () => {
    for (const c of allControls(cats)) {
      if (c.kind !== 'slider') continue
      const v = c.get()
      expect(v, `${c.id} default below min`).toBeGreaterThanOrEqual(c.min)
      expect(v, `${c.id} default above max`).toBeLessThanOrEqual(c.max)
      // Off-step defaults are the reason a slider's first nudge jumps by an
      // odd amount and then never lands on a round number again.
      const steps = (v - c.min) / c.step
      expect(Math.abs(steps - Math.round(steps)), `${c.id} default is off-step`).toBeLessThan(1e-6)
      expect(typeof c.format(v)).toBe('string')
    }
  })

  it('offers a rebind row for every non-fixed action, and only those', () => {
    const binds = cats.find((c) => c.id === 'keybinds')?.groups[0]?.controls ?? []
    const offered = binds.map((c) => (c.kind === 'rebind' ? c.action : '')).sort()
    const expected = STOCK_ACTIONS.filter((a) => !a.fixed)
      .map((a) => a.id)
      .sort()
    expect(offered).toEqual(expected)
  })

  it('never offers to rebind menu navigation', () => {
    // Unbinding "move focus down" from inside the menu leaves no way to reach
    // the row that would put it back.
    const binds = cats.find((c) => c.id === 'keybinds')?.groups[0]?.controls ?? []
    const actions = binds.map((c) => (c.kind === 'rebind' ? c.action : ''))
    for (const nav of ['navUp', 'navDown', 'navLeft', 'navRight']) {
      expect(actions, `${nav} is rebindable`).not.toContain(nav)
    }
  })
})

describe('the store', () => {
  it('survives having no localStorage at all', () => {
    // Node has none, a sandboxed iframe throws on access, and a locked-down
    // profile refuses. Losing a preference must never take the HUD down — so
    // every reader falls back to its default rather than throwing.
    expect(settings.crosshair()).toBe(DEFAULTS.crosshair)
    expect(settings.hudScale()).toBe(DEFAULTS.hudScale)
    expect(settings.lookSens()).toBe(DEFAULTS.lookSens)
    expect(settings.padDeadzone()).toBe(DEFAULTS.padDeadzone)
  })

  it('names every key exactly once', () => {
    const keys = Object.values(KEY)
    expect(new Set(keys).size, 'two settings share a storage key').toBe(keys.length)
  })

  it('has a default for every key, and a reader for every default', () => {
    // A key with no default reads as `undefined` on a fresh profile; a default
    // with no reader is a value nothing can ever apply. Both are silent.
    expect(Object.keys(KEY).sort()).toEqual(Object.keys(DEFAULTS).sort())
    expect(Object.keys(DEFAULTS).sort()).toEqual(Object.keys(settings).sort())
  })

  it('has a CONSUMER for every reader', () => {
    // The three-lists check above is necessary and was not sufficient. Four
    // settings — look sensitivity, invert Y, stick deadzone, response curve —
    // had a key, a default, a reader, a control in the menu and a place in
    // localStorage, and **nothing applied them**: `GamepadReader.tuning` was
    // never assigned and `sensScale` belonged to the aim tighten. Every test
    // here passed. Moving the sensitivity slider did nothing whatsoever.
    //
    // A reader nobody calls is the exact shape of that bug, and it is only
    // visible from outside the store — hence a source scan rather than a type.
    // `moves.test.ts` uses the same shape for the same reason: some rules are
    // about code that does NOT exist, and no signature can carry those.
    const sources = [
      readFileSync(new URL('../../content/ui/hud/hud.view.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../content/ui/menu/shell.view.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../content/ui/hud/vitals.view.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../content/ui/hud/crosshair.view.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../content/ui/hud/damage.view.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../content/ui/hud/stats.view.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../content/ui/settings/schema.view.ts', import.meta.url), 'utf8'),
    ].join('\n')

    for (const name of Object.keys(settings)) {
      // The schema's own `get:` wiring does not count as applying anything —
      // that is the settings SCREEN reading its own control back, which is
      // exactly what all four dead settings already did.
      const applied = sources.replace(/get: settings\.\w+/g, '')
      expect(
        applied.includes(`settings.${name}()`),
        `settings.${name} is read by nothing but the menu — the value is stored and never applied`,
      ).toBe(true)
    }
  })
})
