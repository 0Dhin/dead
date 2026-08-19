/**
 * Where dead's settings live.
 *
 * Deliberately on top of the framework's own `readSetting`/`writeSetting`, so
 * the keys are the SAME keys the backtick dev sidebar reads and writes. That
 * is what makes the two surfaces one setting rather than two: changing the
 * graphics preset in the menu moves the sidebar's highlight, and vice versa.
 *
 * Two surfaces, two audiences — the sidebar is the developer's instrument (fps,
 * draws, gpuMs, net) and the menu is the player's — but exactly one source of
 * truth underneath them.
 */

import { readSetting, writeSetting } from '@schizo/client'

/**
 * A remembered number.
 *
 * Parsed through here because the obvious spelling is WRONG in a way nothing
 * reports: `Number(readSetting(k))` is **0** for an absent setting rather than
 * `NaN`, so a finite check passes and an absent value silently becomes zero.
 * The framework's own settings reader was written twice with that bug.
 */
export function num(key: string, fallback: number): number {
  const raw = readSetting(key)
  if (raw === null || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

export function setNum(key: string, v: number): void {
  writeSetting(key, String(v))
}

function bool(key: string, fallback: boolean): boolean {
  const raw = readSetting(key)
  if (raw === null) return fallback
  return raw === '1' || raw === 'true'
}

export function setBool(key: string, v: boolean): void {
  writeSetting(key, v ? '1' : '0')
}

// --- The keys. Named once, here, because a magic string duplicated across a
//     reader and a writer is the classic way a setting stops persisting.

export const KEY = {
  crosshair: 'ui.crosshair',
  damageWash: 'ui.damageWash',
  hudScale: 'ui.hudScale',
  showStats: 'ui.showStats',
  lookSens: 'input.lookSens',
  padSens: 'input.padSens',
  invertY: 'input.invertY',
  padDeadzone: 'input.padDeadzone',
  padCurve: 'input.padCurve',
  rumble: 'input.rumble',
  rumbleIntensity: 'input.rumbleIntensity',
  aimAssist: 'input.aimAssist',
  aimAssistStrength: 'input.aimAssistStrength',
  aimTapToggle: 'input.aimTapToggle',
  padScale: 'input.padScale',
  masterVolume: 'audio.master',
  sfxVolume: 'audio.sfx',
  ambienceVolume: 'audio.ambience',
} as const

/** Every player-facing default in one place, so "reset to defaults" has
 *  something to reset TO that cannot drift from what a fresh profile gets. */
export const DEFAULTS = {
  crosshair: true,
  damageWash: true,
  /** Multiplies every panel's CSS size. A 3D HUD is sized in CSS pixels
   *  against the frame, so on a 27" display at arm's length the stock size is
   *  right and on a TV across a room it is not — and unlike a DOM overlay
   *  there is no browser zoom to fall back on. */
  hudScale: 1,
  showStats: false,
  lookSens: 1,
  padSens: 1,
  invertY: false,
  padDeadzone: 0.12,
  padCurve: 1.6,
  /** On by default: a pad that never rumbles reads as a pad that is not
   *  working, which is a support question rather than a preference. */
  rumble: true,
  rumbleIntensity: 1,
  /** On by default, and only the PAD ever consults it (aim-assist.ts). Every
   *  console shooter ships it on, because a stick without it is not competing
   *  with a mouse — and a player who is bothered by assist knows the word and
   *  will find the toggle, where a player losing fights to the stick has no
   *  idea there is a setting that would fix it. */
  aimAssist: true,
  /**
   * Just under the maximum, and the maximum is 1 rather than something with
   * headroom the way rumble strength has it: 1 is the CEILING `aim-assist.ts`
   * was tuned against, and strength past it drives the look scale toward zero
   * and eventually through it — a negative look scale is a reticle that moves
   * backwards. Both consumers clamp, so a slider that went higher would have
   * a dead top end, which is its own silent bug.
   *
   * 0.9 rather than 0.8 (the first ship) because the first pass measured as
   * under-helpful in play. Most of that fix is in `CONE_MARGIN` — the cone was
   * a fixed ANGLE, so it was tightest in the close-quarters fight this game is
   * made of — and this is the smaller half. Still a notch under the ceiling:
   * an assist is easier to notice as too strong than as too weak, and too
   * strong is the version people switch off entirely.
   */
  aimAssistStrength: 0.9,
  /** Tap-to-toggle AIM is the default (COD mobile style: tap to ADS + auto-fire so you are already shooting when you aim; lift your finger). Hold is still an option in settings. */
  aimTapToggle: true,
  /** Combat-pad size, independent of HUD scale. Phones have thumbs, not monitors. */
  padScale: 1,
  masterVolume: 0.8,
  sfxVolume: 0.8,
  ambienceVolume: 0.6,
} as const

export const settings = {
  crosshair: () => bool(KEY.crosshair, DEFAULTS.crosshair),
  damageWash: () => bool(KEY.damageWash, DEFAULTS.damageWash),
  hudScale: () => Math.max(0.75, Math.min(1.5, num(KEY.hudScale, DEFAULTS.hudScale))),
  showStats: () => bool(KEY.showStats, DEFAULTS.showStats),
  lookSens: () => Math.max(0.2, Math.min(3, num(KEY.lookSens, DEFAULTS.lookSens))),
  padSens: () => Math.max(0.2, Math.min(3, num(KEY.padSens, DEFAULTS.padSens))),
  invertY: () => bool(KEY.invertY, DEFAULTS.invertY),
  padDeadzone: () => Math.max(0, Math.min(0.4, num(KEY.padDeadzone, DEFAULTS.padDeadzone))),
  padCurve: () => Math.max(1, Math.min(3, num(KEY.padCurve, DEFAULTS.padCurve))),
  rumble: () => bool(KEY.rumble, DEFAULTS.rumble),
  rumbleIntensity: () =>
    Math.max(0, Math.min(1.5, num(KEY.rumbleIntensity, DEFAULTS.rumbleIntensity))),
  aimAssist: () => bool(KEY.aimAssist, DEFAULTS.aimAssist),
  aimAssistStrength: () =>
    Math.max(0, Math.min(1, num(KEY.aimAssistStrength, DEFAULTS.aimAssistStrength))),
  aimTapToggle: () => bool(KEY.aimTapToggle, DEFAULTS.aimTapToggle),
  padScale: () => Math.max(0.75, Math.min(1.5, num(KEY.padScale, DEFAULTS.padScale))),
  masterVolume: () => Math.max(0, Math.min(1, num(KEY.masterVolume, DEFAULTS.masterVolume))),
  sfxVolume: () => Math.max(0, Math.min(1, num(KEY.sfxVolume, DEFAULTS.sfxVolume))),
  ambienceVolume: () => Math.max(0, Math.min(1, num(KEY.ambienceVolume, DEFAULTS.ambienceVolume))),
}

/** Clear every player setting. Bindings are reset separately — a player who
 *  wants their graphics back rarely wants their controls back too. */
export function resetAll(): void {
  setBool(KEY.crosshair, DEFAULTS.crosshair)
  setBool(KEY.damageWash, DEFAULTS.damageWash)
  setNum(KEY.hudScale, DEFAULTS.hudScale)
  setBool(KEY.showStats, DEFAULTS.showStats)
  setNum(KEY.lookSens, DEFAULTS.lookSens)
  setNum(KEY.padSens, DEFAULTS.padSens)
  setBool(KEY.invertY, DEFAULTS.invertY)
  setNum(KEY.padDeadzone, DEFAULTS.padDeadzone)
  setNum(KEY.padCurve, DEFAULTS.padCurve)
  setBool(KEY.rumble, DEFAULTS.rumble)
  setNum(KEY.rumbleIntensity, DEFAULTS.rumbleIntensity)
  setBool(KEY.aimAssist, DEFAULTS.aimAssist)
  setNum(KEY.aimAssistStrength, DEFAULTS.aimAssistStrength)
  setBool(KEY.aimTapToggle, DEFAULTS.aimTapToggle)
  setNum(KEY.padScale, DEFAULTS.padScale)
  setNum(KEY.masterVolume, DEFAULTS.masterVolume)
  setNum(KEY.sfxVolume, DEFAULTS.sfxVolume)
  setNum(KEY.ambienceVolume, DEFAULTS.ambienceVolume)
}
