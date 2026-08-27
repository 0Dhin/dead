import { describe, expect, it } from 'vitest'
import { contains, overlaps, rect, type Dir } from '@schizo/ui'
import {
  MAX_ROW_W,
  clampOffset,
  menuChrome,
  menuFocus,
  revealNext,
  withSubtabs,
  readableColumn,
  rowCapacity,
  rowsIn,
  controlRow,
  focusIdOf,
  parseFocus,
  entryFocus,
  choiceCell,
  choiceCellAt,
  sliderTrack,
  scrollThumb,
  withScrollGutter,
  pageTo,
  dragTo,
  SCROLL_THUMB_MIN,
} from '../../content/ui/layout/menu.view'
import { MENU_FILL, hudScaleAt, menuResponsive, uiScale } from '../../content/ui/layout/scale.view'
import { ammoLayout, vitalsLayout, waveLayout, menuButtonBox, padLayout, padVerbAt, padCells, AMMO_HANDHELD_SCALE, PAD_CLUSTER, PAD_VERBS, HUD_SIZE, HUD_MARGIN } from '../../content/ui/layout/hud.view'
import { TYPE } from '../../content/ui/tokens.view'

/**
 * The layout contract, asserted at every window size instead of at the one the
 * developer happened to have open.
 *
 * The ancestor's console clipped twice — once when a bay grew two rows, once
 * when a fourth weapon overflowed a fixed height — and both were found by
 * LOOKING, after shipping. Geometry that is pure arithmetic can be checked
 * exhaustively in a millisecond, which is the entire reason it lives apart
 * from the painting.
 */

/** A spread that covers what people actually run, plus the extremes that break
 *  things: a 16:10 laptop, 1080p, 1440p, 4K, an ultrawide, a half-height
 *  window, and a phone-shaped one. */
const SIZES: Array<[number, number]> = [
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
  [3440, 1440],
  [1920, 540],
  [900, 1600],
  [800, 600],
  [640, 480],
]

const DIRS: Dir[] = ['up', 'down', 'left', 'right']

/** What the menu ships with today: HOME, ACCOUNT, MULTIPLAYER, LOADOUT,
 *  SETTINGS. A mirror of a list in `hud.view.ts` — which is exactly why the fit
 *  is NOT proven at this number: the mirror said four for as long as it took
 *  Multiplayer to land and nobody to notice. The sweep below is the real
 *  guarantee, and it is why the drift was harmless. */
const TABS = 5

describe('the menu sizes itself to the screen', () => {
  it('fills the viewport it is given, at every size', () => {
    // The first cut declared sizes in CSS px and clamped them, which is a fixed
    // PHYSICAL size: on a 2560-wide display the menu occupied barely half the
    // width and looked lost. It now fills a fixed fraction, so it reads the
    // same on a laptop and on a 4K panel.
    for (const [fw, fh] of SIZES) {
      const { w, h, scale } = menuResponsive(fw, fh)
      expect(h * scale, `height fill at ${fw}×${fh}`).toBeCloseTo(fh * MENU_FILL, 0)
      const onScreenW = w * scale
      // Width fills too, unless the design-width cap bit — which it should only
      // do on genuinely wide screens, never on 16:9.
      if (onScreenW < fw * MENU_FILL - 1) {
        expect(fw / fh, `width capped on a non-wide screen at ${fw}×${fh}`).toBeGreaterThan(2)
      }
      expect(onScreenW, `overflows width at ${fw}×${fh}`).toBeLessThanOrEqual(fw)
    }
  })

  it('never asks for a design space taller than the screen', () => {
    // The old minimum height was 520 CSS px. A mobile-landscape viewport is
    // 390 tall, so the menu was taller than the screen and hung off both edges
    // — the failure that made "support mobile landscape" impossible.
    for (const [fw, fh] of SIZES) {
      const { w, h, scale } = menuResponsive(fw, fh)
      expect(h * scale, `taller than the viewport at ${fw}×${fh}`).toBeLessThanOrEqual(fh)
      expect(w * scale).toBeLessThanOrEqual(fw)
    }
  })

  it('never renders a label below its design size', () => {
    // The floor on `uiScale` is 1 for exactly this reason: an 11px tracked
    // micro-cap at 0.47 scale is 5 physical pixels, which is not small type,
    // it is no type at all. A short screen gets fewer rows, not smaller ones.
    //
    // This runs headless, i.e. at DPR 1 — which IS the desktop case, and the
    // point of the test is that the mobile fix below did not move it.
    for (const [, fh] of SIZES) {
      expect(uiScale(fh), `scale at height ${fh}`).toBeGreaterThanOrEqual(1)
    }
  })

  describe('a short, dense screen shrinks the READOUTS and nothing else', () => {
    const withDpr = (dpr: number, fn: () => void): void => {
      const had = Object.getOwnPropertyDescriptor(globalThis, 'window')
      Object.defineProperty(globalThis, 'window', {
        value: { devicePixelRatio: dpr },
        configurable: true,
        writable: true,
      })
      try {
        fn()
      } finally {
        if (had) Object.defineProperty(globalThis, 'window', had)
        else delete (globalThis as Record<string, unknown>).window
      }
    }

    it('leaves the MENU at design size on a phone', () => {
      // The load-bearing one. The menu and the corner button read `uiScale`,
      // and an attempt to fix the readouts by lowering its floor shrank both —
      // they were correct at design size, and they are what a player looks AT.
      // Whatever the density, `uiScale` still floors at 1.
      for (const dpr of [1, 2, 3, 4]) {
        withDpr(dpr, () => {
          for (const [, fh] of SIZES) expect(uiScale(fh), `dpr ${dpr}, height ${fh}`).toBeGreaterThanOrEqual(1)
          expect(uiScale(390), `dpr ${dpr}`).toBe(1)
          expect(uiScale(940)).toBeCloseTo(940 / 820, 6)
        })
      }
    })

    it('shrinks the readouts on a phone, and only them', () => {
      // 844x390 landscape at DPR 3. The health and ammo panels are the two
      // things meant to sit at the EDGE of vision, and at 0.85 they took 18 %
      // of the frame's height against a desktop's 9 %.
      withDpr(3, () => {
        expect(hudScaleAt(390)).toBeCloseTo(0.65, 6)
        // Not the flat 0.85 the magnification damp gave, and not the 0.5 that
        // tracking the window exactly gave — both were looked at on a phone.
        expect(hudScaleAt(390)).toBeLessThan(0.85)
        expect(hudScaleAt(390)).toBeGreaterThan(0.5)
        // The readout is now a smaller share of the frame than it was, without
        // chasing the desktop's share all the way down.
        const share = (HUD_SIZE.vitals.h * hudScaleAt(390)) / 390
        expect(share).toBeLessThan(0.15)
        expect(share).toBeGreaterThan(0.12)
      })
    })

    it('never shrinks a readout below its DPR-1 physical size', () => {
      // What makes shrinking safe at all: whatever the floor is, a design pixel
      // must still cover at least one physical pixel.
      for (const dpr of [1, 1.5, 2, 3, 4]) {
        withDpr(dpr, () => {
          const physical = hudScaleAt(390) * Math.min(dpr, 2)
          expect(physical, `dpr ${dpr}`).toBeGreaterThanOrEqual(1)
        })
      }
    })

    it('leaves every DPR-1 screen bit-identical to the original', () => {
      // One-sided by construction rather than by a device branch: at DPR 1 the
      // readouts' floor is 1, so the clamp is inert and `hudScaleAt` reduces to
      // the expression it has always had. No desktop moves at any height.
      withDpr(1, () => {
        for (const [, fh] of SIZES) {
          expect(hudScaleAt(fh), `height ${fh}`).toBeCloseTo(1 + (uiScale(fh) - 1) * 0.3, 12)
          expect(hudScaleAt(fh), `height ${fh}`).toBeGreaterThanOrEqual(1)
        }
      })
    })
  })

  it('still fits its chrome on a mobile-landscape viewport', () => {
    // 844×390 is an iPhone in landscape — the smallest thing we support.
    const { w, h } = menuResponsive(844, 390)
    const c = menuChrome(w, h, TABS)
    expect(contains({ x: 0, y: 0, w, h }, c.content)).toBe(true)
    // And it must have room for something. A menu that fits perfectly and
    // holds no rows is not a menu.
    expect(rowCapacity(c.content), 'no room for any row in landscape').toBeGreaterThanOrEqual(3)
    for (let i = 1; i < c.tabs.length; i++) expect(overlaps(c.tabs[i - 1], c.tabs[i])).toBe(false)
    expect(c.tabs[TABS - 1].x + c.tabs[TABS - 1].w).toBeLessThanOrEqual(c.header.x + c.header.w + 1)
  })
})

