/**
 * The menu shell: tabs, navigation, and the input handoff (ADR 0017, 0018).
 *
 * ── It does not pause ─────────────────────────────────────────────────────
 *
 * The sim is authoritative and a match cannot stop, which is also why The
 * Division does not pause. Opening the menu releases pointer lock, pushes the
 * exclusive `menu` context so no sim verb fires however it is bound, and tells
 * the input layer to send an explicit NEUTRAL frame.
 *
 * **Neutral, not silence.** The protocol applies each client's freshest frame
 * every substep and a lost frame just holds the previous one — so a menu that
 * merely stopped sending while W was held would leave the pawn walking until
 * it closed. That is the single most expensive mistake available here and it
 * is invisible in single player, where nothing is holding anything.
 */

import { NavRepeat, panelAt, rect, stickDir, type Dir, type FocusGraph, type Panel, type Rect, type UiSurface } from '@schizo/ui'
import type { ActionMap, Binding, DeviceKind } from '@schizo/client'
import { bindingLabel } from '@schizo/client'
import { menuChrome, menuFocus, menuSize, rowCapacity, rowsIn, controlRow, type MenuChrome } from '../layout/menu.view'
import { isFocusable, type MenuRow, type TabModel } from './tabs.view'
import { INK, INK_FAINT, SPACE, TYPE } from '../tokens.view'
import { label, name, railFill, row as rowChrome, rule, sectionHead, title, value } from '../paint/chrome.view'
import { drawClipped, outline } from '@schizo/ui'
import { font } from '../tokens.view'

export class MenuShell {
  private panel: Panel | null = null
  open = false
  private tab = 0
  private railIndex = 0
  private focusId: string | null = null
  private focusRect: Rect | null = null
  private graph: FocusGraph | null = null
  private rowRects: Rect[] = []
  private rows: readonly MenuRow[] = []
  private readonly nav = new NavRepeat()
  /** Non-null while a rebind row is waiting for the next input. */
  private capturing: string | null = null
  private captureOff: (() => void) | null = null
  private rev = 1

  constructor(
    private readonly surface: UiSurface,
    private readonly tabs: readonly TabModel[],
  ) {}

  /** Built lazily: the menu is the largest texture in the app and most
   *  sessions never open it. */
  private ensure(): Panel {
    if (!this.panel) {
      this.panel = this.surface.panel({
        cssW: 1100,
        cssH: 660,
        anchor: 'center',
        // The one bowed surface in the game. The HUD readouts are flat because
        // a bend costs legibility on a number you read mid-fight; the menu is
        // read standing still, and the bend is what makes it feel like a thing
        // in the world rather than a page.
        bow: 0.55,
        pitch: -2,
        sizer: menuSize,
      })
      this.panel.visible = false
    }
    return this.panel
  }

  get activeTab(): TabModel {
    return this.tabs[Math.max(0, Math.min(this.tabs.length - 1, this.tab))]
  }

  toggle(): void {
    this.setOpen(!this.open)
  }

  setOpen(v: boolean): void {
    if (v === this.open) return
    this.open = v
    const p = this.ensure()
    p.visible = v
    this.surface.setDimmed(v)
    this.nav.reset()
    this.stopCapture()
    if (v) {
      // Release the pointer, or the menu is unclickable: under pointer lock
      // the cursor does not exist and `mousemove` only reports deltas, so
      // there is nothing to aim at a control with. The lock is NOT retaken on
      // close — the next click on the world does that, which is the same path
      // a fresh page load takes and avoids fighting Chromium's ~1.3 s
      // re-capture cooldown.
      document.exitPointerLock?.()
      this.focusId = null
      this.bump()
    }
  }

  private bump(): void {
    this.rev++
  }

  // --- input ------------------------------------------------------------

  /**
   * Drive the menu for one frame. Returns true while the menu owns input, so
   * the caller can suspend the sim frame.
   */
  update(dt: number, map: ActionMap): boolean {
    if (map.pressed('menu')) this.toggle()
    if (!this.open) return false
    if (this.capturing !== null) return true

    if (map.pressed('back')) {
      this.setOpen(false)
      return true
    }
    if (map.pressed('tabNext')) this.moveTab(1)
    if (map.pressed('tabPrev')) this.moveTab(-1)

    // The stick and the four nav actions feed ONE repeat, so a d-pad, a stick
    // and the arrow keys cannot disagree about how fast the cursor moves. The
    // stick is read as an analog direction rather than as four booleans —
    // `stickDir` picks the dominant axis, so a diagonal push moves once.
    const [sx, sy] = map.pad.stick(0)
    const pad = stickDir(sx, sy)
    const keyDir: Dir | null = map.held('navUp')
      ? 'up'
      : map.held('navDown')
        ? 'down'
        : map.held('navLeft')
          ? 'left'
          : map.held('navRight')
            ? 'right'
            : null
    const step = this.nav.update(dt, pad ?? keyDir)
    if (step) this.navigate(step)
    if (map.pressed('confirm')) this.activate()
    return true
  }

