/**
 * The settings tree: category → group → control.
 *
 * **The frame is the deliverable; filling it is later, cheap work.** Empty
 * categories are built and MARKED rather than hidden, and that is a real
 * decision: a category that appears the day its first control lands moves
 * everything below it, so a player who learned where Audio sits finds Controls
 * there instead. It also keeps the layout honest — a settings screen's bugs
 * are overflow bugs, and they only show up when it is full.
 *
 * Graphics is not defined here. It is built from the `SettingSpec[]` the
 * world's environment declares (ADR 0016), which is the same list the dev
 * sidebar renders — so the framework stays ignorant of what a preset means and
 * the two surfaces cannot disagree about what is selected.
 */

import { clearSetting, isHandheld, readSettingIndex, writeSetting, type SettingSpec } from '@schizo/client'
// Through the modes category's DOOR (`kit.view`), never `modes/kit` directly —
// the folder is the unit portability is defined over (P1/P3), and that file is
// what a sibling may reach.
import {
  DEFAULT_MODE,
  HORDE_DEFAULT,
  HORDE_KEY,
  HORDE_OPTIONS,
  HORDE_PARAM,
  HORDE_SIZES,
  MODE_HORDE,
  MODE_IDS,
  MODE_KEY,
  MODE_OPTIONS,
  MODE_PARAM,
  hordeIndexOf,
  hordeOf,
  modeOf,
} from '../../modes/kit.view'
// The two key namespaces the graphics page is grouped by. Imported from the
// pure content modules that own them (neither pulls in three) so the roots have
// exactly one definition — see `specGroups`.
import { RESOLUTION_KEY } from '../../world/quality.view'
import { MOOD_KEY } from '../../world/mood.view'
// Same category, and the single definition of "am I in a match" that
// `site/main.ts` reads. The reverse edges (menu → settings) are type-only, so
// this adds no runtime cycle.
import { currentCode } from '../menu/multiplayer.view'
import type { ActionMap, DeviceKind } from '@schizo/client'
import { KEY, resetAll, settings, setBool, setNum } from './store.view'

export type Control =
  | {
      kind: 'choice'
      id: string
      label: string
      options: readonly string[]
      get(): number
      set(i: number): void
    }
  | { kind: 'toggle'; id: string; label: string; get(): boolean; set(v: boolean): void }
  | {
      kind: 'slider'
      id: string
      label: string
      min: number
      max: number
      step: number
      get(): number
      set(v: number): void
      format(v: number): string
    }
  /** A row that captures the next input and binds it to `action`.
   *
   *  `device` is which half of the binding this row owns — what it SHOWS and
   *  what its capture will accept. A row used to carry both devices at once,
   *  which meant a keyboard player read a pad glyph on every line and a
   *  rebind took whatever you happened to press (ADR 0022). */
  | { kind: 'rebind'; id: string; label: string; action: string; device: DeviceKind }

/** A plain thing to DO. Not a `Control` kind deliberately: the four control
 *  kinds each answer "what does Left/Right do to me", and an action's answer is
 *  "nothing" — which is not a fifth answer, it is a different question. The
 *  menu shell already focuses and runs `action` rows; this is what lets a
 *  settings category emit one. */
export interface SettingAction {
  readonly id: string
  readonly label: string
  /** Right-hand text — live state, so a player can see the thing worked. */
  hint?(): string
  run(): void
}

export interface Group {
  readonly label: string
  readonly controls: readonly Control[]
  readonly actions?: readonly SettingAction[]
}

/** One sub-tab of a category: a label for the strip, and the groups it shows.
 *  See `Category.pages`. */
export interface Page {
  readonly label: string
  readonly groups: readonly Group[]
}

export interface Category {
  readonly id: string
  readonly label: string
  /** Its rows, when the category is one page. Omitted when it has `pages`. */
  readonly groups?: readonly Group[]
  /**
   * Sub-tabs, when one category holds more than one page of the same KIND of
   * thing — Controls holds a page per device (ADR 0022).
   *
   * Exactly one of `groups` and `pages` is expected, and both are optional so
   * that neither has to be written as an empty array it does not mean. A
   * category with ONE page would be a strip with one segment, which is
   * furniture — those use `groups` and get no strip at all.
   */
  readonly pages?: readonly Page[]
  /** Shown instead of controls when there are none. Present and marked beats
   *  absent — see the header. */
  readonly empty?: string
}

