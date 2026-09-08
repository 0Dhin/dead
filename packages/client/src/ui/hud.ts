import type { SettingSpec } from '../api'
import type { CursorState } from '../render/aim'

/**
 * Where a {@link SettingSpec}'s pick is remembered. Exported because the HUD
 * is not the only reader: a world that has to ACT on its own setting before
 * the HUD mounts (a graphics preset, which must be applied before the first
 * frame) needs the same value, and a magic string duplicated across the
 * content/framework boundary is the kind of coupling that rots quietly.
 *
 * Storage access throws outright in a sandboxed iframe or a locked-down
 * profile, so both are best-effort — a lost graphics preference must not take
 * the HUD, or the world, down with it.
 */
export function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(`schizo.setting.${key}`)
  } catch {
    return null
  }
}

export function writeSetting(key: string, value: string): void {
  try {
    localStorage.setItem(`schizo.setting.${key}`, value)
  } catch {
    /* no persistence available — the pick still applies for this session */
  }
}

/** Forget a pick, so the next read falls through to the caller's fallback —
 *  which since ADR 0116 is the detected default. The way back from a choice
 *  (`?gfx=auto`, *Restore default settings*), and deliberately not a write of
 *  the detected value: that would freeze a guess as if it were a decision. */
export function clearSetting(key: string): void {
  try {
    localStorage.removeItem(`schizo.setting.${key}`)
  } catch {
    /* nothing was persisted anyway */
  }
}

/**
 * A remembered pick, read back as an index into `count` options, or
 * `fallback` when there is nothing valid remembered.
 *
 * Exists because the obvious spelling is WRONG in a way nothing reports:
 * `Number(readSetting(key))` is **0** for an absent setting, not `NaN`, so an
 * `Number.isInteger(…)` guard passes and an ABSENT pick silently resolves to
 * the FIRST option. Both readers had it — a fresh profile booted the world's
 * graphics at the cheapest preset instead of its declared default, and the
 * sidebar highlighted that choice, so the two agreed and neither looked
 * broken. Parse through here, or write that bug for a third time.
 */
