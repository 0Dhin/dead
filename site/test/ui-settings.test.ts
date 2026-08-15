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

/** A category's controls, wherever its groups happen to sit — indexing
 *  `groups[0]` breaks the day a category gains a row above its first one, and
 *  it did. */
const controlsOf = (cats: ReturnType<typeof buildSettings>, id: string): Control[] =>
  cats.find((c) => c.id === id)?.groups.flatMap((g) => [...g.controls]) ?? []

describe('the settings frame', () => {
  const map = fakeMap()
  const cats = buildSettings(fakeSpecs(), map)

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
    const control = controlsOf(cats, 'graphics')[0]
    expect(control?.kind).toBe('choice')
    if (control?.kind === 'choice') expect([...control.options]).toEqual(['off', 'low', 'medium', 'high'])
  })

  it('keeps the graphics control STATELESS, because its closure cannot survive', () => {
    // `buildSettings` is called from a thunk the menu shell re-invokes every
    // time it asks a tab for its rows — several times a second. The graphics
    // control used to hold its index in a closure, so the value reset to
    // `spec.initial` on every rebuild: the pick APPLIED, the world really did
    // change, and the row snapped straight back to showing the boot value.
    //
    // Two builds from the same spec must therefore agree, and neither may
    // remember anything the other does not.
    const specs = fakeSpecs()
    const a = controlsOf(buildSettings(specs, fakeMap()), 'graphics')[0]
    const b = controlsOf(buildSettings(specs, fakeMap()), 'graphics')[0]
    expect(a?.kind).toBe('choice')
    if (a?.kind !== 'choice' || b?.kind !== 'choice') return
    expect(b.get(), 'a rebuilt control disagrees with its twin').toBe(a.get())
  })

  it('APPLIES and PERSISTS a graphics pick, not just one of the two', () => {
    // Two separate failures wearing one coat. `onSelect` alone changes the
    // picture and loses the choice on reload; a write alone changes nothing
    // until you restart. The old control did the first and not the second.
    const applied: number[] = []
    const specs: SettingSpec[] = [{ ...fakeSpecs()[0]!, onSelect: (i) => applied.push(i) }]
    const control = controlsOf(buildSettings(specs, fakeMap()), 'graphics')[0]
    if (control?.kind !== 'choice') throw new Error('graphics is not a choice')
    control.set(3)
    expect(applied, 'the world was never told').toEqual([3])
    // The write goes through the framework's own key, which is what makes the
    // menu and the dev sidebar one setting rather than two (ADR 0016). Node
    // has no localStorage, so this asserts the CALL rather than the readback —
    // `readSettingIndex` swallowing the failure is the documented behaviour.
    expect(
      readFileSync(new URL('../../content/ui/settings/schema.view.ts', import.meta.url), 'utf8'),
      'the pick is applied but never written',
    ).toContain('writeSetting(spec.key')
  })

  it('puts each restore at the TOP of the page it restores', () => {
    // `resetAll` existed in the store from the beginning and NOTHING called it
    // — a reset that ships as an unreferenced export is the same shape as the
    // four settings that had a reader and no consumer.
    //
    // WHERE it sits is the other half. A reset belongs on the page it affects,
    // because that is where somebody looks for it, and FIRST, because a reset
    // nobody can find is not much of a reset. `settingsTab` draws a group's
    // actions after its controls, so being first means being its own group.
    const firstAction = (id: string): string | undefined => {
      const cat = cats.find((c) => c.id === id)
      return cat?.groups[0]?.actions?.[0]?.id
    }
    expect(firstAction('graphics'), 'graphics does not open with its restore').toBe('resetSettings')
    expect(firstAction('controls'), 'controls does not open with its restore').toBe('resetBindings')
    // …and each is alone in its group, so it is never interleaved with rows
    // that merely hold a value.
    for (const id of ['graphics', 'controls']) {
      expect(cats.find((c) => c.id === id)?.groups[0]?.controls, `${id} mixes its restore with controls`).toEqual([])
    }
  })

  it('arms a destructive reset before it fires', () => {
    // One press from a d-pad wandering down a list, and no undo. The first
    // press arms and says so; the second fires.
    const specs: SettingSpec[] = [{ ...fakeSpecs()[0]!, onSelect: () => {} }]
    const build = () => buildSettings(specs, fakeMap())
    const find = (cats: ReturnType<typeof buildSettings>, id: string) =>
      cats.flatMap((c) => c.groups.flatMap((g) => [...(g.actions ?? [])])).find((a) => a.id === id)!

    const first = find(build(), 'resetBindings')
    expect(first.hint?.(), 'armed before it was pressed').toBeFalsy()
    first.run()
    // Re-built, as the shell rebuilds it — the arm has to outlive the closure.
    expect(find(build(), 'resetBindings').hint?.(), 'the arm did not survive a rebuild').toBe('Press again')
    find(build(), 'resetBindings').run()
    expect(find(build(), 'resetBindings').hint?.(), 'still armed after firing').toBeFalsy()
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

  /** Every rebind row on the screen, across the per-mode groups. Keybinds is
   *  grouped by mode since ADR 0021 — one flat list showed the same glyph on
   *  two rows (RT fires on foot and accelerates in a car) with nothing saying
   *  why, and the first thing a player does with that is "fix" one of them. */
  const bindRows = (): string[] =>
    (cats.find((c) => c.id === 'keybinds')?.groups ?? [])
      .flatMap((g) => [...g.controls])
      .map((c) => (c.kind === 'rebind' ? c.action : ''))

  it('offers a rebind row for every non-fixed action, and only those', () => {
    const offered = bindRows().sort()
    const expected = STOCK_ACTIONS.filter((a) => !a.fixed)
      .map((a) => a.id)
      .sort()
    expect(offered).toEqual(expected)
  })

  it('gives each action exactly ONE row, however many modes it is live in', () => {
    // The grouping's own failure mode, and it is the kind that looks like a
    // feature: `menu` and `cameraFraming` are live in every context, so a
    // naive per-mode filter lists them once per mode and the player gets three
    // rows that all rebind the same thing — change one and the other two
    // appear not to have taken.
    const rows = bindRows()
    expect(rows.length, 'an action was listed under more than one mode').toBe(new Set(rows).size)
  })

  it('never shows the same glyph twice inside one group', () => {
    // What the PLAYER sees, which is a different question from what
    // `conflicts()` computes. Two verbs may legitimately share an input across
    // modes — RT fires on foot and accelerates in a car — and the grouping is
    // what makes that read as intent. Two rows in the SAME group showing the
    // same glyph reads as a bug whether or not it is one, and it was one: a
    // stick label naming only its AXIS printed "L Stick ↕" on both Move
    // forward and Move back, because an axis feeds two actions from opposite
    // halves of its travel. The direction belongs in the label.
    for (const g of cats.find((c) => c.id === 'keybinds')?.groups ?? []) {
      for (const device of ['kbm', 'pad'] as const) {
        const seen = new Map<string, string>()
        for (const c of g.controls) {
          if (c.kind !== 'rebind') continue
          const glyph = map.glyph(c.action, device)
          if (!glyph) continue // deliberately device-specific (the digit row, reach)
          expect(seen.get(glyph), `${g.label}/${device}: "${glyph}" is on both ${seen.get(glyph)} and ${c.label}`).toBeUndefined()
          seen.set(glyph, c.label)
        }
      }
    }
  })

  it('never offers to rebind menu navigation', () => {
    // Unbinding "move focus down" from inside the menu leaves no way to reach
    // the row that would put it back.
    const actions = bindRows()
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