const pct = (v: number): string => `${Math.round(v * 100)}%`
const dec = (v: number): string => v.toFixed(2)

/**
 * A destructive action ARMS on the first press and fires on the second.
 *
 * "Restore defaults" is one button-press from a d-pad wandering down a list,
 * and there is no undo — a player who has spent ten minutes on their binds can
 * lose them by overshooting a row. A confirmation MODAL would be the usual
 * answer and is the wrong one here: the menu shell has no modal, adding one for
 * two rows would be the largest thing in the file, and a second press on the
 * same row is a smaller gesture that says the same thing.
 *
 * It disarms itself after a few seconds so a stray arm cannot sit waiting to
 * surprise somebody who comes back to the row later.
 *
 * State lives at MODULE scope, not in the closure: `buildSettings` runs from a
 * thunk the shell re-invokes constantly, so anything held per-build is gone by
 * the next frame — the same trap `choiceFromSpec` was in.
 */
const ARM_MS = 4000
let armedId: string | null = null
let armedAt = 0
const isArmed = (id: string): boolean =>
  armedId === id && performance.now() - armedAt < ARM_MS
/** Fire on the second press, arm on the first. Returns true if it fired. */
function confirmed(id: string): boolean {
  if (isArmed(id)) {
    armedId = null
    return true
  }
  armedId = id
  armedAt = performance.now()
  return false
}
const armHint = (id: string) => (): string => (isArmed(id) ? 'Press again' : '')

/**
 * A world's `SettingSpec` as a menu control — the graphics presets, today.
 *
 * STATELESS, and that is the whole fix. This held the index in a closure
 * (`let index = spec.initial`) and the comment above it claimed it read back
 * through the same reader the sidebar uses. It did not, and the closure could
 * not survive: `buildSettings` is called from a THUNK that the shell re-runs
 * every time it asks a tab for its rows, so the closure was rebuilt — and the
 * index reset to `spec.initial` — several times a second.
 *
 * What that looked like is worth writing down, because "the graphics setting
 * does not work" is three different failures wearing one coat:
 *
 *  · The pick APPLIED (`onSelect` ran, the world really did rebuild its post
 *    chain) and then the row snapped back to showing the boot value, so the
 *    picture changed and the menu said it had not.
 *  · Pressing right again stepped from the STALE index, so the second press
 *    went somewhere neither the player nor the screen expected.
 *  · Nothing was ever persisted — `writeSetting` was never called — so a
 *    reload came back at the old preset and the dev sidebar disagreed with
 *    the menu about which one was live.
 *
 * Reading and writing storage directly has no state to lose, and it is what
 * makes the two surfaces one setting (ADR 0016). `readSettingIndex` rather
 * than a hand-rolled parse, because an ABSENT value reads as `Number('') === 0`
 * — the first option — and its own docblock says that bug has now been written
 * twice.
 */
function choiceFromSpec(spec: SettingSpec): Control {
  return {
    kind: 'choice',
    id: `gfx.${spec.key}`,
    label: spec.label,
    options: spec.options,
    get: () => readSettingIndex(spec.key, spec.options.length, spec.initial),
    set: (i) => {
      writeSetting(spec.key, String(i))
      spec.onSelect(i, spec.options[i] ?? '')
    },
  }
}