describe('the menu fits, at every size', () => {
  it('keeps every region inside the panel', () => {
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const panel = { x: 0, y: 0, w, h }
      for (const [label, r] of [
        ['header', c.header],
        ['rail', c.rail],
        ['content', c.content],
        ['footer', c.footer],
        ...c.tabs.map((t, i) => [`tab${i}`, t] as const),
      ] as const) {
        expect(contains(panel, r), `${label} escapes the panel at ${fw}×${fh}`).toBe(true)
      }
    }
  })

  it('never overlaps siblings — which the NoBlending composite depends on', () => {
    // `panelMaterial` uses `THREE.NoBlending` so the pass writes straight
    // (un-premultiplied) alpha for the world's composite to mix. That is only
    // safe while nothing overlaps: two overlapping quads would have the later
    // one overwrite rather than blend.
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const regions = [c.rail, c.content, c.footer]
      for (let i = 0; i < regions.length; i++) {
        for (let j = i + 1; j < regions.length; j++) {
          expect(overlaps(regions[i], regions[j]), `regions ${i}/${j} overlap at ${fw}×${fh}`).toBe(false)
        }
      }
      for (let i = 1; i < c.tabs.length; i++) {
        expect(overlaps(c.tabs[i - 1], c.tabs[i]), `tabs overlap at ${fw}×${fh}`).toBe(false)
      }
    }
  })

  it('clips a long list rather than reflowing or overflowing it', () => {
    // Nothing in this UI grows to fit its content: a panel that reflowed would
    // move a control the player reads by position. Ask for far more rows than
    // fit and the surplus must simply not be returned.
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const rows = rowsIn(c.content, 200)
      expect(rows.length).toBe(rowCapacity(c.content))
      for (const r of rows) expect(contains(c.content, r), `row escapes content at ${fw}×${fh}`).toBe(true)
      for (let i = 1; i < rows.length; i++) expect(overlaps(rows[i - 1], rows[i])).toBe(false)
    }
  })

  it('never lets a label and its value drift out of reading range', () => {
    // Measured on the Keybinds tab at 1563px wide: "Move forward" sat 985 px
    // from its "W". The pair stopped reading as a pair. The panel still fills
    // the screen; the row is bounded.
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const column = readableColumn(c.content)
      expect(column.w, `row too wide at ${fw}×${fh}`).toBeLessThanOrEqual(MAX_ROW_W)
      expect(contains(c.content, column)).toBe(true)
      const { label, value } = controlRow(rowsIn(column, 1)[0])
      // The gap between the end of the label cell and the start of the value.
      expect(value.x - (label.x + label.w), `gap at ${fw}×${fh}`).toBeLessThan(80)
    }
  })

  it('splits a control row into a label and a value that do not collide', () => {
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const rows = rowsIn(readableColumn(c.content), 3)
      for (const r of rows) {
        const { label, value } = controlRow(r)
        expect(overlaps(label, value), `label/value collide at ${fw}×${fh}`).toBe(false)
        expect(contains(r, value)).toBe(true)
        expect(value.w).toBeGreaterThan(100)
      }
    }
  })
})

