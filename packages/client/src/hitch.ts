/**
 * THE HITCH LOG — the frame that stalled, and what changed on it.
 *
 * A dropped frame is reported as "the fps randomly dips and comes back", and
 * that report is unactionable for a structural reason: every TIMING the perf
 * panel shows is EMA-smoothed over 10-20 frames (`createApp`'s `fps`, `simMs`,
 * `renderMs`), so a single 120 ms frame arrives as a small bump in a moving
 * average and is gone before anyone can look at it. The frame that stalled is
 * never in evidence. (`gpuMs` is unsmoothed and still cannot show one: it is
 * the last resolved query, and a stall is rarely on the GPU.)
 *
 * So this keeps it. A ring of raw frame intervals, and beside each one the
 * counters that can NAME a stall — pipelines and shader programs created
 * (three compiles a render pipeline synchronously the first time a material is
 * drawn), geometries and textures allocated, entities and bodies that arrived,
 * sim ticks stepped, both governors, the JS heap. A frame that overruns the
 * running median by enough is kept as an event WITH ITS DELTAS, which is the
 * difference between "something hitched" and "a pipeline was compiled".
 *
 * ALWAYS ON, not behind the flag. One sample is ~10 numbers written into a
 * preallocated slot — no allocation, no work the frame would notice — and the
 * panel's `p99` row is worth more than the flag saves. `?hitch` only adds the
 * console line per event, because a console write IS work and the whole point
 * is not to perturb the thing being measured.
 *
 * What it cannot do: say WHY within the frame. It says which counter moved,
 * which is enough to pick the fix or to know that a DevTools recording is
 * needed (docs/performance.md §3).
 */

/**
 * What the frame did, sampled per frame and reported as DELTAS — "a pipeline
 * was created on that frame" is a cause where "198 pipelines exist" is a fact
 * about the session. Every one of them can fall as well as rise (a pipeline is
 * released, a body despawns), and a negative delta reads as the cause it is.
 */
export interface HitchCounts {
  /** Render + compute pipelines in three's cache. Up = a synchronous compile. */
  pipelines: number
  /** Distinct shader programs. Up without `pipelines` = a new stage pairing. */
  programs: number
  geometries: number
  textures: number
  entities: number
  bodies: number
}

/** Facts about the frame itself — reported raw, not as deltas. */
export interface HitchState {
  /** Sim ticks stepped this frame. ≥2 after a stall is the catch-up tail. */
  ticks: number
  /** The load governor's shed level. */
  shed: number
  /** The resolution governor's factor. */
  dynamicScale: number
  /** JS heap in MB where the browser exposes it (Chrome), else -1. A drop
   *  across a hitch with no counter delta is a major GC. */
  heapMB: number
}

export interface HitchEvent {
  /** Seconds since the log started (or since the last `reset`). */
  at: number
  /** The frame's interval, ms. */
  ms: number
  /** What a frame was costing around it — the median this was judged against. */
  medianMs: number
  delta: HitchCounts
  state: HitchState
}

/** Frames kept. 240 is ~4 s at 60 Hz: long enough that the median describes
 *  the current situation rather than the last one. */
export const HITCH_RING = 240
/**
 * A frame is a hitch when it exceeds BOTH the absolute floor and the relative
 * one. Without the ratio a 30 fps machine would report every frame it draws;
 * without the floor a 144 Hz one would report a 20 ms frame, which is three
 * times its median and still nothing anybody feels.
 */
export const HITCH_MIN_MS = 25
export const HITCH_FACTOR = 2.5
/**
 * Samples before the log will report anything. Boot compiles pipelines,
 * uploads textures and parses models — every one of those frames is a stall,
 * they are all EXPECTED, and a log that opened with fifty of them would be
 * read as noise and then not read at all. One second of settling.
 */