export function readSettingIndex(key: string, count: number, fallback: number): number {
  const raw = readSetting(key)
  if (raw === null || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 && n < count ? n : fallback
}

export interface HudStats {
  fps: number
  /**
   * The frame cap that was actually applied this frame, in Hz — 0 for the
   * display's own rate (ADR 0043).
   *
   * Reported rather than re-read from storage because the panel's whole job is
   * to be honest about the conditions a number was taken under: `fps` is
   * meaningless without knowing what is limiting it, and "vsync-capped" is a
   * LIE the moment a player picks 60 on a 144 Hz panel. A perf sweep is taken
   * with this at 0, for the same reason `gpuMs` and not `fps` is the hero
   * number (docs/performance.md).
   */
  fpsCap: number
  tick: number
  bodies: number
  entities: number
  drawCalls: number
  /** GPU frame time in ms via timestamp-query; null until the first resolve
   *  (or forever, on adapters without the feature). */
  gpuMs: number | null
  /**
   * The CPU half of the frame, which had no readout at all until a 30 fps
   * report could not be localised without one. `gpuMs` alone answers "is the
   * GPU busy"; it cannot answer "then what IS the time going on", and the
   * repo's own performance doc insists on measuring before optimising.
   *
   * All three are EMA-smoothed over the same window as `fps`, because a single
   * frame's timing is noise.
   */
  simMs: number
  rigMs: number
  /** The avatar pass — retarget + humanoid transfer + spring solve. Separated
   *  from `rigMs` because they are two different backends drawing the same
   *  bodies, and "avatars off gains 90 fps" has to be attributable to one. */
  avatarMs: number
  /** The render submit — three's per-object CPU, measured around `view.render()`.
   *  The row that was missing when an 18 ms frame showed 6 ms of CPU. */
  renderMs: number
  /**
   * The 99th-percentile frame interval over the last ~4 s, ms, and how many
   * HITCHES the log kept in the last minute (`hitch.ts`).
   *
   * The timings here are EMA-smoothed, which is the right shape for "what is
   * this frame costing" and the wrong one for "does it ever stop": a single
   * 120 ms frame arrives as a bump in a mean and is gone. These two are the
   * pair a smooth frame is defined on — `p99` near the median means the
   * frames are all the same length, and `hitches` 0 means none stalled.
   */
  p99Ms: number
  hitches: number
  /**
   * Frames dropped to a throw plus GPU device faults, since the session began
   * (`frame-guard.ts`, and the renderer's own device-lost/error callbacks).
   *
   * On the panel because both present a BLACK FRAME and then go quiet: the
   * guard reports only the FIRST of each distinct fault, and a device error
   * scrolls out of a console nobody had open. A number here that is not zero
   * is the diagnosis for "it flashes black sometimes"; the console has the
   * detail, and `__schizo.faults()` names them.
   */
  faults: number
  /** The load governor's shed level (render/governor.ts) — 0 full quality.
   *  On the panel because a degraded reading taken without knowing it was
   *  degraded is the exact honesty failure this panel exists to prevent. */
  shed: number
  /** The resolution governor's factor, 0.5…1 (ADR 0117). On the panel for the
   *  reason `shed` is: a `gpuMs` taken at 0.7× measures what the frame was
   *  ALLOWED to cost, and a sweep that did not notice would conclude the
   *  machine got faster. */
  dynamicScale: number
  /** What machine this is (ADR 0116): class, GPU tier, adapter name. A
   *  mis-classified device has no other symptom than an unexpected preset,
   *  and a bug report has to be able to carry this line. */
  device: string
  /** The drawing buffer in device pixels — the other half of a `gpuMs` now
   *  that a tier is a pixel budget and two machines on one preset may draw
   *  different amounts. */
  buffer: string
  /**
   * Sim ticks stepped during the last frame — the number that turns a slow
   * frame into a spiral.
   *
   * The sim advances on a fixed 60 Hz accumulator, so a frame that takes 33 ms
   * steps it TWICE and pays double the sim cost, which makes the next frame
   * later still. A steady 1 means the loop is keeping up; a steady 2 or 3
   * means the sim's per-tick cost is being multiplied before it ever reaches
   * the screen, and that any GPU-side saving will barely move the frame rate.
   */
  ticks: number
  /** Camera zoom internals — dist eases toward target; collided = the
   *  collision clamp currently pinning the view (null when clear); clipEnt =
   *  the entity doing the pinning. */
  /** Camera internals from CameraRig.debug() plus the app's own aim/clip/
   *  lock facts. The zoom fields are the default rig's; a custom rig's debug
   *  payload may lack them (the stats line degrades gracefully). */
  cam: Record<string, unknown> & {
    aiming: boolean
    clipEnt: number | null
    /** Pointer-lock state as the input layer sees it — when the camera "dies",
     *  UNLOCKED here means the browser dropped capture (events gated off). */
    locked: boolean
    /** Whether input actually reaches the SIM — `locked` or a pad in hand.
     *  These two came apart when the pad stopped needing pointer lock, and the
     *  readout has to show the one that decides whether the pawn moves, or it
     *  reports UNLOCKED at a controller player who is walking around fine. */
    engaged: boolean
    /** Engaged, but by the pad rather than by the lock. */
    byPad: boolean
    /** Would be engaged, but the window does not have OS focus. Distinct from
     *  plain NONE because the two look identical on screen and have completely
     *  different causes — this one is the compositor, not the controller. */
    blurred: boolean
    target?: number
    dist?: number
    collided?: number | null
  }
  online: {
    clientId: number
    peers: number
    behind: number
    playout: number
    held: number
    /** A fresh-snapshot request is in flight (behind/desync recovery). */
    resyncing: boolean
    /** Snapshots re-imported this session — >0 means recovery fired. */
    resyncs: number
    /** Predictor corrections so far — climbing while you stand still means
     *  the authority keeps disagreeing with the local pawn. */
    corrections: number
    /** Measured round trip to the hub (null before the first pong). */
    rttMs: number | null
    /** Live adaptive run-ahead (ticks) — 3 on a LAN, more with distance. */
    runAhead: number
    /** The hub's live op stamp margin (ticks; null before the first pong) —
     *  what every broadcast op (pickup, seat, PvP hit) pays in scheduling
     *  delay. A high steady value names its own bug (ADR 0038). */
    opMargin: number | null
    netSim: { lagMs: number; jitterMs: number; lossPct: number }
  } | null
}

/**
 * Minimal HUD: just a center crosshair on screen. Everything else (stats,
 * controls) lives in a left sidebar hidden behind a settings button — toggle
 * with the button or the ` key. Barebones on purpose; grow it as needed.
 */
export class DomHud {
  private stats!: HTMLDivElement
  private help!: HTMLDivElement
  private sidebar!: HTMLDivElement
  private cross!: HTMLDivElement
  private crossState: CursorState = 'none'
  private open = false
  private wheel!: HTMLDivElement
  private wheelText: string | null = null
  private speed!: HTMLDivElement
  private speedVal: number | null = null
  private vig!: HTMLDivElement
  private hitdir!: HTMLDivElement
  private health!: HTMLDivElement
  private healthVal: number | null = null
  private vigFloor = 0
  private vigApplied = 0
  private ammo!: HTMLDivElement
  private ammoKey: number | null = null
  private setSlot!: HTMLDivElement
  private waveEl!: HTMLDivElement
  private waveVal: number | null = null
  private pointsEl!: HTMLDivElement
  private pointsVal: number | null = null

  constructor() {
    const style = document.createElement('style')
    style.textContent = `
      .hud { position: fixed; font: 12px/1.5 ui-monospace, monospace; color: #dfe8ee;
             text-shadow: 0 1px 2px rgba(0,0,0,.7); user-select: none; z-index: 10; pointer-events: none; }

      /* Settings toggle — always present, clickable, top-left. */
      .hud-gear { top: 10px; left: 10px; width: 28px; height: 28px; display: flex;
                  align-items: center; justify-content: center; font-size: 15px;
                  background: rgba(10,14,18,.55); border-radius: 6px; cursor: pointer;
                  pointer-events: auto; z-index: 20; transition: background .12s; }
      .hud-gear:hover { background: rgba(24,30,36,.85); }

      /* Left sidebar — slides in when open; holds stats + controls. */
      .hud-side { top: 0; left: 0; height: 100%; width: 240px; box-sizing: border-box;
                  padding: 48px 16px 16px; background: rgba(10,14,18,.9);
                  border-right: 1px solid rgba(255,255,255,.06);
                  transform: translateX(-100%); transition: transform .18s ease;
                  pointer-events: auto; overflow-y: auto; z-index: 15; }
      .hud-side.open { transform: translateX(0); }
      .hud-side h3 { margin: 0 0 8px; font-size: 11px; font-weight: 600; letter-spacing: .1em;
                     text-transform: uppercase; color: #8fa3af; }
      .hud-side .stats { white-space: pre; margin: 0 0 18px; }
      .hud-side .help { color: #aeb9c1; line-height: 1.7; }

      /* Settings rows — a label over a strip of choices. Segmented rather
         than a <select> so the whole range is readable at a glance while
         you sweep it against the fps counter beside it. */
      .hud-set { margin: 0 0 14px; }
      .hud-set .lbl { color: #8fa3af; margin-bottom: 4px; }
      .hud-set .row { display: flex; gap: 4px; }
      .hud-set button { flex: 1; padding: 4px 0; font: inherit; color: #aeb9c1;
                        background: rgba(255,255,255,.05); border: 1px solid transparent;
                        border-radius: 4px; cursor: pointer; transition: background .12s, color .12s; }
      .hud-set button:hover { background: rgba(255,255,255,.11); }
      .hud-set button.on { background: rgba(125,196,255,.16); border-color: rgba(125,196,255,.4); color: #dff0ff; }

      /* Reactive crosshair: a constant dot; corner brackets fade/spread in
         when the aim probe reports a target (--s = spread, color = state). */
      .hud-cross { top: 50%; left: 50%; width: 0; height: 0; color: #fff; --s: 4px; }
      .hud-cross .dot { position: absolute; left: -2px; top: -2px; width: 4px; height: 4px;
                        border-radius: 50%; background: #fff; opacity: .8; }
      .hud-cross .c { position: absolute; left: -3px; top: -3px; width: 6px; height: 6px; opacity: 0;
                      transition: transform 90ms ease-out, opacity 90ms ease-out;
                      transform: translate(calc(var(--dx) * var(--s)), calc(var(--dy) * var(--s))); }
      .hud-cross .tl { --dx: -1; --dy: -1; border-top: 2px solid currentColor; border-left: 2px solid currentColor; }
      .hud-cross .tr { --dx: 1; --dy: -1; border-top: 2px solid currentColor; border-right: 2px solid currentColor; }
      .hud-cross .bl { --dx: -1; --dy: 1; border-bottom: 2px solid currentColor; border-left: 2px solid currentColor; }
      .hud-cross .br { --dx: 1; --dy: 1; border-bottom: 2px solid currentColor; border-right: 2px solid currentColor; }
      .hud-cross .key { position: absolute; left: -4px; top: 12px; font-weight: bold; font-size: 11px;
                        color: currentColor; opacity: 0; transition: opacity 90ms; }
      .cross-beam { color: #7dc4ff; --s: 10px; }
      .cross-carry { color: #7dff9a; --s: 7px; }
      .cross-interact { color: #ffe36a; --s: 10px; }
      .cross-holding { color: #fff; --s: 5px; }
      .cross-beam .c, .cross-carry .c, .cross-interact .c { opacity: 1; }
      .cross-holding .c { opacity: .85; }
      .cross-interact .key { opacity: 1; }

      /* Wheel-claim pill: the place palette and beam reach silently repurpose
         the wheel (and non-grab tools repurpose LMB) — with the mode status
         hidden in the closed sidebar, a claimed wheel reads as "zoom randomly
         broke". Name the claimant and the way back, bottom-center. */
      .hud-wheel { bottom: 48px; left: 50%; transform: translateX(-50%); padding: 5px 12px;
                   background: rgba(10,14,18,.7); border: 1px solid rgba(255,255,255,.1);
                   border-radius: 6px; display: none; color: #b9c6cf; }
      .hud-wheel.show { display: block; }

      /* Speedometer: minimal in-vehicle readout, bottom-right, driving only. */
      .hud-speed { right: 20px; bottom: 20px; display: none; text-align: right;
                   color: #eef4f8; font-variant-numeric: tabular-nums; }
      .hud-speed.show { display: block; }
      .hud-speed .n { font-size: 26px; font-weight: 600; line-height: 1; }
      .hud-speed .u { font-size: 11px; color: #8fa3af; letter-spacing: .08em; margin-left: 3px; }

      /* Damage feedback, grounded: a red edge vignette — brief
         pulse per hit, persistent floor as health drains — a hit-direction
         tick around the crosshair, and a health number that only appears once
         you're actually hurt (full health shows NOTHING). */
      .hud-vig { inset: 0; opacity: 0; transition: opacity .5s ease-out;
                 background: radial-gradient(ellipse at center, transparent 52%, rgba(140,10,8,.6) 100%); }
      .hud-hitdir { top: 50%; left: 50%; width: 0; height: 0; opacity: 0;
                    transition: opacity .6s ease-out; }
      .hud-hitdir .bar { position: absolute; left: -23px; top: -1.5px; width: 46px; height: 3px;
                         border-radius: 2px; background: rgba(214, 60, 44, .9);
                         transform: translateY(-64px); }
      .hud-health { left: 20px; bottom: 20px; display: none; color: #eef4f8;
                    font-variant-numeric: tabular-nums; }
      .hud-health.show { display: block; }
      .hud-health .n { font-size: 22px; font-weight: 600; line-height: 1; }
      .hud-health .u { font-size: 11px; color: #8fa3af; letter-spacing: .08em; margin-left: 3px; }

      /* Ammo: wielding only, bottom-right (the speedometer's
         spot — you can't drive and wield). Dims while the mag swaps. */
      .hud-ammo { right: 20px; bottom: 20px; display: none; text-align: right;
                  color: #eef4f8; font-variant-numeric: tabular-nums; }
      .hud-ammo.show { display: block; }
      .hud-ammo.reloading { opacity: .45; }
      .hud-ammo .n { font-size: 22px; font-weight: 600; line-height: 1; }
      .hud-ammo .u { font-size: 11px; color: #8fa3af; margin-left: 3px; }

      /* Wave/points: top-center. */
      .hud-wave { top: 10px; left: 50%; transform: translateX(-50%);
                  display: none; color: #eef4f8; font-variant-numeric: tabular-nums; }
      .hud-wave.show { display: block; }
      .hud-wave .w { font-size: 11px; color: #8fa3af; letter-spacing: .08em; margin-right: 6px; }
      .hud-wave .n { font-size: 18px; font-weight: 600; }
      .hud-points { top: 34px; left: 50%; transform: translateX(-50%);
                    display: none; color: #dfe8ee; font-variant-numeric: tabular-nums; }
      .hud-points.show { display: block; }
      .hud-points .n { font-size: 14px; }
    `
    document.head.appendChild(style)

    this.buildCross()
    this.buildSidebar()
    this.wheel = this.el('hud hud-wheel')
    this.speed = this.el('hud hud-speed')
    this.speed.innerHTML = `<span class="n">0</span><span class="u">km/h</span>`
    this.vig = this.el('hud hud-vig')
    this.hitdir = this.el('hud hud-hitdir')
    this.hitdir.innerHTML = `<span class="bar"></span>`
    this.health = this.el('hud hud-health')
    this.health.innerHTML = `<span class="n">100</span><span class="u">hp</span>`
    this.ammo = this.el('hud hud-ammo')
    this.ammo.innerHTML = `<span class="n">7</span><span class="u">/7</span>`
    this.waveEl = this.el('hud hud-wave')
    this.waveEl.innerHTML = `<span class="w">WAVE</span><span class="n">1</span>`
    this.pointsEl = this.el('hud hud-points')
    this.pointsEl.innerHTML = `<span class="n">0</span>`
  }

  /** Ammo readout — null hides it (nothing wielded). */
  setAmmo(a: { mag: number; size: number; reloading: boolean } | null): void {
    const key = a === null ? null : a.mag * 1000 + a.size + (a.reloading ? 500000 : 0)
    if (key === this.ammoKey) return
    this.ammoKey = key
    this.ammo.classList.toggle('show', a !== null)
    this.ammo.classList.toggle('reloading', a?.reloading ?? false)
    if (a !== null) {
      ;(this.ammo.firstElementChild as HTMLElement).textContent = String(a.mag)
      ;(this.ammo.lastElementChild as HTMLElement).textContent = `/${a.size}`
    }
  }

  /**
   * Health readout + low-health vignette floor. Hidden at
   * full health on purpose — the HUD only speaks up once you're hurt. The
   * floor eases via the vignette's CSS transition; damagePulse layers its
   * spike on top.
   */
  setHealth(h: { hp: number; max: number } | null): void {
    const val = h !== null && h.hp < h.max ? Math.ceil(h.hp) : null
    this.vigFloor = h === null ? 0 : Math.min(0.85, Math.pow(Math.max(0, 1 - h.hp / h.max), 1.6))
    if (val !== this.healthVal) {
      this.healthVal = val
      this.health.classList.toggle('show', val !== null)
      if (val !== null) (this.health.firstElementChild as HTMLElement).textContent = String(val)
    }
    if (Math.abs(this.vigFloor - this.vigApplied) > 0.004) {
      this.vigApplied = this.vigFloor
      this.vig.style.opacity = String(this.vigFloor)
    }
  }

  /** One hit landed: spike the vignette (decays back to the health floor via
   *  the CSS transition) and flash the direction tick — `octant` is body-
   *  local, 0 = ahead, clockwise, which matches screen space because the
   *  pawn faces the camera look. */
  damagePulse(octant: number): void {
    const v = this.vig
    v.style.transition = 'none'
    v.style.opacity = String(Math.min(1, this.vigFloor + 0.4))
    void v.offsetWidth // commit the spike before re-arming the decay
    v.style.transition = 'opacity .5s ease-out'
    v.style.opacity = String(this.vigFloor)
    const d = this.hitdir
    d.style.transform = `rotate(${octant * 45}deg)`
    d.style.transition = 'none'
    d.style.opacity = '1'
    void d.offsetWidth
    d.style.transition = 'opacity .6s ease-out'
    d.style.opacity = '0'
  }

  /** In-vehicle speedometer (km/h). null hides it (out of vehicle); no-ops when
   *  the rounded value is unchanged. */
  setSpeed(kmh: number | null): void {
    if (kmh === this.speedVal) return
    this.speedVal = kmh
    this.speed.classList.toggle('show', kmh !== null)
    if (kmh !== null) (this.speed.firstElementChild as HTMLElement).textContent = String(kmh)
  }

  /** Bottom pill naming whatever claimed the wheel/mouse away from its default
   *  (tool mode, beam reach) — null hides it. Set every frame; no-ops when
   *  unchanged. */
  setWheelHint(text: string | null): void {
    if (text === this.wheelText) return
    this.wheelText = text
    this.wheel.classList.toggle('show', text !== null)
    if (text !== null) this.wheel.textContent = text
  }

  /** The site's PRIMARY extra readout — null hides it. This game puts the
   *  wave number here (see HudState.extra); the stock HUD only knows it is a
   *  number that wants to be big and centred. */
  setWave(w: number | null): void {
    if (w === this.waveVal) return
    this.waveVal = w
    this.waveEl.classList.toggle('show', w !== null)
    if (w !== null) (this.waveEl.lastElementChild as HTMLElement).textContent = String(w)
  }

  /** …and the SECONDARY one, drawn smaller beneath it. This game's score. */
  setPoints(p: number | null): void {
    if (p === this.pointsVal) return
    this.pointsVal = p
    this.pointsEl.classList.toggle('show', p !== null)
    if (p !== null) (this.pointsEl.firstElementChild as HTMLElement).textContent = String(p)
  }

  private buildSidebar(): void {
    const gear = this.el('hud hud-gear')
    gear.textContent = '⚙'
    gear.title = 'Settings (`)'
    gear.addEventListener('click', (e) => {
      e.stopPropagation()
      this.toggle()
    })

    this.sidebar = this.el('hud hud-side')
    const title = document.createElement('h3')
    title.textContent = 'schizo'
    // Settings sit ABOVE the stats on purpose: the reason to open this panel
    // is usually to change something and watch the fps line react to it.
    this.setSlot = document.createElement('div')
    this.stats = document.createElement('div')
    this.stats.className = 'stats'
    this.help = document.createElement('div')
    this.help.className = 'help'
    this.sidebar.append(title, this.setSlot, this.stats, this.help)

    // ` toggles the sidebar, whether pointer-locked or not. Page-lifetime
    // listener by design — the app has no teardown path.
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote') {
        e.preventDefault()
        this.toggle()
      }
    })
  }

  private toggle(): void {
    this.open = !this.open
    this.sidebar.classList.toggle('open', this.open)
    // Re-read the rows on the way in: the menu writes the same keys and
    // *Restore default settings* clears them, and a highlight that disagrees
    // with the running world is what one shared key exists to prevent.
    if (this.open) this.syncSettings()
  }

  /**
   * Render the world's declared choices into the sidebar (ADR 0016). The HUD
   * owns the widget and the remembering; the world owns what a pick MEANS —
   * `onSelect` fires once here with the restored index so the world starts in
   * the state the player last left it, not in its own default.
   *
   * `localStorage` is best-effort: a sandboxed iframe or a locked-down
   * profile throws on access, and losing a graphics preference is not worth
   * taking the HUD down for.
   */
  private readonly setPolls: (() => void)[] = []

  setSettings(specs: SettingSpec[]): void {
    this.setSlot.replaceChildren()
    this.setPolls.length = 0
    for (const spec of specs) {
      let index = readSettingIndex(spec.key, spec.options.length, spec.initial)

      const wrap = document.createElement('div')
      wrap.className = 'hud-set'
      const lbl = document.createElement('div')
      lbl.className = 'lbl'
      lbl.textContent = spec.label
      const row = document.createElement('div')
      row.className = 'row'
      const buttons = spec.options.map((option, i) => {
        const b = document.createElement('button')
        b.textContent = option
        b.addEventListener('click', () => {
          if (i === index) return
          index = i
          for (const [j, other] of buttons.entries()) other.classList.toggle('on', j === index)
          writeSetting(spec.key, String(i))
          spec.onSelect(i, option)
        })
        row.appendChild(b)
        return b
      })
      buttons[index]?.classList.add('on')
      wrap.append(lbl, row)
      this.setSlot.appendChild(wrap)
      spec.onSelect(index, spec.options[index] ?? '')
      // The highlight follows the KEY, not only this widget's clicks —
      // `index` is captured, so a change made elsewhere left the sidebar
      // showing `high` over a world running `medium`. Polled on open, like
      // every other setting reader: a localStorage key has no change event.
      this.setPolls.push(() => {
        const now = readSettingIndex(spec.key, spec.options.length, spec.initial)
        if (now === index) return
        index = now
        for (const [j, other] of buttons.entries()) other.classList.toggle('on', j === index)
      })
    }
  }

  /** Re-read every row from storage. On open, and public for a world that
   *  writes keys behind this panel's back. */
  syncSettings(): void {
    for (const poll of this.setPolls) poll()
  }

  private buildCross(): void {
    this.cross = this.el('hud hud-cross')
    const span = (className: string, text = ''): void => {
      const s = document.createElement('span')
      s.className = className
      s.textContent = text
      this.cross.appendChild(s)
    }
    span('dot')
    for (const corner of ['tl', 'tr', 'bl', 'br']) span(`c ${corner}`)
    span('key', 'E')
  }

  setCursor(state: CursorState): void {
    if (state === this.crossState) return
    this.crossState = state
    this.cross.className = `hud hud-cross cross-${state}`
  }

  setHelp(text: string): void {
    this.help.textContent = text
  }

  private el(className: string): HTMLDivElement {
    const d = document.createElement('div')
    d.className = className
    document.body.appendChild(d)
    return d
  }


  update(s: HudStats): void {
    let text =
      `fps      ${s.fps.toFixed(0)}\n` +
      `tick     ${s.tick}\n` +
      `entities ${s.entities}\n` +
      `bodies   ${s.bodies}\n` +
      `draws    ${s.drawCalls}${s.gpuMs !== null ? ` · gpu ${s.gpuMs.toFixed(2)}ms` : ''}\n` +
      (typeof s.cam.dist === 'number' && typeof s.cam.target === 'number'
        ? `cam      ${typeof s.cam.shot === 'string' ? `${s.cam.shot} ` : ''}${s.cam.dist.toFixed(1)}→${s.cam.target.toFixed(1)}`
        : 'cam      custom rig') +
      (typeof s.cam.collided === 'number'
        ? ` · clipped ${s.cam.collided.toFixed(2)}${s.cam.clipEnt !== null ? ` by ent ${s.cam.clipEnt}` : ''}`
        : '') +
      (s.cam.aiming ? ' · aim' : '') +
      (s.cam.engaged ? (s.cam.byPad ? ' · pad' : '') : s.cam.blurred ? ' · UNFOCUSED' : ' · NO INPUT') + '\n'
    if (s.online) {
      const ns = s.online.netSim
      text +=
        `net      client ${s.online.clientId} · ${s.online.peers} online` +
        (s.online.rttMs !== null ? ` · ${Math.round(s.online.rttMs)}ms · ahead ${s.online.runAhead.toFixed(0)}t` : '') + '\n' +
        `behind   ${s.online.behind}t · playout ${s.online.playout}t · held ${s.online.held} · corr ${s.online.corrections}\n` +
        (ns.lagMs || ns.jitterMs || ns.lossPct
          ? `netsim   ${ns.lagMs}ms ±${ns.jitterMs}ms · ${ns.lossPct}% loss\n`
          : '') +
        (s.online.resyncing
          ? `sync     RESYNCING…`
          : `sync     ok${s.online.resyncs > 0 ? ` (${s.online.resyncs} resyncs)` : ''}`)
    } else {
      text += `net      offline (local sim)`
    }
    this.stats.textContent = text
  }
}
