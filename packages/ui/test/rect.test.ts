import { describe, expect, it } from 'vitest'
import { contains, cols, hit, inset, overlaps, rect, rows, splitLeft, splitTop, stack } from '../src/layout/rect'

describe('rect', () => {
  it('is half-open, so abutting rects never both claim a pixel', () => {
    const a = rect(0, 0, 10, 10)
    const b = rect(10, 0, 10, 10)
    expect(hit(a, 9.9, 5)).toBe(true)
    expect(hit(a, 10, 5)).toBe(false)
    expect(hit(b, 10, 5)).toBe(true)
    expect(overlaps(a, b)).toBe(false)
  })

  it('splits without losing or inventing space', () => {
    const r = rect(0, 0, 100, 100)
    for (const n of [1, 2, 3, 7]) {
      const gap = 4
      const rs = rows(r, n, gap)
      expect(rs).toHaveLength(n)
      const last = rs[n - 1]
      expect(last.y + last.h).toBeCloseTo(100, 6)
      for (const one of rs) expect(contains(r, one)).toBe(true)
      for (let i = 1; i < n; i++) expect(overlaps(rs[i - 1], rs[i])).toBe(false)
    }
  })

  it('lays columns out the same way', () => {
    const cs = cols(rect(0, 0, 90, 20), 3, 5)
    expect(cs[0].w).toBeCloseTo((90 - 10) / 3, 6)
    expect(cs[2].x + cs[2].w).toBeCloseTo(90, 6)
    expect(overlaps(cs[0], cs[1])).toBe(false)
  })

  it('never produces a negative size', () => {
    // An over-inset rect collapses to zero at its own centre. A negative width
    // would silently break every downstream hit test instead of being visible.
    const r = inset(rect(0, 0, 10, 10), 20)
    expect(r.w).toBe(0)
    expect(r.h).toBe(0)
    expect(hit(r, 5, 5)).toBe(false)

    const [taken, restOf] = splitTop(rect(0, 0, 10, 10), 40)
    expect(taken.h).toBe(10)
    expect(restOf.h).toBe(0)
    expect(splitLeft(rect(0, 0, 10, 10), 40)[1].w).toBe(0)
  })

  it('treats an absent instrument as fitting, not as an overflow', () => {
    expect(contains(rect(0, 0, 10, 10), rect(500, 500, 0, 0))).toBe(true)
  })

  it('stacks fixed rows and hands back the remainder', () => {
    const { rows: got, rest } = stack(rect(0, 0, 100, 200), [30, 30, 30], 10)
    expect(got).toHaveLength(3)
    expect(got[1].y).toBe(40)
    expect(rest.y).toBe(120)
    expect(rest.h).toBe(80)
    for (const r of got) expect(contains(rect(0, 0, 100, 200), r)).toBe(true)
  })
})