export const HITCH_WARMUP = 60
/**
 * How often the median and p99 are recomputed, in frames. The ring is sorted
 * into a scratch array; at 240 entries twice a second that is nothing, where
 * sorting per frame would be this module's own contribution to the problem.
 * The cost is that the threshold can be up to this many frames stale, which
 * only matters while the frame rate is CHANGING — and a hitch during a change
 * of régime is not the interesting kind.
 */
export const HITCH_RECOMPUTE = 30
/** Events kept for `__schizo.hitches`. A session with more than this many has
 *  already answered the question. */
export const HITCH_KEEP = 64
/** The window `perMinute` reports over, ms. */
export const HITCH_WINDOW_MS = 60_000

const ZERO_COUNTS: HitchCounts = {
  pipelines: 0,
  programs: 0,
  geometries: 0,
  textures: 0,
  entities: 0,
  bodies: 0,
}

const COUNT_KEYS = Object.keys(ZERO_COUNTS) as (keyof HitchCounts)[]

export class HitchLog {
  /** Raw intervals, a plain ring — index `head` is the next write. */
  private readonly ring = new Float32Array(HITCH_RING)
  private readonly scratch = new Float32Array(HITCH_RING)
  private head = 0
  private filled = 0
  /** The previous frame's counters, so a delta needs no allocation. */
  private readonly prev: HitchCounts = { ...ZERO_COUNTS }
  /** The delta scratch — held, never handed out (an event copies it). */
  private readonly delta: HitchCounts = { ...ZERO_COUNTS }
  private hasPrev = false
  private sinceRecompute = 0
  private medianMs = 16.7
  private p99Ms = 16.7
  private events: HitchEvent[] = []
  /** Wall-clock of each kept event, for `perMinute`. */
  private stamps: number[] = []
  private started = 0
  private samples = 0

  /**
   * One frame. `ms` is the RAW interval — not the clamped `dt` the sim runs
   * on, which is exactly the number a stall is missing from.
   *
   * Returns the event if this frame was one, else null, so the caller can log
   * it without asking the log a second question.
   */
  sample(now: number, ms: number, counts: HitchCounts, state: HitchState): HitchEvent | null {
    if (this.samples === 0) this.started = now
    this.samples++
    this.ring[this.head] = ms
    this.head = (this.head + 1) % HITCH_RING
    if (this.filled < HITCH_RING) this.filled++

    if (--this.sinceRecompute <= 0) {
      this.sinceRecompute = HITCH_RECOMPUTE
      this.recompute()
    }

    const previous = this.prev
    const had = this.hasPrev
    // Copied into the held object rather than replaced: the frame path
    // allocates nothing (docs/performance.md, "Allocation discipline").
    for (const k of COUNT_KEYS) {
      const v = counts[k]
      if (had) this.delta[k] = v - previous[k]
      previous[k] = v
    }
    this.hasPrev = true

    if (!had || this.samples <= HITCH_WARMUP) return null
    if (ms <= HITCH_MIN_MS || ms <= this.medianMs * HITCH_FACTOR) return null

    const event: HitchEvent = {
      at: (now - this.started) / 1000,
      ms,
      medianMs: this.medianMs,
      delta: { ...this.delta },
      state: { ...state },
    }
    this.events.push(event)
    this.stamps.push(now)
    if (this.events.length > HITCH_KEEP) {
      this.events.shift()
      this.stamps.shift()
    }
    return event
  }

  private recompute(): void {
    const n = this.filled
    if (n === 0) return
    const s = this.scratch.subarray(0, n)
    s.set(this.ring.subarray(0, n))
    s.sort()
    this.medianMs = s[Math.floor(n / 2)] ?? 16.7
    this.p99Ms = s[Math.min(n - 1, Math.floor(n * 0.99))] ?? this.medianMs
  }

  /** The typical frame, ms — what a hitch is judged against. */
  median(): number {
    return this.medianMs
  }