/**
 * THE GRAPHICS PAGE'S HIERARCHY, from a flat list the world hands over.
 *
 * `Environment.settings` is one `SettingSpec[]` and the framework has no idea
 * what any of it means (ADR 0016) — which is right, and left this page as a
 * single undifferentiated block labelled "Presets" holding six rows that answer
 * two completely different questions. "How hard should this machine work" and
 * "what does this world look like" were sitting in one column with no seam.
 *
 * They are split by the KEY NAMESPACE, which already carries the distinction:
 * `gfx.*` is what the machine does and `mood.*` is what the world is. So the
 * grouping is derived from the keys rather than from a list of row labels that
 * would need updating every time the world adds a row — a new `gfx.something`
 * lands under Display on its own.
 *
 * The roots come from the constants, never from a literal: two spellings of
 * `gfx` is exactly the drift `ui-settings.test.ts` guards elsewhere.
 *
 * Anything matching NO known root still gets drawn, in a trailing group of its
 * own. A world row that silently vanished because nobody taught this function
 * about it would be a setting that exists, persists and cannot be reached.
 */
const rootOf = (key: string): string => key.split('.')[0] ?? key

function specGroups(specs: readonly SettingSpec[]): Group[] {
  const known = [
    { root: rootOf(RESOLUTION_KEY), label: 'Display' },
    { root: rootOf(MOOD_KEY), label: 'World' },
  ]
  const out: Group[] = []
  for (const { root, label } of known) {
    const mine = specs.filter((sp) => rootOf(sp.key) === root)
    if (mine.length > 0) out.push({ label, controls: mine.map(choiceFromSpec) })
  }
  const rest = specs.filter((sp) => !known.some((k) => k.root === rootOf(sp.key)))
  if (rest.length > 0) out.push({ label: 'Other', controls: rest.map(choiceFromSpec) })
  return out
}

/**
 * A restore row, in its OWN group at the FOOT of the page it restores.
 *
 * Two rules pulling opposite ways, and both still survive. A group's actions
 * are drawn after its controls (`settingsTab`) because "a row that DOES
 * something sitting among rows that hold a value invites pressing it while
 * scanning"; and a reset nobody can find is not much of a reset. Its own group
 * satisfies the first — it is never interleaved with value rows — and group
 * ORDER satisfies the second.
 *
 * THE ORDER CHANGED: it used to be first. Its own group made it safe, but not
 * being interleaved is not the same as leading, and a destructive action as the
 * first thing on a page inverts the page's hierarchy — the reader meets "undo
 * everything" before they have met anything to undo. Last is where every
 * application puts a reset, it is still one keystroke from the end of the list,
 * and it lets the controls the page exists for actually open it.
 *
 * It is a destructive row one press from a d-pad wandering down a list, which
 * is why `confirmed` makes it take two.
 */
const restoreGroup = (action: SettingAction): Group => ({
  label: 'Restore',
  controls: [],
  actions: [action],
})

/**
 * GAMEPLAY — the run itself. One row today: which game mode a fresh world
 * seeds (ADR 0042). The category was built and marked empty long before it had
 * anything in it, which is the reason this is a group and not a new tab.
 *
 * PICKING RELOADS, and that is the design rather than a shortcut. Which
 * population owns the world is decided once, at boot, before `createApp` has
 * built anything — the same reason hosting a match reloads instead of
 * hot-swapping a live world onto a hub: "a reload takes a second and uses the
 * path every player already takes" (ADR 0029,
 * `content/ui/menu/multiplayer.view.ts`). Switching a live world's population
 * authority mid-run would be a second way to start a mode — the one that runs
 * rarely and breaks quietly.
 *
 * STATELESS, like every control here. The pick is read back out of storage
 * each time, because `buildSettings` runs from a thunk the shell re-invokes
 * several times a second and anything held in a closure is gone by the next
 * frame — the trap `choiceFromSpec` above documents at length.
 *
 * The mode is written to storage AND put in the URL. Either alone would do on
 * a good day; both means the reload lands in the right mode even where the
 * write is swallowed (a sandboxed iframe, a locked profile — `writeSetting`
 * is best-effort by design), and a pasted link still beats what was remembered.
 */
/** Whether this tab is in a match — guarded because `buildSettings` is built
 *  and swept headlessly by `site/test/ui-settings.test.ts` and
 *  `ui-controller.test.ts`, where there is no `location` at all. Same shape the
 *  HUD uses for `document` (`hud.view.ts`'s focus read). No DOM, no match. */
const inMatch = (): boolean => typeof location !== 'undefined' && currentCode() !== null

