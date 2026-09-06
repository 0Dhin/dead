import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ActionMap, Bindings, STOCK_ACTIONS, STOCK_BINDINGS, type SettingSpec } from '@schizo/client'
import type { GamepadReader } from '@schizo/client'
import { buildSettings, type Control, type Group, type Page } from '../../content/ui/settings/schema.view'
import { DEFAULTS, KEY, settings } from '../../content/ui/settings/store.view'
import { settingsTab, isFocusable } from '../../content/ui/menu/tabs.view'
import { HORDE_KEY, HORDE_SIZES, MODE_HORDE, MODE_IDS, MODE_KEY } from '../../content/modes/kit.view'
import { revealNext } from '../../content/ui/layout/menu.view'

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

/** Every group a category holds, across its sub-tab pages if it has any.
 *  One reader, because a category is now "groups OR pages" and every caller
 *  that forgot the second half would quietly see an empty Controls. */
const groupsOf = (cat: { groups?: readonly Group[]; pages?: readonly Page[] } | undefined): readonly Group[] =>
  cat === undefined ? [] : cat.pages ? cat.pages.flatMap((p) => [...p.groups]) : (cat.groups ?? [])

const allControls = (cats: ReturnType<typeof buildSettings>): Control[] =>
  cats.flatMap((c) => groupsOf(c).flatMap((g) => [...g.controls]))

/** A category's controls, wherever its groups happen to sit — indexing
 *  `groups[0]` breaks the day a category gains a row above its first one, and
 *  it did. */
const controlsOf = (cats: ReturnType<typeof buildSettings>, id: string): Control[] =>
  groupsOf(cats.find((c) => c.id === id)).flatMap((g) => [...g.controls])

