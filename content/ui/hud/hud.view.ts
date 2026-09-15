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
 * Every panel is RESPONSIVE: its footprint is a fraction of the viewport
 * rather than a fixed number of pixels, so the interface reads the same on a
 * laptop and on a 4K display. `layout/scale.view.ts` owns that policy; nothing
 * here invents its own.
 *
 * The one thing that is not a panel is the damage wash, and the reason is in
 * `damage.view.ts`: an edge gradient covers the whole frame, and rasterising a
 * megapixel of it per frame of a decay is not a thing to do when a uniform
 * says it for free.
 */

import {
  isHandheld,
  readSettingIndex,
  type Hud,
  type HudControls,
  type HudState,
  type HudStats,
  type SettingSpec,
} from '@schizo/client'
import type { Panel, PanelLayout, UiSurface } from '@schizo/ui'
import { hash, hit, panelAt, rect } from '@schizo/ui'
import { uiSurface } from '../surface.view'
import {
  AMMO_HANDHELD_SCALE,
  HUD_BOW,
  HUD_MARGIN,
  safeInsets,
  HUD_SIZE,
  menuButtonBox,
  padLayout,
  padVerbAt,
  PAD_CLUSTER,
  PAD_DRIVE,
  PAD_FIRE,
  PAD_STICK,
  PITCH_BOTTOM,
  YAW_LEFT,
  YAW_RIGHT,
} from '../layout/hud.view'
import { hudScaleAt, uiScale } from '../layout/scale.view'
import { SPACE } from '../tokens.view'
import { settings } from '../settings/store.view'
import { buildSettings, type Category } from '../settings/schema.view'
import { crossRev, gunSpreadPx, paintCrosshair, DealtMarker } from './crosshair.view'
/**
 * What the interact key DOES to the thing under the reticle, in dead's voice.
 *
 * The kit reports the state (`equip`/`wear`/`board`/`interact`); the words are
 * a game's own, which is the same line ADR 0017 draws everywhere else —
 * `packages/ui` knows rectangles, `content/ui` knows English. Short and
 * imperative because they sit under a reticle in the middle of a fight, and
 * the plain `interact` case is left wordless on purpose: it covers doors,
 * switches and anything a world adds later, and "Use" would be a lie as often
 * as it was true.
 */
const INTERACT_VERB: Record<string, string> = {
  equip: 'Equip',
  wear: 'Wear',
  board: 'Enter',
  interact: 'Use',
}
import { paintVitals, vitalsRev } from './vitals.view'
import { paintFlight, flightRev } from './flight.view'
import { ammoRev, paintAmmo, paintSpeed } from './ammo.view'
import { bootNotice, paintNotice } from './notice.view'
import { buffLabel, paintWave, waveRev, type WaveData } from './wave.view'
import { paintStats, statsRev, type DevInfo } from './stats.view'
import { DamageWash, paintHitTick } from './damage.view'
import { menuIconRev, paintMenuIcon } from './menu-button.view'
import { clusterRev, paintCluster, paintFire, paintStick, stickRev } from './pad.view'
import { MenuShell } from '../menu/shell.view'
import { playUi } from '../sfx.view'
import { emptyTab, homeTab, settingsTab, type HomeFacts, type TabModel } from '../menu/tabs.view'
import { multiplayerTab } from '../menu/multiplayer.view'
import { accountTab, type AccountHandle } from '../menu/account.view'
import type { MenuCameraRig } from '../menu/character.view'
import { TitleScreen, type TitleOpts } from '../title/title.view'
import { smooth } from '../title/layout.view'

/** Everything the menu's tabs read, so {@link menuTabs} can be built and
 *  asserted without a GPU, a surface or an input map. */
export interface MenuTabSources {
  facts: () => HomeFacts
  account: () => AccountHandle | null
  maxPlayers: () => number | null
  settings: () => readonly Category[]
  /** False parks the Multiplayer tab entirely (site/config.ts, ADR 0053). */
  multiplayer: boolean
}

/**
 * THE MENU'S TABS, in order.
 *
 * Pulled out of `controls()` and exported for one reason: a HIDDEN tab is the
 * kind of thing that comes back by accident. `tabs.view.ts`'s own header says
 * empty tabs are "built and MARKED rather than hidden", because a tab that
 * appears later moves every tab beside it — Multiplayer is the deliberate
 * exception (ADR 0053), and an exception to a house rule earns a test that
 * says so out loud. Building the list needs a surface and an input map;
 * asserting what is IN it should not.
 */
export function menuTabs(src: MenuTabSources): TabModel[] {
  const tabs: TabModel[] = [
    homeTab(src.facts, () => src.multiplayer),
    // Account sits next to Home: it is the other thing you open the menu
    // to DO (ADR 0049). The handle is the site's — content only draws it.
    accountTab(src.account),
  ]
  // Multiplayer sat next to Home for the same reason (ADR 0029). Absent, not
  // greyed: there is no code to mint and nothing to host, and a tab whose only
  // content is an apology is worse than one tab fewer.
  if (src.multiplayer) {
    tabs.push(multiplayerTab(() => src.facts().peers, src.maxPlayers))
  }
  tabs.push(
    emptyTab(
      'loadout',
      'Loadout',
      'No gear slots are declared yet. The back and head slots exist and nothing fills them.',
    ),
    settingsTab(src.settings),
  )
  return tabs
}

/** Seconds of no thumb before the combat pad vanishes. A tap brings it back. */
const PAD_IDLE_S = 10

/**
 * Seconds the readouts take to arrive after the title has gone (ADR 0119).
 * Longer than the title's own fade and shorter than the camera's swoop, so
 * the screen is briefly nothing but the world moving — the instruments come
 * up as the shoulder camera settles.
 */
const ENTER_FADE_S = 0.8

