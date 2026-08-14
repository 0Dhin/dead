import { describe, expect, it } from 'vitest'
import { FocusGraph, type Dir, type FocusNode } from '../src/layout/focus'
import { rect } from '../src/layout/rect'

const DIRS: Dir[] = ['up', 'down', 'left', 'right']

/** A settings-shaped layout: a tab bar across the top, a category rail down
 *  the left, and a column of control rows — the three shapes every panel in
 *  this UI is made of. */
function settingsLike(): FocusNode[] {
  const out: FocusNode[] = []
  for (let i = 0; i < 5; i++) out.push({ id: `tab${i}`, rect: rect(40 + i * 120, 20, 110, 32), group: 'tabs' })
  for (let i = 0; i < 6; i++) out.push({ id: `cat${i}`, rect: rect(40, 90 + i * 40, 180, 32), group: 'cats' })
  for (let i = 0; i < 9; i++) out.push({ id: `row${i}`, rect: rect(260, 90 + i * 44, 500, 36), group: 'rows' })
  return out
}

/** Every enabled node reachable from every other, walking only the four
 *  directions. This is the guarantee that matters: nothing is stranded. */
function reachableFrom(g: FocusGraph, start: string): Set<string> {
  const seen = new Set<string>([start])
  const queue = [start]
  while (queue.length) {
    const cur = queue.shift() as string
    for (const d of DIRS) {
      const n = g.next(cur, d)
      if (n !== null && !seen.has(n)) {
        seen.add(n)
        queue.push(n)
      }
    }
  }
  return seen
}

describe('FocusGraph — the no-dead-ends contract', () => {
  it('never returns null from any node in any direction', () => {
    const g = new FocusGraph(settingsLike())
    for (const n of g.nodes) {
      for (const d of DIRS) {
        expect(g.next(n.id, d), `${n.id} → ${d}`).not.toBeNull()
      }
    }
  })

  it('never returns a disabled or unknown id', () => {
    const nodes = settingsLike()
    nodes[3] = { ...nodes[3], disabled: true }
    nodes[9] = { ...nodes[9], disabled: true }
    const g = new FocusGraph(nodes)
    expect(g.has('tab3')).toBe(false)
    for (const n of g.nodes) {
      for (const d of DIRS) {
        const next = g.next(n.id, d)
        expect(next).not.toBeNull()
        expect(g.has(next as string), `${n.id} → ${d} = ${next}`).toBe(true)
      }
    }
  })

  it('is strongly connected — every node reaches every other', () => {
    const g = new FocusGraph(settingsLike())
    const all = g.nodes.map((n) => n.id).sort()
    for (const n of g.nodes) {
      const seen = [...reachableFrom(g, n.id)].sort()
      expect(seen, `from ${n.id}`).toEqual(all)
    }
  })

  it('stays strongly connected with holes punched in it', () => {
    // A settings tree with empty categories has exactly this shape: several
    // disabled rows scattered through an otherwise regular grid.
    const nodes = settingsLike().map((n, i) => (i % 4 === 1 ? { ...n, disabled: true } : n))
    const g = new FocusGraph(nodes)
    const all = g.nodes.map((n) => n.id).sort()
    expect(all.length).toBeGreaterThan(2)
    for (const n of g.nodes) expect([...reachableFrom(g, n.id)].sort(), `from ${n.id}`).toEqual(all)
  })
})

describe('FocusGraph — direction is what it looks like', () => {
  const g = new FocusGraph(settingsLike())

  it('moves along a row without leaving it', () => {
    expect(g.next('tab0', 'right')).toBe('tab1')
    expect(g.next('tab2', 'left')).toBe('tab1')
  })

  it('moves down a column without drifting sideways', () => {
    expect(g.next('row0', 'down')).toBe('row1')
    expect(g.next('cat3', 'up')).toBe('cat2')
  })

  it('wraps within the group at an edge rather than going dead', () => {
    // Nothing to the left of the first tab — so it wraps to the last, which is
    // what a stick held against the edge should do.
    expect(g.next('tab0', 'left')).toBe('tab4')
    expect(g.next('row8', 'down')).toBe('row0')
  })

  it('crosses between groups when the geometry says so', () => {
    // The category rail sits left of the control rows; nothing wraps here,
    // there is a real neighbour in that direction.
    expect(g.next('cat0', 'right')).toBe('row0')
    expect(g.next('row0', 'left')).toBe('cat0')
  })

  it('prefers an aligned neighbour over a nearer diagonal one', () => {
    // A tall left cell beside two short right ones: pressing right from the
    // tall cell must pick the one whose span it actually overlaps.
    const g2 = new FocusGraph([
      { id: 'src', rect: rect(0, 100, 80, 40), group: 'g' },
      { id: 'diagonal', rect: rect(100, 40, 80, 20), group: 'g' },
      { id: 'aligned', rect: rect(140, 100, 80, 40), group: 'g' },
    ])
    expect(g2.next('src', 'right')).toBe('aligned')
  })
})

describe('FocusGraph — edges', () => {
  it('returns null only when there is nowhere to go', () => {
    const one = new FocusGraph([{ id: 'a', rect: rect(0, 0, 10, 10), group: 'g' }])
    for (const d of DIRS) expect(one.next('a', d)).toBeNull()
    expect(new FocusGraph([]).first()).toBeNull()
  })

  it('starts at the top-left, not at whatever was declared first', () => {
    const g2 = new FocusGraph([
      { id: 'late', rect: rect(300, 400, 10, 10), group: 'g' },
      { id: 'topleft', rect: rect(10, 10, 10, 10), group: 'g' },
    ])
    expect(g2.first()).toBe('topleft')
  })

  it('reseats a vanished focus to the nearest survivor, not to the top', () => {
    const g2 = new FocusGraph([
      { id: 'a', rect: rect(0, 0, 40, 20), group: 'g' },
      { id: 'b', rect: rect(0, 200, 40, 20), group: 'g' },
    ])
    // The node that was focused sat next to `b`; focus should land there
    // rather than jumping back to the top of the panel.
    expect(g2.reseat('gone', rect(0, 190, 40, 20))).toBe('b')
    expect(g2.reseat('a')).toBe('a')
    expect(g2.reseat(null)).toBe('a')
  })

  it('skips disabled nodes in `at` and `first`', () => {
    const g2 = new FocusGraph([
      { id: 'off', rect: rect(0, 0, 40, 20), group: 'g', disabled: true },
      { id: 'on', rect: rect(0, 40, 40, 20), group: 'g' },
    ])
    expect(g2.at(5, 5)).toBeNull()
    expect(g2.at(5, 45)).toBe('on')
    expect(g2.first()).toBe('on')
  })
})
