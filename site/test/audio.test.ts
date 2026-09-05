import { describe, expect, it } from 'vitest'
import { cullDecision, emitterFrame, nextAlt } from '@schizo/client'

/**
 * The audio decision core, headless (WebAudio plumbing is the browser's):
 * loop gain/rate derive from replicated facts, one-shots fire on EDGES of
 * the anim-intent lanes — never on level, so a held flag plays once.
 *
 * The engine-loop case used to read the TRUCK's own spec, which coupled a
 * framework contract to one item's taste in sounds — and broke the day the
 * truck went deliberately silent (its placeholder loops were the wrong
 * sounds; see its view.ts). The spec below is the same shape the truck's
 * was, so the contract stays pinned and content stays free.
 */

describe('audio emitters (derived state)', () => {
  it('an engine loop idles silent, wakes with a driver, revs with speed', () => {
    const em = {
      src: 'engine.wav',
      part: 'chassis',
      drive: (s: { possessed: boolean; speed: number }) => ({
        gain: s.possessed ? 0.35 + Math.min(0.65, s.speed / 18) : 0,
        rate: 0.8 + Math.min(1.1, s.speed / 14),
      }),
    }
    const prev = { flags: 0, actionSeq: 0 }
    const base = { animFlags: 0, animState: 0, maxWheelSlip: 0, worn: null }

    const parked = emitterFrame(em, { ...base, speed: 0, possessed: false }, 0, 0, prev)
    expect(parked.drive!.gain).toBe(0)

    const idling = emitterFrame(em, { ...base, speed: 0, possessed: true }, 0, 0, prev)
    expect(idling.drive!.gain).toBeGreaterThan(0.2)

    const cruising = emitterFrame(em, { ...base, speed: 12, possessed: true }, 0, 0, prev)
    expect(cruising.drive!.gain).toBeGreaterThan(idling.drive!.gain)
    expect(cruising.drive!.rate).toBeGreaterThan(idling.drive!.rate)
  })

  it('one-shots fire on flag RISE and action seq bumps only', () => {
    const em = { src: 'x.wav', onFlag: 1 << 2, onAction: 3 }
    const prev = { flags: 0, actionSeq: 0 }
    const s = (flags: number) => ({ speed: 0, possessed: false, animFlags: flags, animState: 0, maxWheelSlip: 0, worn: null })

    expect(emitterFrame(em, s(0), 0, 0, prev).fire).toBe(false)
    expect(emitterFrame(em, s(1 << 2), 0, 0, prev).fire).toBe(true) // rise
    expect(emitterFrame(em, s(1 << 2), 0, 0, prev).fire).toBe(false) // held — no retrigger
    expect(emitterFrame(em, s(0), 0, 0, prev).fire).toBe(false) // fall
    expect(emitterFrame(em, s(0), 1, 3, prev).fire).toBe(true) // action seq bump, matching id
    expect(emitterFrame(em, s(0), 1, 3, prev).fire).toBe(false) // same seq — no retrigger
    expect(emitterFrame(em, s(0), 2, 9, prev).fire).toBe(false) // bump, different action
  })

  it('an onAction ARRAY matches any of its ids (the flinch block — HIT-4)', () => {
    const em = { src: 'hurt.wav', onAction: [8, 9, 10, 11] }
    const prev = { flags: 0, actionSeq: 0 }
    const s = { speed: 0, possessed: false, animFlags: 0, animState: 0, maxWheelSlip: 0, worn: null }

    expect(emitterFrame(em, s, 1, 9, prev).fire).toBe(true) // in the block
    expect(emitterFrame(em, s, 2, 11, prev).fire).toBe(true) // another member
    expect(emitterFrame(em, s, 3, 12, prev).fire).toBe(false) // outside it
    expect(emitterFrame(em, s, 3, 9, prev).fire).toBe(false) // no seq bump — silent
  })

  it('the audibility cull has hysteresis, and its band holds both states', () => {
    // A far emitter leaves the scene graph (three's matrix walk visits every
    // child, visible or not — only absence is free); a near one rejoins. The
    // OUT radius sits beyond the IN radius so a body pacing at the boundary
    // cannot churn the scene-children array — inside the band, BOTH states
    // hold. refDistance 4 → in at 48 m, out at 60 m.
    const d2 = (m: number): number => m * m
    expect(cullDecision(false, d2(61), 4)).toBe('out')
    expect(cullDecision(false, d2(59), 4)).toBeNull() // inside OUT — stays
    expect(cullDecision(true, d2(47), 4)).toBe('in')
    expect(cullDecision(true, d2(49), 4)).toBeNull() // outside IN — stays out
    expect(cullDecision(false, d2(50), 4)).toBeNull() // the band holds…
    expect(cullDecision(true, d2(50), 4)).toBeNull() // …both states
    // Ambience-scale refDistance pushes the radii past any walkable map —
    // the class never calls this for ambience, but the scale is sane anyway.
    expect(cullDecision(false, d2(500), 50)).toBeNull()
  })
})

describe('one-shot takes (ADR 0068)', () => {
  it('never repeats the last take, covers all others, and handles one take', () => {
    expect(nextAlt(0, 1, 0.99)).toBe(0) // one take: nothing to avoid
    for (const count of [2, 3, 5]) {
      for (let last = 0; last < count; last++) {
        const seen = new Set<number>()
        for (let r = 0; r < 20; r++) {
          const pick = nextAlt(last, count, r / 20)
          expect(pick).not.toBe(last)
          expect(pick).toBeGreaterThanOrEqual(0)
          expect(pick).toBeLessThan(count)
          seen.add(pick)
        }
        expect(seen.size).toBe(count - 1) // uniform over the OTHERS
      }
    }
  })
})