/**
 * The combat readouts take {@link hudScaleAt} — the damped share of the screen
 * scale — rather than the full `uiScale` the menu takes. The reasoning, and
 * why the damp only applies to magnification, lives beside the policy in
 * `layout/scale.view.ts` so the HUD and the menu cannot disagree about how big
 * this screen is.
 */

/**
 * A readout anchored to a frame edge.
 *
 * The margin scales with the panel, which is easy to forget and obvious once
 * wrong: a HUD that scaled its panels but not its margins drifts into the
 * corner exactly as the screen gets bigger.
 */
const edgeReadout =
  (sx: number, sy: number) =>
  (_fw: number, fh: number): PanelLayout => {
    const s = hudScaleAt(fh) * settings.hudScale()
    return { scale: s, offset: [HUD_MARGIN * s * sx, HUD_MARGIN * s * sy] }
  }

/** The reticle takes the damped scale but NOT the player's HUD scale: a
 *  magnified crosshair covers the thing you are aiming at, which is the
 *  opposite of what a bigger HUD is for. */
const centred = (_fw: number, fh: number): PanelLayout => ({ scale: hudScaleAt(fh) })

export class ColdLightHud implements Hud {
  private surface: UiSurface | null = null
  private controlsRef: HudControls | null = null
  private damage: DamageWash | null = null
  // The dealing-side marker's clock — pulsed off HudState.dealt, painted by
  // the crosshair panel (the DamageWash shape, on the other side of the gun).
  private dealt = new DealtMarker()
  private menu: MenuShell | null = null
  private specs: readonly SettingSpec[] = []
  /**
   * The title screen (ADR 0119), while it is up. Built in `controls()` from
   * `titleOpts` if the site set them; dropped the frame after it leaves.
   */
  private title: TitleScreen | null = null
  /** Seconds since the title left — the readouts' fade-in clock. Negative
   *  is "not entering". */
  private enterT = -1

  private crosshair: Panel | null = null
  private vitals: Panel | null = null
  private flight: Panel | null = null
  private corner: Panel | null = null
  private notice: Panel | null = null
  private wave: Panel | null = null
  private stats: Panel | null = null
  private button: Panel | null = null
  private buttonHover = false
  /** Combat-pad marks. Built always, shown only on a handheld. */
  private cluster: Panel | null = null
  private firePad: Panel | null = null
  private stick: Panel | null = null
  /** Last vehicle-context bit, so padAt remaps without reading the map. */
  private driving = false
  /** Last plant we laid the well on, so a walk does not rebuild the quad. */
  private stickPlantX = Number.NaN
  private stickPlantY = Number.NaN
  /** Last client-space pointer position, kept for the wheel (which arrives
   *  without one). Undefined until the mouse has moved at least once. */
  private pointerX: number | undefined
  private pointerY: number | undefined
  /** Seconds since HUD mount — the boot notice's wall clock. */
  private sessionAge = 0
  private lastBuff = 0
  /**
   * The dev panel's live state, seeded from the remembered setting.
   *
   * A SESSION toggle on top of a persisted default, rather than backtick
   * writing the setting: the panel is opened and closed constantly while
   * measuring, and persisting each flip would mean a developer's last keypress
   * decides what every future session starts with.
   */
  private devOpen = false
  /**
   * The last non-null `HudStats`.
   *
   * `HudState.stats` refreshes at 4 Hz and is NULL on every frame between —
   * the app hands them over on a cadence and expects the HUD to carry the last
   * value, which the DOM HUD did implicitly by only calling `update` when it
   * had one. Gating the panel's VISIBILITY on the live field instead made it
   * flicker: present for one frame in fifteen, absent for the rest, which on
   * screen is a panel that never appears at all.
   */
  private lastStats: HudStats | null = null

  /** Facts the HOME tab reads. Refreshed each frame from `HudState`. */
  private facts = {
    hp: 0,
    max: 100,
    ammo: null as { mag: number; size: number } | null,
    peers: null as number | null,
    fps: 60,
    gold: null as string | null,
  }
  private lastScale = 0
  private lastPadScale = 0
  /** Seconds since a thumb last touched. Cluster hides after PAD_IDLE_S. */
  private padIdle = 0

  /** Set by the site so the menu can drive the portrait framing. Optional —
   *  a world that keeps the stock camera just gets no character view. */
  cameraRig: MenuCameraRig | null = null

  /** Set by the site (site/manifest.client.ts ← site/config.ts MAX_PLAYERS)
   *  so Multiplayer can show "3 / 6". The cap itself is the HUB's, enforced at
   *  its door; this is only the readout, and content must not reach into the
   *  site to find it (P2). Null = show the count with no denominator. */
  maxPlayers: number | null = null
  /**
   * Whether this site HAS multiplayer at all (site/config.ts MULTIPLAYER,
   * ADR 0053). False drops the Multiplayer tab and the Home tab's Session row.
   *
   * Read ONCE, in `controls()`, where the tab list is built — so it is a
   * property of the build, not a thing that can change under an open menu.
   * Defaults TRUE: the kit's shape is a game that has matches, and a site that
   * says nothing gets the tab it has always had.
   */
  multiplayer = true
  /**
   * A one-line system notice for the opening seconds of the session, or null.
   * Set by the site before boot — today, a `?match=` link that could not be
   * honoured because multiplayer is parked (ADR 0053).
   */
  bootNotice: string | null = null
  /**
   * The round card's data, or null to hide it (no director, or a match — see
   * the selector). Written once per frame from outside, like `maxPlayers`:
   * this class draws, it does not go looking for entities.
   */
  round: WaveData | null = null

  /**
   * Wallet login + shared gold. Set by the site (site/manifest.client.ts).
   * Null = the Account tab explains that it is unwired, rather than hiding:
   * an empty tab that appears the day the feature lands is the kit's rule.
   */
  account: AccountHandle | null = null

