import type { Hud, HudState, SettingSpec } from '../api'
import { DomHud } from './hud'

/**
 * The stock DOM HUD behind the composition API's `Hud` slot: crosshair,
 * wheel-claim pill, speedometer, and a backtick sidebar with stats + help.
 * A world replaces it wholesale by default-exporting its own `Hud` from
 * world/hud.ts.
 */
export class DefaultHud implements Hud {
  private inner: DomHud | null = null
  private lastHelp = ''

  mount(_parent: HTMLElement): void {
    // Fixed-position overlay — the DomHud attaches to document.body.
    this.inner = new DomHud()
  }

  frame(state: HudState): void {
    const h = this.inner
    if (!h) return
    h.setCursor(state.cursor)
    h.setWheelHint(state.wheelHint)
    h.setSpeed(state.speedKmh)
    h.setHealth(state.health)
    h.setAmmo(state.ammo)
    h.setWave(state.extra.primary)
    h.setPoints(state.extra.secondary)
    if (state.hitPulse !== null) h.damagePulse(state.hitPulse)
    if (state.help !== this.lastHelp) {
      this.lastHelp = state.help
      h.setHelp(state.help)
    }
    if (state.stats) h.update(state.stats)
  }

  settings(specs: SettingSpec[]): void {
    this.inner?.setSettings(specs)
  }
}