/**
 * Reload into a changed query string, keeping every other parameter.
 *
 * EVERY OTHER PARAMETER SURVIVES, and that is not politeness — it is the
 * difference between a reload and a different session. Rebuilding this from
 * `location.origin` dropped the whole query string, so picking a mode from
 * inside a match threw the `?match=CODE` away and dropped the player into a
 * solo world with no warning; a sweeper lost the `?horde` they were sweeping
 * and the `?gfx` they were sweeping it at. Replace one key, keep the rest.
 *
 * Shared by the two rows below the moment there were two — the second copy is
 * always the one that forgets a clause.
 */
const reloadWith = (key: string, value: string): void => {
  const q = new URLSearchParams(location.search)
  q.set(key, value)
  location.assign(`${location.pathname}?${q.toString()}`)
}

/** The mode this tab remembers — what the horde row is shown or hidden by, and
 *  read back out of storage each call for the reason the header gives. */
const storedMode = (): (typeof MODE_IDS)[number] =>
  modeOf(MODE_IDS[readSettingIndex(MODE_KEY, MODE_IDS.length, MODE_IDS.indexOf(DEFAULT_MODE))])

/**
 * A FUNCTION, not a constant, because one of its rows is conditional: the
 * horde size is only offered by a mode that declares it (`MODE_HORDE`), and
 * `buildSettings` is re-invoked several times a second from a thunk, so the
 * row appears and disappears with the pick above it rather than with a reload.
 */
const gameplayGroups = (): readonly Group[] => [
  {
    label: 'Mode',
    controls: [
      {
        kind: 'choice',
        id: MODE_KEY,
        label: 'Game mode',
        options: MODE_OPTIONS,
        get: () => readSettingIndex(MODE_KEY, MODE_IDS.length, MODE_IDS.indexOf(DEFAULT_MODE)),
        set: (i) => {
          const id = MODE_IDS[i] ?? DEFAULT_MODE
          writeSetting(MODE_KEY, String(i))
          reloadWith(MODE_PARAM, id)
        },
      },
      // THE HORDE SIZE, and only where it means what it says. Sandbox places
      // exactly this many bodies over the whole map; survival reads the same
      // number as a ceiling its early waves never reach, which is why the row
      // is gated on a mode's own declaration rather than on its name.
      //
      // It reloads for the same reason the row above it does, and it is the
      // same reason: a population is decided once, before `createApp` has
      // built anything, and a world cannot be re-seeded under a player who is
      // standing in it.
      //
      // NOT IN GRAPHICS, deliberately, and this is the note that says so.
      // `content/world/quality.view.ts` opens by naming `?horde=N` as the
      // thing a preset may not carry: a preset is render-only, and two clients
      // on different presets running different SIM numbers is a desync that
      // announces itself as a divergent world minutes later rather than as an
      // error. A body count belongs beside the mode that spends it.
      ...(MODE_HORDE[storedMode()]
        ? [
            {
              kind: 'choice' as const,
              id: HORDE_KEY,
              label: 'Horde size',
              options: HORDE_OPTIONS,
              get: () =>
                readSettingIndex(HORDE_KEY, HORDE_SIZES.length, hordeIndexOf(HORDE_DEFAULT)),
              set: (i: number) => {
                writeSetting(HORDE_KEY, String(i))
                reloadWith(HORDE_PARAM, String(hordeOf(i)))
              },
            },
          ]
        : []),
    ],
  },
]