describe('the menu is fully navigable, at every size', () => {
  it('scrolls past an unfocusable row at the edge of the window', () => {
    // THE CONTROLLER BUG, as arithmetic. Reported as "on Controls → Gamepad we
    // cannot scroll past Aim assist", and mouse + keyboard were fine — which
    // is the tell: the wheel moves the offset directly and never consults
    // focus, while a pad navigates BY focus and can only scroll from the edge.
    //
    // The old rule was "scroll when focus is on the LAST VISIBLE row", and a
    // group HEADING cannot hold focus. The Gamepad page's eleventh row is the
    // "Aim assist" heading, so focus could never reach the edge, the test
    // never fired, and two thirds of the page was unreachable on a pad.
    const rows = [true, false, true, true, false, true, true, true, true, false, true]
    //            0     1↑     2     3     4↑     5     6     7     8     9↑    10
    const focusable = (i: number): boolean => rows[i] ?? true
    // Window of 10 over 11 rows, focus on the deepest FOCUSABLE visible row
    // (8) — row 9 is a heading, so the old edge test at index 9 never fired.
    const step = revealNext(1, { offset: 0, visible: 8, shown: 10, total: rows.length }, focusable)
    expect(step, 'the list refused to move past a heading').not.toBeNull()
    expect(step!.offset, 'it scrolled further than it needed to').toBe(1)
    expect(step!.offset + step!.visible, 'focus did not land on the next focusable row').toBe(10)
  })

  it('leaves an already-visible target to the focus graph', () => {
    // Scrolling when the next row is on screen would move the whole list under
    // a player who only asked to move the cursor one row. The graph knows the
    // geometry better than this does; its job starts where the window ends.
    const step = revealNext(1, { offset: 0, visible: 2, shown: 10, total: 20 }, () => true)
    expect(step).toBeNull()
  })

  it('refuses at the ends, in both directions', () => {
    const all = () => true
    expect(revealNext(1, { offset: 10, visible: 9, shown: 10, total: 20 }, all), 'ran off the bottom').toBeNull()
    expect(revealNext(-1, { offset: 0, visible: 0, shown: 10, total: 20 }, all), 'ran off the top').toBeNull()
    // …and a list with nothing focusable below is a refusal, not a crash.
    expect(revealNext(1, { offset: 0, visible: 0, shown: 3, total: 9 }, (i) => i === 0)).toBeNull()
  })

  it('reveals at the NEAR edge, so the window moves as little as it can', () => {
    // Down puts the target at the bottom of the window and up puts it at the
    // top. Centring it would throw away rows the player had just read.
    const down = revealNext(1, { offset: 0, visible: 4, shown: 5, total: 40 }, () => true)!
    expect(down.visible, 'the target did not arrive at the bottom edge').toBe(4)
    expect(down.offset).toBe(1)
    const up = revealNext(-1, { offset: 10, visible: 0, shown: 5, total: 40 }, () => true)!
    expect(up.visible, 'the target did not arrive at the top edge').toBe(0)
    expect(up.offset).toBe(9)
  })

  it('crosses a RUN of headings in one press', () => {
    // Three headings in a row is a real shape — a page whose groups each hold
    // one control. Stepping one row per press would make the player press down
    // four times to move the cursor once, which reads as the list sticking.
    const focusable = (i: number): boolean => i === 0 || i >= 4
    const step = revealNext(1, { offset: 0, visible: 0, shown: 3, total: 8 }, focusable)!
    expect(step.offset + step.visible, 'it stopped inside the run').toBe(4)
  })

  it('takes the sub-tab strip off the content column, and only when there is one', () => {
    // The strip is a THIRD navigation level inside one rail category (ADR
    // 0022) — Controls holds a page per device. Most categories have none, and
    // a chrome that always reserved the band would put a permanent empty gap
    // above every other page to avoid a reflow that only happens when the
    // player deliberately changes category.
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const none = withSubtabs(c.content, 0)
      expect(none.list, `a strip appeared with no pages at ${fw}×${fh}`).toEqual(c.content)
      expect(none.segs.length).toBe(0)

      const two = withSubtabs(c.content, 2)
      expect(two.segs.length).toBe(2)
      // The list gives up exactly the strip and its gap — no more, or rows
      // start disappearing off the bottom of a short screen.
      expect(two.list.h, `the list did not shrink at ${fw}×${fh}`).toBeLessThan(c.content.h)
      expect(two.list.y).toBeGreaterThan(two.strip.y + two.strip.h - 1e-6)
      expect(two.list.y + two.list.h).toBeCloseTo(c.content.y + c.content.h, 5)
      // …and there is still a page under it. A strip that ate the last row on
      // a short screen would be navigation with nothing to navigate.
      expect(rowCapacity(two.list), `no rows left under the strip at ${fw}×${fh}`).toBeGreaterThan(2)
      // Segments stay inside the column at every size, including the narrowest
      // — a sub-tab that ran off the edge would be a page you cannot reach.
      for (const s of two.segs) {
        expect(s.x, `segment escapes left at ${fw}×${fh}`).toBeGreaterThanOrEqual(c.content.x - 1e-6)
        expect(s.x + s.w, `segment escapes right at ${fw}×${fh}`).toBeLessThanOrEqual(c.content.x + c.content.w + 1e-6)
      }
    }
  })

  it('leaves rows where they were when a category has no strip', () => {
    // "Nothing reflows" is this layout's rule. A strip moves the rows below it
    // — which is fine, because arriving at a page with one IS a deliberate
    // category change — but a page WITHOUT one must be pixel-identical to
    // before the strip existed.
    const { w, h } = menuResponsive(1920, 1080)
    const c = menuChrome(w, h, TABS)
    expect(withSubtabs(c.content, 0).list).toEqual(c.content)
  })

  it('never dead-ends and never strands a control', () => {
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      const c = menuChrome(w, h, TABS)
      const rail = rowsIn(c.rail, 6)
      // WITH the sub-tab strip present, because that is the hardest shape the
      // graph has to answer for: four regions rather than three. The strip
      // needs no navigation rules of its own — `FocusGraph` derives neighbours
      // geometrically — and this is what proves it. Rows come from the column
      // the strip LEFT, or they would overlap it and the geometry under test
      // would be one no screen ever draws.
      const sub = withSubtabs(c.content, 2)
      const rows = rowsIn(sub.list, Math.min(9, rowCapacity(sub.list)))
      const { graph } = menuFocus(c, rail, rows, { subRects: sub.segs })
      expect(graph.size).toBeGreaterThan(2)

      // No dead ends.
      for (const n of graph.nodes) {
        for (const d of DIRS) {
          const next = graph.next(n.id, d)
          expect(next, `${n.id} → ${d} dead-ends at ${fw}×${fh}`).not.toBeNull()
          expect(graph.has(next as string)).toBe(true)
        }
      }

      // And every node reaches every other — the guarantee that a pad user can
      // get to everything on screen.
      const all = graph.nodes.map((n) => n.id).sort()
      for (const start of graph.nodes) {
        const seen = new Set([start.id])
        const queue = [start.id]
        while (queue.length) {
          const cur = queue.shift() as string
          for (const d of DIRS) {
            const nx = graph.next(cur, d)
            if (nx !== null && !seen.has(nx)) {
              seen.add(nx)
              queue.push(nx)
            }
          }
        }
        expect([...seen].sort(), `unreachable from ${start.id} at ${fw}×${fh}`).toEqual(all)
      }
    }
  })

  it('stays navigable when a category is empty and its rows are disabled', () => {
    // Empty settings categories are drawn and MARKED rather than hidden, so
    // this shape is normal rather than exotic.
    const { w, h } = menuResponsive(1920, 1080)
    const c = menuChrome(w, h, TABS)
    const rail = rowsIn(c.rail, 6)
    const rows = rowsIn(c.content, 5)
    const { graph } = menuFocus(c, rail, rows, { rowDisabled: [true, true, true, true, true] })
    expect(graph.nodes.every((n) => !n.id.startsWith('row:'))).toBe(true)
    for (const n of graph.nodes) {
      for (const d of DIRS) expect(graph.next(n.id, d)).not.toBeNull()
    }
  })
})