describe('the settings frame', () => {
  const map = fakeMap()
  const cats = buildSettings(fakeSpecs(), map)

  it('builds every category, including the empty ones', () => {
    // Empty categories are BUILT and marked rather than hidden: a category
    // that appears the day its first control lands moves every category below
    // it, and a player who learned where Controls sits finds HUD there.
    // Keybinds is GONE, folded into Controls as a page per device (ADR 0022).
    expect(cats.map((c) => c.id)).toEqual(['gameplay', 'graphics', 'audio', 'controls', 'hud'])
    for (const c of cats) {
      if (groupsOf(c).length === 0) expect(c.empty, `${c.id} is empty and unmarked`).toBeTruthy()
    }
  })

  it('offers the horde size only under a mode that declares one', () => {
    // The row the graphics page must NOT have. `content/world/quality.view.ts`
    // names `?horde=N` in its own opening rule — a preset is render-only, and a
    // sim number on a render ladder is a desync that surfaces as a divergent
    // world minutes later rather than as an error — so the body count lives in
    // Gameplay, beside the mode that spends it.
    //
    // Conditional on a DECLARATION (`MODE_HORDE`) rather than on a mode's
    // name, which is ADR 0042's rule: survival reads the same number as a
    // ceiling its early waves never reach, so a player moving it there would
    // see nothing happen and correctly call the setting broken.
    const store = new Map<string, string>()
    const g = globalThis as { localStorage?: unknown }
    const had = g.localStorage
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    }
    try {
      const idsFor = (mode: (typeof MODE_IDS)[number]): string[] => {
        store.set('schizo.setting.gameplay.mode', String(MODE_IDS.indexOf(mode)))
        return controlsOf(buildSettings(fakeSpecs(), fakeMap()), 'gameplay').map((c) => c.id)
      }
      for (const mode of MODE_IDS) {
        const ids = idsFor(mode)
        expect(ids, `${mode} must always offer the mode picker`).toContain(MODE_KEY)
        expect(ids.includes(HORDE_KEY), `${mode} horde row`).toBe(MODE_HORDE[mode])
      }
      // …and it offers the rungs the mode kit declares, not its own list.
      store.set('schizo.setting.gameplay.mode', String(MODE_IDS.indexOf('sandbox')))
      const row = controlsOf(buildSettings(fakeSpecs(), fakeMap()), 'gameplay').find(
        (c) => c.id === HORDE_KEY,
      )
      expect(row?.kind).toBe('choice')
      if (row?.kind === 'choice') expect(row.options.length).toBe(HORDE_SIZES.length)
    } finally {
      if (had === undefined) delete g.localStorage
      else g.localStorage = had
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

  it('puts each restore in its own group at the FOOT of the page it restores', () => {
    // `resetAll` existed in the store from the beginning and NOTHING called it
    // — a reset that ships as an unreferenced export is the same shape as the
    // four settings that had a reader and no consumer.
    //
    // WHERE it sits is the other half, and it MOVED. A reset belongs on the
    // page it affects, because that is where somebody looks for it, and in a
    // group of its own, because `settingsTab` draws a group's actions after its
    // controls and a destructive row among value rows invites being pressed
    // while scanning. It used to be FIRST as well — and that inverted the
    // page's hierarchy, opening every settings page with "undo everything"
    // before the reader had met anything to undo. Last is where a reset lives
    // in every application, and its own group still keeps it unmixed.
    const graphics = cats.find((c) => c.id === 'graphics')!
    const gLast = graphics.groups?.[graphics.groups.length - 1]
    expect(gLast?.actions?.[0]?.id, 'graphics does not END with its restore').toBe('resetSettings')
    expect(gLast?.controls, 'graphics mixes its restore with controls').toEqual([])
    // …and it is no longer what the page opens with.
    expect(graphics.groups?.[0]?.actions ?? [], 'graphics still opens with an action row').toEqual([])
    // EVERY Controls page ends with its OWN device's restore. One global
    // restore repeated on both pages would be two rows doing the same thing,
    // which is the ambiguity the device split exists to remove.
    const controls = cats.find((c) => c.id === 'controls')!
    expect(controls.pages?.length, 'Controls lost its device pages').toBe(2)
    for (const page of controls.pages ?? []) {
      const last = page.groups[page.groups.length - 1]
      expect(last?.actions?.[0]?.id, `${page.label} does not end with its restore`).toMatch(/^resetBindings\./)
      expect(last?.controls, `${page.label} mixes its restore with controls`).toEqual([])
    }
  })

  it('arms a destructive reset before it fires', () => {
    // One press from a d-pad wandering down a list, and no undo. The first
    // press arms and says so; the second fires.
    const specs: SettingSpec[] = [{ ...fakeSpecs()[0]!, onSelect: () => {} }]
    const build = () => buildSettings(specs, fakeMap())
    const find = (cats: ReturnType<typeof buildSettings>, id: string) =>
      cats.flatMap((c) => groupsOf(c).flatMap((g) => [...(g.actions ?? [])])).find((a) => a.id === id)!

    const first = find(build(), 'resetBindings.kbm')
    expect(first.hint?.(), 'armed before it was pressed').toBeFalsy()
    first.run()
    // Re-built, as the shell rebuilds it — the arm has to outlive the closure.
    expect(find(build(), 'resetBindings.kbm').hint?.(), 'the arm did not survive a rebuild').toBe('Press again')
    find(build(), 'resetBindings.kbm').run()
    expect(find(build(), 'resetBindings.kbm').hint?.(), 'still armed after firing').toBeFalsy()
  })

  it('gives every control a unique id WITHIN the page it is drawn on', () => {
    // Per PAGE, not globally, and the exception is deliberate: Invert Y is one
    // control object shown on both Controls pages, because inverting is a fact
    // about the player rather than about the instrument (ADR 0022). Sharing
    // the object is what guarantees the two cannot drift into two settings —
    // so a global uniqueness rule would be asserting the opposite of what the
    // design wants. Within one rendered list, ids must still not collide.
    for (const cat of cats) {
      const pages = cat.pages ?? [{ label: cat.id, groups: cat.groups ?? [] }]
      for (const page of pages) {
        const ids = page.groups.flatMap((g) => g.controls.map((c) => c.id))
        expect(new Set(ids).size, `duplicate control ids on ${cat.id}/${page.label}`).toBe(ids.length)
      }
    }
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
  const bindPages = (): readonly Page[] => cats.find((c) => c.id === 'controls')?.pages ?? []
  const bindRows = (page: Page): string[] =>
    page.groups.flatMap((g) => [...g.controls]).map((c) => (c.kind === 'rebind' ? c.action : '')).filter(Boolean)

  it('offers a rebind row for every non-fixed action on EVERY device page', () => {
    // Both pages list every bindable verb, including ones with no binding on
    // that device — `reachIn` is pad-only today and the digit slots are
    // keyboard-only. They read "Unbound" and can be bound, which is the point:
    // hiding a row because it has no binding is what makes the missing binding
    // unaddable (ADR 0022).
    const expected = STOCK_ACTIONS.filter((a) => !a.fixed)
      .map((a) => a.id)
      .sort()
    const pages = bindPages()
    expect(pages.length, 'Controls lost its device pages').toBe(2)
    for (const page of pages) {
      expect(bindRows(page).sort(), `${page.label} does not offer every verb`).toEqual(expected)
    }
  })

  it('gives each action exactly ONE row per page, however many modes it is live in', () => {
    // The grouping's own failure mode, and it is the kind that looks like a
    // feature: `menu` and `cameraFraming` are live in every context, so a
    // naive per-mode filter lists them once per mode and the player gets three
    // rows that all rebind the same thing — change one and the other two
    // appear not to have taken. The `listed` set is rebuilt PER PAGE, which is
    // the other half: shared bookkeeping would empty the second page.
    for (const page of bindPages()) {
      const rows = bindRows(page)
      expect(rows.length, `${page.label} lists an action twice`).toBe(new Set(rows).size)
    }
  })

  it('shows each row ONE device — its page\'s — and never both', () => {
    // A row used to print both glyphs ("W · L Stick ↑"), so a keyboard player
    // read a pad glyph on every line. Each row now owns one device, which is
    // also what its capture accepts.
    for (const page of bindPages()) {
      const want = /gamepad/i.test(page.label) ? 'pad' : 'kbm'
      for (const g of page.groups) {
        for (const c of g.controls) {
          if (c.kind !== 'rebind') continue
          expect(c.device, `${page.label}/${c.label} shows the wrong device`).toBe(want)
        }
      }
    }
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
    for (const page of bindPages()) {
      for (const g of page.groups) {
        const seen = new Map<string, string>()
        for (const c of g.controls) {
          if (c.kind !== 'rebind') continue
          const glyph = map.glyph(c.action, c.device)
          if (!glyph) continue // unbound on this device, and bindable
          expect(seen.get(glyph), `${page.label}/${g.label}: "${glyph}" is on both ${seen.get(glyph)} and ${c.label}`).toBeUndefined()
          seen.set(glyph, c.label)
        }
      }
    }
  })

  it('lets a CONTROLLER reach the bottom of every page, one Down at a time', () => {
    // The reported bug, simulated as a pad actually experiences it: "on
    // Controls → Gamepad we cannot scroll past Aim assist". A pad has no
    // wheel — it navigates BY FOCUS and can only scroll a windowed list from
    // the window's edge — so a page is only fully reachable if pressing Down
    // repeatedly eventually visits every focusable row.
    //
    // Mouse and keyboard never showed it, because the wheel moves the offset
    // directly and never consults focus at all.
    const tab = settingsTab(() => cats)
    const railIndex = cats.findIndex((c) => c.id === 'controls')
    const SHOWN = 11 // a desktop window's worth of rows

    for (let page = 0; page < (tab.subtabs?.(railIndex).length ?? 0); page++) {
      const rows = tab.rows(railIndex, page)
      const focusable = (i: number): boolean => {
        const r = rows[i]
        return r !== undefined && isFocusable(r)
      }
      const wanted = rows.map((_, i) => i).filter(focusable)
      expect(wanted.length, 'a page with nothing to focus').toBeGreaterThan(5)

      let offset = 0
      let visible = wanted[0]!
      const seen = new Set<number>([visible])
      // Generously more presses than rows: if it terminates early the list has
      // stopped moving, which is exactly the reported symptom.
      for (let press = 0; press < rows.length * 3; press++) {
        const step = revealNext(1, { offset, visible, shown: SHOWN, total: rows.length }, focusable)
        if (step) {
          offset = step.offset
          visible = step.visible
        } else {
          // Nothing to scroll — the focus graph moves to the next focusable
          // row inside the window, or there is none and Down is done.
          let next: number | null = null
          for (let i = offset + visible + 1; i < offset + SHOWN && i < rows.length; i++) {
            if (focusable(i)) {
              next = i - offset
              break
            }
          }
          if (next === null) break
          visible = next
        }
        seen.add(offset + visible)
      }
      const missed = wanted.filter((i) => !seen.has(i))
      expect(missed, `${tab.subtabs?.(railIndex)[page]}: rows a pad can never reach`).toEqual([])
    }
  })

  it('never offers to rebind menu navigation', () => {
    // Unbinding "move focus down" from inside the menu leaves no way to reach
    // the row that would put it back.
    for (const page of bindPages()) {
      const actions = bindRows(page)
      for (const nav of ['navUp', 'navDown', 'navLeft', 'navRight']) {
        expect(actions, `${nav} is rebindable`).not.toContain(nav)
      }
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

  /**
   * The INVERSE of the bug above, and the one a poll-driven setting is prone to.
   *
   * `settings.x` with no consumer is a value nothing applies. A framework key
   * whose consumer is the frame loop has the opposite failure: delete the menu
   * row and everything still WORKS — the cap keeps applying at its default,
   * `?fps=` keeps writing it — so nothing fails, and the only thing lost is the
   * player's ability to reach it. That is invisible from every test that asks
   * whether the machinery runs.
   *
   * `environment.view.ts` cannot be imported here (it pulls in three), so this
   * reads the source, the way the consumer scan above does. It asserts the row
   * is declared against the KIT's key and labels rather than a hand-typed
   * string: two definitions of `gfx.fps` would be a row that persists to a key
   * the loop does not read, which looks exactly like a setting that does
   * nothing (ADR 0043).
   */
  it('the world offers the frame cap as a row, against the kit key', () => {
    const env = readFileSync(new URL('../../content/world/environment.view.ts', import.meta.url), 'utf8')
    expect(env, 'the Frame Rate row is not keyed off the kit').toContain('key: FPS_CAP_SETTING_KEY')
    expect(env, 'the Frame Rate row spells its own options').toContain('FPS_CAP_LABELS')
    expect(env, 'the Frame Rate row invents its own default').toContain('initial: FPS_CAP_DEFAULT_INDEX')
    // A hand-typed key beside the imported one is the drift this guards.
    expect(env.includes("'gfx.fps'"), 'gfx.fps is spelled out as a literal — that is a second definition').toBe(false)
  })

  /**
   * The same guard for RESOLUTION, and it earns it for the same reason the
   * frame cap does: `bootResolution` reads the stored index whether or not a
   * row exists to write it. Delete the row and a player who once picked 50%
   * is rendering at 50% forever with nothing in the menu that explains it —
   * a setting that still APPLIES but can no longer be reached, which is
   * invisible from every test that only asks whether the machinery runs.
   */
  it('groups the graphics page by key namespace, and loses no row doing it', () => {
    /**
     * The page used to be one undifferentiated block labelled "Presets" holding
     * six rows that answer two different questions — how hard the machine
     * should work, and what the world looks like. It is split on the key
     * NAMESPACE, so a new `gfx.*` row lands under Display without anybody
     * teaching the schema about it.
     *
     * Built from its own specs rather than the shipped list, because what is
     * under test is the RULE: `gfx.*` leads, `mood.*` follows, and — the
     * property that matters most — a row matching NO known root is still
     * drawn. A setting that exists, persists and cannot be reached is the
     * failure this whole file keeps finding.
     */
    const spec = (key: string, label: string): SettingSpec => ({
      key,
      label,
      options: ['a', 'b'],
      initial: 0,
      onSelect: () => {},
    })
    const built = buildSettings(
      [
        spec('gfx', 'Graphics'),
        spec('gfx.resolution', 'Resolution'),
        spec('mood', 'Mood'),
        spec('somethingelse', 'Unclaimed'),
      ],
      fakeMap(),
    )
    const groups = groupsOf(built.find((c) => c.id === 'graphics')).filter((g) => g.controls.length > 0)
    expect(groups.map((g) => g.label), 'the graphics page lost its hierarchy').toEqual(['Display', 'World', 'Other'])
    // The two rows a player came for open the page, in that order.
    expect(groups[0]?.controls.map((c) => c.label)).toEqual(['Graphics', 'Resolution'])
    expect(groups[1]?.controls.map((c) => c.label)).toEqual(['Mood'])
    // …and nothing is ever silently dropped for not being recognised.
    expect(groups[2]?.controls.map((c) => c.label)).toEqual(['Unclaimed'])
  })

  it('the world offers resolution as a row, against the quality module keys', () => {
    const env = readFileSync(new URL('../../content/world/environment.view.ts', import.meta.url), 'utf8')
    expect(env, 'the Resolution row is not keyed off the module').toContain('key: RESOLUTION_KEY')
    expect(env, 'the Resolution row spells its own options').toContain('RESOLUTION_LABELS')
    // `auto.resolution` rather than `RESOLUTION_DEFAULT_INDEX` since ADR 0116,
    // and the rule this guards is unchanged: the row must not invent a
    // default. It now takes the DETECTED one — which falls back to
    // `RESOLUTION_DEFAULT_INDEX` for a machine with no profile, so the module
    // is still the single source. It has to be the detected value: a strong
    // HiDPI laptop boots at 85%, and a row that read 100% while the game
    // rendered at 85% would be showing a pick nobody made.
    expect(env, 'the Resolution row invents its own default').toContain('initial: auto.resolution')
    expect(
      env.includes("'gfx.resolution'"),
      'gfx.resolution is spelled out as a literal — that is a second definition',
    ).toBe(false)
  })
})