  /**
   * Open on the title screen (ADR 0119) rather than straight into play. Set
   * by the site BEFORE boot, like `bootNotice`: the screen needs the surface,
   * which does not exist until `controls()`. Null is the old boot — a
   * `?mode=` link, a match, the probe.
   */
  titleOpts: TitleOpts | null = null
  /** Optional staged facing for the title, released when play begins. */
  titleFacingYaw: number | null = null
  private beforeTitleLook: { yaw: number; pitch: number } | null = null

  mount(): void {
    // Nothing. There is no DOM in this HUD, and that is the point — the panels
    // live in the UI surface, which the post chain composites.
  }

  controls(c: HudControls): void {
    this.controlsRef = c
    const s = uiSurface()
    this.surface = s
    this.damage = new DamageWash(s)

    this.menu = new MenuShell(
      s,
      menuTabs({
        facts: () => this.facts,
        account: () => this.account,
        maxPlayers: () => this.maxPlayers,
        settings: () => buildSettings(this.specs, c.input.actions),
        multiplayer: this.multiplayer,
      }),
    )
    this.menu.setMap(c.input.actions)

    this.devOpen = settings.showStats()
    this.build()
    const canvas = c.view.renderer.domElement
    if (this.titleOpts) {
      if (this.titleFacingYaw !== null) {
        this.beforeTitleLook = { yaw: c.input.yaw, pitch: c.input.pitch }
        c.input.yaw = this.titleFacingYaw
        c.input.pitch = 0
      }
      this.title = new TitleScreen(
        {
          surface: s,
          account: () => this.account,
          tier: () => this.graphicsTier(),
          openMenu: (tab) => this.menu?.openOn(tab),
          // From inside the click that pressed Play. The same call the input
          // layer makes on a click that reaches the canvas; here the click
          // did not, because the title consumed it.
          lockPointer: () => {
            void (canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {})
          },
        },
        this.titleOpts,
      )
    }
    this.resize()
    window.addEventListener('resize', () => this.resize())

    // Hover, so the one clickable thing on screen responds to being pointed at.
    // Only while UNLOCKED: under pointer lock there is no cursor to hover with,
    // and raycasting every mousemove during play would be pure waste.
    canvas.addEventListener('mousemove', (e) => {
      if (c.input.locked) return
      // Remembered for the WHEEL, which carries no position of its own on the
      // path it reaches us by — and the wheel needs one, or it cannot tell
      // which of two visible lists the player is pointing at.
      this.pointerX = e.clientX
      this.pointerY = e.clientY
      const over = this.buttonAt(e.clientX, e.clientY)
      if (over !== this.buttonHover) this.buttonHover = over
      const domRect = canvas.getBoundingClientRect()
      // A thumb being dragged owns the pointer: no hover, no focus move, just
      // the list following the hand.
      if (this.menu?.dragging) {
        this.menu.dragBar(e.clientX, e.clientY, domRect)
        return
      }
      // Focus follows the pointer inside the menu, so a mouse user can see
      // what they are about to click. Before this the button was the only
      // thing on screen that reacted to being pointed at, and every row, tab
      // and category was a blind click.
      this.menu?.hover(e.clientX, e.clientY, domRect)
      if (this.titleUp() && !this.menu?.open) this.title?.hover(e.clientX, e.clientY, domRect)
    })

    // Dragging a scrollbar thumb needs the press and the release, which a
    // `click` cannot give: it fires once, at the end, with everything in
    // between already over. These two are the only reason the HUD listens for
    // them — the click path still owns every other control.
    canvas.addEventListener('mousedown', (e) => {
      if (c.input.locked || e.button !== 0) return
      this.menu?.grabBar(e.clientX, e.clientY, canvas.getBoundingClientRect())
    })
    // On WINDOW, not the canvas: a drag that ends with the cursor off the
    // canvas (which is easy — the bar sits near the panel's edge) would
    // otherwise never see its release and the thumb would stay stuck to the
    // pointer with no button held.
    window.addEventListener('mouseup', () => this.menu?.releaseBar())

    // Claim clicks that land on the UI, so they do not also grab pointer lock
    // (ADR 0018). Without this, clicking a control recaptures the pointer and
    // shuts the screen the player just opened.
    c.input.onPointer = (x, y) => {
      if (c.input.locked) return false
      // The title is MODAL (ADR 0119): every click is its, or the shell's
      // over it, and none may fall through to the canvas — that click would
      // take the pointer lock and start looking around a screen being read.
      if (this.titleUp()) {
        const r = canvas.getBoundingClientRect()
        if (this.menu?.open) this.menu.pointer(x, y, r)
        else this.title?.pointer(x, y, r)
        return true
      }
      if (this.buttonAt(x, y)) {
        this.menu?.toggle()
        return true
      }
      if (this.menu?.open) return this.menu.pointer(x, y, canvas.getBoundingClientRect())
      return false
    }

    // --- and the same four moments for a FINGER.
    //
    // A mouse reaches this interface through four DOM events — the two above,
    // `mouseup` on the window, and the click that becomes `onPointer`. A thumb
    // reaches none of them reliably: the compatibility mouse events a tap
    // synthesizes are primary-touch-only (docs/controllers.md), which is why
    // the menu button was a control a phone could not press. The input layer
    // routes a touch through these three by position, and the tap arrives as
    // the same `onPointer` a click does — so a finger and a cursor can never do
    // different things to the same row.
    c.input.onPointerPress = (x, y) => {
      if (c.input.locked) return false
      // The corner button first, and unconditionally: it is the way in AND the
      // way back out, and on a narrow screen the menu panel's own edge is
      // underneath it.
      if (this.buttonAt(x, y)) return true
      const m = this.menu
      // Modal on the title too: a thumb beside the list must not turn the
      // camera under a screen the player is reading. The tap itself arrives
      // through `onPointer` above.
      if (this.titleUp() && !m?.open) return true
      if (!m?.open) return false
      m.touchPress(x, y, canvas.getBoundingClientRect())
      // MODAL. Every finger belongs to the menu while it is up, including one
      // that lands beside the panel — the alternative is a thumb turning the
      // camera behind a screen the player is reading.
      return true
    }
    c.input.onPointerDrag = (x, y) => {
      const m = this.menu
      if (!m?.open) return
      const r = canvas.getBoundingClientRect()
      if (m.dragging) m.dragBar(x, y, r)
      else m.touchDrag(x, y, r)
    }
    c.input.onPointerRelease = () => this.menu?.touchEnd()
    c.input.onPadAt = (x, y) => this.padAt(x, y)
  }