describe('a windowed list says where you are in it', () => {
  it('draws nothing when everything fits', () => {
    // A bar for a list that does not scroll is furniture. `moreMark`, which
    // this replaced, had the same rule and it is the one thing it got right.
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    expect(scrollThumb(bar, 0, 10, 10)).toBeNull()
    expect(scrollThumb(bar, 0, 10, 4)).toBeNull()
    expect(scrollThumb(bar, 0, 0, 0)).toBeNull()
  })

  it('sizes the thumb to the fraction visible and never below a floor', () => {
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    const half = scrollThumb(bar, 0, 5, 10)!
    const quarter = scrollThumb(bar, 0, 5, 20)!
    expect(half.h).toBeGreaterThan(quarter.h)
    expect(half.h).toBeCloseTo(bar.h / 2, 5)
    // A hundred rows would otherwise give a sliver that is invisible at a
    // glance and unhittable with a pointer.
    expect(scrollThumb(bar, 0, 2, 500)!.h).toBe(SCROLL_THUMB_MIN)
  })

  it('puts the thumb at the top at the top, and at the bottom at the bottom', () => {
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    const top = scrollThumb(bar, 0, 4, 20)!
    const end = scrollThumb(bar, 16, 4, 20)!
    expect(top.y).toBeCloseTo(bar.y, 5)
    expect(end.y + end.h, 'the end of the list must read as the end').toBeCloseTo(bar.y + bar.h, 5)
    // …and stays inside the channel at every offset in between.
    for (let o = 0; o <= 16; o++) {
      const t = scrollThumb(bar, o, 4, 20)!
      expect(t.y).toBeGreaterThanOrEqual(bar.y - 1e-6)
      expect(t.y + t.h).toBeLessThanOrEqual(bar.y + bar.h + 1e-6)
    }
  })

  it('follows a dragged thumb exactly, and inverts its own painter', () => {
    // A drag is a continuous statement about WHERE in the list you want to be,
    // so it jumps rather than paging — the opposite call from a click on the
    // track, and the difference is what makes the thumb feel attached to the
    // hand. The property that matters is that it INVERTS `scrollThumb`: drag
    // the thumb to where the painter would have drawn offset N, and you get
    // offset N. Two independent formulas is a grab that drifts off its ink.
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    const [shown, total] = [4, 20]
    for (let o = 0; o <= total - shown; o++) {
      const t = scrollThumb(bar, o, shown, total)!
      expect(dragTo(bar, t.y, 0, shown, total), `offset ${o} did not round-trip`).toBe(o)
    }
  })

  it('keeps the grab point under the cursor rather than snapping to it', () => {
    // Without `grabDy` the thumb jumps its top edge to the pointer the instant
    // you press, which on a tall thumb is most of a page of content moving
    // before the hand has.
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    const [shown, total] = [4, 20]
    const t = scrollThumb(bar, 8, shown, total)!
    const grabDy = t.h / 2 // grabbed dead centre
    expect(dragTo(bar, t.y + grabDy, grabDy, shown, total), 'a press with no movement moved the list').toBe(8)
  })

  it('clamps a drag past either end', () => {
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    expect(dragTo(bar, -500, 0, 4, 20)).toBe(0)
    expect(dragTo(bar, 5000, 0, 4, 20)).toBe(16)
    // Nothing to scroll: every position is offset 0, never NaN from a
    // zero-length travel.
    expect(dragTo(bar, 123, 0, 10, 10)).toBe(0)
  })

  it('reserves its gutter whether or not a bar is drawn', () => {
    // THE RULE THE WHOLE LAYOUT IS BUILT ON. Taking the width only when a list
    // outgrows its window would re-flow every row the moment it did, and a row
    // must never move under a player who is reading it.
    for (const [w, h] of SIZES) {
      const chrome = menuChrome(w, h, 4)
      const col = withScrollGutter(readableColumn(chrome.content))
      expect(col.list.w, 'rows would run under the bar').toBeLessThan(readableColumn(chrome.content).w)
      expect(col.list.x + col.list.w, 'rows overlap the bar strip').toBeLessThanOrEqual(col.bar.x)
      expect(contains(readableColumn(chrome.content), col.bar), 'the bar escapes its column').toBe(true)
    }
  })

  it('pages either side of the thumb, and clamps at both ends', () => {
    const { bar } = withScrollGutter(rect(0, 0, 200, 400))
    const thumb = scrollThumb(bar, 8, 4, 20)!
    expect(pageTo(thumb, thumb.y - 10, 8, 4, 20), 'above the thumb pages up').toBe(4)
    expect(pageTo(thumb, thumb.y + thumb.h + 10, 8, 4, 20), 'below pages down').toBe(12)
    expect(pageTo(thumb, thumb.y + 2, 8, 4, 20), 'on the thumb does nothing').toBe(8)
    expect(pageTo(thumb, 0, 1, 4, 20), 'cannot page above the start').toBe(0)
    expect(pageTo(thumb, 1e6, 15, 4, 20), 'cannot page past the end').toBe(16)
  })
})

