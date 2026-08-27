import { describe, expect, it } from 'vitest'
import { guardFrame } from '../src/frame-guard'

/**
 * The invariant: a frame that throws costs you THAT FRAME, never the loop.
 *
 * The bug this pins is the expensive one — `createApp`'s frame ended with
 * `requestAnimationFrame(frame)` as its last statement, so one throw anywhere
 * above it ended the game with a frozen picture and no visible reason. These
 * tests are the reason that cannot come back.
 */
describe('frame guard', () => {
  /** A hand-cranked scheduler: `step()` runs whatever the last frame asked for. */
  const driver = () => {
    let next: ((now: number) => void) | null = null
    const schedule = (cb: (now: number) => void): void => { next = cb }
    return {
      schedule,
      pending: () => next !== null,
      step: (now: number) => { const cb = next; next = null; cb?.(now) },
    }
  }

  it('keeps scheduling after a frame throws', () => {
    const d = driver()
    let ran = 0
    const g = guardFrame((now) => { ran++; if (now === 2) throw new Error('boom') }, d.schedule, () => {})
    d.schedule(g.frame)
    for (const t of [1, 2, 3, 4]) d.step(t)
    expect(ran).toBe(4) // the throw at t=2 did not stop t=3 and t=4
    expect(g.faults()).toBe(1)
    expect(d.pending()).toBe(true) // still asking for more
  })

  it('never stops asking for the next frame, even when every frame throws', () => {
    const d = driver()
    let ran = 0
    const g = guardFrame(() => { ran++; throw new Error('always') }, d.schedule, () => {})
    d.schedule(g.frame)
    for (let i = 0; i < 50; i++) d.step(i)
    expect(ran).toBe(50)
    expect(d.pending()).toBe(true)
  })

  it('reports the first of each distinct fault and not its repeats', () => {
    const d = driver()
    const reports: unknown[] = []
    let now = 0
    const g = guardFrame(() => { throw new Error(now < 10 ? 'first' : 'second') }, d.schedule,
      (_m, e) => reports.push(e))
    d.schedule(g.frame)
    for (now = 0; now < 20; now++) d.step(now)
    expect(g.faults()).toBe(20) // every frame really did fault…
    expect(reports).toHaveLength(2) // …and the console got two lines, not twenty
    expect(g.seen().map((s) => s.split(' @ ')[0])).toEqual(['Error: first', 'Error: second'])
  })

  it('passes the timestamp through untouched on a good frame', () => {
    const d = driver()
    const stamps: number[] = []
    const g = guardFrame((now) => stamps.push(now), d.schedule, () => {})
    d.schedule(g.frame)
    for (const t of [16.7, 33.4, 50.1]) d.step(t)
    expect(stamps).toEqual([16.7, 33.4, 50.1])
    expect(g.faults()).toBe(0)
    expect(g.seen()).toEqual([])
  })

  it('survives a thrown non-Error', () => {
    const d = driver()
    const reports: unknown[] = []
    const g = guardFrame(() => { throw 'a string, because someone will' }, d.schedule, (_m, e) => reports.push(e))
    d.schedule(g.frame)
    d.step(1)
    d.step(2)
    expect(g.faults()).toBe(2)
    expect(reports).toHaveLength(1)
    expect(d.pending()).toBe(true)
  })
})