  private moveTab(dir: number): void {
    this.tab = (this.tab + dir + this.tabs.length) % this.tabs.length
    this.railIndex = 0
    this.focusId = null
    this.nav.reset()
    this.bump()
  }

  private navigate(dir: Dir): void {
    const g = this.graph
    if (!g) return
    // Left/right on a focused CONTROL adjusts it rather than moving away from
    // it. That is the console convention and it is what makes a slider usable
    // with a stick at all — there is no second axis to drag.
    if ((dir === 'left' || dir === 'right') && this.focusId?.startsWith('row:')) {
      const idx = Number(this.focusId.slice(4))
      const r = this.rows[idx]
      if (r?.kind === 'control' && this.adjust(r.control, dir === 'right' ? 1 : -1)) {
        this.bump()
        return
      }
    }
    const from = this.focusId ?? g.first()
    if (from === null) return
    const next = this.focusId === null ? from : g.next(from, dir)
    if (next !== null) {
      this.focusId = next
      this.focusRect = g.node(next)?.rect ?? null
      if (next.startsWith('rail:')) {
        this.railIndex = Number(next.slice(5))
        // Changing category rebuilds the rows under the cursor, so the focus
        // has to be re-seated against the new graph next paint.
        this.focusId = next
      }
      this.bump()
    }
  }

  private adjust(c: import('../settings/schema.view').Control, dir: number): boolean {
    switch (c.kind) {
      case 'choice': {
        const n = c.options.length
        if (n === 0) return false
        c.set((c.get() + dir + n) % n)
        return true
      }
      case 'slider': {
        const v = Math.max(c.min, Math.min(c.max, c.get() + dir * c.step))
        // Rounded to the step's own precision: floating accumulation turns a
        // 0.05 step into 0.15000000000000002 within three presses, and the
        // readout shows it.
        c.set(Number(v.toFixed(4)))
        return true
      }
      case 'toggle':
        c.set(!c.get())
        return true
      default:
        return false
    }
  }

  private activate(): void {
    if (!this.focusId) return
    if (this.focusId.startsWith('rail:')) {
      this.railIndex = Number(this.focusId.slice(5))
      this.bump()
      return
    }
    const idx = Number(this.focusId.slice(4))
    const r = this.rows[idx]
    if (!r) return
    if (r.kind === 'action') {
      r.run()
      this.bump()
      return
    }
    if (r.kind !== 'control') return
    if (r.control.kind === 'toggle') {
      r.control.set(!r.control.get())
      this.bump()
    } else if (r.control.kind === 'choice') {
      this.adjust(r.control, 1)
      this.bump()
    } else if (r.control.kind === 'rebind') {
      this.startCapture(r.control.action)
    }
  }

  // --- rebinding --------------------------------------------------------