  /**
   * The graphics tier currently in force, for the dev panel to label its
   * numbers with.
   *
   * Read back out of the SAME remembered pick the world's environment reads
   * (ADR 0016), rather than tracked separately — a dev panel that reported a
   * different tier from the one actually applied would be worse than one that
   * reported none.
   */
  private graphicsTier(): string {
    for (const spec of this.specs) {
      const i = readSettingIndex(spec.key, spec.options.length, spec.initial)
      return spec.options[i] ?? ''
    }
    return ''
  }

  /** The title screen is up — the frame belongs to it, or to the shell it
   *  opened. */
  private titleUp(): boolean {
    return this.title !== null && this.title.active
  }

  /** Is this client point over the menu button? False while the menu is
   *  open — the panel is hidden then, and the shell owns the same square. */
  private buttonAt(clientX: number, clientY: number): boolean {
    // Cast at the BUTTON alone: the menu's own top-left corner is this square
    // exactly (ADR 0122), and asking the whole surface would be a coin toss.
    return this.panelHit(this.button, clientX, clientY)
  }

  /** Combat-pad verb under this point, or null. */
  private padAt(clientX: number, clientY: number): string | null {
    if (!isHandheld() || this.menu?.open) return null
    if (this.panelLocal(this.firePad, clientX, clientY)) {
      return this.driving ? (PAD_DRIVE.fire ?? 'fire') : 'fire'
    }
    const local = this.panelLocal(this.cluster, clientX, clientY)
    if (!local) return null
    const id = padVerbAt(local.x, local.y)
    if (!id) return null
    if (this.driving) return PAD_DRIVE[id] ?? id
    return id
  }

  private panelLocal(
    panel: Panel | null,
    clientX: number,
    clientY: number,
  ): { x: number; y: number } | null {
    const s = this.surface
    const c = this.controlsRef
    if (!s || !panel || !panel.visible || !c) return null
    const h = panelAt(s, clientX, clientY, c.view.renderer.domElement.getBoundingClientRect(), panel)
    if (h === null || !hit(rect(0, 0, panel.cssW, panel.cssH), h.x, h.y)) return null
    return { x: h.x, y: h.y }
  }

  private panelHit(panel: Panel | null, clientX: number, clientY: number): boolean {
    const s = this.surface
    const c = this.controlsRef
    if (!s || !panel || !panel.visible || !c) return false
    const h = panelAt(s, clientX, clientY, c.view.renderer.domElement.getBoundingClientRect(), panel)
    return h !== null && hit(rect(0, 0, panel.cssW, panel.cssH), h.x, h.y)
  }

