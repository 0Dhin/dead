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

import type { SettingSpec } from '@schizo/client'
import type { ActionMap } from '@schizo/client'
import { KEY, settings, setBool, setNum } from './store.view'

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
  /** A row that captures the next input and binds it to `action`. */
  | { kind: 'rebind'; id: string; label: string; action: string }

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

export interface Category {
  readonly id: string
  readonly label: string
  readonly groups: readonly Group[]
  /** Shown instead of controls when there are none. Present and marked beats
   *  absent — see the header. */
  readonly empty?: string
}

const pct = (v: number): string => `${Math.round(v * 100)}%`
const dec = (v: number): string => v.toFixed(2)

function choiceFromSpec(spec: SettingSpec): Control {
  let index = spec.initial
  return {
    kind: 'choice',
    id: `gfx.${spec.key}`,
    label: spec.label,
    options: spec.options,
    // Read back through the same reader the sidebar uses, so whichever surface
    // last set it wins and both show the same answer.
    get: () => index,
    set: (i) => {
      index = i
      spec.onSelect(i, spec.options[i] ?? '')
    },
  }
}

export function buildSettings(specs: readonly SettingSpec[], map: ActionMap): Category[] {
  const graphics: Group[] =
    specs.length > 0 ? [{ label: 'Presets', controls: specs.map(choiceFromSpec) }] : []

  // Only rebindable verbs, and only the ones a player should be trusted with:
  // `fixed` covers dev toggles and the menu navigation itself. Unbinding "move
  // focus down" from inside the menu leaves no way to get to the row that
  // would put it back.
  const bindable = map.all.filter((a) => !a.fixed)

  return [
    {
      id: 'gameplay',
      label: 'Gameplay',
      groups: [],
      empty: 'No gameplay options yet.',
    },
    {
      id: 'graphics',
      label: 'Graphics',
      groups: graphics,
      empty: graphics.length === 0 ? 'The world declares no graphics settings.' : undefined,
    },
    {
      id: 'audio',
      label: 'Audio',
      groups: [],
      empty: 'No audio yet — the truck is silent pending real recordings.',
    },
    {
      id: 'controls',
      label: 'Controls',
      groups: [
        {
          label: 'Look',
          controls: [
            {
              kind: 'slider',
              id: 'lookSens',
              label: 'Sensitivity',
              min: 0.2,
              max: 3,
              step: 0.05,
              get: settings.lookSens,
              set: (v) => setNum(KEY.lookSens, v),
              format: dec,
            },
            {
              kind: 'toggle',
              id: 'invertY',
              label: 'Invert Y',
              get: settings.invertY,
              set: (v) => setBool(KEY.invertY, v),
            },
          ],
        },
        {
          label: 'Gamepad',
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
              label: 'Aim assist strength',
              min: 0,
              max: 1,
              step: 0.05,
              get: settings.aimAssistStrength,
              set: (v) => setNum(KEY.aimAssistStrength, v),
              format: pct,
            },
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
              label: 'Rumble strength',
              min: 0,
              max: 1.5,
              step: 0.05,
              get: settings.rumbleIntensity,
              set: (v) => setNum(KEY.rumbleIntensity, v),
              format: pct,
            },
          ],
          actions: [
            {
              id: 'calibrate',
              label: 'Centre sticks',
              // The offset is shown because "calibrated" is otherwise an act of
              // faith — the player presses a row, nothing visibly happens, and
              // they have no way to tell it from a dead button. A drifting pad
              // reads a number here that is plainly not zero.
              hint: () => {
                const d = map.pad.centreOffset
                return d > 0.005 ? `offset ${d.toFixed(2)}` : 'centred'
              },
              // Let go first: this takes wherever the sticks ARE as centre, so
              // calibrating with a thumb on one is how you make it worse.
              run: () => map.pad.calibrate(),
            },
            {
              id: 'calibrateReset',
              label: 'Reset centring',
              run: () => map.pad.clearCalibration(),
            },
          ],
        },
      ],
    },
    {
      id: 'keybinds',
      label: 'Keybinds',
      groups: [
        {
          label: 'Actions',
          controls: bindable.map(
            (a): Control => ({ kind: 'rebind', id: `bind.${a.id}`, label: a.label, action: a.id }),
          ),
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
          ],
        },
      ],
    },
  ]
}