  /**
   * The 99th-percentile frame over the ring, ms. THE number this whole plan is
   * defined on: a mean says the machine is fast enough and a p99 says whether
   * it is ever not.
   */
  p99(): number {
    return this.p99Ms
  }

  /** Hitches in the last minute — the panel's row, and the exit criterion. */
  perMinute(now: number): number {
    let n = 0
    for (let i = this.stamps.length - 1; i >= 0; i--) {
      if (now - (this.stamps[i] as number) > HITCH_WINDOW_MS) break
      n++
    }
    return n
  }

  /** Every kept event, oldest first. */
  all(): readonly HitchEvent[] {
    return this.events
  }

  /**
   * Forget everything, including the warm-up.
   *
   * A tier change reallocates every buffer-sized target and recompiles the
   * pipelines behind it, so the frames after one are legitimately long and the
   * median before it described a different machine. Judging the new tier
   * against the old one's median is the same class of error the resolution
   * governor's own settle exists to prevent (`governor.ts`).
   */
  reset(): void {
    this.head = 0
    this.filled = 0
    this.samples = 0
    this.hasPrev = false
    this.sinceRecompute = 0
    this.events = []
    this.stamps = []
  }
}

/**
 * Pipelines and shader programs three currently holds, or -1 -1 where it does
 * not hold them where we look.
 *
 * THE ONE PRIVATE FIELD THIS PLAN READS, and it is worth naming why. Pipeline
 * creation is the single most likely cause of a stall in a WebGPU renderer —
 * `WebGPUPipelineUtils` compiles synchronously on first draw — and
 * `renderer.info` counts draw calls, triangles, geometries and textures but
 * not pipelines. Without this the log can say "a frame stalled and nothing we
 * can see changed", which is precisely the report we already have.
 *
 * Written defensively (optional chaining, -1 on absence) so a three upgrade
 * that renames the field costs a missing column rather than a crash, and the
 * missing column is visible: -1 is not 0.
 *
 * Writes into `out` rather than returning a pair, because this runs on the
 * frame path and a log built to find GC stalls must not be a source of them.
 */
export function readPipelineCounts(renderer: unknown, out: { pipelines: number; programs: number }): void {
  const p = (renderer as { _pipelines?: { caches?: Map<unknown, unknown>; programs?: Record<string, Map<unknown, unknown>> } })._pipelines
  if (p === undefined) {
    out.pipelines = -1
    out.programs = -1
    return
  }
  const progs = p.programs
  out.pipelines = p.caches?.size ?? -1
  out.programs =
    progs === undefined ? -1 : (progs.vertex?.size ?? 0) + (progs.fragment?.size ?? 0) + (progs.compute?.size ?? 0)
}

/** The JS heap in MB, or -1 where the browser does not expose it. */
export function readHeapMB(): number {
  const m = (performance as { memory?: { usedJSHeapSize: number } }).memory
  return m === undefined ? -1 : m.usedJSHeapSize / 1048576
}

/** One line, dense enough to read in a console and to paste into an ADR. */
export function describeHitch(e: HitchEvent): string {
  const parts: string[] = []
  for (const k of COUNT_KEYS) {
    const d = e.delta[k]
    if (d !== 0) parts.push(`${k} ${d > 0 ? '+' : ''}${d}`)
  }
  if (e.state.ticks !== 1) parts.push(`sim ×${e.state.ticks}`)
  if (e.state.shed > 0) parts.push(`shed L${e.state.shed}`)
  if (e.state.dynamicScale < 1) parts.push(`dyn ${e.state.dynamicScale.toFixed(2)}×`)
  if (e.state.heapMB >= 0) parts.push(`heap ${e.state.heapMB.toFixed(0)} MB`)
  const why = parts.length > 0 ? parts.join(' · ') : 'no counter moved (GC, or off the frame path)'
  return `[hitch] ${e.ms.toFixed(0)} ms at ${e.at.toFixed(1)}s (median ${e.medianMs.toFixed(1)}) — ${why}`
}