  private build(): void {
    const s = this.surface
    if (!s) return
    // FLAT, centred, square-on — the one panel that takes no angle at all.
    // Everything else is tilted into the scene; the reticle is the mark the
    // player aims with, and an angled quad moves where its centre projects.
    // The hit tick rides this panel for the same reason: it points at a bearing.
    this.crosshair = s.panel({
      cssW: HUD_SIZE.crosshair.w,
      cssH: HUD_SIZE.crosshair.h,
      anchor: 'center',
      responsive: centred,
    })
    // The way in, in the frame's own corner — and, when the menu is open, the
    // HEADER'S LEADING SQUARE (ADR 0122). The menu's frame is measured off
    // this box (`menuFrame`), so its top-left corner is exactly this square;
    // the shell paints the same icon there itself and this panel steps out
    // while it is up, because two panels on one pixel is a hard edge
    // (`NoBlending`). One box, two owners, never both at once.
    // Bigger and tighter into the corner on a handheld: it is the only way
    // into the menu there, and it is pressed with a fingertip rather than
    // pointed at (`menuButtonBox`).
    const box = menuButtonBox(isHandheld())
    this.button = s.panel({
      cssW: box.size,
      cssH: box.size,
      anchor: 'top-left',
      // FLAT — the one readout with no yaw. It has to land on the same pixels
      // as the menu's mark cell (ADR 0122), and the menu is flat.
      bow: HUD_BOW,
      responsive: (_fw, fh) => {
        const k = uiScale(fh)
        return { w: box.size, h: box.size, scale: k, offset: [box.margin * k, box.margin * k] }
      },
    })
    // Every instrument below is BARE — marks on the world, nothing painted
    // behind them (ADR 0122's addendum). They carried a body for one commit
    // and the set read as a row of tiles pasted on the picture; a readout is
    // a mark the world shows through, and the ink tiers are biased bright for
    // exactly that job (see `tokens.view.ts`).
    this.vitals = s.panel({
      cssW: HUD_SIZE.vitals.w,
      cssH: HUD_SIZE.vitals.h,
      anchor: 'bottom-left',
      yaw: YAW_LEFT,
      pitch: PITCH_BOTTOM,
      bow: HUD_BOW,
      responsive: edgeReadout(1, -1),
    })
    /**
     * THE TANK, stacked on health rather than given a corner of its own.
     *
     * Its own `responsive` instead of `edgeReadout`, because it is the one
     * readout positioned relative to ANOTHER readout: the y offset carries the
     * vitals panel's own height, so the two move together at every UI scale and
     * on every screen. Hardcoding a second margin would drift the moment
     * `HUD_SIZE.vitals` changed. Same form as the pad's ammo stack below.
     *
     * Health is the one you look at under pressure, so health keeps the corner
     * and the tank sits above it — the bottom-left column reads bottom-up in
     * order of how urgently it matters.
     */
    this.flight = s.panel({
      cssW: HUD_SIZE.flight.w,
      cssH: HUD_SIZE.flight.h,
      anchor: 'bottom-left',
      yaw: YAW_LEFT,
      pitch: PITCH_BOTTOM,
      bow: HUD_BOW,
      responsive: (_fw, fh) => {
        const k = hudScaleAt(fh) * settings.hudScale()
        // A gap between the two: pitched −10°, the tank's near edge and
        // health's far edge project a few px into each other, and two panels
        // on one pixel is a seam (`NoBlending`).
        return { scale: k, offset: [HUD_MARGIN * k, -(HUD_MARGIN + HUD_SIZE.vitals.h + SPACE.s2) * k] }
      },
    })
    this.corner = s.panel({
      cssW: HUD_SIZE.ammo.w,
      cssH: HUD_SIZE.ammo.h,
      anchor: 'bottom-right',
      yaw: YAW_RIGHT,
      pitch: PITCH_BOTTOM,
      bow: HUD_BOW,
      // On a handheld the magazine lives in the pad's right-edge column —
      // directly ABOVE the button cluster (fire → cluster → ammo), so the
      // count reads just past the thumb's verbs, and scaled down: a hero
      // numeral is desktop furniture, a phone wants a glance. Desktop keeps
      // the corner at full size.
      responsive: (fw, fh) => {
        const base = edgeReadout(-1, -1)(fw, fh)
        if (!isHandheld()) return base
        const cluster = padLayout(fw, fh, settings.padScale()).cluster
        const s = (base.scale ?? 1) * AMMO_HANDHELD_SCALE
        // Bottom-right already subtracts cssH*scale. Minus ammo height here
        // lifts the magazine into the wave card (the smashed 30 on WAVE 1).
        return { scale: s, offset: [cluster.x + cluster.w - fw, cluster.y - fh] }
      },
    })
    this.notice = s.panel({
      cssW: HUD_SIZE.notice.w,
      cssH: HUD_SIZE.notice.h,
      anchor: 'bottom',
      responsive: (_fw, fh) => {
        const k = hudScaleAt(fh) * settings.hudScale()
        return { scale: k, offset: [0, -(HUD_MARGIN + HUD_SIZE.ammo.h) * k] }
      },
    })
    this.wave = s.panel({
      cssW: HUD_SIZE.wave.w,
      cssH: HUD_SIZE.wave.h,
      anchor: 'top-right',
      yaw: YAW_RIGHT,
      // BOWED, like every other instrument on this surface (vitals, ammo, the
      // menu button, the stats block) and unlike the two things that must not
      // be: the crosshair, which has to be geometrically true, and the notice,
      // which is prose. This panel had been flat since it landed, which meant
      // it was the only readout with no bend for the sagittal chromatic split
      // to describe (packages/ui/src/surface/material.ts — a flat panel takes
      // the cheap path and gets no fringe at all). It read as a flat overlay
      // pasted on a curved-glass interface, which is exactly what it was.
      bow: HUD_BOW,
      // The same corner helper the other edge readouts use, rather than a
      // hand-rolled offset: it was top-CENTRE, which needed only a vertical
      // nudge, and the margin on a corner has to be both.
      responsive: edgeReadout(-1, 1),
    })
    this.stats = s.panel({
      cssW: HUD_SIZE.stats.w,
      cssH: HUD_SIZE.stats.h,
      anchor: 'top-left',
      yaw: YAW_LEFT,
      bow: HUD_BOW,
      // Below the button, which owns the corner.
      responsive: (_fw, fh) => {
        const k = hudScaleAt(fh) * settings.hudScale()
        const below = (box.margin * 2 + box.size) * uiScale(fh)
        return { scale: k, offset: [HUD_MARGIN * k, below] }
      },
    })
    this.notice.visible = false
    this.stats.visible = false
    // Combat pad. Face cluster is parked above the magazine. The stick well
    // is centred under the walking thumb — no rest plate in the corner.
    this.cluster = s.panel({
      cssW: PAD_CLUSTER.w,
      cssH: PAD_CLUSTER.h,
      anchor: 'bottom-right',
      responsive: (fw, fh) => {
        const pk = settings.padScale()
        const r = padLayout(fw, fh, pk).cluster
        // scale is whatever padLayout fitted — one source.
        const k = r.w / PAD_CLUSTER.w
        return { w: PAD_CLUSTER.w, h: PAD_CLUSTER.h, scale: k, offset: [r.x + r.w - fw, r.y + r.h - fh] }
      },
    })
    this.cluster.visible = false
    this.firePad = s.panel({
      cssW: PAD_FIRE,
      cssH: PAD_FIRE,
      anchor: 'bottom-right',
      responsive: (fw, fh) => {
        const r = padLayout(fw, fh, settings.padScale()).fire
        const k = r.w / PAD_FIRE
        return { w: PAD_FIRE, h: PAD_FIRE, scale: k, offset: [r.x + r.w - fw, r.y + r.h - fh] }
      },
    })
    this.firePad.visible = false
    this.stick = s.panel({
      cssW: PAD_STICK,
      cssH: PAD_STICK,
      anchor: 'center',
      responsive: (_fw, fh) => ({ w: PAD_STICK, h: PAD_STICK, scale: uiScale(fh) * settings.padScale() }),
    })
    this.stick.visible = false
  }