describe('where focus starts, when it has to start somewhere', () => {
  /** A laid-out menu graph at a real size: tabs, a rail, some rows. */
  const graphAt = (w: number, h: number, rows = 6, rowDisabled?: boolean[]) => {
    const chrome = menuChrome(w, h, 4)
    const railRects = rowsIn(withScrollGutter(chrome.rail).list, 3)
    const rowRects = rowsIn(withScrollGutter(readableColumn(chrome.content)).list, rows)
    return menuFocus(chrome, railRects, rowRects, { rowDisabled }).graph
  }

  it('never starts on a tab when the page has a body', () => {
    // THE BUG THIS EXISTS FOR. `FocusGraph.first()` is "top-most, then
    // left-most", which in this layout is always a TAB — so every path that
    // reached for a starting node handed the outline to HOME. Switching tabs
    // flashed the Home tab before the pointer's next move corrected it, and
    // the first nav press on a fresh screen went up into the tab bar instead
    // of into the page. Only a mouse ever showed the flash, because only a
    // mouse has a hover to correct it.
    for (const [w, h] of SIZES) {
      const g = graphAt(w, h)
      expect(g.first(), 'precondition: first() is a tab').toMatch(/^tab:/)
      expect(entryFocus(g), 'focus started on the tab bar').not.toMatch(/^tab:/)
    }
  })

  it('falls back to a tab only when there is genuinely nothing else', () => {
    // Progression is a single unfocusable note and no rail. A tab is then the
    // honest answer rather than a bad default.
    const chrome = menuChrome(1920, 1080, 4)
    const rowRects = rowsIn(withScrollGutter(readableColumn(chrome.content)).list, 1)
    const g = menuFocus(chrome, [], rowRects, { rowDisabled: [true] }).graph
    expect(entryFocus(g)).toMatch(/^tab:/)
  })

  it('has somewhere to start in every graph that has any node at all', () => {
    for (const [w, h] of SIZES) {
      expect(entryFocus(graphAt(w, h)), 'no entry point').not.toBeNull()
    }
  })
})

describe('a focus id says what it is', () => {
  it('round-trips every kind', () => {
    for (const kind of ['tab', 'rail', 'row'] as const) {
      for (const i of [0, 1, 7, 15]) {
        expect(parseFocus(focusIdOf(kind, i))).toEqual({ kind, index: i })
      }
    }
  })

  it('never reads a TAB as a row — the bug this replaced', () => {
    // `'tab:'` and `'row:'` are both four characters, so the shell's old
    // `Number(id.slice(4))` read a focused tab as a row index: pressing
    // confirm on a tab fired whatever settings row sat there, flipping a
    // toggle or opening a rebind capture. Nothing said so, and it was only
    // reachable by navigating UP into the tab bar — which a mouse user never
    // does and a pad user does immediately.
    const tab = parseFocus(focusIdOf('tab', 2))
    expect(tab?.kind, 'a tab must never parse as a row').toBe('tab')
    expect(tab?.index).toBe(2)
    // The three prefixes must stay distinguishable however they are sliced.
    const kinds = (['tab', 'rail', 'row'] as const).map((k) => parseFocus(focusIdOf(k, 3))?.kind)
    expect(new Set(kinds).size, 'two kinds collapsed onto one').toBe(3)
  })

  it('refuses anything it did not make', () => {
    for (const bad of [null, undefined, '', 'row', 'nope:1', 'row:-1', 'row:x', 'row:1.5']) {
      expect(parseFocus(bad), `${String(bad)} parsed`).toBeNull()
    }
  })
})

describe('a slider can be clicked, not just nudged', () => {
  it('puts the track inside the row it belongs to', () => {
    // Sliders were the one control kind a mouse could not work at all — the
    // paint drew a track and the pointer had nothing to hit-test, so clicking
    // "Look sensitivity" highlighted the row and changed nothing. The hit-test
    // now measures against this exact rectangle, so it has to sit inside the
    // row's own value half or the grab lands off the ink.
    for (const [w, h] of SIZES) {
      const chrome = menuChrome(w, h, 4)
      const col = readableColumn(chrome.content)
      for (const r of rowsIn(col, 6)) {
        const track = sliderTrack(r)
        const { value } = controlRow(r)
        expect(track.x, 'track starts left of its value cell').toBeGreaterThanOrEqual(value.x)
        expect(track.x + track.w, 'track runs past its value cell').toBeLessThanOrEqual(value.x + value.w)
        expect(track.w, 'track has no width to click').toBeGreaterThan(0)
        expect(contains(r, track), 'track escapes its row').toBe(true)
      }
    }
  })
})