export function buildSettings(specs: readonly SettingSpec[], map: ActionMap): Category[] {
  const restoreSettings = restoreGroup({
    id: 'resetSettings',
    label: 'Restore default settings',
    hint: armHint('resetSettings'),
    run: () => {
      if (!confirmed('resetSettings')) return
      resetAll()
      // The world's own settings live under the FRAMEWORK's keys, out of
      // `resetAll`'s reach. CLEARED rather than written (ADR 0116): a spec's
      // `initial` is the DETECTED default now, and writing it would freeze
      // today's guess as if it were a decision. Applied at once as well, or a
      // reset that only lands on reload gets pressed twice.
      for (const spec of specs) {
        clearSetting(spec.key)
        spec.onSelect(spec.initial, spec.options[spec.initial] ?? '')
      }
    },
  })
  /**
   * Restore, PER DEVICE — one on each Controls page.
   *
   * Separate from the settings reset on purpose, and the store has always said
   * so: a player who wants their graphics back rarely wants to lose the binds
   * they spent ten minutes on. Now split again by device, because a single
   * global restore appearing on both pages would be two rows doing the same
   * thing — exactly the ambiguity the split exists to remove. A player on the
   * Gamepad page means their pad.
   */
  const restoreDevice = (device: DeviceKind, label: string): Group =>
    restoreGroup({
      id: `resetBindings.${device}`,
      label,
      hint: armHint(`resetBindings.${device}`),
      run: () => {
        if (!confirmed(`resetBindings.${device}`)) return
        map.bindings.resetDevice(device)
      },
    })

  /** ONE object, shown on both device pages. Invert is a fact about the
   *  player rather than about the instrument — "a player who inverts their look
   *  means it for whatever is in their hands" — so sharing the control is what
   *  guarantees the two pages cannot drift into being two settings. */
  const invertY: Control = {
    kind: 'toggle',
    id: 'invertY',
    label: 'Invert Y',
    get: settings.invertY,
    set: (v) => setBool(KEY.invertY, v),
  }

  const graphics: Group[] = [...specGroups(specs), restoreSettings]

  // Only rebindable verbs, and only the ones a player should be trusted with:
  // `fixed` covers dev toggles and the menu navigation itself. Unbinding "move
  // focus down" from inside the menu leaves no way to get to the row that
  // would put it back.
  const bindable = map.all.filter((a) => !a.fixed)

  /**
   * The bind rows, GROUPED BY MODE (ADR 0021) — because the same button
   * legitimately appears twice and a flat list makes that read as a bug.
   *
   * RT is Fire on foot and Accelerate in a car; Space is Jump and Handbrake.
   * That is the context stack working, but a single "Actions" list of thirty
   * rows shows the player two rows with the same glyph and no reason, and the
   * first thing they will do is "fix" one of them. A heading per mode says
   * which sentence each row belongs to.
   *
   * Order is deliberate: on foot first because it is where a player spends the
   * game, driving second, and the menu last because it is the one set nobody
   * goes looking for.
   */
  const MODES: Array<{ label: string; context: string }> = [
    { label: 'On foot', context: 'gameplay' },
    { label: 'Driving', context: 'vehicle' },
    { label: 'Menu', context: 'menu' },
  ]
  /**
   * The bind rows for ONE device, grouped by mode.
   *
   * Every bindable action appears, including ones with no binding on this
   * device — `reachIn` is pad-only today and the digit slots keyboard-only.
   * They read "Unbound" and can be bound, which is the point: hiding a row
   * because it has no binding is what makes the missing binding unaddable.
   *
   * An action live in several modes is listed under the FIRST that claims it,
   * so the camera gets one row rather than three. `listed` is what makes that
   * "first wins" rather than "every mode repeats it" — and it is rebuilt per
   * device, or the second page would inherit the first's bookkeeping and come
   * out empty.
   */
  const bindGroups = (device: DeviceKind): Group[] => {
    const listed = new Set<string>()
    const out: Group[] = []
    for (const { label, context } of MODES) {
      const controls: Control[] = []
      for (const a of bindable) {
        if (listed.has(a.id) || !a.contexts.includes(context)) continue
        listed.add(a.id)
        controls.push({ kind: 'rebind', id: `bind.${device}.${a.id}`, label: a.label, action: a.id, device })
      }
      if (controls.length > 0) out.push({ label, controls })
    }
    return out
  }

  const cats: Category[] = [
    // IN A MATCH THE HUB OWNS THE MODE, so the row is not offered — it is not
    // disabled or ignored, it is absent, and the category says why. The hub
    // seeds the world and the client never runs `bootstrap` at all (ADR 0042),
    // so a picker here could only ever have written a preference the running
    // world did not share: the menu would read "Sandbox" while survival played.
    // `currentCode` rather than a second copy of "what counts as a match code"
    // — one definition, the one `site/main.ts` reads too.
    inMatch()
      ? {
          id: 'gameplay',
          label: 'Gameplay',
          empty: 'The host chooses the mode in a match.',
        }
      : {
          id: 'gameplay',
          label: 'Gameplay',
          groups: gameplayGroups(),
        },
    {
      id: 'graphics',
      label: 'Graphics',
      groups: graphics,
    },
    {
      id: 'audio',
      label: 'Audio',
      groups: [
        {
          label: 'Volume',
          controls: [
            {
              kind: 'slider',
              id: 'masterVolume',
              label: 'Master',
              min: 0,
              max: 1,
              step: 0.05,
              get: settings.masterVolume,
              set: (v) => setNum(KEY.masterVolume, v),
              format: pct,
            },
            {
              kind: 'slider',
              id: 'sfxVolume',
              label: 'SFX',
              min: 0,
              max: 1,
              step: 0.05,
              get: settings.sfxVolume,
              set: (v) => setNum(KEY.sfxVolume, v),
              format: pct,
            },
            {
              kind: 'slider',
              id: 'ambienceVolume',
              label: 'Ambience',
              min: 0,
              max: 1,
              step: 0.05,
              get: settings.ambienceVolume,
              set: (v) => setNum(KEY.ambienceVolume, v),
              format: pct,
            },
          ],
        },
      ],
    },
    {
      id: 'controls',
      label: 'Controls',
      // ONE PAGE PER DEVICE (ADR 0022). Everything a player configures about
      // how they play is here now — the Keybinds category is gone, folded in
      // — and the strip is what keeps the two from being read as one pile: a
      // controller player looking for their deadzone no longer scrolls past
      // mouse settings to find it, and a keyboard player no longer reads a pad
      // glyph on every bind row they will never press.
      pages: [
        {
          label: 'Keyboard & Mouse',
          groups: [
            {
              label: 'Look',
              controls: [
                {
                  kind: 'slider',
                  id: 'lookSens',
                  label: 'Mouse sensitivity',
                  min: 0.2,
                  max: 3,
                  step: 0.05,
                  get: settings.lookSens,
                  set: (v) => setNum(KEY.lookSens, v),
                  format: dec,
                },
                invertY,
              ],
            },
            ...bindGroups('kbm'),
            restoreDevice('kbm', 'Restore keyboard & mouse'),
          ],
        },
        {
          label: 'Gamepad',
          groups: [
            {
              label: 'Look',
              controls: [
                {
                  kind: 'slider',
                  id: 'padSens',
                  label: 'Stick sensitivity',
                  min: 0.2,
                  max: 3,
                  step: 0.05,
                  get: settings.padSens,
                  set: (v) => setNum(KEY.padSens, v),
                  format: dec,
                },
                // The SAME control object as the keyboard page's. Invert is a
                // fact about the player rather than about the instrument, so
                // it is one setting shown twice — sharing the object rather
                // than spelling it out per page is what guarantees the two
                // cannot drift into being two settings.
                invertY,
              ],
            },
            {
              label: 'Sticks',
              controls: [
                {
                  kind: 'slider',
                  id: 'padDeadzone',
                  label: 'Stick deadzone',
                  min: 0,
                  max: 0.4,
                  step: 0.01,
                  get: settings.padDeadzone,
                  set: (v) => setNum(KEY.padDeadzone, v),
                  format: dec,
                },
                {
                  kind: 'slider',
                  id: 'padCurve',
                  label: 'Response curve',
                  min: 1,
                  max: 3,
                  step: 0.1,
                  get: settings.padCurve,
                  set: (v) => setNum(KEY.padCurve, v),
                  format: dec,
                },
              ],
              actions: [
                {
                  id: 'calibrate',
                  label: 'Centre sticks',
                  // The offset is shown because "calibrated" is otherwise an
                  // act of faith — the player presses a row, nothing visibly
                  // happens, and they have no way to tell it from a dead
                  // button. A drifting pad reads a number plainly not zero.
                  hint: () => {
                    const d = map.pad.centreOffset
                    return d > 0.005 ? `offset ${d.toFixed(2)}` : 'centred'
                  },
                  // Let go first: this takes wherever the sticks ARE as
                  // centre, so calibrating with a thumb on one makes it worse.
                  run: () => map.pad.calibrate(),
                },
                {
                  id: 'calibrateReset',
                  label: 'Reset centring',
                  run: () => map.pad.clearCalibration(),
                },
              ],
            },
            {
              label: 'Aim assist',
              controls: [
                {
                  kind: 'toggle',
                  id: 'aimAssist',
                  label: 'Aim assist',
                  get: settings.aimAssist,
                  set: (v) => setBool(KEY.aimAssist, v),
                },
                {
                  kind: 'slider',
                  id: 'aimAssistStrength',
                  label: 'Strength',
                  min: 0,
                  max: 1,
                  step: 0.05,
                  get: settings.aimAssistStrength,
                  set: (v) => setNum(KEY.aimAssistStrength, v),
                  format: pct,
                },
              ],
            },
            {
              label: 'Rumble',
              controls: [
                {
                  kind: 'toggle',
                  id: 'rumble',
                  label: 'Rumble',
                  get: settings.rumble,
                  set: (v) => setBool(KEY.rumble, v),
                },
                {
                  kind: 'slider',
                  id: 'rumbleIntensity',
                  label: 'Strength',
                  min: 0,
                  max: 1.5,
                  step: 0.05,
                  get: settings.rumbleIntensity,
                  set: (v) => setNum(KEY.rumbleIntensity, v),
                  format: pct,
                },
              ],
            },
            ...bindGroups('pad'),
            restoreDevice('pad', 'Restore gamepad'),
          ],
        },
      ],
    },
    {
      id: 'hud',
      label: 'HUD',
      groups: [
        {
          label: 'Display',
          controls: [
            {
              kind: 'toggle',
              id: 'crosshair',
              label: 'Crosshair',
              get: settings.crosshair,
              set: (v) => setBool(KEY.crosshair, v),
            },
            {
              kind: 'toggle',
              id: 'damageWash',
              label: 'Damage wash',
              get: settings.damageWash,
              set: (v) => setBool(KEY.damageWash, v),
            },
            {
              kind: 'toggle',
              id: 'showStats',
              label: 'Performance readout',
              get: settings.showStats,
              set: (v) => setBool(KEY.showStats, v),
            },
            {
              kind: 'toggle',
              id: 'aimTapToggle',
              label: 'Tap to toggle aim',
              get: settings.aimTapToggle,
              set: (v) => setBool(KEY.aimTapToggle, v),
            },
            {
              kind: 'slider',
              id: 'hudScale',
              label: 'HUD scale',
              min: 0.75,
              max: 1.5,
              step: 0.05,
              get: settings.hudScale,
              set: (v) => setNum(KEY.hudScale, v),
              format: pct,
            },
            ...(isHandheld()
              ? [
                  {
                    kind: 'slider' as const,
                    id: 'padScale',
                    label: 'Gamepad size',
                    min: 0.75,
                    max: 1.5,
                    step: 0.05,
                    get: settings.padScale,
                    set: (v: number) => setNum(KEY.padScale, v),
                    format: pct,
                  },
                ]
              : []),
          ],
        },
      ],
    },
  ]

  // A phone has no keyboard. Drop the KBM page and the rebind rows — the
  // on-screen pad holds verbs by id, so a bind list is furniture. Feel
  // sliders stay: a bluetooth pad still uses them.
  if (isHandheld()) {
    const i = cats.findIndex((c) => c.id === 'controls')
    const pad = cats[i]?.pages?.find((p) => /gamepad/i.test(p.label))
    const feel = (pad?.groups ?? []).filter((g) => !g.controls.some((c) => c.kind === 'rebind'))
    if (i >= 0) cats[i] = { id: 'controls', label: 'Controls', groups: feel }
  }
  return cats
}
