/**
 * dead's HUD — COLD LIGHT, drawn in the scene (ADR 0017).
 *
 * Implements the kit's `Hud` slot, and mounts NO DOM at all. Every mark is a
 * canvas painted into a texture on an angled quad in the UI surface's own
 * scene, composited onto the end of the world's post chain — so the grade, the
 * fog, the depth of field and the vignette can never reach it, and it is not
 * softened by the graphics preset's render scale (that scales the SCENE pass;
 * FSR1 upscales before the grade, and this composites after).
 *
 * The one thing here that is not a panel is the damage wash, and the reason is
 * in `damage.ts`: an edge gradient covers the whole frame, and rasterising a
 * megapixel of it per frame of a decay is not a thing to do when a uniform
 * says it for free.
 */

import type { Hud, HudControls, HudState, SettingSpec } from '@schizo/client'
import type { Panel, UiSurface } from '@schizo/ui'
import { uiSurface } from '../surface.view'
import { HUD_MARGIN, HUD_SIZE, PITCH_BOTTOM, YAW_LEFT, YAW_RIGHT } from '../layout/hud.view'
import { settings } from '../settings/store.view'
import { buildSettings } from '../settings/schema.view'
import { crossRev, paintCrosshair } from './crosshair.view'
import { paintVitals, vitalsRev } from './vitals.view'
import { ammoRev, paintAmmo, paintSpeed } from './ammo.view'
import { paintNotice } from './notice.view'
import { paintStats, statsRev } from './stats.view'
import { DamageWash, paintHitTick } from './damage.view'
import { MenuShell } from '../menu/shell.view'
import { emptyTab, homeTab, settingsTab, type TabModel } from '../menu/tabs.view'
import type { MenuCameraRig } from '../menu/character.view'

export class ColdLightHud implements Hud {
  private surface: UiSurface | null = null
  private controlsRef: HudControls | null = null
  private damage: DamageWash | null = null
  private menu: MenuShell | null = null
  private specs: readonly SettingSpec[] = []

  private crosshair: Panel | null = null
  private vitals: Panel | null = null
  private corner: Panel | null = null
  private notice: Panel | null = null
  private stats: Panel | null = null

  /** Facts the HOME tab reads. Refreshed each frame from `HudState`. */
  private facts = { hp: 0, max: 100, ammo: null as { mag: number; size: number } | null, peers: null as number | null, fps: 60 }
  private lastScale = 0

  /** Set by the site so the menu can drive the portrait framing. Optional —
   *  a world that keeps the stock camera just gets no character view. */
  cameraRig: MenuCameraRig | null = null

  mount(): void {
    // Nothing. There is no DOM in this HUD, and that is the point — the panels
    // live in the UI surface, which the post chain composites.
  }

  controls(c: HudControls): void {
    this.controlsRef = c
    const s = uiSurface()
    this.surface = s
    this.damage = new DamageWash(s)

    const tabs: TabModel[] = [
      homeTab(() => this.facts),
      emptyTab('loadout', 'Loadout', 'No gear slots are declared yet. The back and head slots exist and nothing fills them.'),
      emptyTab('map', 'Map', 'No map yet.'),
      emptyTab('progression', 'Progression', 'No progression yet.'),
      settingsTab(() => buildSettings(this.specs, c.input.actions)),
    ]
    this.menu = new MenuShell(s, tabs)
    this.menu.setMap(c.input.actions)

    this.build()
    this.resize()
    window.addEventListener('resize', () => this.resize())

    // Claim clicks that land on a panel, so they do not also grab pointer lock
    // (ADR 0018). Without this, clicking a settings toggle recaptures the
    // pointer and shuts the menu behind itself.
    c.input.onPointer = (x, y) => {
      const rect = c.view.renderer.domElement.getBoundingClientRect()
      if (this.menu?.open) return this.menu.pointer(x, y, rect)
      // In play, a click on a HUD panel is still a click on the world — the
      // reticle is under the crosshair panel, and consuming it would make the
      // gun stop firing.
      return false
    }
  }

  private build(): void {
    const s = this.surface
    if (!s) return
    const k = settings.hudScale()
    this.lastScale = k
    // Flat, centred, no yaw: the reticle is the one mark whose position must
    // be exact, and an angled quad moves where its centre projects.
    this.crosshair = s.panel({
      cssW: HUD_SIZE.crosshair.w,
      cssH: HUD_SIZE.crosshair.h,
      anchor: 'center',
    })
    this.vitals = s.panel({
      cssW: HUD_SIZE.vitals.w,
      cssH: HUD_SIZE.vitals.h,
      scale: k,
      anchor: 'bottom-left',
      offset: [HUD_MARGIN, -HUD_MARGIN],
      yaw: YAW_LEFT,
      pitch: PITCH_BOTTOM,
    })
    this.corner = s.panel({
      cssW: HUD_SIZE.ammo.w,
      cssH: HUD_SIZE.ammo.h,
      scale: k,
      anchor: 'bottom-right',
      offset: [-HUD_MARGIN, -HUD_MARGIN],
      yaw: YAW_RIGHT,
      pitch: PITCH_BOTTOM,
    })
    this.notice = s.panel({
      cssW: HUD_SIZE.notice.w,
      cssH: HUD_SIZE.notice.h,
      anchor: 'bottom',
      offset: [0, -HUD_MARGIN - 70],
    })
    this.stats = s.panel({
      cssW: HUD_SIZE.stats.w,
      cssH: HUD_SIZE.stats.h,
      anchor: 'top-left',
      offset: [HUD_MARGIN, HUD_MARGIN],
      yaw: YAW_LEFT,
    })
    this.notice.visible = false
    this.stats.visible = false
  }