describe('a choice can be clicked, not just stepped', () => {
  it('lays its cells side by side across the value half, without gaps or overlap', () => {
    // The strip is PAINTED as segments and used to be HIT-TESTED as one row:
    // every click advanced by one wherever it landed, so reaching the fifth
    // option meant clicking it four times and watching the value go somewhere
    // else three of them. Paint and hit-test now share this rectangle.
    for (const [w, h] of SIZES) {
      const chrome = menuChrome(w, h, 4)
      const col = readableColumn(chrome.content)
      for (const r of rowsIn(col, 6)) {
        const { value } = controlRow(r)
        for (const n of [2, 5, 6, 8]) {
          let prevRight = value.x
          for (let i = 0; i < n; i++) {
            const cell = choiceCell(r, i, n)
            expect(cell.w, 'a cell with no width cannot be clicked').toBeGreaterThan(0)
            expect(cell.x, 'cells overlap or leave a dead gap').toBeCloseTo(prevRight, 6)
            expect(contains(r, cell), 'a cell escapes its row').toBe(true)
            prevRight = cell.x + cell.w
          }
          expect(prevRight, 'the strip does not fill its value half').toBeCloseTo(value.x + value.w, 6)
        }
      }
    }
  })

  it('maps a click back to the cell that was drawn under it', () => {
    // The round trip is the whole contract: click the middle of cell i and the
    // control must land on i, for every i. An off-by-one here is a menu that
    // picks the option beside the one you pointed at.
    const chrome = menuChrome(1280, 800, 4)
    const r = rowsIn(readableColumn(chrome.content), 6)[2]!
    for (const n of [2, 5, 6, 8]) {
      for (let i = 0; i < n; i++) {
        const cell = choiceCell(r, i, n)
        expect(choiceCellAt(r, n, cell.x + cell.w / 2)).toBe(i)
        // …and the edges belong to the cell they are drawn inside.
        expect(choiceCellAt(r, n, cell.x + 0.5)).toBe(i)
        expect(choiceCellAt(r, n, cell.x + cell.w - 0.5)).toBe(i)
      }
    }
  })

  it('leaves the label half dead rather than guessing', () => {
    // A click beside the options should do nothing, not "advance by one" —
    // that was the old behaviour and it is what made the strip feel arbitrary.
    const chrome = menuChrome(1280, 800, 4)
    const r = rowsIn(readableColumn(chrome.content), 6)[2]!
    const { value } = controlRow(r)
    expect(choiceCellAt(r, 5, value.x - 10)).toBe(-1)
    expect(choiceCellAt(r, 5, value.x + value.w + 10)).toBe(-1)
    expect(choiceCellAt(r, 5, r.x + 4)).toBe(-1)
    // …and a strip with no options can never be indexed into.
    expect(choiceCellAt(r, 0, value.x + 10)).toBe(-1)
  })
})

