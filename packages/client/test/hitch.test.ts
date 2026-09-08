// The hitch log's detector — pure arithmetic over a frame series, so all of
// it runs in node. What it CANNOT cover is whether the counters it is handed
// mean what they say: `readPipelineCounts` reads a three-internal field and is
// verified on hardware or not at all (C3).
import { describe, expect, it } from 'vitest'
import {
  HITCH_FACTOR,
  HITCH_MIN_MS,
  HITCH_RECOMPUTE,
  HITCH_WARMUP,
  HitchLog,
  describeHitch,
  type HitchCounts,
  type HitchState,
} from '../src/hitch'

const COUNTS: HitchCounts = {
  pipelines: 0,
  programs: 0,
  geometries: 0,
  textures: 0,
  entities: 0,
  bodies: 0,
}
const STATE: HitchState = { ticks: 1, shed: 0, dynamicScale: 1, heapMB: -1 }

/** Feed `n` frames of `ms`, returning the events they produced. */
function run(
  log: HitchLog,
  frames: readonly number[],
  counts: (i: number) => Partial<HitchCounts> = () => ({}),
  state: (i: number) => Partial<HitchState> = () => ({}),
): ReturnType<HitchLog['sample']>[] {
  const out: ReturnType<HitchLog['sample']>[] = []
  let now = 0
  for (let i = 0; i < frames.length; i++) {
    now += frames[i] as number
    out.push(log.sample(now, frames[i] as number, { ...COUNTS, ...counts(i) }, { ...STATE, ...state(i) }))
  }
  return out
}

const steady = (n: number, ms = 16.7): number[] => Array.from({ length: n }, () => ms)

describe('the detector', () => {
  it('says nothing about a steady frame rate', () => {
    const log = new HitchLog()
    const events = run(log, steady(600)).filter((e) => e !== null)
    expect(events).toHaveLength(0)
    expect(log.median()).toBeCloseTo(16.7, 1)
  })

  it('keeps a stall, with the median it was judged against', () => {
    const log = new HitchLog()
    const events = run(log, [...steady(200), 120, ...steady(50)]).filter((e) => e !== null)
    expect(events).toHaveLength(1)
    expect(events[0]!.ms).toBe(120)
    expect(events[0]!.medianMs).toBeCloseTo(16.7, 1)
  })

  it('stays quiet through the boot storm', () => {
    // Every frame of a cold start is a stall — pipelines, textures, model
    // parses — and they are all expected. A log that opened with fifty events
    // would be read as noise and then not read at all.
    const log = new HitchLog()
    const boot = Array.from({ length: HITCH_WARMUP }, (_, i) => (i % 3 === 0 ? 90 : 16.7))
    expect(run(log, boot).filter((e) => e !== null)).toHaveLength(0)
  })

  it('needs BOTH the floor and the ratio', () => {
    // A 30 fps machine's ordinary frame is 4× a 144 Hz machine's, and neither
    // is a hitch. The ratio answers the first, the floor the second.
    const fast = new HitchLog()
    // 26 ms is over the floor and only 1.6× a 16.7 ms median: not a hitch.
    expect(run(fast, [...steady(200), 26]).filter((e) => e !== null)).toHaveLength(0)
    const slow = new HitchLog()
    // 24 ms is 2.9× a 8.3 ms median (120 Hz) and still under the floor.
    expect(run(slow, [...steady(200, 8.3), 24]).filter((e) => e !== null)).toHaveLength(0)
    // …and one that clears both is kept.
    const both = new HitchLog()
    expect(run(both, [...steady(200), HITCH_MIN_MS * HITCH_FACTOR + 1]).filter((e) => e !== null)).toHaveLength(1)
  })

  it('tracks a frame rate that legitimately changes', () => {
    // A player caps to 30, or walks into the horde. The median follows within
    // a recompute window, so the new régime is not reported as 240 hitches.
    const log = new HitchLog()
    run(log, steady(300))
    const events = run(log, steady(300, 33.3)).filter((e) => e !== null)
    expect(log.median()).toBeCloseTo(33.3, 1)
    // The changeover may report a frame or two before the median catches up;
    // what must not happen is a steady stream of them.
    expect(events.length).toBeLessThan(HITCH_RECOMPUTE)
  })

  it('reports the counter that moved, and only that one', () => {
    const log = new HitchLog()
    const events = run(
      log,
      [...steady(200), 120],
      (i) => (i >= 200 ? { pipelines: 3, bodies: 12 } : {}),
    ).filter((e) => e !== null)
    expect(events).toHaveLength(1)
    expect(events[0]!.delta.pipelines).toBe(3)
    expect(events[0]!.delta.bodies).toBe(12)
    expect(events[0]!.delta.textures).toBe(0)
    expect(describeHitch(events[0]!)).toContain('pipelines +3')
    expect(describeHitch(events[0]!)).not.toContain('textures')
  })

  it('names a stall that moved no counter, rather than shrugging', () => {
    // GC, or work off the frame path. "No counter moved" is a finding — it is
    // what sends someone to the Memory panel — and a blank line is not.
    const log = new HitchLog()
    const events = run(log, [...steady(200), 120]).filter((e) => e !== null)
    expect(describeHitch(events[0]!)).toContain('no counter moved')
  })

  it('carries the catch-up tail as state, not as a second hitch', () => {
    const log = new HitchLog()
    const events = run(log, [...steady(200), 120], undefined, (i) => (i >= 200 ? { ticks: 2 } : {})).filter(
      (e) => e !== null,
    )
    expect(events[0]!.state.ticks).toBe(2)
    expect(describeHitch(events[0]!)).toContain('sim ×2')
  })
})

describe('the readouts', () => {
  it('reports p99 as the worst of the window, not the mean', () => {
    const log = new HitchLog()
    // 236 good frames and 4 long ones: the mean barely moves, p99 does not
    // hide, which is the whole reason the panel shows this and not an average.
    // The trailing frames are the recompute window (`HITCH_RECOMPUTE`): the
    // readout is up to half a second stale by design, which is the cost of
    // not sorting the ring on the frame path.
    run(log, [...steady(236), 100, 100, 100, 100, ...steady(HITCH_RECOMPUTE + 1)])
    expect(log.p99()).toBeGreaterThan(90)
    expect(log.median()).toBeLessThan(20)
  })

  it('counts hitches inside the last minute only', () => {
    const log = new HitchLog()
    run(log, steady(200))
    let now = 200 * 16.7
    now += 120
    log.sample(now, 120, COUNTS, STATE)
    expect(log.perMinute(now)).toBe(1)
    expect(log.perMinute(now + 61_000)).toBe(0)
  })

  it('forgets everything on a reset, warm-up included', () => {
    // A tier change: the frames after it are legitimately long and the median
    // before it described a different machine.
    const log = new HitchLog()
    run(log, [...steady(300), 120])
    expect(log.perMinute(300 * 16.7 + 120)).toBe(1)
    log.reset()
    const after = run(log, [...steady(10), 120]).filter((e) => e !== null)
    expect(after).toHaveLength(0)
  })
})
