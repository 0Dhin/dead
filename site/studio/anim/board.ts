import { REST_REACH, setRestReach, type MeleeSlot, type Strike } from '../../../content/weapons/melee'
import {
  STRIKE_HEAVY,
  STRIKE_HEAVY_ORIGIN,
  STRIKE_QUICK,
  STRIKE_QUICK_ORIGIN,
  restoreStrikeTune,
} from '../../../content/weapons/axe/entity'
import { AXE_TUNE, restoreAxeTune, type OverlayKey } from '../../../content/weapons/axe/tune'
import { el, fill } from '../shared/dom'
import { sweep } from '../shared/chrome'

/**
 * THE CONSTANT BOARD — the Keys-tab treatment for the axe.
 *
 * Sweep a named knob, see the pose, copy the new value. The 3D handles still
 * exist; this is the half that lets you author the MOTION rather than a still.
 * Mutates `AXE_TUNE` / `STRIKE_*` / `REST_REACH` in place, the same live-table
 * idiom `keys.ts` uses. [ADR 0075]
 */

const DECIMALS = 3
const round = (v: number): number => Math.round(v * 10 ** DECIMALS) / 10 ** DECIMALS

interface Field {
  id: string
  label: string
  lo: number
  hi: number
  get: () => number
  set: (v: number) => void
  file: string
}

/** The quick cut's envelope: the clip, turned with the chest. The authored
 *  strikes carry their own keys and never read it (ADR 0089). */
const SWING_SHARED: Field[] = [
  { id: 'yaw', label: 'SWING_YAW', lo: 0, hi: 1, get: () => AXE_TUNE.swingYaw, set: (v) => { AXE_TUNE.swingYaw = v }, file: 'content/weapons/axe/tune.ts' },
]

const strikeFields = (s: () => Strike, name: string): Field[] => [
  ...SWING_SHARED,
  { id: `${name}.windX`, label: 'windPull.x', lo: -0.4, hi: 0.4, get: () => s().windPull[0], set: (v) => { s().windPull[0] = v }, file: 'content/weapons/axe/entity.ts' },
  { id: `${name}.windY`, label: 'windPull.y', lo: -0.4, hi: 0.4, get: () => s().windPull[1], set: (v) => { s().windPull[1] = v }, file: 'content/weapons/axe/entity.ts' },
  { id: `${name}.windZ`, label: 'windPull.z', lo: -0.4, hi: 0.4, get: () => s().windPull[2], set: (v) => { s().windPull[2] = v }, file: 'content/weapons/axe/entity.ts' },
  { id: `${name}.windT`, label: 'windTicks', lo: 1, hi: 20, get: () => s().windTicks ?? s().hitFrom, set: (v) => { s().windTicks = Math.round(v) }, file: 'content/weapons/axe/entity.ts' },
  { id: `${name}.lead`, label: 'leadPitch', lo: -1.5, hi: 1.5, get: () => s().leadPitch ?? 0, set: (v) => { s().leadPitch = v }, file: 'content/weapons/axe/entity.ts' },
  { id: `${name}.in`, label: 'blendIn', lo: 0, hi: 16, get: () => s().blendIn, set: (v) => { s().blendIn = Math.round(v) }, file: 'content/weapons/axe/entity.ts' },
  { id: `${name}.out`, label: 'blendOut', lo: 0, hi: 16, get: () => s().blendOut, set: (v) => { s().blendOut = Math.round(v) }, file: 'content/weapons/axe/entity.ts' },
]