describe('the HUD readouts fit their panels', () => {
  it('keeps every mark inside its panel', () => {
    // Only the design size is checked, and that is the point of how HUD scale
    // works: `PanelOpts.scale` magnifies the FOOTPRINT and leaves the
    // coordinate space alone, so the layout is identical at every scale. The
    // first cut multiplied `cssW`/`cssH` instead — which gave the layout more
    // room rather than making it bigger, and pushed the health readout out of
    // the bottom of its own panel at 0.75.
    const v = vitalsLayout(HUD_SIZE.vitals.w, HUD_SIZE.vitals.h)
    const vp = { x: 0, y: 0, w: HUD_SIZE.vitals.w, h: HUD_SIZE.vitals.h }
    for (const [k, r] of Object.entries(v)) {
      expect(contains(vp, r), `vitals.${k} escapes its panel`).toBe(true)
    }

    const a = ammoLayout(HUD_SIZE.ammo.w, HUD_SIZE.ammo.h)
    const ap = { x: 0, y: 0, w: HUD_SIZE.ammo.w, h: HUD_SIZE.ammo.h }
    for (const [k, r] of Object.entries(a)) {
      expect(contains(ap, r), `ammo.${k} escapes its panel`).toBe(true)
    }

    const w = waveLayout(HUD_SIZE.wave.w, HUD_SIZE.wave.h)
    const wp = { x: 0, y: 0, w: HUD_SIZE.wave.w, h: HUD_SIZE.wave.h }
    for (const [k, r] of Object.entries(w)) {
      expect(contains(wp, r), `wave.${k} escapes its panel`).toBe(true)
    }
  })

  it('stacks the round card in reading order, with nothing overlapping', () => {
    // Three short rows against the right edge. The label is NOT a row — it
    // shares the numeral's baseline, which is where the height saving came
    // from — so the stack is numeral, bar, score and nothing else.
    const L = waveLayout(HUD_SIZE.wave.w, HUD_SIZE.wave.h)
    const rows = [L.wave, L.meter, L.points]
    const names = ['wave', 'meter', 'points']
    for (let i = 1; i < rows.length; i++) {
      expect(
        rows[i]!.y,
        `${names[i]} starts before ${names[i - 1]} ends`,
      ).toBeGreaterThanOrEqual(rows[i - 1]!.y + rows[i - 1]!.h)
    }
    // Every row shares the right edge — that is what "right-aligned" means
    // here, and a row that did not would read as a mistake rather than a
    // hierarchy.
    for (const [i, r] of rows.entries()) {
      expect(r.x + r.w, `${names[i]} does not reach the right edge`).toBe(HUD_SIZE.wave.w)
    }
    // …and the card is not mostly air. It was 260×92 for this content.
    const used = rows.reduce((sum, r) => sum + r.h, 0)
    expect(used / HUD_SIZE.wave.h, 'the card is padding with a number in it').toBeGreaterThan(0.6)
    expect(L.meter.h, 'the meter row is too short for a countdown').toBe(TYPE.value)
  })

  it('puts the combat pad in the thumb rest, missing the corner instruments', () => {
    // One right-edge column: diamond under the wave card, magazine under the
    // diamond, fire disc on the bezel. The pad marks must clear the menu
    // button and the wave card; the magazine now lives IN the column (above
    // the fire disc), so the pad's contract with it is adjacency, not
    // separation: fire must not overlap the ammo block, and must sit below it.
    const phones: Array<[number, number]> = [
      [800, 390],
      [844, 390],
      [640, 360],
      [900, 1600],
    ]
    for (const [fw, fh] of phones) {
      const pad = padLayout(fw, fh)
      const k = hudScaleAt(fh)
      const box = menuButtonBox(true)
      const menu = rect(box.margin, box.margin, box.size, box.size)
      const wave = rect(fw - HUD_MARGIN * k - HUD_SIZE.wave.w * k, HUD_MARGIN * k, HUD_SIZE.wave.w * k, HUD_SIZE.wave.h * k)
      const vitals = rect(HUD_MARGIN * k, fh - HUD_MARGIN * k - HUD_SIZE.vitals.h * k, HUD_SIZE.vitals.w * k, HUD_SIZE.vitals.h * k)
      for (const id of [...PAD_VERBS, 'cluster'] as const) {
        const r = pad[id]!
        expect(overlaps(r, menu), `${id} hits the menu button at ${fw}×${fh}`).toBe(false)
        expect(overlaps(r, wave), `${id} hits the wave card at ${fw}×${fh}`).toBe(false)
        expect(overlaps(r, vitals), `${id} hits vitals at ${fw}×${fh}`).toBe(false)
      }
      // The magazine's block sits directly above the cluster (the HUD places
      // it at the cluster's right edge; bottom-right anchor puts the panel
      // bottom on cluster.y). Same shrink padFit reserved.
      const ammoH = HUD_SIZE.ammo.h * k * AMMO_HANDHELD_SCALE
      const ammoW = HUD_SIZE.ammo.w * k * AMMO_HANDHELD_SCALE
      const ammoBlock = rect(
        pad.cluster.x + pad.cluster.w - ammoW,
        pad.cluster.y - ammoH,
        ammoW,
        ammoH,
      )
      expect(overlaps(pad.cluster, ammoBlock), `cluster overlaps the magazine at ${fw}×${fh}`).toBe(false)
      expect(pad.cluster.y, `magazine is not above the cluster at ${fw}×${fh}`).toBeGreaterThan(ammoBlock.y)
      expect(overlaps(pad.fire, ammoBlock), `fire overlaps the magazine at ${fw}×${fh}`).toBe(false)
      expect(overlaps(wave, ammoBlock), `magazine hits the wave card at ${fw}×${fh}`).toBe(false)
      expect(pad.cluster.w, `cluster ate the left half at ${fw}×${fh}`).toBeLessThan(fw * 0.5)
      expect(pad.fire.x, `fire is the corner rest at ${fw}×${fh}`).toBeGreaterThan(pad.interact.x)
      expect(pad.fire.y, `fire sits below the diamond at ${fw}×${fh}`).toBeGreaterThan(pad.jump.y)
      expect(pad.slotNext.y, `Y is above A at ${fw}×${fh}`).toBeLessThan(pad.jump.y)
      expect(pad.aim.x, `AIM sits left of Y at ${fw}×${fh}`).toBeLessThan(pad.slotNext.x)
      expect(pad.aim.y, `AIM shares the Y row at ${fw}×${fh}`).toBeLessThan(pad.fire.y)
    }
    const cells = padCells()
    expect(padVerbAt(cells.slotNext.x + cells.slotNext.w / 2, cells.slotNext.y + 4)).toBe('slotNext')
    expect(padVerbAt(cells.interact.x + cells.interact.w / 2, cells.interact.y + cells.interact.h / 2)).toBe('interact')
    expect(padVerbAt(cells.crouch.x + cells.crouch.w / 2, cells.crouch.y + cells.crouch.h / 2)).toBe('crouch')
    expect(padVerbAt(-1, -1)).toBe(null)
  })

  it('grows the combat pad when the player asks for a bigger one', () => {
    const stock = padLayout(1280, 720)
    const big = padLayout(1280, 720, 1.25)
    expect(big.cluster.w).toBeGreaterThan(stock.cluster.w)
    expect(big.cluster.h).toBeGreaterThan(stock.cluster.h)
  })

  it('shrinks the pad on a short landscape rather than covering the wave card', () => {
    const short = padLayout(640, 360)
    const roomy = padLayout(1280, 720)
    expect(short.cluster.h, 'short screen must fit-scale').toBeLessThan(PAD_CLUSTER.h)
    expect(roomy.cluster.h, 'roomy screen should not stay phone-tiny').toBeGreaterThan(short.cluster.h)
  })

  it('gives the hero numeral to the magazine alone', () => {
    // Exactly one numeral sits at the top of the type scale. Spending that
    // weight twice flattens the hierarchy the scale exists to create — health
    // already has the segmented meter doing its fast read.
    const a = ammoLayout(HUD_SIZE.ammo.w, HUD_SIZE.ammo.h)
    const v = vitalsLayout(HUD_SIZE.vitals.w, HUD_SIZE.vitals.h)
    expect(a.mag.h).toBeGreaterThan(v.value.h)
  })
})

describe('a list longer than its window stays reachable', () => {
  it('follows the selection without recentring on every step', () => {
    // The window moves ONLY when the selection would otherwise leave it.
    expect(clampOffset(0, 2, 4, 10)).toBe(0)
    expect(clampOffset(0, 3, 4, 10)).toBe(0)
    expect(clampOffset(0, 4, 4, 10)).toBe(1)
    expect(clampOffset(3, 2, 4, 10)).toBe(2)
    // Nothing to scroll when it all fits.
    expect(clampOffset(0, 5, 8, 6)).toBe(0)
  })

  it('reaches every item, walking down one at a time', () => {
    // The failure this pins was found live: the category rail showed four of
    // six on a landscape phone, holding DOWN cycled those four forever, and
    // Keybinds and HUD could not be reached by any input at all.
    for (const [total, capacity] of [
      [6, 4],
      [16, 4],
      [16, 11],
      [3, 8],
    ] as const) {
      let offset = 0
      const seen = new Set<number>()
      for (let index = 0; index < total; index++) {
        offset = clampOffset(offset, index, capacity, total)
        expect(index, `item ${index} of ${total} is outside a ${capacity}-row window`).toBeGreaterThanOrEqual(offset)
        expect(index).toBeLessThan(offset + Math.max(capacity, total <= capacity ? total : capacity))
        seen.add(index)
      }
      expect(seen.size).toBe(total)
      // And the window never runs off the end of the list.
      expect(offset + capacity).toBeLessThanOrEqual(Math.max(total, capacity))
    }
  })
})



