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

import { NavRepeat, hash, panelAt, rect, segments, stickDir, type Dir, type FocusGraph, type Panel, type Rect, type UiSurface } from '@schizo/ui'
import { PadCapture, isHandheld, type ActionMap, type Binding, type DeviceKind } from '@schizo/client'
import {
  clampOffset,
  menuChrome,
  focusIdOf,
  menuFocus,
  parseFocus,
  entryFocus,
  choiceCell,
  choiceCellAt,
  choiceDots,
  choiceFits,
  STRIP_INSET,
  sliderTrack,
  dragTo,
  scrollThumb,
  withScrollGutter,
  withSubtabs,
  pageTo,
  readableColumn,
  revealNext,
  rowCapacity,
  rowsIn,
  ROW_STEP,
  controlRow,
} from '../layout/menu.view'
import { menuFrame } from '../layout/scale.view'
import { isFocusable, type MenuRow, type TabModel } from './tabs.view'
import { INK, INK_DIM, INK_FAINT, SPACE, TRACK, TRACKING, TYPE } from '../tokens.view'
import { label, name, promptStrip, railFill, row as rowChrome, rule, sectionHead, title, value } from '../paint/chrome.view'
import { paintMenuIcon } from '../hud/menu-button.view'
import { drawClipped } from '@schizo/ui'
import { font } from '../tokens.view'
import { playUi } from '../sfx.view'
import { smooth } from '../title/layout.view'

/**
 * Rows a wheel notch moves.
 *
 * One row per notch is what this had and it is why a long list felt like it
 * could not be scrolled: a Controls page runs to fifty-odd rows, so reaching
 * the Menu group meant forty separate flicks. Three is the browser's own default
 * for a text line and it is the number every mouse in the world has taught its
 * owner to expect.
 */
const WHEEL_ROWS = 3

/**
 * How far a finger must travel before the menu decides what it is doing.
 *
 * In PANEL space, which is design pixels — the panel is magnified to fill the
 * screen, so a threshold in screen pixels would mean a different gesture on
 * every device. 10 is a little under the device's own 16 px tap slop measured
 * at scale 1: a press that has not moved enough to stop being a tap has not
 * moved enough to be a scroll either, and the two tests should not disagree in
 * the band between them.
 */
const TOUCH_INTENT_PX = 10

/**
 * Seconds the panel takes to MATERIALISE on open (ADR 0122): coverage up and
 * a 3 % settle in scale. It also carried a sweep of light across the body,
 * which went with the body itself (that ADR's addendum) — the timing did not
 * follow it out, because the settle was always the part doing the work.
 * Under 0.3 it is a flicker; over 0.4 the player is waiting for a menu.
 * Closing is instant — a way out should not make you watch it leave.
 */
const REVEAL_S = 0.32

/** What the footer offers, in order. Resolved per device by the strip. */
const PROMPTS: ReadonlyArray<readonly [string, string]> = [
  ['confirm', 'Select'],
  ['back', 'Close'],
  ['tabPrev', 'Prev'],
  ['tabNext', 'Next'],
]

/** The stacked shape's character well: a band across the top of the rows
 *  rather than a column beside them — a portrait phone has height to give
 *  and no width. Fraction of the content's height. */
const WELL_STACKED_H = 0.36

/**
 * Which sub-tab a device opens on, matched against the page's own LABEL.
 *
 * A label match rather than an index, because the shell knows nothing about
 * what a page holds — Controls happens to be a page per device today, and the
 * strip is a general mechanism. A category whose pages are not devices simply
 * matches nothing and opens on its first page, which is the right answer.
 */
const DEVICE_PAGE: Record<DeviceKind, RegExp> = {
  kbm: /keyboard|mouse/i,
  pad: /gamepad|controller/i,
}

export class MenuShell {
  private panel: Panel | null = null
  open = false
  private tab = 0
  private railIndex = 0
  /**
   * The selected sub-tab of the current rail category (ADR 0022).
   *
   * Reset wherever `railIndex` moves, and seeded from the ACTIVE DEVICE the
   * first time a category with a strip is shown — a player who has just picked
   * up a controller and gone looking for their deadzone should not have to
   * find the tab as well. `subSeeded` is what keeps that a default rather than
   * a correction: once the player has chosen a page, moving the mouse must not
   * take it away again.
   */
  private subIndex = 0
  private subSeeded = false
  /** The sub-tab strip's segments, kept for the pointer. */
  private subRects: Rect[] = []
  private focusId: string | null = null
  private focusRect: Rect | null = null
  private graph: FocusGraph | null = null
  private rowRects: Rect[] = []
  private rows: readonly MenuRow[] = []
  /**
   * First VISIBLE index of each list.
   *
   * Without these the layout's clip rule silently ate content: the Keybinds
   * category is sixteen rows, eleven fit on a desktop and four on a landscape
   * phone, and the rest were simply not drawn and not reachable by any input.
   * "Nothing reflows" means a row never MOVES under the player — it does not
   * mean a row may be unreachable.
   */
  private rowOffset = 0
  private railOffset = 0
  /** A scrollbar thumb being dragged, and where inside it the grab started. */
  private grab: { which: 'row' | 'rail'; dy: number } | null = null
  /**
   * The finger currently on the menu, and what it turned out to be doing.
   *
   * Null between gestures and null for a mouse, which has its own three
   * listeners and needs none of this — a pointer that can hover, and whose
   * wheel is a separate device, never has to guess whether a movement was a
   * scroll or a scrub.
   */
  private touch: {
    /** Where it landed, in panel space. */
    x0: number
    y0: number
    /** Undecided until it has moved far enough to say which it is. */
    kind: 'undecided' | 'scroll' | 'slider'
    which: 'row' | 'rail'
    /** The list's offset when the finger landed — the drag is measured against
     *  this, not accumulated, so a slow drag cannot drift. */
    offset0: number
    /** Which visible row it landed on, or −1. */
    row: number
  } | null = null
  /** Set when a drag ends, so the `click` that follows does not also page. */
  private swallowClick = false
  /** Rail rows actually drawn — the window size navigation scrolls against. */
  private railCount = 0
  /** The scrollbar strips, kept so a click on one can page the list. Null when
   *  the list fits and no bar was drawn. */
  private rowBar: Rect | null = null
  private railBar: Rect | null = null
  /** Set by confirm on a rail category: move focus into the content as soon as
   *  the layout knows which rows that category actually has. */
  private enterRows = false
  private readonly nav = new NavRepeat()
  /** Non-null while a rebind row is waiting for the next input. */
  private capturing: string | null = null
  /** Which device the open capture will accept. */
  private captureDevice: DeviceKind = 'kbm'
  private captureOff: (() => void) | null = null
  private readonly padCapture = new PadCapture()
  /** The last bind that landed on top of another verb, shown on its own row
   *  until the player rebinds something else. */
  private conflict: { action: string; with: string[] } | null = null
  private rev = 1
  /** The materialise, 0..1 — 1 once the panel is fully there. */
  private reveal = 1