  /**
   * Capture the next input and bind it.
   *
   * Listened for at the WINDOW in the capture phase, because this has to see
   * keys the game would otherwise treat as verbs, and it has to see them
   * before anything else does. Escape cancels; it is the one key that can
   * never be bound, which is fine because the browser eats it anyway.
   */
  private startCapture(action: string): void {
    this.capturing = action
    this.bump()
    const finish = (b: Binding | null): void => {
      if (b && this.capturing) this.map?.bindings.set(this.capturing, [b])
      this.stopCapture()
    }
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      finish(e.code === 'Escape' ? null : { device: 'key', code: e.code })
    }
    const onMouse = (e: MouseEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      finish({ device: 'mouse', code: e.button })
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onMouse, true)
    this.captureOff = () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onMouse, true)
    }
  }

  private stopCapture(): void {
    this.captureOff?.()
    this.captureOff = null
    if (this.capturing !== null) {
      this.capturing = null
      this.bump()
    }
  }

  /** The action map, handed over by the HUD once it exists. */
  private map: ActionMap | null = null
  setMap(m: ActionMap): void {
    this.map = m
  }

  // --- pointer ----------------------------------------------------------

  /** A click at these client coords. Returns true if the menu consumed it —
   *  which the input layer needs, or the click also grabs pointer lock and
   *  shuts the menu behind itself. */
  pointer(clientX: number, clientY: number, domRect: DOMRect): boolean {
    if (!this.open || !this.panel) return false
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return false
    const g = this.graph
    if (g) {
      const id = g.at(hit.x, hit.y)
      if (id !== null) {
        this.focusId = id
        this.focusRect = g.node(id)?.rect ?? null
        if (id.startsWith('tab:')) {
          this.tab = Number(id.slice(4))
          this.railIndex = 0
          this.focusId = null
        } else {
          this.activate()
        }
        this.bump()
      }
    }
    // Consumed either way: a click that lands on the panel and misses every
    // control is still a click on the menu, and letting it fall through to the
    // canvas would recapture the pointer.
    return true
  }

  // --- paint ------------------------------------------------------------

  /** Repaint if anything moved. Called every frame; does nothing most of them. */
  frame(device: DeviceKind): void {
    if (!this.open || !this.panel) return
    const tab = this.activeTab
    this.rows = tab.rows(this.railIndex)
    this.panel.paint(this.revOf(device), (ctx, w, h) => this.paint(ctx, w, h, device))
  }

  /** Everything that can change what is drawn, as one number. */
  private revOf(device: DeviceKind): number {
    let h = (this.rev * 31 + this.tab) * 31 + this.railIndex
    h = (h * 31 + (device === 'pad' ? 1 : 0)) | 0
    for (const s of [this.focusId ?? '', this.capturing ?? '']) {
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
    }
    // Values change under the menu without any input — a control the player is
    // not touching (fps, health) still has to repaint when it moves.
    for (const r of this.rows) {
      const s = r.kind === 'info' ? r.value : r.kind === 'control' ? valueText(r.control, device, this.map) : ''
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
    }
    return h
  }

  private paint(ctx: CanvasRenderingContext2D, w: number, h: number, device: DeviceKind): void {
    const tab = this.activeTab
    const chrome = menuChrome(w, h, this.tabs.length)

    // --- header: the wordmark and the tabs
    title(ctx, 'DEAD', chrome.header.x, chrome.header.y + TYPE.title, INK)
    chrome.tabs.forEach((r, i) => {
      const on = i === this.tab
      const focused = this.focusId === `tab:${i}`
      if (focused) outline(ctx, r, INK, 1, 2)
      label(ctx, this.tabs[i].label, r.x + SPACE.s2, r.y + TYPE.label + 4, on ? INK : INK_FAINT)
      // The live tab is marked by a full-ink rule under it and weight above.
      // That is the entire selection vocabulary — there is no hue to spend.
      if (on) rule(ctx, rect(r.x, r.y + r.h, r.w, 0), 'section')
    })
    rule(ctx, rect(chrome.header.x, chrome.header.y + chrome.header.h, chrome.header.w, 0), 'group')

    // --- rail
    const railRects = tab.rail.length > 0 ? rowsIn(chrome.rail, tab.rail.length) : []
    railRects.forEach((r, i) => {
      const on = i === this.railIndex
      const focused = this.focusId === `rail:${i}`
      const state = rowChrome(ctx, r, { selected: on, focused })
      name(ctx, tab.rail[i], r.x + SPACE.s3, r.y + r.h / 2 + 5, r.w - SPACE.s4, state)
    })

    // --- content column, minus the character well
    let content = chrome.content
    if (tab.rail.length === 0) content = rect(chrome.rail.x, chrome.rail.y, chrome.content.x + chrome.content.w - chrome.rail.x, chrome.rail.h)
    if (tab.well) {
      const wellRect = rect(
        content.x + tab.well.x * content.w,
        content.y + tab.well.y * content.h,
        tab.well.w * content.w,
        tab.well.h * content.h,
      )
      // Nothing is painted inside the well — the dimmed world shows through it
      // and the camera has turned to put the pawn there. A rule frames it so
      // the hole reads as deliberate.
      rule(ctx, wellRect, 'group')
      label(ctx, 'Operative', wellRect.x, wellRect.y + TYPE.label + SPACE.s3, INK_FAINT)
      content = rect(
        content.x + (tab.well.x + tab.well.w) * content.w + SPACE.s4,
        content.y,
        content.w * (1 - tab.well.w) - SPACE.s4,
        content.h,
      )
    }

    const capacity = rowCapacity(content)
    const shown = this.rows.slice(0, capacity)
    this.rowRects = rowsIn(content, shown.length)
    shown.forEach((r, i) => {
      const rr = this.rowRects[i]
      if (!rr) return
      this.paintRow(ctx, rr, r, i, device)
    })

    // --- footer: the prompts, resolved for the ACTIVE device
    this.paintFooter(ctx, chrome, device)

    // --- focus graph, rebuilt from what was actually drawn, so navigation can
    //     never disagree with the picture.
    const focusable = shown.map((r) => !isFocusable(r))
    const f = menuFocus(chrome, railRects, this.rowRects, { rowDisabled: focusable })
    this.graph = f.graph
    this.focusId = f.graph.reseat(this.focusId, this.focusRect ?? undefined)
    this.focusRect = this.focusId ? (f.graph.node(this.focusId)?.rect ?? null) : null
  }

  private paintRow(
    ctx: CanvasRenderingContext2D,
    r: Rect,
    model: MenuRow,
    index: number,
    device: DeviceKind,
  ): void {
    const focused = this.focusId === `row:${index}`
    if (model.kind === 'note') {
      // Group headings and empty states share this: quiet, unfocusable, and a
      // rule so the eye still reads a break.
      sectionHead(ctx, rect(r.x, r.y + r.h - TYPE.label - 6, r.w, 0), model.text, 'group')
      return
    }
    const state = rowChrome(ctx, r, { focused, selected: false })
    const { label: labelRect, value: valueRect } = controlRow(r)
    const baseline = r.y + r.h / 2 + 5

    if (model.kind === 'info') {
      name(ctx, model.label, labelRect.x + SPACE.s3, baseline, labelRect.w, 'available')
      value(ctx, model.value, valueRect.x + valueRect.w - SPACE.s3, baseline, INK, 'right')
      return
    }
    if (model.kind === 'action') {
      name(ctx, model.label, labelRect.x + SPACE.s3, baseline, labelRect.w, state)
      if (model.hint) value(ctx, model.hint, valueRect.x + valueRect.w - SPACE.s3, baseline, INK_FAINT, 'right')
      return
    }

    const c = model.control
    name(ctx, c.label, labelRect.x + SPACE.s3, baseline, labelRect.w, state)
    if (c.kind === 'choice') {
      // A segmented strip rather than a dropdown, so the whole range is
      // readable at a glance while it is swept against the frame time.
      const opts = c.options
      const cellW = valueRect.w / Math.max(1, opts.length)
      opts.forEach((opt, i) => {
        const on = i === c.get()
        const cell = rect(valueRect.x + i * cellW, r.y + 6, cellW, r.h - 12)
        if (on) railFill(ctx, cell)
        drawClipped(ctx, opt, cell.x + cell.w / 2, baseline, cell.w - 6, {
          font: font('value', on ? 'strong' : 'normal'),
          fill: on ? INK : INK_FAINT,
          align: 'center',
        })
      })
      return
    }
    if (c.kind === 'toggle') {
      value(ctx, c.get() ? 'On' : 'Off', valueRect.x + valueRect.w - SPACE.s3, baseline, c.get() ? INK : INK_FAINT, 'right')
      return
    }
    if (c.kind === 'slider') {
      const track = rect(valueRect.x, r.y + r.h / 2 - 2, valueRect.w - 74, 4)
      const t = (c.get() - c.min) / Math.max(1e-6, c.max - c.min)
      ctx.fillStyle = 'rgba(242, 246, 248, 0.10)'
      ctx.fillRect(track.x, track.y, track.w, track.h)
      ctx.fillStyle = INK
      ctx.fillRect(track.x, track.y, track.w * Math.max(0, Math.min(1, t)), track.h)
      value(ctx, c.format(c.get()), valueRect.x + valueRect.w - SPACE.s3, baseline, INK, 'right')
      return
    }
    // rebind
    const capturing = this.capturing === c.action
    const text = capturing ? 'Press any key…' : (this.map?.glyph(c.action, device) || 'Unbound')
    value(
      ctx,
      text,
      valueRect.x + valueRect.w - SPACE.s3,
      baseline,
      capturing ? INK : this.map?.glyph(c.action, device) ? INK : INK_FAINT,
      'right',
    )
  }

  private paintFooter(ctx: CanvasRenderingContext2D, chrome: MenuChrome, device: DeviceKind): void {
    rule(ctx, chrome.footer, 'group')
    const y = chrome.footer.y + chrome.footer.h - 6
    let x = chrome.footer.x
    const prompt = (action: string, text: string): void => {
      const glyph = this.map?.glyph(action, device) ?? ''
      if (!glyph) return
      const gw = label(ctx, glyph, x, y, INK)
      x += gw + SPACE.s2
      const tw = drawClipped(ctx, text, x, y, 200, { font: font('label'), fill: INK_FAINT })
      x += tw + SPACE.s4
    }
    prompt('confirm', 'Select')
    prompt('back', 'Close')
    prompt('tabPrev', 'Prev')
    prompt('tabNext', 'Next')
  }
}

function valueText(
  c: import('../settings/schema.view').Control,
  device: DeviceKind,
  map: ActionMap | null,
): string {
  switch (c.kind) {
    case 'choice':
      return String(c.get())
    case 'toggle':
      return c.get() ? '1' : '0'
    case 'slider':
      return c.format(c.get())
    case 'rebind':
      return map?.glyph(c.action, device) ?? ''
  }
}

export { bindingLabel }