const FIELDS: Record<MeleeSlot, Field[]> = {
  carry: [
    { id: 'carrySwing', label: 'CARRY_SWING', lo: -0.5, hi: 1.2, get: () => AXE_TUNE.carrySwing, set: (v) => { AXE_TUNE.carrySwing = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'carryRoll', label: 'CARRY_ROLL_TRIM', lo: -Math.PI, hi: Math.PI, get: () => AXE_TUNE.carryRollTrim, set: (v) => { AXE_TUNE.carryRollTrim = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'restReach', label: 'REST_REACH', lo: 0.3, hi: 0.58, get: () => REST_REACH, set: setRestReach, file: 'content/weapons/melee.ts' },
    { id: 'gripY', label: 'GRIP along haft', lo: -0.4, hi: -0.1, get: () => AXE_TUNE.grip[1], set: (v) => { AXE_TUNE.grip[1] = v }, file: 'content/weapons/axe/tune.ts' },
  ],
  guard: [
    { id: 'gPalmX', label: 'GUARD_PALM.x', lo: -0.1, hi: 0.5, get: () => AXE_TUNE.guardPalm[0], set: (v) => { AXE_TUNE.guardPalm[0] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'gPalmY', label: 'GUARD_PALM.y', lo: 0, hi: 0.6, get: () => AXE_TUNE.guardPalm[1], set: (v) => { AXE_TUNE.guardPalm[1] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'gPalmZ', label: 'GUARD_PALM.z', lo: -0.6, hi: 0.1, get: () => AXE_TUNE.guardPalm[2], set: (v) => { AXE_TUNE.guardPalm[2] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'gPitch', label: 'GUARD_PITCH', lo: -0.8, hi: 0.8, get: () => AXE_TUNE.guardPitch, set: (v) => { AXE_TUNE.guardPitch = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'gCross', label: 'GUARD_CROSS', lo: 0, hi: 1.6, get: () => AXE_TUNE.guardCross, set: (v) => { AXE_TUNE.guardCross = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'gRoll', label: 'GUARD_ROLL', lo: -Math.PI, hi: Math.PI, get: () => AXE_TUNE.guardRoll, set: (v) => { AXE_TUNE.guardRoll = v }, file: 'content/weapons/axe/tune.ts' },
  ],
  charge: [
    // THE COCKED STILL (ADR 0089): where the palm waits, and which way the
    // haft and the edge point from it. The overhead's opening key is this
    // same still, so the palm rows write both — a moved stance is a moved
    // opening, never a jump between the two.
    { id: 'cockX', label: 'cocked · palm x', lo: 0, hi: 0.6, get: () => AXE_TUNE.cocked.palm[0], set: (v) => { AXE_TUNE.cocked.palm[0] = v; AXE_TUNE.overhead[0]!.palm[0] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'cockY', label: 'cocked · palm y', lo: 0.3, hi: 1, get: () => AXE_TUNE.cocked.palm[1], set: (v) => { AXE_TUNE.cocked.palm[1] = v; AXE_TUNE.overhead[0]!.palm[1] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'cockZ', label: 'cocked · palm z', lo: -0.3, hi: 0.4, get: () => AXE_TUNE.cocked.palm[2], set: (v) => { AXE_TUNE.cocked.palm[2] = v; AXE_TUNE.overhead[0]!.palm[2] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'haftX', label: 'cocked · haft x', lo: -1, hi: 1, get: () => AXE_TUNE.cocked.haft[0], set: (v) => { AXE_TUNE.cocked.haft[0] = v; AXE_TUNE.overhead[0]!.haft[0] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'haftY', label: 'cocked · haft y', lo: -1, hi: 1, get: () => AXE_TUNE.cocked.haft[1], set: (v) => { AXE_TUNE.cocked.haft[1] = v; AXE_TUNE.overhead[0]!.haft[1] = v }, file: 'content/weapons/axe/tune.ts' },
    { id: 'haftZ', label: 'cocked · haft z', lo: -1, hi: 1, get: () => AXE_TUNE.cocked.haft[2], set: (v) => { AXE_TUNE.cocked.haft[2] = v; AXE_TUNE.overhead[0]!.haft[2] = v }, file: 'content/weapons/axe/tune.ts' },
  ],
  strike: strikeFields(() => STRIKE_QUICK, 'quick'),
}

/** An authored strike's only knobs: its blend and its hit-stop. The arc
 *  itself is keys in `tune.ts`, edited there — a slider per coordinate of
 *  six keys is a spreadsheet, not a board. */
const HEAVY_FIELDS: Field[] = [
  { id: 'heavy.in', label: 'blendIn', lo: 0, hi: 16, get: () => STRIKE_HEAVY.blendIn, set: (v) => { STRIKE_HEAVY.blendIn = Math.round(v) }, file: 'content/weapons/axe/entity.ts' },
  { id: 'heavy.out', label: 'blendOut', lo: 0, hi: 16, get: () => STRIKE_HEAVY.blendOut, set: (v) => { STRIKE_HEAVY.blendOut = Math.round(v) }, file: 'content/weapons/axe/entity.ts' },
  { id: 'heavy.stop', label: 'stop', lo: 0, hi: 20, get: () => STRIKE_HEAVY.stop ?? 0, set: (v) => { STRIKE_HEAVY.stop = Math.round(v) }, file: 'content/weapons/axe/entity.ts' },
]

const originOf = (f: Field): number => {
  // Capture at module load, which is the shipped bag.
  return f.get()
}

const ORIGIN = new Map<string, number>()
for (const list of [...Object.values(FIELDS), HEAVY_FIELDS]) {
  for (const f of list) ORIGIN.set(f.id, originOf(f))
}

export interface Board {
  node: HTMLElement
  /** `authored`: the strike on screen walks its own keys (the overhead,
   *  the bash), so the clip's knobs are not its knobs. */
  refresh: (slot: MeleeSlot, authored?: boolean) => void
  /** Pasteable lines for every knob that moved off origin. */
  emit: () => string[]
  reset: () => void
}

export function mountBoard(onEdit: () => void): Board {
  const rows = el('div', { class: 'keys' })
  let slot: MeleeSlot = 'carry'
  let authored = false
  const inputs = new Map<string, HTMLInputElement>()
  const fieldsOf = (): Field[] => (slot === 'strike' && authored ? HEAVY_FIELDS : FIELDS[slot])

  const paint = (): void => {
    inputs.clear()
    const fields = fieldsOf()
    fill(
      rows,
      el('div', {
        class: 'hint',
        text:
          slot === 'strike' && authored
            ? 'authored arc — blend and stop only. The keys live in tune.ts; wind/lead/yaw belong to the quick cut.'
            : 'drag a name to sweep · type a number · copy the new value',
      }),
      el(
        'div',
        { class: 'panel-row' },
        ...fields.map((f) => {
          const input = el('input', {
            attrs: { type: 'number', step: '0.01', min: String(f.lo), max: String(f.hi), value: String(round(f.get())) },
          })
          inputs.set(f.id, input)
          const set = (v: number): void => {
            const clamped = round(Math.max(f.lo, Math.min(f.hi, v)))
            input.value = String(clamped)
            f.set(clamped)
            onEdit()
          }
          input.addEventListener('input', () => {
            const v = Number(input.value)
            if (!Number.isFinite(v)) return
            set(v)
          })
          const caption = el('span', { class: 'label sweep', text: f.label })
          sweep(caption, () => f.get(), set, f.lo, f.hi)
          return el('label', { title: `${f.label} — drag the name to sweep` }, caption, input)
        }),
      ),
    )
  }

  const refresh = (next: MeleeSlot, nextAuthored = false): void => {
    if (next !== slot || nextAuthored !== authored) {
      slot = next
      authored = nextAuthored
      paint()
      return
    }
    for (const f of fieldsOf()) {
      const input = inputs.get(f.id)
      if (input && document.activeElement !== input) input.value = String(round(f.get()))
    }
  }

  const overlayLines = (keys: OverlayKey[], name: string): string[] => {
    if (keys.length === 0) return []
    const body = keys
      .map((k) => `    { t: ${k.t}, dp: [${k.dp.map((n) => n.toFixed(3)).join(', ')}], dr: [${k.dr.map((n) => n.toFixed(3)).join(', ')}] },`)
      .join('\n')
    return [`  AXE_TUNE.${name} = [`, body, '  ]']
  }

  const emit = (): string[] => {
    const L: string[] = []
    const seen = new Set<string>()
    for (const list of [...Object.values(FIELDS), HEAVY_FIELDS]) {
      for (const f of list) {
        if (seen.has(f.id)) continue
        seen.add(f.id)
        const now = round(f.get())
        const was = ORIGIN.get(f.id)
        if (was === undefined || Math.abs(now - was) < 1e-4) continue
        L.push(`  ${f.label.padEnd(18)} ${was.toFixed(3)} -> ${now.toFixed(3)}   ${f.file}`)
      }
    }
    L.push(...overlayLines(AXE_TUNE.overlayQuick, 'overlayQuick'))
    return L
  }

  const reset = (): void => {
    restoreAxeTune()
    restoreStrikeTune(STRIKE_QUICK, STRIKE_QUICK_ORIGIN)
    restoreStrikeTune(STRIKE_HEAVY, STRIKE_HEAVY_ORIGIN)
    paint()
  }

  paint()
  return { node: rows, refresh, emit, reset }
}
