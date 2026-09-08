import { describe, expect, it } from 'vitest'
import { contains, overlaps, rect, type Dir } from '@schizo/ui'
import {
  MARK_H,
  MARK_H_MIN,
  MENU_W,
  footprint,
  markLayout,
  menuHeight,
  rowId,
  rowIndexOf,
  titleFocus,
  titleFrame,
  titleMenuLayout,
  titleScale,
} from '../../content/ui/title/layout.view'
import { TYPE } from '../../content/ui/tokens.view'
import { DESKTOP, HANDHELD, buildShots } from '../../content/world/camera.view'
import { MODE_BLURB, MODE_LABEL } from '../../content/modes/kit.view'
import { MODE_IDS } from '../../content/modes/kit'
import { DECK_CLEARANCE, WORLD_PARAMS, deckStandY, titleWanted } from '../boot'
import { deriveBodyDims, normalizeMorph, type PartialMorph } from '@schizo/engine'
import { DECK_TOP } from '../../content/world/layout'
import { LocalSequencer, type Op } from '@schizo/engine'
import { bootstrap, bootstrapGround, seedPopulation } from '../../content/world/world'

/**
 * THE TITLE SCREEN (ADR 0119), asserted where a screen's bugs actually live:
 * in the geometry, at every window size, and in the rules that decide
 * whether it shows at all.
 *
 * Two panels on one surface may not overlap (ADR 0017's `NoBlending` makes
 * an overlap a hard edge), so that is held here across the same spread
 * `ui-layout.test.ts` sweeps, on both margins — a thumb's and a mouse's.
 */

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
  // A landscape phone, which is the frame the stack was designed against.
  [844, 390],
]

describe('the two panels fit the frame and each other', () => {
  for (const touch of [false, true]) {
    it(`sit a margin in, stay inside, and never overlap — ${touch ? 'thumb' : 'mouse'} margins`, () => {
      for (const [fw, fh] of SIZES) {
        const f = titleFrame(fw, fh, touch, 3)
        const mark = footprint('top-left', fw, fh, f.mark, f.k)
        const menu = footprint('bottom-right', fw, fh, f.menu, f.k)
        const where = `${fw}×${fh}`
        expect(contains(rect(0, 0, fw, fh), mark), `mark off the frame at ${where}`).toBe(true)
        expect(contains(rect(0, 0, fw, fh), menu), `menu off the frame at ${where}`).toBe(true)
        // The inset is the SAME on all four sides now the bars are gone (ADR
        // 0119's addendum). It used to be `bar + margin / 2` vertically — the
        // mask carried most of it — so zeroing the bars without this would
        // have put the wordmark half a margin from the top edge.
        for (const [name, r] of [
          ['mark', mark],
          ['menu', menu],
        ] as const) {
          expect(r.x, `${name} left inset at ${where}`).toBeGreaterThanOrEqual(f.margin - 0.5)
          expect(fw - (r.x + r.w), `${name} right inset at ${where}`).toBeGreaterThanOrEqual(f.margin - 0.5)
        }
        expect(mark.y, `mark top inset at ${where}`).toBeCloseTo(f.margin, 6)
        expect(fh - (menu.y + menu.h), `menu bottom inset at ${where}`).toBeCloseTo(f.margin, 6)
        expect(overlaps(mark, menu), `mark and menu cross at ${where}`).toBe(false)
      }
    })
  }

  it('gives the mark what is left above the list, between its floor and its design height', () => {
    for (const [fw, fh] of SIZES) {
      const f = titleFrame(fw, fh, false, 3)
      expect(f.mark.h).toBeGreaterThanOrEqual(MARK_H_MIN)
      expect(f.mark.h).toBeLessThanOrEqual(MARK_H)
      expect(f.menu.w).toBeLessThanOrEqual(MENU_W)
    }
    expect(titleFrame(1920, 1080, false, 3).menu.w).toBe(MENU_W)
    // A tall desktop gets the full mark; a landscape phone gets the floor.
    expect(titleFrame(1920, 1080, false, 3).mark.h).toBe(MARK_H)
    expect(titleFrame(844, 390, false, 3).mark.h).toBe(MARK_H_MIN)
    // And with a THUMB's tighter margin the same frame now clears the floor,
    // which it did not before the bars went (ADR 0119's addendum): the mask
    // was eating 2 × 7 % of a 390 px height and the layout only gives one
    // extra margin back. A landscape phone's wordmark is bigger for it.
    expect(titleFrame(844, 390, true, 3).mark.h).toBeGreaterThan(MARK_H_MIN)
  })

  it('shrinks the chrome below the reference height and never grows it', () => {
    expect(titleScale(720)).toBe(1)
    expect(titleScale(1080)).toBe(1)
    expect(titleScale(480)).toBe(0.75)
    expect(menuHeight(3, 0.75)).toBeLessThan(menuHeight(3, 1))
    expect(menuHeight(4)).toBeGreaterThan(menuHeight(3))
  })

  it('sizes the wordmark from the panel it is in, never past the token', () => {
    expect(markLayout(620, MARK_H).size).toBe(TYPE.display)
    expect(markLayout(620, MARK_H_MIN).size).toBeLessThan(TYPE.display)
    expect(markLayout(620, MARK_H_MIN).size).toBeGreaterThanOrEqual(44)
  })
})