  private resize(): void {
    const c = this.controlsRef
    if (!this.surface || !c) return
    const r = c.view.renderer
    this.surface.resize(
      window.innerWidth,
      window.innerHeight,
      r.getPixelRatio(),
      // Panels are read at an angle at their outer thirds, where anisotropy is
      // the difference between crisp micro-caps and mush. Ask the adapter for
      // what it actually supports rather than guessing.
      (r as unknown as { getMaxAnisotropy?: () => number }).getMaxAnisotropy?.() ?? 8,
    )
  }

  settings(specs: SettingSpec[]): void {
    // Kept, not rendered here: the same specs feed the menu's Graphics
    // category, so a preset picked in the menu and one picked in the dev
    // sidebar are the same pick (ADR 0016).
    this.specs = specs
  }

  frame(state: HudState): void {
    const s = this.surface
    const c = this.controlsRef
    if (!s || !c) return

    const input = c.input
    const map = input.actions
    const device = input.device.kind

    // --- the menu owns input while it is open, and the sim gets a NEUTRAL
    //     frame rather than silence (see shell.ts).
    const menuOpen = this.menu?.update(state.dt, map) ?? false
    if (menuOpen !== map.contexts.has('menu')) {
      if (menuOpen) map.contexts.push('menu')
      else map.contexts.pop('menu')
    }
    input.suspended = menuOpen
    if (this.cameraRig) this.cameraRig.target = menuOpen && this.menu?.activeTab.id === 'home' ? 1 : 0

    // --- the surface's own motion: the scan drift and the look lag.
    s.tick(state.dt, input.yaw, input.pitch)

    // --- damage
    const dmg = this.damage
    if (dmg) {
      if (state.health) dmg.setHealth(state.health.hp, state.health.max)
      else dmg.clear()
      if (state.hitPulse !== null) dmg.hit(state.hitPulse)
      // Suppressed while the menu is up. The menu already dims the world and
      // states your condition in words; a red rim on top of that is two
      // warnings about the same thing, and the noisier one wins.
      dmg.update(state.dt, settings.damageWash() && !menuOpen)
    }

    // --- facts for HOME
    this.facts = {
      hp: state.health?.hp ?? 0,
      max: state.health?.max ?? 100,
      ammo: state.ammo ? { mag: state.ammo.mag, size: state.ammo.size } : null,
      peers: state.stats?.online?.peers ?? null,
      fps: state.stats?.fps ?? this.facts.fps,
    }

    // A HUD-scale change rebuilds the panels. Rare, and cheaper than carrying
    // a scale factor through every layout function forever.
    if (settings.hudScale() !== this.lastScale) {
      s.dispose()
      this.build()
      this.resize()
    }

    // --- the readouts. Everything below hides while the menu is up: two
    //     surfaces competing for the same corners is the fastest way to make a
    //     clean design look cluttered.
    const showHud = !menuOpen
    const tick = dmg?.tick ?? null
    if (this.crosshair) {
      this.crosshair.visible = showHud && settings.crosshair()
      const cross = {
        state: state.cursor,
        promptKey: state.cursor === 'interact' ? map.glyph('interact', device) : '',
      }
      this.crosshair.paint(crossRev(cross) * 31 + (tick ? Math.round(tick.alpha * 20) * 9 + tick.octant : 0), (ctx, w, h) => {
        paintCrosshair(ctx, w, h, cross)
        if (tick) paintHitTick(ctx, w, h, tick)
      })
    }
    if (this.vitals) {
      const show = showHud && state.health !== null && state.health.hp < state.health.max
      this.vitals.visible = show
      if (show && state.health) {
        const d = { hp: state.health.hp, max: state.health.max }
        this.vitals.paint(vitalsRev(d), (ctx, w, h) => paintVitals(ctx, w, h, d))
      }
    }
    if (this.corner) {
      // One corner, two readouts: you cannot drive and wield, so they never
      // contend and the player learns exactly one place to look.
      const driving = state.speedKmh !== null
      const show = showHud && (driving || state.ammo !== null)
      this.corner.visible = show
      if (show) {
        if (driving) {
          const kmh = state.speedKmh ?? 0
          this.corner.paint(kmh + 1_000_000, (ctx, w, h) => paintSpeed(ctx, w, h, kmh))
        } else if (state.ammo) {
          const a = state.ammo
          this.corner.paint(ammoRev(a), (ctx, w, h) => paintAmmo(ctx, w, h, a))
        }
      }
    }
    if (this.notice) {
      const text = state.wheelHint ?? ''
      this.notice.visible = showHud && text !== ''
      if (this.notice.visible) {
        let rev = 0
        for (let i = 0; i < text.length; i++) rev = (rev * 31 + text.charCodeAt(i)) | 0
        this.notice.paint(rev, (ctx, w, h) => paintNotice(ctx, w, h, text))
      }
    }
    if (this.stats) {
      const show = showHud && settings.showStats() && state.stats !== null
      this.stats.visible = show
      if (show && state.stats) {
        const st = state.stats
        this.stats.paint(statsRev(st), (ctx, w, h) => paintStats(ctx, w, h, st))
      }
    }

    this.menu?.frame(device)
  }
}