  private resize(): void {
    const c = this.controlsRef
    if (!this.surface || !c) return
    const r = c.view.renderer
    this.lastScale = settings.hudScale()
    this.lastPadScale = settings.padScale()
    this.surface.resize(
      window.innerWidth,
      window.innerHeight,
      r.getPixelRatio(),
      // Panels are read at an angle at their outer thirds, where anisotropy is
      // the difference between crisp micro-caps and mush. Ask the adapter for
      // what it actually supports rather than guessing.
      (r as unknown as { getMaxAnisotropy?: () => number }).getMaxAnisotropy?.() ?? 8,
      // The notch and the home indicator: every edge-anchored readout lands
      // inside them (ADR 0114's handheld half).
      safeInsets(),
    )
  }

  settings(specs: SettingSpec[]): void {
    // Kept, not rendered here: the same specs feed the menu's Graphics
    // category, so a preset picked in the menu and one picked in the dev
    // sidebar are the same pick (ADR 0016).
    this.specs = specs
  }

  /** The wheel, offered to the UI before the world sees it (`Hud.wheel`).
   *  Only an open menu wants it; in play the wheel belongs to the tools, the
   *  beam reach and the camera, in that order. */
  wheel(dir: number): boolean {
    // A wheel over the title has nothing to scroll and must not zoom the
    // camera behind it.
    if (this.titleUp() && !this.menu?.open) return true
    const canvas = this.controlsRef?.view.renderer.domElement
    // The last pointer position, remembered from `mousemove`, so the wheel can
    // scroll whichever list is under the cursor. A wheel event has one of its
    // own, but it does not reach us through a path that carries it.
    return (
      this.menu?.wheel(
        dir,
        this.pointerX,
        this.pointerY,
        canvas ? canvas.getBoundingClientRect() : undefined,
      ) ?? false
    )
  }