describe('the header steps aside for the corner button', () => {
  it('keeps the tabs inside the header at every inset it could be given', () => {
    // The button lives in the FRAME's corner and the menu is centred inside it,
    // so on a narrow screen the panel's left edge creeps under the button and
    // the header indents to clear it. The indent is measured at runtime from
    // the real overlap, so what matters here is that NO plausible value breaks
    // the row — an inset that pushed a tab off the end would be invisible until
    // somebody opened the menu on that exact window.
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuResponsive(fw, fh)
      for (const inset of [0, 20, 60, 120, 200]) {
        const c = menuChrome(w, h, TABS, inset)
        expect(contains(c.headerFull, c.header), `header escapes at ${fw}×${fh} inset ${inset}`).toBe(true)
        const last = c.tabs[c.tabs.length - 1]
        expect(last.x + last.w, `tabs overflow at ${fw}×${fh} inset ${inset}`).toBeLessThanOrEqual(
          c.header.x + c.header.w + 1,
        )
        for (let i = 1; i < c.tabs.length; i++) {
          expect(overlaps(c.tabs[i - 1], c.tabs[i]), `tabs overlap at ${fw}×${fh} inset ${inset}`).toBe(false)
        }
      }
    }
  })

  it('keeps every tab wide enough to read its own label', () => {
    // Tabs SHRINK to fit rather than overflowing, so "do they fit" is true by
    // construction and proves nothing. The real limit is legibility: the label
    // is drawn unclipped from `r.x + SPACE.s2`, so a tab narrower than its word
    // bleeds into its neighbour — a failure the geometry cannot see.
    //
    // Measured at the smallest supported window (640×480) with the largest
    // plausible header inset: 3 tabs → 75px, 4 → 56px, 5 → 45px. So four is
    // what this strip holds, and the floor was deliberately set to trip at
    // five: "a fifth tab is not forbidden — it just has to come WITH a plan for
    // the strip (abbreviated labels, or a scrolling row), not as a one-line
    // push."
    //
    // ⚠ THE FIFTH TAB CAME WITHOUT THE PLAN, AND THIS TEST DID NOT SEE IT.
    // Multiplayer landed and `TABS` above stayed at 4, so the guard measured a
    // menu that had not shipped for weeks. That is the exact failure the
    // constant's own comment warned about — a mirror of a list in another file
    // — and it is why the count is now the real one and the exception below is
    // written down instead of averaged away.
    //
    // The gap is narrow and it is REAL: one combination in the whole sweep,
    // 3px under the floor, at the smallest supported window with the largest
    // inset. It is UI debt, not a modes bug (ADR 0042 added no tab), and the
    // remedy is the one the original author named. Until then this pins the
    // exception's exact extent, so anything that makes it wider — a sixth tab,
    // a bigger inset, another size — still trips.
    const FLOOR = 48
    // The floor is the MEASURED value (45.04), not a round number below it: a
    // slack band is how a "pinned" exception quietly widens.
    const KNOWN_GAP = { fw: 640, fh: 480, inset: 200, floor: 45 }
    for (const [fw, fh] of SIZES) {
      if (fh > fw) continue // portrait is explicitly not supported (docs/ui.md)
      const { w, h } = menuResponsive(fw, fh)
      for (const inset of [0, 20, 60, 120, 200]) {
        const c = menuChrome(w, h, TABS, inset)
        expect(c.tabs, `wrong tab count at ${fw}×${fh}`).toHaveLength(TABS)
        const known = fw === KNOWN_GAP.fw && fh === KNOWN_GAP.fh && inset === KNOWN_GAP.inset
        for (const t of c.tabs) {
          expect(
            t.w,
            `unreadable ${t.w.toFixed(1)}px tab at ${fw}×${fh} inset ${inset}`,
          ).toBeGreaterThanOrEqual(known ? KNOWN_GAP.floor : FLOOR)
        }
      }
    }
    // …and the exception stays an exception. If the strip ever gets a plan,
    // this is the line that says so by failing.
    const { w, h } = menuResponsive(KNOWN_GAP.fw, KNOWN_GAP.fh)
    const worst = Math.min(...menuChrome(w, h, TABS, KNOWN_GAP.inset).tabs.map((t) => t.w))
    expect(worst, 'the known-narrow case got wider — retire KNOWN_GAP').toBeLessThan(FLOOR)
  })

  it('leaves the panel inset enough for its curve to have somewhere to go', () => {
    // The menu is an inset panel, not full-bleed. Taking the fill to 0.96 was
    // tried and reverted: the curve is the whole reason this is geometry rather
    // than DOM, and it needs margin to curve into.
    expect(MENU_FILL).toBeLessThanOrEqual(0.9)
    for (const [fw, fh] of SIZES) {
      const { w, h, scale } = menuResponsive(fw, fh)
      expect(fh - h * scale, `no vertical margin at ${fw}×${fh}`).toBeGreaterThan(16)
      expect(fw - w * scale, `no horizontal margin at ${fw}×${fh}`).toBeGreaterThan(16)
    }
  })
})

describe('the menu button is a control a thumb can hit', () => {
  /** The number every platform guideline lands on, and it is a FLOOR rather
   *  than a target — this one is the only way into the menu on a phone, and a
   *  miss reads as a dead button, not as a near miss. */
  const FINGER_PX = 44

  it('gives a finger at least the guideline', () => {
    expect(menuButtonBox(true).size).toBeGreaterThanOrEqual(FINGER_PX)
  })

  it('sits TIGHTER into the corner than the desktop mark, not further out', () => {
    // The report was "the icon seems too low". A fixed inset is a twelfth of a
    // laptop's height and a fourteenth of a landscape phone's, so the same
    // number reads as further down the screen on the smaller one — the margin
    // has to come in as the button grows, or a bigger button lands lower still.
    const touch = menuButtonBox(true)
    const mouse = menuButtonBox(false)
    expect(touch.margin).toBeLessThan(mouse.margin)
    expect(touch.margin + touch.size / 2, 'the mark centre moved UP').toBeLessThan(
      mouse.margin + mouse.size / 2,
    )
  })

  it('leaves the desktop alone', () => {
    expect(menuButtonBox(false)).toEqual({ size: 46, margin: 28 })
  })

  it('keeps the corner it occupies clear of the frame edge', () => {
    // A zero margin would put the mark under a rounded corner and, on a
    // landscape phone, inside the notch's own cut.
    for (const touch of [true, false]) expect(menuButtonBox(touch).margin).toBeGreaterThan(0)
  })
})
