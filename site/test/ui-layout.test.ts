import { describe, expect, it } from 'vitest'
import { contains, overlaps, type Dir } from '@schizo/ui'
import { menuChrome, menuFocus, menuSize, rowCapacity, rowsIn, controlRow } from '../../content/ui/layout/menu.view'
import { ammoLayout, vitalsLayout, HUD_SIZE } from '../../content/ui/layout/hud.view'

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
const TABS = 5

describe('the menu fits, at every size', () => {
  it('keeps every region inside the panel', () => {
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuSize(fw, fh)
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
      const { w, h } = menuSize(fw, fh)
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
      const { w, h } = menuSize(fw, fh)
      const c = menuChrome(w, h, TABS)
      const rows = rowsIn(c.content, 200)
      expect(rows.length).toBe(rowCapacity(c.content))
      for (const r of rows) expect(contains(c.content, r), `row escapes content at ${fw}×${fh}`).toBe(true)
      for (let i = 1; i < rows.length; i++) expect(overlaps(rows[i - 1], rows[i])).toBe(false)
    }
  })

  it('splits a control row into a label and a value that do not collide', () => {
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuSize(fw, fh)
      const c = menuChrome(w, h, TABS)
      const rows = rowsIn(c.content, 3)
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
  it('never dead-ends and never strands a control', () => {
    for (const [fw, fh] of SIZES) {
      const { w, h } = menuSize(fw, fh)
      const c = menuChrome(w, h, TABS)
      const rail = rowsIn(c.rail, 6)
      const rows = rowsIn(c.content, Math.min(9, rowCapacity(c.content)))
      const { graph } = menuFocus(c, rail, rows)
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
    const { w, h } = menuSize(1920, 1080)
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