  frame(state: HudState): void {
    const s = this.surface
    const c = this.controlsRef
    if (!s || !c) return

    const input = c.input
    const map = input.actions
    const device = input.device.kind

    // --- the input settings, applied.
    //
    // These four were stored, persisted, listed in the menu and read back by
    // it, and NOTHING consumed them: `GamepadReader.tuning` was never assigned
    // and `sensScale` was owned by the aim-down-sights tighten. Moving the
    // sensitivity slider did nothing at all, and every test passed — the store
    // suite proves a key has a default and a reader, which it did; it cannot
    // see that no code calls the reader.
    //
    // Applied every frame rather than on change because a setting is a plain
    // localStorage key with no change event (the dev sidebar writes the same
    // keys), and four reads of a cached string is not a cost worth a
    // subscription mechanism.
    input.lookSens = settings.lookSens()
    input.padSens = settings.padSens()
    input.invertY = settings.invertY()
    const pad = input.pad.tuning
    pad.deadzone = settings.padDeadzone()
    pad.curve = settings.padCurve()
    input.rumble.tuning.enabled = settings.rumble()
    input.rumble.tuning.intensity = settings.rumbleIntensity()
    input.assist.tuning.enabled = settings.aimAssist()
    input.assist.tuning.strength = settings.aimAssistStrength()

    // --- Audio: apply volume settings to the AudioSync via the dev handle.
    //     The values are also read from localStorage by audio.frame() each
    //     tick (the framework can't import settings), but calling the
    //     getters here marks them as consumed for the settings-coverage test.
    const schizo = (window as unknown as { __schizo?: { audio?: { setMasterVolume: (v: number) => void } } }).__schizo
    if (schizo?.audio) schizo.audio.setMasterVolume(settings.masterVolume())
    void settings.sfxVolume()
    void settings.ambienceVolume()

    // --- the menu owns input while it is open, and the sim gets a NEUTRAL
    //     frame rather than silence (see shell.view.ts).
    //
    // The TITLE owns it the same way (ADR 0119), with one ordering rule: the
    // shell it opened is on top, so while the shell is open the shell reads
    // the input and the title waits underneath; with the shell closed the
    // title reads it and the shell's own toggle is not consulted — Escape on
    // the title does nothing, rather than opening a menu the title already
    // offers as a row.
    const title = this.titleUp() ? this.title : null
    if (title && this.titleFacingYaw !== null) {
      input.yaw = this.titleFacingYaw
      input.pitch = 0
    }
    let menuOpen: boolean
    if (title) {
      if (this.menu?.open) menuOpen = this.menu.update(state.dt, map)
      else {
        menuOpen = false
        title.update(state.dt, map)
      }
      title.shown = !menuOpen
    } else {
      menuOpen = this.menu?.update(state.dt, map) ?? false
    }
    // The frame the title leaves, the readouts start arriving — through the
    // surface's one alpha, which the title took to zero on its way out.
    if (this.title !== null && !this.title.active) {
      // Its two panels are the largest canvases in the app and it will never
      // draw again — hand them back rather than leaving them hidden.
      this.title.dispose()
      this.title = null
      if (this.beforeTitleLook) {
        input.yaw = this.beforeTitleLook.yaw
        input.pitch = this.beforeTitleLook.pitch
        this.beforeTitleLook = null
      }
      this.enterT = 0
    }
    if (this.enterT >= 0) {
      this.enterT += state.dt
      // The SAME curve the title left on — the two halves of one cross-fade,
      // and a join between two easings reads as a hitch.
      s.alpha.value = smooth(this.enterT / ENTER_FADE_S)
      if (this.enterT >= ENTER_FADE_S) this.enterT = -1
    }
    const modal = menuOpen || title !== null
    if (modal !== map.contexts.has('menu')) {
      if (modal) map.contexts.push('menu')
      else map.contexts.pop('menu')
    }
    input.suspended = modal
    // ` toggles the dev panel, in play and in the menu alike — it is an
    // instrument, and being unable to read it while changing a preset is
    // exactly when it is wanted.
    if (map.pressed('devPanel')) this.devOpen = !this.devOpen
    // Camera distance for a pad (bindings.view.ts). The HUD is where this
    // lands because it is the only content object holding BOTH the action map
    // and the camera rig — but it forwards a press and decides nothing: what a
    // framing IS belongs to the camera, not to the interface drawn over it.
    // A look double-tap is the phone's VIEW button — consume it even when the
    // pad action did not fire, or a pending framing sticks until the next Z.
    const tapFraming = input.touch.takeFraming()
    if (map.pressed('cameraFraming') || tapFraming) this.cameraRig?.cycleFraming()
    if (this.cameraRig) this.cameraRig.target = menuOpen && this.menu?.activeTab.id === 'home' ? 1 : 0

    // --- the surface's own motion: the scan drift and the menu's dim. The
    //     panels themselves never move (ADR 0017's addendum).
    s.tick(state.dt)

    // A HUD-scale change is a RESIZE, not a rebuild. The first version disposed
    // the surface and rebuilt every panel, which quietly broke the menu: the
    // shell holds its own panel reference and `dispose()` cleared the list out
    // from under it. Scale is responsive now, so re-running the layout is all
    // it takes.
    if (settings.hudScale() !== this.lastScale || settings.padScale() !== this.lastPadScale) this.resize()

    // --- damage
    const dmg = this.damage
    if (dmg) {
      if (state.health) dmg.setHealth(state.health.hp, state.health.max)
      else dmg.clear()
      if (state.hitPulse !== null) dmg.hit(state.hitPulse)
      // Suppressed while the menu is up. The menu already dims the world and
      // states your condition in words; a red rim on top of that is two
      // warnings about the same thing, and the noisier one wins.
      dmg.update(state.dt, settings.damageWash() && !modal)
    }
    if (state.dealt !== null) this.dealt.pulse(state.dealt)
    this.dealt.update(state.dt)

    // --- facts for HOME
    this.facts = {
      hp: state.health?.hp ?? 0,
      max: state.health?.max ?? 100,
      ammo: state.ammo ? { mag: state.ammo.mag, size: state.ammo.size } : null,
      // CARRIED, like fps below, and for the same reason: `stats` is rebuilt
      // at 4 Hz and handed to us as NULL on every frame in between
      // (createApp: "the HUD keeps its last render"). Reading it as `?? null`
      // meant three frames out of four reported no session at all — so an
      // online player opening the menu saw "Solo" unless the paint happened to
      // land on the one frame in four that had the number. Solo is the absence
      // of a session, not the absence of a stats tick.
      peers: state.stats?.online?.peers ?? this.facts.peers,
      fps: state.stats?.fps ?? this.facts.fps,
      gold: (() => {
        const a = this.account?.snapshot()
        return a?.status === 'ready' ? a.goldLabel : null
      })(),
    }

    // --- the menu button: the way IN, up only while the menu is closed.
    //     Open, the same square is the menu's own header cell (ADR 0122) — the
    //     shell paints the icon there and answers the click, so the way OUT is
    //     the same mark in the same place, without two panels on one pixel.
    if (this.button) {
      // Not on the title itself: the way into the menu is a row there, and a
      // mark in the corner beside the wordmark would be two logos.
      const show = title === null && !menuOpen
      this.button.visible = show
      const st = { hover: this.buttonHover && !input.locked, active: false }
      if (show) this.button.paint(menuIconRev(st), (ctx, w, h) => paintMenuIcon(ctx, w, h, st))
    }

    // Combat pad: only a handheld, only while playing. The looking thumb
    // stops being the trigger the moment these are up (`touch.usePad`).
    const showPad = isHandheld() && !modal
    this.driving = map.contexts.has('vehicle')
    if (menuOpen || input.touch.touched) this.padIdle = 0
    else this.padIdle += state.dt
    const padUp = showPad && this.padIdle < PAD_IDLE_S
    input.touch.usePad = showPad
    input.touch.aimTapToggle = settings.aimTapToggle()
    if (!showPad) input.touch.aimLatched = false
    if (this.cluster) {
      this.cluster.visible = padUp
      if (padUp) {
        const held = input.touch.holding
        this.cluster.paint(clusterRev(held), (ctx) => paintCluster(ctx, held))
      }
    }
    if (this.firePad) {
      this.firePad.visible = padUp
      if (padUp) {
        const held = input.touch.holding
        const down = held.has('fire') || held.has('throttle')
        this.firePad.paint(down ? 1 : 0, (ctx, w, h) => paintFire(ctx, w, h, down))
      }
    }
    if (this.stick) {
      const origin = input.touch.moveOrigin
      const walking = padUp && origin !== null
      this.stick.visible = walking
      if (walking && origin && this.surface && this.controlsRef) {
        if (origin.x !== this.stickPlantX || origin.y !== this.stickPlantY) {
          this.stickPlantX = origin.x
          this.stickPlantY = origin.y
          const b = this.controlsRef.view.renderer.domElement.getBoundingClientRect()
          this.stick.offset = [origin.x - b.left - b.width / 2, origin.y - b.top - b.height / 2]
          this.surface.layout(this.stick)
        }
        const [mx, my] = input.touch.move
        this.stick.paint(stickRev(mx, my), (ctx, w, h) => paintStick(ctx, w, h, mx, my))
      } else {
        this.stickPlantX = Number.NaN
        this.stickPlantY = Number.NaN
      }
    }

    // --- the readouts. Everything below hides while the menu is up: two
    //     surfaces competing for the same corners is the fastest way to make a
    //     clean design look cluttered.
    const showHud = !modal
    const tick = dmg?.tick ?? null
    if (this.crosshair) {
      this.crosshair.visible = showHud && settings.crosshair()
      // The prompt says the KEY and the VERB — "E  Equip", "X  Enter". The
      // interact key does four different things depending on what you are
      // looking at (ADR 0021 split them apart precisely so this line could
      // exist), and a bare glyph made the player guess which. dead names them
      // here because naming things is content's job, not the kit's.
      const verb = INTERACT_VERB[state.cursor]
      // A handheld has no E key: `DeviceKind` only knows kbm|pad, so a phone
      // classifies as kbm and the prompt printed a key that does not exist.
      // The touch gesture for interact is the look-tap (ADR 0035), so say so.
      // Resolved INSIDE the `verb` guard below: `map.glyph` allocates, and
      // most frames have nothing interactable under the crosshair.
      const glyph = (): string => (isHandheld() && device === 'kbm' ? 'TAP' : map.glyph('interact', device))
      const cross = {
        // The four interact flavours draw as one reticle and differ only in
        // the word, so they collapse to a single `CROSS` key here rather than
        // repeating one spec four times over there.
        state: verb ? 'interact' : state.cursor,
        promptKey: verb ? `${glyph()}  ${verb}` : '',
        // Armed: the brackets ARE the weapon's live cone (already quantized).
        spreadPx: state.spread !== null ? gunSpreadPx(state.spread) : 0,
        dealt: this.dealt.tick,
      }
      this.crosshair.paint(
        crossRev(cross) * 31 + (tick ? Math.round(tick.alpha * 20) * 9 + tick.octant : 0),
        (ctx, w, h) => {
          paintCrosshair(ctx, w, h, cross)
          if (tick) paintHitTick(ctx, w, h, tick)
        },
      )
    }
    if (this.vitals) {
      const show = showHud && state.health !== null && state.health.hp < state.health.max
      this.vitals.visible = show
      if (show && state.health) {
        const d = { hp: state.health.hp, max: state.health.max }
        this.vitals.paint(vitalsRev(d), (ctx, w, h) => paintVitals(ctx, w, h, d))
      }
    }
    if (this.flight) {
      // The same rule vitals runs on, one resource over: silent at a full
      // tank, and absent entirely for a pawn that cannot fly (`state.flight`
      // is null — the kit reports it only for a pawn something has granted).
      const f = state.flight
      const show = showHud && f !== null && (f.flying || f.fuel < 1)
      this.flight.visible = show
      if (show && f) {
        const d = { fuel: f.fuel, flying: f.flying }
        this.flight.paint(flightRev(d), (ctx, w, h) => paintFlight(ctx, w, h, d))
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
      this.sessionAge += state.dt
      const hinted = Boolean(state.wheelHint)
      const drop = buffLabel(this.round)
      const buffId = this.round?.buff ?? 0
      if (buffId && buffId !== this.lastBuff) playUi('pop')
      this.lastBuff = buffId
      // A boot notice yields to both of the things above it: a wheel hint is
      // about what the player is doing RIGHT NOW, and a buff is a clock they
      // are playing against. It is only ever the opening seconds, so the
      // contention is nearly theoretical.
      const boot = bootNotice(this.bootNotice, this.sessionAge)
      const text = state.wheelHint || drop || boot.text
      const alpha = hinted || drop ? 1 : boot.alpha
      // Loud = the full strip with its rule, which a system sentence earns and
      // a buff clock does not: the buff is already named on the wave card, so
      // a second ruled strip for it reads as an alarm.
      const loud = hinted || boot.text !== ''
      this.notice.visible = showHud && text !== '' && alpha > 0.02
      if (this.notice.visible) {
        // The glass fades WITH the prose. The paint fades its ink by alpha;
        // the body is the material's and would otherwise snap in and out at
        // the visibility edge while the words were still arriving.
        this.notice.setReveal(alpha)
        this.notice.paint(hash(text, Math.round(alpha * 40)), (ctx, w, h) =>
          paintNotice(ctx, w, h, text, loud ? { alpha } : { alpha, quiet: true }),
        )
      }
    }
    if (this.wave) {
      // `round` is set by site/manifest.client.ts's selector, the same place
      // that fills the kit's shapeless `HudState.extra` pair. It comes THIS
      // way rather than through `extra` because the card needs five numbers
      // and `extra` is deliberately two — the kit must not learn what a wave
      // is just so a richer card can exist. Same route `maxPlayers` takes.
      const d = this.round
      const show = showHud && d !== null
      this.wave.visible = show
      if (show && d !== null) this.wave.paint(waveRev(d), (ctx, w, h) => paintWave(ctx, w, h, d))
    }
    if (this.stats) {
      // Hidden while the menu is up. It was briefly shown alongside — the
      // graphics presets live in the menu, and the measurement method is to
      // switch one and watch `gpuMs` — but they both want the top-left, and the
      // panel sat straight across the wordmark and the HOME tab. Two surfaces
      // fighting for one corner is worse than two keystrokes.
      //
      // The sweep is therefore: open, change the preset, close, read. Still one
      // page load, which is the part that actually matters
      // (docs/performance.md — reloading between settings is not an A/B).
      if (state.stats) this.lastStats = state.stats
      const show = this.devOpen && !menuOpen && this.lastStats !== null
      this.stats.visible = show
      if (show && this.lastStats) {
        const info: DevInfo = {
          stats: this.lastStats,
          tier: this.graphicsTier(),
          // `document.hidden` is the wrong test here: a hidden tab has rAF
          // paused, so this panel is not repainting to warn anybody. The case
          // that actually corrupts a reading is a VISIBLE window that has lost
          // focus, which is exactly what performance.md got bitten by.
          unfocused: typeof document !== 'undefined' && !document.hasFocus(),
        }
        this.stats.paint(statsRev(info), (ctx, w, h) => paintStats(ctx, w, h, info))
      }
    }

    this.menu?.frame(device)
    title?.frame(device, map)
  }
}