  constructor(
    private readonly surface: UiSurface,
    private readonly tabs: readonly TabModel[],
  ) {}

  /** Built lazily: the menu is the largest texture in the app and most
   *  sessions never open it. */
  private ensure(): Panel {
    if (!this.panel) {
      this.panel = this.surface.panel({
        // Placeholders: `responsive` re-derives all three from the viewport on
        // every resize, so these only matter for the frame before the first one.
        cssW: 1200,
        cssH: 700,
        anchor: 'center',
        // The deepest bow on the surface. The readouts bow less because a bend
        // costs legibility on a number you read mid-fight; the menu is read
        // standing still, and the bend is what makes it feel like a thing in
        // the world rather than a page.
        bow: 0.3,
        // FLAT, no pitch (it had −2°). The mark in this panel's corner and the
        // HUD's corner button must project to the SAME pixels or the icon jumps
        // on open — and a tilt moves a corner off its layout by DIST/(DIST+dz),
        // ~15 px at the top-left of a frame-sized panel. Both are flat now, and
        // a bowed panel's corners sit exactly at DIST (`layoutPanel`), so the
        // two boxes coincide. The bow carries the depth; the pitch was not
        // doing anything the bow does not.
        // The frame less the corner mark's margin, inside the safe area — so
        // the panel's top-left corner IS the mark's square (`menuMarkSlot`).
        responsive: (fw, fh, insets) => menuFrame(fw, fh, insets, isHandheld()),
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

  /**
   * Open ON a tab, by id — the title screen's way in (ADR 0119): its Settings
   * and Account rows are this shell's own tabs, opened where the row said,
   * rather than a second copy of either screen. Unknown id: the tab it was on.
   */
  openOn(id: string): void {
    const i = this.tabs.findIndex((t) => t.id === id)
    if (i >= 0) this.selectTab(i)
    this.setOpen(true)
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
      // Materialise from nothing — unless the viewer asked for less motion,
      // in which case the panel is simply there.
      this.reveal = this.surface.prefersReducedMotion ? 1 : 0
      p.setReveal(smooth(this.reveal))
      this.bump()
      playUi('open')
    } else {
      playUi('no')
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
    if (this.reveal < 1 && this.panel) {
      this.reveal = Math.min(1, this.reveal + dt / REVEAL_S)
      this.panel.setReveal(smooth(this.reveal))
    }
    // A capture owns input entirely — every key, click and button is a
    // candidate binding rather than a menu verb. It used to `return true` and
    // do nothing else, which made it a TRAP on a controller: the keyboard and
    // mouse listeners were the only way to finish, so a pad player who opened a
    // rebind row was stuck in it with no pad input that could get them out.
    if (this.capturing !== null) {
      this.pollCapture(dt, map)
      return true
    }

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

  /**
   * Move the rail, and reset everything that belongs to the OLD category.
   *
   * One helper for four call sites (tab switch, nav, scroll, click), because a
   * stale `subIndex` is the failure this shape exists to prevent: leave the
   * Gamepad page of Controls, land on Graphics with `subIndex` 1, and a
   * category that has no page 1 shows nothing at all.
   */
  private setRail(index: number): void {
    this.railIndex = index
    // A new category is a new list and a new set of pages: start both at the
    // top rather than at whatever the last one happened to be left on.
    this.rowOffset = 0
    this.subIndex = 0
    this.subSeeded = false
  }

  /** This category's sub-tab labels, or none. */
  private subLabels(): readonly string[] {
    return this.activeTab.subtabs?.(this.railIndex) ?? []
  }

  /** Show a sub-tab. Marked SEEDED, so the active-device default stops
   *  overriding a choice the player has now made for themselves. */
  private selectSub(index: number): void {
    const n = this.subLabels().length
    if (n === 0) return
    const next = Math.max(0, Math.min(n - 1, index))
    if (next === this.subIndex) return
    this.subIndex = next
    this.subSeeded = true
    // A different page is a different list: start it at the top rather than at
    // whatever offset the last one was scrolled to.
    this.rowOffset = 0
    this.bump()
  }

  private moveTab(dir: number): void {
    this.selectTab((this.tab + dir + this.tabs.length) % this.tabs.length)
  }

  /**
   * Show a tab. The one path — LB/RB, confirm on a focused tab, and a click all
   * come through here, so they cannot drift into three slightly different
   * resets.
   *
   * `keepFocus` holds the focus on the tab bar, which is what the player who
   * navigated UP to the bar and pressed confirm means: they are browsing tabs
   * and want to keep browsing. LB/RB and a click both drop focus instead —
   * neither of those put the player on the bar in the first place.
   */
  private selectTab(index: number, keepFocus = false): void {
    const next = Math.max(0, Math.min(this.tabs.length - 1, index))
    const moved = next !== this.tab
    this.tab = next
    this.setRail(0)
    this.railOffset = 0
    this.focusId = keepFocus ? focusIdOf('tab', this.tab) : null
    this.focusRect = null
    this.nav.reset()
    this.bump()
    if (moved) playUi('nav')
  }

  private navigate(dir: Dir): void {
    const g = this.graph
    if (!g) return
    // Left/right on a focused CONTROL adjusts it rather than moving away from
    // it. That is the console convention and it is what makes a slider usable
    // with a stick at all — there is no second axis to drag.
    const here = parseFocus(this.focusId)
    if ((dir === 'left' || dir === 'right') && here?.kind === 'row') {
      const r = this.rows[this.rowOffset + here.index]
      if (r?.kind === 'control' && this.adjust(r.control, dir === 'right' ? 1 : -1)) {
        this.bump()
        playUi('nav')
        return
      }
    }
    // At the edge of a WINDOWED list, scroll rather than wrap.
    //
    // Wrapping is right when the whole list is on screen and actively wrong
    // when it is not: it jumps the player back to the top past content they
    // have never seen. Caught live — the rail showed four of six categories on
    // a landscape phone, holding DOWN cycled those four forever, and Keybinds
    // and HUD were unreachable by any input. Both lists need this; the first
    // cut only gave it to the rows.
    if (dir === 'down' || dir === 'up') {
      const scrolled =
        here?.kind === 'row'
          ? this.scrollList(dir, here.index, this.rowRects.length, this.rows.length, 'row')
          : here?.kind === 'rail'
            ? this.scrollList(dir, here.index, this.railCount, this.activeTab.rail.length, 'rail')
            : false
      if (scrolled) {
        playUi('nav')
        return
      }
    }
    // `entryFocus`, not `g.first()`: the latter is the top-left node and that
    // is always a tab, so the first press on a fresh screen used to jump up
    // into the tab bar instead of into the page.
    const from = this.focusId ?? entryFocus(g)
    if (from === null) return
    const next = this.focusId === null ? from : g.next(from, dir)
    if (next !== null) {
      this.focusId = next
      this.focusRect = g.node(next)?.rect ?? null
      const to = parseFocus(next)
      if (to?.kind === 'rail') {
        this.setRail(this.railOffset + to.index)
      } else if (to?.kind === 'sub') {
        // SELECTION FOLLOWS FOCUS, exactly as it does one level left on the
        // rail — a sub-tab is a refinement WITHIN a page, not a jump to a
        // different one, so arriving on it should show it. The top tab bar
        // deliberately does not work this way (it needs confirm) because
        // switching tabs is the bigger move; this is the smaller one, and
        // making a pad player press A after navigating to a two-item strip is
        // a step that buys nothing.
        this.selectSub(to.index)
      }
      this.bump()
      playUi('nav')
    }
  }

  /**
   * Step a windowed list by one when focus is already at its edge.
   *
   * Returns true if it scrolled, in which case focus stays on the same VISIBLE
   * row and the content under it changes — which is what makes a long list feel
   * like it is moving past a fixed cursor rather than the cursor racing away.
   */
  private scrollList(dir: Dir, visible: number, shown: number, total: number, which: 'row' | 'rail'): boolean {
    const offset = which === 'row' ? this.rowOffset : this.railOffset
    // A row is skippable (group headings are not focusable); a rail entry never
    // is. One call for both, because the difference between the two lists is
    // entirely this predicate — and the row half is where the bug lived: an
    // edge test written as "focus is on the last VISIBLE row" can never fire
    // when that row is a heading, which is most of the time on a page that
    // opens with one.
    const step = revealNext(
      dir === 'down' ? 1 : -1,
      { offset, visible, shown, total },
      which === 'row' ? (i) => { const r = this.rows[i]; return r !== undefined && isFocusable(r) } : () => true,
    )
    if (step === null) return false

    if (which === 'row') {
      this.rowOffset = step.offset
    } else {
      this.railOffset = step.offset
      // The rail's SELECTION follows its focus, so scrolling it also changes
      // which category is showing — and a new category starts at the top.
      this.setRail(step.offset + step.visible)
    }
    // Focus follows to where the target LANDED. It used to stay put and let
    // the content slide under it, which is right when the step is one row and
    // wrong once the window can move by more than that: the cursor would end
    // up on whatever happened to arrive under it, heading included.
    this.focusId = focusIdOf(which, step.visible)
    // Row rects are fixed SLOTS — slot 3 is slot 3 whatever the list is
    // scrolled to — so the rect is known without waiting for the repaint. The
    // rail's visible index never changes here (its entries are all focusable,
    // so the step is always one), which is why it keeps the rect it had.
    if (which === 'row') this.focusRect = this.rowRects[step.visible] ?? this.focusRect
    this.bump()
    return true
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

  /**
   * A click ON a slider's track sets it to that position.
   *
   * Sliders were the one control kind a mouse could not work at all: `activate`
   * answers for toggles, choices and rebinds, and simply returned for a slider,
   * so clicking "Look sensitivity" did nothing and the only way to move any of
   * the six sliders was the arrow keys. Nothing said so — the row highlighted,
   * accepted the click, and stayed where it was.
   *
   * Position rather than a step, because that is what a track affords: the bar
   * is drawn as a proportion, so clicking two-thirds along it means two-thirds.
   * Snapped to the control's own step, so a click cannot produce a value the
   * arrow keys could never reach.
   *
   * Returns false for anything that is not a slider, or for a click that landed
   * on the row but off the track — the label half is not a scrubbing surface.
   */
  private setSliderAt(rowIndex: number, panelX: number, grabbed = false): boolean {
    const model = this.rows[this.rowOffset + rowIndex]
    const rr = this.rowRects[rowIndex]
    if (!model || !rr || model.kind !== 'control' || model.control.kind !== 'slider') return false
    const track = sliderTrack(rr)
    // A track is 4 px tall and would be a cruel target at its literal height,
    // so the WHOLE row height is live over the track's horizontal span. Missing
    // a slider you are plainly pointing at is worse than a slightly generous
    // grab.
    // …unless the finger already HAS the slider. Once a scrub is under way the
    // ends of the track are the ends of the range, not the edges of a target:
    // dragging past them pegs the value, which is what every slider a thumb has
    // ever touched does. `t` below is clamped, so pegging is all that happens.
    if (!grabbed && (panelX < track.x || panelX > track.x + track.w)) return false
    const c = model.control
    const t = Math.max(0, Math.min(1, (panelX - track.x) / Math.max(1e-6, track.w)))
    const raw = c.min + t * (c.max - c.min)
    const stepped = c.min + Math.round((raw - c.min) / c.step) * c.step
    c.set(Number(Math.max(c.min, Math.min(c.max, stepped)).toFixed(4)))
    return true
  }

  /**
   * A click ON a cell of a choice strip picks THAT option.
   *
   * The counterpart of `setSliderAt`, and it closes the same class of hole. A
   * choice row painted as a segmented strip was hit-tested as one row: every
   * click ran `adjust(+1)`, so getting from `Golden` to `Neon` meant clicking
   * `Neon` four times and watching the value land on three other moods first.
   * The control looked like buttons and behaved like a spinner.
   *
   * Pointer-only, deliberately. `activate` still steps by one for `confirm`,
   * because a gamepad has no pointer and stepping is the only thing a button
   * CAN mean there — this adds what a mouse affords without taking away what a
   * pad needs.
   *
   * Returns false for anything that is not a choice, and for a click on the
   * label half, so the caller can fall through to `activate`.
   */
  private setChoiceAt(rowIndex: number, panelX: number): boolean {
    const model = this.rows[this.rowOffset + rowIndex]
    const rr = this.rowRects[rowIndex]
    if (!model || !rr || model.kind !== 'control' || model.control.kind !== 'choice') return false
    const c = model.control
    // A NARROW row draws one value, not a strip of cells — there is no cell
    // under the finger to pick, so the tap falls through to `activate`, which
    // steps the choice by one exactly as a pad's confirm does.
    if (!choiceFits(rr, c.options.length)) return false
    const i = choiceCellAt(rr, c.options.length, panelX)
    if (i < 0) return false
    c.set(i)
    return true
  }

  private activate(): void {
    const at = parseFocus(this.focusId)
    if (!at) return
    // The mark is the way out (ADR 0122) — the same square that opened it.
    if (at.kind === 'mark') {
      this.setOpen(false)
      return
    }
    // A FOCUSED TAB IS SELECTABLE. LB/RB cycle the bar, but the tabs are in the
    // focus graph and draw a focus outline, so navigating up into one and
    // pressing confirm has to do the obvious thing — and it used to fire a
    // settings row instead, because `'tab:'` and `'row:'` are the same length
    // and the row branch read the index straight out of it.
    if (at.kind === 'tab') {
      this.selectTab(at.index, true)
      return
    }
    if (at.kind === 'sub') {
      this.selectSub(at.index)
      return
    }
    if (at.kind === 'rail') {
      // CONFIRM ON A CATEGORY ENTERS IT. Moving focus down the rail already
      // switches which category is showing (the rail's selection follows its
      // focus), so confirm doing only that was a button that visibly did
      // nothing — you pressed A on "Controls", the screen did not change,
      // and the only way in was to guess that RIGHT was the way in.
      this.setRail(this.railOffset + at.index)
      // The rows for the new category do not exist yet — `frame` recomputes
      // them and `paint` rebuilds the graph — so the move is deferred to the
      // layout, where "the first row that can actually take focus" is a
      // question with an answer. A note (a section heading) is not focusable,
      // and the first row of a category is often exactly that.
      this.enterRows = true
      this.bump()
      playUi('ok')
      return
    }
    const r = this.rows[this.rowOffset + at.index]
    if (!r) return
    if (r.kind === 'action') {
      r.run()
      this.bump()
      playUi('ok')
      return
    }
    if (r.kind !== 'control') return
    if (r.control.kind === 'toggle') {
      r.control.set(!r.control.get())
      this.bump()
      playUi('ok')
    } else if (r.control.kind === 'choice') {
      this.adjust(r.control, 1)
      this.bump()
      playUi('ok')
    } else if (r.control.kind === 'rebind') {
      this.startCapture(r.control.action, r.control.device)
      playUi('ok')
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
  private startCapture(action: string, device: DeviceKind): void {
    this.capturing = action
    this.captureDevice = device
    this.padCapture.reset()
    this.conflict = null
    this.bump()
    // DEVICE-LOCKED (ADR 0022). The row lives on a device's page, shows that
    // device's binding, and now accepts only that device's input — so a rebind
    // can no longer change something the row it was started from cannot draw.
    // A pad's triggers rest near zero rather than at it, so an unlocked
    // capture on the keyboard page could be finished by a drifting controller
    // sitting on a desk.
    const onKey = (e: KeyboardEvent): void => {
      // Escape cancels on BOTH pages. It is the one key that can never be
      // bound (the browser eats it), and on the pad page it is the only cancel
      // a keyboard owner has — leaving them the 5 s timeout would be worse
      // than what this replaced.
      if (e.code === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this.finishCapture(null)
        return
      }
      if (device !== 'kbm') return
      e.preventDefault()
      e.stopPropagation()
      this.finishCapture({ device: 'key', code: e.code })
    }
    const onMouse = (e: MouseEvent): void => {
      if (device !== 'kbm') return
      e.preventDefault()
      e.stopPropagation()
      this.finishCapture({ device: 'mouse', code: e.button })
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onMouse, true)
    this.captureOff = () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onMouse, true)
    }
  }

  /** The pad's half of a capture, and the deadline. Polled from `update`
   *  because a gamepad fires no events for a listener to hang off. */
  private pollCapture(dt: number, map: ActionMap): void {
    // A KEYBOARD capture has nothing to poll and no deadline to run: its
    // listeners end it, Escape included. Ticking the pad's clock here would
    // print a countdown on a row that does not expire, and repaint every frame
    // to animate it.
    if (this.captureDevice !== 'pad') return
    const b = this.padCapture.poll(map.pad, dt)
    if (b) {
      this.finishCapture(b)
      return
    }
    // The timeout is the pad's only cancel — see `CAPTURE_TIMEOUT`. Repainting
    // every frame while it counts down is the one place this UI does that, and
    // it is worth it: a screen that says "press any key" with no way out and no
    // sign of time passing is indistinguishable from a freeze.
    if (this.padCapture.expired) {
      playUi('no')
      this.stopCapture()
    }
    else this.bump()
  }

  private finishCapture(b: Binding | null): void {
    const action = this.capturing
    if (b && action && this.map) {
      // Per DEVICE, not wholesale. `set(action, [b])` silently deleted the
      // other device's binding for the same verb — rebinding Jump on the
      // keyboard threw away its `A` button — and the row shows the glyph for
      // the device you are holding, so nothing on screen ever said so.
      this.map.bindings.rebind(action, b)
      // Reported, not refused. A conflict is worth knowing about and is
      // sometimes exactly what the player meant; refusing the bind would leave
      // them staring at a row that ignored them.
      const clash = this.map.bindings.conflicts(action, b, this.map.all)
      this.conflict = clash.length > 0 ? { action, with: clash.map((c) => c.label) } : null
      if (this.conflict) playUi('no')
    } else {
      playUi('no')
    }
    this.stopCapture()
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

  /**
   * A click on either scrollbar strip pages that list — the classic
   * above-the-thumb / below-the-thumb behaviour.
   *
   * Paging rather than jumping to where the click landed: a windowed list here
   * moves past a fixed cursor, and teleporting the content most of a list away
   * loses the reader's place in a way a page does not.
   */
  private pageBars(px: number, py: number): boolean {
    const inBar = (bar: Rect | null): boolean =>
      bar !== null && px >= bar.x - SPACE.s2 && px <= bar.x + bar.w + SPACE.s2 && py >= bar.y && py <= bar.y + bar.h
    if (inBar(this.rowBar)) {
      const thumb = scrollThumb(this.rowBar!, this.rowOffset, this.rowRects.length, this.rows.length)
      if (thumb) {
        this.rowOffset = pageTo(thumb, py, this.rowOffset, this.rowRects.length, this.rows.length)
        this.bump()
      }
      return true
    }
    if (inBar(this.railBar)) {
      const total = this.activeTab.rail.length
      const thumb = scrollThumb(this.railBar!, this.railOffset, this.railCount, total)
      if (thumb) {
        this.railOffset = pageTo(thumb, py, this.railOffset, this.railCount, total)
        this.bump()
      }
      return true
    }
    return false
  }

  /**
   * The wheel turned over an open menu: scroll whichever list is under the
   * cursor.
   *
   * Returns true when it consumed the wheel, which is what stops the game
   * camera zooming behind the screen. It scrolls rather than moving focus,
   * which is the distinction the whole windowed-list design already makes: the
   * list moves past a fixed cursor.
   *
   * WHICHEVER LIST, not always the rows. A Controls page runs to fifty-odd
   * rows and the rail can outgrow its window too, and a wheel that only ever
   * moves one of two visible lists is a wheel that appears broken half the
   * time — the player is pointing at the thing they want to move.
   *
   * The position is optional because a wheel event does not carry one on every
   * path; with none, the rows are the better guess (they are the longer list,
   * and the one a mouse could not otherwise reach past).
   */
  wheel(dir: number, clientX?: number, clientY?: number, domRect?: DOMRect): boolean {
    if (!this.open || this.capturing !== null) return false
    const overRail =
      clientX !== undefined && clientY !== undefined && domRect !== undefined && this.railBar !== null
        ? this.isOverRail(clientX, clientY, domRect)
        : false
    const step = dir * WHEEL_ROWS
    if (overRail) this.scrollTo('rail', this.railOffset + step)
    else this.scrollTo('row', this.rowOffset + step)
    // Consumed even when it did not move: the wheel landed on the menu, and
    // letting it fall through at the end of a list would zoom the camera the
    // player cannot see.
    return true
  }

  /** Is this client point in the rail's column (its list OR its bar)? The
   *  rail's own rect is not kept, so the bar's x span plus the list to its
   *  left is what defines the column. */
  private isOverRail(clientX: number, clientY: number, domRect: DOMRect): boolean {
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel || this.railBar === null) return false
    return hit.x <= this.railBar.x + this.railBar.w
  }

  /** Move a windowed list, clamped, repainting only if it actually moved. */
  private scrollTo(which: 'row' | 'rail', to: number): void {
    const [shown, total] =
      which === 'row'
        ? [this.rowRects.length, this.rows.length]
        : [this.railCount, this.activeTab.rail.length]
    const next = Math.max(0, Math.min(Math.max(0, total - shown), to))
    if (which === 'row' ? next === this.rowOffset : next === this.railOffset) return
    if (which === 'row') this.rowOffset = next
    else this.railOffset = next
    this.bump()
  }

  /**
   * Mouse pressed: if it landed on a scrollbar THUMB, take hold of it.
   *
   * Dragging is what "scrollbar" means to a mouse, and it was the one thing
   * these bars could not do — the wheel was dead (the input layer's wheel
   * listener was gated on pointer lock, which the menu releases by opening),
   * so a long list left clicking the track to page as the only route, one
   * window at a time.
   *
   * Only the thumb grabs. A press on the TRACK still pages on release, which
   * is the classic behaviour and the reason the two are different gestures.
   */
  grabBar(clientX: number, clientY: number, domRect: DOMRect): boolean {
    if (!this.open || !this.panel || this.capturing !== null) return false
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return false
    for (const which of ['row', 'rail'] as const) {
      const bar = which === 'row' ? this.rowBar : this.railBar
      if (bar === null) continue
      const [shown, total] =
        which === 'row'
          ? [this.rowRects.length, this.rows.length]
          : [this.railCount, this.activeTab.rail.length]
      const thumb = scrollThumb(bar, which === 'row' ? this.rowOffset : this.railOffset, shown, total)
      if (!thumb) continue
      if (hit.x < bar.x - SPACE.s2 || hit.x > bar.x + bar.w + SPACE.s2) continue
      if (hit.y < thumb.y || hit.y > thumb.y + thumb.h) continue
      this.grab = { which, dy: hit.y - thumb.y }
      return true
    }
    return false
  }

  /** Mouse moved while holding a thumb. */
  dragBar(clientX: number, clientY: number, domRect: DOMRect): void {
    const g = this.grab
    if (!g || !this.panel) return
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return
    const bar = g.which === 'row' ? this.rowBar : this.railBar
    if (bar === null) return
    const [shown, total] =
      g.which === 'row'
        ? [this.rowRects.length, this.rows.length]
        : [this.railCount, this.activeTab.rail.length]
    this.scrollTo(g.which, dragTo(bar, hit.y, g.dy, shown, total))
  }

  /** True while a thumb is held — the pointer belongs to the bar, not to
   *  hover. */
  get dragging(): boolean {
    return this.grab !== null
  }

  /** Mouse released. Swallows the CLICK that follows a grab, or letting go on
   *  the track would page the list you just finished dragging. */
  releaseBar(): void {
    if (this.grab === null) return
    this.grab = null
    this.swallowClick = true
  }

  // --- touch --------------------------------------------------------------

  /**
   * A finger landed on the menu.
   *
   * It decides nothing yet beyond the two things it must decide now — which
   * list is under it, and where it started — because what a touch MEANS is not
   * known until it either moves or does not. A tap activates (through the
   * ordinary {@link pointer} path, so a finger and a click cannot do different
   * things to the same row); a drag scrolls or scrubs.
   */
  touchPress(clientX: number, clientY: number, domRect: DOMRect): void {
    this.touch = null
    if (!this.open || !this.panel || this.capturing !== null) return
    // A thumb that landed on a scrollbar thumb drags the bar — the mouse's own
    // path, which already owns the whole gesture once it has hold of one.
    if (this.grabBar(clientX, clientY, domRect)) return
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return
    const which = this.railBar !== null && this.isOverRail(clientX, clientY, domRect) ? 'rail' : 'row'
    const row = this.rowUnder(hit.x, hit.y)
    this.touch = {
      x0: hit.x,
      y0: hit.y,
      // A slider row is the only place a gesture is AMBIGUOUS: across is the
      // value, down is the list. Everywhere else the answer is already known.
      kind: row !== null && this.isSliderRow(row) ? 'undecided' : 'scroll',
      which,
      offset0: which === 'rail' ? this.railOffset : this.rowOffset,
      row: row ?? -1,
    }
    // Focus follows the finger, for the same reason it follows the cursor: the
    // row you are touching is the row that lights up. A phone has no hover to
    // do it on the way in, so the press is the only moment there is.
    this.hover(clientX, clientY, domRect)
  }

  /**
   * The finger moved.
   *
   * **Direction decides, once, past a slop radius.** Deciding on the first
   * pixel makes a slider impossible to scroll past (every press wobbles a
   * little, and half of those wobbles are sideways); never deciding makes it
   * impossible to set. The threshold is the same order as the tap slop the
   * device uses, and for the same reason — a pressed thumb rolls.
   */
  touchDrag(clientX: number, clientY: number, domRect: DOMRect): void {
    const g = this.touch
    if (!g || !this.panel) return
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return
    const dx = hit.x - g.x0
    const dy = hit.y - g.y0
    if (g.kind === 'undecided') {
      if (Math.hypot(dx, dy) < TOUCH_INTENT_PX) return
      g.kind = Math.abs(dx) > Math.abs(dy) ? 'slider' : 'scroll'
    }
    if (g.kind === 'slider') {
      if (this.setSliderAt(g.row, hit.x, true)) this.bump()
      return
    }
    // DIRECT MANIPULATION: the list goes where the finger goes. Measured from
    // where the finger landed against the offset it landed on, so the content
    // stays under the thumb — an accumulated step would drift away from it over
    // a long drag and feel like a conveyor belt rather than a page.
    this.scrollTo(g.which, g.offset0 - Math.round(dy / ROW_STEP))
  }

  /** The finger lifted. The activating tap, if it was one, arrives separately
   *  — the input layer sends it through {@link pointer} straight after this,
   *  exactly as a `mouseup` is followed by a `click`. */
  touchEnd(): void {
    this.touch = null
    this.releaseBar()
  }

  /** Which VISIBLE row is at this panel point, if any. Asked of the focus
   *  graph rather than of `rowRects`, so a press can never land on a row the
   *  keyboard would refuse to focus. */
  private rowUnder(panelX: number, panelY: number): number | null {
    const id = this.graph?.at(panelX, panelY) ?? null
    const at = parseFocus(id)
    return at?.kind === 'row' ? at.index : null
  }

  private isSliderRow(index: number): boolean {
    const r = this.rows[this.rowOffset + index]
    return r?.kind === 'control' && r.control.kind === 'slider'
  }

  /**
   * The pointer moved. Focus follows it, so a mouse user can SEE what they are
   * about to click.
   *
   * Without this the menu had exactly one hover state in it — the menu button —
   * and every row, tab and category was a blind click: the focus outline moved
   * only on a press or on a nav key, so the mouse had no way to ask "what is
   * this" before committing. It is also what makes the two devices agree, since
   * hover and focus are now the same state rather than two ideas about where
   * the player is looking.
   *
   * Deliberately does NOT select anything — a hovered category is focused, not
   * opened. Pointing at a thing is not choosing it.
   */
  hover(clientX: number, clientY: number, domRect: DOMRect): void {
    if (!this.open || !this.panel || this.capturing !== null) return
    const g = this.graph
    if (!g) return
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return
    const id = g.at(hit.x, hit.y)
    if (id === null || id === this.focusId) return
    this.focusId = id
    this.focusRect = g.node(id)?.rect ?? null
    this.bump()
  }

  /** A click at these client coords. Returns true if the menu consumed it —
   *  which the input layer needs, or the click also grabs pointer lock and
   *  shuts the menu behind itself. */
  pointer(clientX: number, clientY: number, domRect: DOMRect): boolean {
    if (!this.open || !this.panel) return false
    // A PRESS WHILE A CAPTURE IS OPEN CANCELS IT, and that is a phone fix. The
    // keyboard's capture ends on a key and the pad's on a timeout; a finger has
    // neither, so a tapped rebind row was a trap with no way out of it. A mouse
    // never reaches this line — its `mousedown` finishes the capture before the
    // click arrives — so the rebind gesture is unchanged where it works.
    if (this.capturing !== null) {
      this.stopCapture()
      return true
    }
    // A drag just ended on this button. The release already left the list
    // where the player put it; paging now would undo it.
    if (this.swallowClick) {
      this.swallowClick = false
      return true
    }
    const hit = panelAt(this.surface, clientX, clientY, domRect)
    if (!hit || hit.panel !== this.panel) return false
    // A scrollbar is checked BEFORE the focus graph: it is not a focusable
    // node (nothing should be able to navigate onto it with a stick — the
    // stick already scrolls by walking off the end of the list) but it is
    // absolutely a control to a pointer.
    if (this.pageBars(hit.x, hit.y)) return true
    const g = this.graph
    if (g) {
      const id = g.at(hit.x, hit.y)
      if (id !== null) {
        this.focusId = id
        this.focusRect = g.node(id)?.rect ?? null
        const at = parseFocus(id)
        if (at?.kind === 'tab') this.selectTab(at.index)
        else if (at?.kind === 'sub') {
          this.selectSub(at.index)
          playUi('nav')
        } else if (at?.kind === 'row' && (this.setSliderAt(at.index, hit.x) || this.setChoiceAt(at.index, hit.x))) {
          playUi('ok')
        } else this.activate()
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
    // THE STRIP OPENS ON THE DEVICE IN YOUR HANDS. A player who has just
    // picked up a controller and gone looking for their deadzone should not
    // have to find the tab as well. Once only, per category: after the player
    // has chosen a page, brushing the mouse must not take it back.
    const subs = this.subLabels()
    if (!this.subSeeded && subs.length > 1) {
      const want = subs.findIndex((l) => DEVICE_PAGE[device]?.test(l) ?? false)
      if (want > 0) this.subIndex = want
      this.subSeeded = true
    }
    this.rows = tab.rows(this.railIndex, this.subIndex)
    this.panel.paint(this.revOf(device), (ctx, w, h) => this.paint(ctx, w, h, device))
  }

  /** Everything that can change what is drawn, as one number. */
  private revOf(device: DeviceKind): number {
    return hash(
      this.rev,
      this.tab,
      this.railIndex,
      this.subIndex,
      this.rowOffset,
      this.railOffset,
      device,
      this.focusId,
      this.capturing,
      // Values change under the menu without any input — a control the player
      // is not touching (fps, health) still has to repaint when it moves.
      ...this.rows.map((r) =>
        r.kind === 'info'
          ? r.value
          : r.kind === 'control'
            ? valueText(r.control, this.map)
            : // An action's hint is live state (the stick offset reads back the
              // result of pressing the row above it), so it belongs in the rev
              // exactly as a control's value does — or the row shows the answer
              // to the previous press until something else happens to move.
              r.kind === 'action'
              ? (r.hint ?? '')
              : '',
      ),
    )
  }


  private paint(ctx: CanvasRenderingContext2D, w: number, h: number, device: DeviceKind): void {
    const tab = this.activeTab
    const touch = isHandheld()
    // Prompts name keys and buttons. A thumb has neither — unless a pad is in
    // the player's hands, in which case its glyphs are exactly what to show.
    const chrome = menuChrome(w, h, this.tabs.length, {
      touch,
      footer: !touch || device === 'pad',
      catCount: tab.rail.length,
      tabChars: this.tabs.map((t) => t.label.length),
      catChars: tab.rail.map((l) => l.length),
    })

    // --- the mark: the header's leading square, and the way out. The HUD's
    //     corner button is hidden while the menu is up; this is the same icon
    //     in the same box (ADR 0122), lit while focus is on it.
    const markLit = this.focusId === focusIdOf('mark', 0)
    ctx.save()
    ctx.translate(chrome.mark.x, chrome.mark.y)
    paintMenuIcon(ctx, chrome.mark.w, chrome.mark.h, { hover: markLit, active: true })
    ctx.restore()

    // --- header: the wordmark, then (wide) the tabs, sharing a baseline.
    const headBase = chrome.header.y + chrome.header.h / 2 + TYPE.title / 2 - 3
    title(ctx, 'DEAD', chrome.header.x, headBase, INK)
    this.paintTabs(ctx, chrome.tabs, chrome.mode === 'stacked' ? STRIP_INSET : SPACE.s2)
    // The separator spans the WHOLE panel, mark included — a rule that started
    // where the wordmark does would read as a mistake.
    rule(ctx, rect(chrome.headerFull.x, chrome.headerFull.y + chrome.headerFull.h, chrome.headerFull.w, 0), 'group')
    if (chrome.tabStrip) rule(ctx, rect(chrome.tabStrip.x, chrome.tabStrip.y + chrome.tabStrip.h, chrome.tabStrip.w, 0), 'row')

    // --- the categories: a windowed rail when wide, a strip when stacked.
    let railRects: readonly Rect[]
    if (chrome.mode === 'wide') {
      const railCol = withScrollGutter(chrome.rail)
      const railCap = tab.rail.length > 0 ? rowCapacity(railCol.list) : 0
      this.railOffset = clampOffset(this.railOffset, this.railIndex, railCap, tab.rail.length)
      const railShown = tab.rail.slice(this.railOffset, this.railOffset + railCap)
      const rects = rowsIn(railCol.list, railShown.length)
      rects.forEach((r, i) => {
        const abs = this.railOffset + i
        const state = rowChrome(ctx, r, { selected: abs === this.railIndex, focused: this.focusId === focusIdOf('rail', i) })
        name(ctx, railShown[i], r.x + SPACE.s3, r.y + r.h / 2 + 5, r.w - SPACE.s4, state)
      })
      this.railBar = scrollbar(ctx, railCol.bar, this.railOffset, railCap, tab.rail.length)
      this.railCount = rects.length
      railRects = rects
    } else {
      // Every category is on screen as a segment — the strip shrinks its cells
      // and clips its labels rather than windowing, because a phone's thumb
      // has no wheel and a strip you have to scroll to see is a strip you do
      // not know is there. Selection follows focus here as it does on the rail.
      this.railOffset = 0
      this.railBar = null
      this.railCount = chrome.cats.length
      chrome.cats.forEach((r, i) => {
        const on = i === this.railIndex
        rowChrome(ctx, r, { focused: this.focusId === focusIdOf('rail', i) })
        this.paintSegment(ctx, r, tab.rail[i] ?? '', on, STRIP_INSET)
      })
      if (chrome.catStrip) rule(ctx, rect(chrome.catStrip.x, chrome.catStrip.y + chrome.catStrip.h, chrome.catStrip.w, 0), 'group')
      railRects = chrome.cats
    }

    // --- content column, minus the character well
    let content = chrome.content
    if (chrome.mode === 'wide' && tab.rail.length === 0) {
      content = rect(chrome.rail.x, chrome.rail.y, chrome.content.x + chrome.content.w - chrome.rail.x, chrome.rail.h)
    }
    if (tab.well) {
      // Wide: the well is the column the tab asked for. Stacked: a band across
      // the top, because a portrait phone has height to give and no width.
      const wellRect =
        chrome.mode === 'wide'
          ? rect(content.x + tab.well.x * content.w, content.y + tab.well.y * content.h, tab.well.w * content.w, tab.well.h * content.h)
          : rect(content.x, content.y, content.w, content.h * WELL_STACKED_H)
      // Nothing is painted inside the well — the camera has turned to put the
      // pawn in it, and a rule is what frames it. There is no body to lift out
      // of the way any more (`setClear` went with the glass, ADR 0122's
      // addendum): a bare panel is already nothing but its marks.
      rule(ctx, wellRect, 'group')
      label(ctx, 'Operative', wellRect.x, wellRect.y + TYPE.label + SPACE.s3, INK_FAINT)
      content =
        chrome.mode === 'wide'
          ? rect(content.x + (tab.well.x + tab.well.w) * content.w + SPACE.s4, content.y, content.w * (1 - tab.well.w) - SPACE.s4, content.h)
          : rect(content.x, wellRect.y + wellRect.h + SPACE.s3, content.w, content.h - wellRect.h - SPACE.s3)
    }

    // --- sub-tab strip, off the top of the content column
    const subs = this.subLabels()
    const sub = withSubtabs(content, subs.length, touch)
    this.subRects = [...sub.segs]
    sub.segs.forEach((r, i) => {
      if (this.focusId === focusIdOf('sub', i)) rowChrome(ctx, r, { focused: true })
      this.paintSegment(ctx, r, subs[i] ?? '', i === this.subIndex)
    })
    if (subs.length > 0) rule(ctx, rect(sub.strip.x, sub.strip.y + sub.strip.h, content.w, 0), 'group')
    content = sub.list

    // Bounded to a readable measure. The panel fills the screen; a row does
    // not — see `MAX_ROW_W`.
    const col = withScrollGutter(readableColumn(content))
    const capacity = rowCapacity(col.list)
    this.rowOffset = Math.max(0, Math.min(this.rowOffset, this.rows.length - capacity))
    const shown = this.rows.slice(this.rowOffset, this.rowOffset + capacity)
    this.rowRects = rowsIn(col.list, shown.length)
    shown.forEach((r, i) => {
      const rr = this.rowRects[i]
      if (!rr) return
      this.paintRow(ctx, rr, r, i)
    })
    this.rowBar = scrollbar(ctx, col.bar, this.rowOffset, capacity, this.rows.length)

    // --- footer: the prompts, resolved for the ACTIVE device
    if (chrome.footer.h > 0) promptStrip(ctx, chrome.footer, PROMPTS, (a) => this.map?.glyph(a, device) ?? '')

    // --- focus graph, rebuilt from what was actually drawn, so navigation can
    //     never disagree with the picture.
    // `rowDisabled`, not `focusable` — the flag is the NEGATION, and the old
    // name said the opposite of what it held.
    const rowDisabled = shown.map((r) => !isFocusable(r))
    const f = menuFocus(chrome, railRects, this.rowRects, { rowDisabled, subRects: this.subRects })
    this.graph = f.graph
    if (this.enterRows) {
      this.enterRows = false
      // The first row that can actually take focus. `graph.has` is the test
      // because the graph drops disabled nodes entirely, so this skips the
      // section heading a category usually opens with. An empty category has
      // none, and focus honestly stays where it was.
      const into = f.rowIds.find((id) => f.graph.has(id))
      if (into !== undefined) this.focusId = into
    }
    // Only reseat an EXISTING focus. `reseat(null)` does not mean "leave it
    // null" — it answers `first()`, the top-most/left-most node, which in this
    // layout is always a TAB. So clearing focus on a tab switch handed the
    // outline straight to HOME, and on a mouse you saw it flash there and then
    // jump away as the next `mousemove` re-focused whatever was under the
    // cursor. Only a mouse showed it, because only a mouse has a hover to
    // correct it.
    if (this.focusId !== null) this.focusId = f.graph.reseat(this.focusId, this.focusRect ?? undefined)
    this.focusRect = this.focusId ? (f.graph.node(this.focusId)?.rect ?? null) : null
  }

  /**
   * The tab row. Labels are CLIPPED to their cell — a strip squeezed by a
   * narrow frame used to print five names through each other, which is the
   * one thing a row of tabs must never do. The live tab is marked by a
   * full-ink rule under it and weight above; the others sit a tier down, not
   * two — INK_FAINT at 11 px over a lit world was a whisper.
   */
  private paintTabs(ctx: CanvasRenderingContext2D, tabs: readonly Rect[], inset: number): void {
    tabs.forEach((r, i) => {
      if (this.focusId === focusIdOf('tab', i)) rowChrome(ctx, r, { focused: true })
      this.paintSegment(ctx, r, this.tabs[i]?.label ?? '', i === this.tab, inset)
    })
  }

  /** One cell of a tab, category or sub-tab strip: a tracked micro-cap,
   *  clipped to the cell, ruled under when live. The same selection vocabulary
   *  at every level — a rule under the live one and weight on its label. The
   *  inset is the caller's: a stacked strip has no width to spend on air. */
  private paintSegment(ctx: CanvasRenderingContext2D, r: Rect, text: string, on: boolean, inset: number = SPACE.s2): void {
    drawClipped(ctx, text.toUpperCase(), r.x + inset, r.y + r.h / 2 + 4, Math.max(1, r.w - inset * 2), {
      font: font('label', 'strong'),
      fill: on ? INK : INK_DIM,
      tracking: TRACKING,
    })
    if (on) rule(ctx, rect(r.x, r.y + r.h, r.w, 0), 'section')
  }

  private paintRow(ctx: CanvasRenderingContext2D, r: Rect, model: MenuRow, index: number): void {
    const focused = this.focusId === focusIdOf('row', index)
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
      const opts = c.options
      if (!choiceFits(r, opts.length)) {
        // NARROW (a portrait phone): the value alone, and a position track
        // under it — the meter idiom saying "third of six" without an arrow.
        // A tap on the row steps it (`setChoiceAt` declines, `activate` steps).
        value(ctx, opts[c.get()] ?? '', valueRect.x + valueRect.w - SPACE.s3, baseline, INK, 'right')
        segments(ctx, choiceDots(r), opts.length, c.get() + 1, INK, TRACK, 2)
        return
      }
      // A segmented strip rather than a dropdown, so the whole range is
      // readable at a glance while it is swept against the frame time.
      opts.forEach((opt, i) => {
        const on = i === c.get()
        // THE SAME rectangle `setChoiceAt` hit-tests against — the strip is a
        // row of targets, and two spellings of a target put the click off the
        // ink (the note on `sliderTrack` learned this the hard way).
        const cell = choiceCell(r, i, opts.length)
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
      // The SAME rectangle `setSliderAt` hit-tests against — two spellings put
      // the grab a few pixels off the ink.
      const track = sliderTrack(r)
      const t = (c.get() - c.min) / Math.max(1e-6, c.max - c.min)
      ctx.fillStyle = TRACK
      ctx.fillRect(track.x, track.y, track.w, track.h)
      ctx.fillStyle = INK
      ctx.fillRect(track.x, track.y, track.w * Math.max(0, Math.min(1, t)), track.h)
      value(ctx, c.format(c.get()), valueRect.x + valueRect.w - SPACE.s3, baseline, INK, 'right')
      return
    }
    // rebind
    const capturing = this.capturing === c.action
    // ONE DEVICE PER ROW (ADR 0022), because the row now lives on that
    // device's page. This used to print both — "W · L Stick ↑" — and the
    // argument for it was that a one-device row could not show you that you
    // had just overwritten the other device's binding. That hazard is gone:
    // `rebind()` replaces per device CLASS, so the two halves are independent
    // and a row hides nothing by showing only its own.
    const bound = this.map?.glyph(c.action, c.device) ?? ''
    // The countdown is the PAD's, and only the pad's: the timeout exists
    // because a controller has no Escape (`CAPTURE_TIMEOUT`). A keyboard
    // capture ends on any key including Escape, so printing a number there
    // would be a deadline that never moves.
    const text = capturing
      ? c.device === 'pad'
        ? `Press a button… ${Math.ceil(this.padCapture.remaining())}`
        : 'Press a key…'
      : bound || 'Unbound'
    value(
      ctx,
      text,
      valueRect.x + valueRect.w - SPACE.s3,
      baseline,
      capturing || bound ? INK : INK_FAINT,
      'right',
    )
    // The clash is drawn under the LABEL rather than beside the glyphs: the
    // value cell is where the player is looking for what they just bound, and
    // clipping the warning off the end of it is how a warning stops existing.
    if (this.conflict?.action === c.action) {
      label(ctx, `also ${this.conflict.with.join(', ')}`, r.x + SPACE.s3, baseline + TYPE.label + 2, INK_FAINT)
    }
  }
}

/**
 * What a rebind row shows: BOTH devices, one string.
 *
 * One function because it is drawn AND folded into the repaint rev, and those
 * two had drifted apart within an hour of being written — the painter joined
 * with ' · ' and the rev with '|', which happened to be equivalent until it
 * would not have been. A row whose rev omits part of what it draws is stale
 * until something unrelated moves it, which is the worst way for a UI to be
 * wrong.
 *
 * Both devices, because a row showing only the device you happen to be holding
 * cannot show you that you have just overwritten the other one — the surface
 * that made the wholesale-replace bug invisible.
 */
function valueText(c: import('../settings/schema.view').Control, map: ActionMap | null): string {
  switch (c.kind) {
    case 'choice':
      return String(c.get())
    case 'toggle':
      return c.get() ? '1' : '0'
    case 'slider':
      return c.format(c.get())
    case 'rebind':
      // The SAME string the row draws, for the same device. Keying the repaint
      // on anything less than what is painted is how a row goes stale.
      return map?.glyph(c.action, c.device) ?? ''
  }
}

/**
 * A windowed list's scrollbar. Returns the bar STRIP so a click on it can page
 * the list, or null when everything fits and nothing was drawn.
 *
 * This replaced `moreMark`, a short faint rule at the cut edge that said
 * "there is more" and nothing else — not how much, not where you were in it,
 * which on a sixteen-row keybind list showing four is most of the question.
 *
 * The mark is the SLIDER's idiom turned on its side, which is why it needs no
 * new vocabulary: a channel at `TRACK` and a thumb at full ink, sized to the
 * fraction visible and placed at the fraction scrolled. An arrow or a chevron
 * would be the obvious glyph and neither exists anywhere else in this
 * language; a proportional bar already does.
 */
function scrollbar(
  ctx: CanvasRenderingContext2D,
  bar: Rect,
  offset: number,
  shown: number,
  total: number,
): Rect | null {
  const thumb = scrollThumb(bar, offset, shown, total)
  if (!thumb) return null
  ctx.fillStyle = TRACK
  ctx.fillRect(bar.x, bar.y, bar.w, bar.h)
  // INK_DIM, not INK: a list one row longer than its window has a thumb the
  // height of the column, and at full ink that is the brightest mark on the
  // panel — a bar, not a scrollbar. The dim tier says "available".
  ctx.fillStyle = INK_DIM
  ctx.fillRect(thumb.x, thumb.y, thumb.w, thumb.h)
  return bar
}