describe('the list', () => {
  const DIRS: Dir[] = ['up', 'down']
  for (const s of [1, 0.75]) {
    for (const n of [1, 2, 3, 4]) {
      it(`lays ${n} rows inside the panel, above the footer, without crossing (chrome ×${s})`, () => {
        const h = menuHeight(n, s)
        const lay = titleMenuLayout(MENU_W, h, n, s)
        const panel = rect(0, 0, MENU_W, h)
        expect(lay.rows).toHaveLength(n)
        expect(contains(panel, lay.head)).toBe(true)
        expect(contains(panel, lay.footer)).toBe(true)
        for (const r of lay.rows) {
          expect(contains(panel, r)).toBe(true)
          expect(r.y + r.h).toBeLessThanOrEqual(lay.footer.y)
          expect(r.y).toBeGreaterThanOrEqual(lay.head.y + lay.head.h)
        }
        for (let i = 1; i < n; i++) expect(overlaps(lay.rows[i - 1]!, lay.rows[i]!)).toBe(false)
      })
    }
  }

  it('is fully navigable with a stick — no dead ends, every row reachable, and it wraps', () => {
    for (const n of [2, 3, 4]) {
      const lay = titleMenuLayout(MENU_W, menuHeight(n), n)
      const g = titleFocus(lay.rows)
      expect(g.size).toBe(n)
      for (let i = 0; i < n; i++) {
        for (const d of DIRS) expect(g.next(rowId(i), d), `row ${i} ${d}`).not.toBeNull()
      }
      // Holding DOWN from the top visits every row and comes back round.
      const seen = new Set<string>()
      let id: string | null = rowId(0)
      for (let k = 0; k < n; k++) {
        seen.add(id!)
        id = g.next(id!, 'down')
      }
      expect(seen.size).toBe(n)
      expect(id).toBe(rowId(0))
    }
  })

  it('names its rows in a way it can read back', () => {
    expect(rowIndexOf(rowId(2))).toBe(2)
    expect(rowIndexOf(null)).toBeNull()
    expect(rowIndexOf('tab:1')).toBeNull()
  })

  it('has a label and a blurb for every mode — a third mode is a row, not a case', () => {
    for (const id of MODE_IDS) {
      expect(MODE_LABEL[id]).toBeTruthy()
      expect(MODE_BLURB[id], `mode '${id}' has no blurb for the Play list`).toBeTruthy()
    }
  })
})

describe('the title shot', () => {
  it('owns the look, wears NO bars, and frames the body off-centre', () => {
    for (const p of [DESKTOP, HANDHELD]) {
      const t = buildShots(p, 1, 0).title!
      const d = buildShots(p, 1, 0).death!
      expect(t.look).toBe('camera')
      // ADR 0119's addendum: the title is a screen you sit looking at, and a
      // mask reads as furniture there. The DEATH shot keeps its bars — four
      // seconds, and the moment they were built for — so this is the title
      // declining them, not the device being deleted.
      expect(t.letterbox).toBe(0)
      expect(d.letterbox).toBeGreaterThan(0)
      // The lens, the orbit and the focus are what carry the takeover now.
      expect(t.focus).toBe('subject')
      expect(t.camera?.shift ?? 0).toBeGreaterThan(0)
      expect(t.camera?.orbitRate ?? 0).toBeGreaterThan(0)
      // Nothing moves on the title, so nothing may punch the lens.
      expect(t.juice.fov).toBe(0)
      expect(t.juice.motion).toBe(0)
    }
  })
})

describe('when the game opens on the title', () => {
  it('shows for a plain solo URL and for links that only say how to draw', () => {
    expect(titleWanted('', 'solo')).toBe(true)
    expect(titleWanted('?gfx=high&fps=60', 'solo')).toBe(true)
    expect(titleWanted('?avatar=/mine.vrm&morph=tall', 'solo')).toBe(true)
    expect(titleWanted('?mood=bloodmoon&tod=0.5', 'solo')).toBe(true)
  })

  it('goes straight in for a URL that names a world — the probe depends on this', () => {
    // scripts/probe.mjs loads `?gfx=…&fps=off&mode=sandbox&horde=0` and
    // measures the frame; a title over it would put two panels in the count.
    expect(titleWanted('?gfx=low&fps=off&mode=sandbox&horde=0', 'solo')).toBe(false)
    expect(titleWanted('?mode=survival', 'solo')).toBe(false)
    expect(titleWanted('?horde=400', 'solo')).toBe(false)
    expect(titleWanted('?play', 'solo')).toBe(false)
    expect(titleWanted('?solver=8', 'solo')).toBe(false)
    expect(titleWanted('?match=ABCD', 'solo')).toBe(false)
    expect(titleWanted('?net=solo', 'solo')).toBe(false)
  })

  it('never shows in a match — the hub owns that world', () => {
    expect(titleWanted('', 'match')).toBe(false)
    for (const p of WORLD_PARAMS) expect(titleWanted(`?${p}=1`, 'solo')).toBe(false)
  })
})

describe('the ground and the population are two halves of one boot', () => {
  type SpawnOp = Extract<Op, { t: 'spawn' }>
  const spawnsOf = (run: (s: LocalSequencer) => void): SpawnOp[] => {
    const seq = new LocalSequencer()
    run(seq)
    return seq
      .drain()
      .map((e) => e.op)
      .filter((o): o is SpawnOp => o.t === 'spawn')
  }

  it('boots nobody on the ground alone — no Director, no bodies', () => {
    const ground = spawnsOf((s) => bootstrapGround(s))
    expect(ground.length).toBeGreaterThan(0)
    expect(ground.some((o) => o.def === 'director')).toBe(false)
    expect(ground.some((o) => o.def.startsWith('zombie'))).toBe(false)
  })

  it('places, seeded late, exactly the world a boot places', () => {
    for (const mode of MODE_IDS) {
      const whole = spawnsOf((s) => bootstrap(s, { mode, horde: 100 }))
      const split = spawnsOf((s) => {
        bootstrapGround(s)
        seedPopulation(s, mode, 100)
      })
      expect(split).toEqual(whole)
    }
  })
})

describe('the pawn stands on the deck rather than falling onto it', () => {
  /**
   * The title's first frame is a body standing still, and this is the
   * arithmetic that makes it one at every size (ADR 0119). A flat spawn
   * height cannot: it has to clear the deck by the TALLEST body's capsule
   * half, so every smaller body falls the difference.
   */
  const MORPHS: Array<[string, PartialMorph | undefined]> = [
    ['canonical', undefined],
    ['giant', { height: 1.8, girth: 1.6 }],
    ['child', { height: 0.65, girth: 0.7 }],
    ['tall', { height: 1.2 }],
    ['short', { height: 0.85 }],
  ]

  for (const [name, morph] of MORPHS) {
    it(`puts a ${name} body's feet on the deck`, () => {
      const half = deriveBodyDims(normalizeMorph(morph)).capsuleHalf
      const feet = deckStandY(morph) - half
      expect(feet, `${name} feet`).toBeCloseTo(DECK_TOP + DECK_CLEARANCE, 6)
      // Above the deck, never inside it — a body spawned inside the slab is
      // what the old flat height existed to prevent, and it still must.
      expect(feet).toBeGreaterThan(DECK_TOP)
      // …and only just: the drop is centimetres, not the 1.1 m it was.
      expect(feet - DECK_TOP).toBeLessThan(0.05)
    })
  }

  it('scales with the body — one constant could not do this', () => {
    const giant = deckStandY({ height: 1.8, girth: 1.6 })
    const child = deckStandY({ height: 0.65, girth: 0.7 })
    expect(giant).toBeGreaterThan(child)
  })
})
