/**
 * THE LOAD GOVERNOR — render-only degradation under sustained overload.
 *
 * The press capture that motivated it (2026-08-25, staged 80-zombie ring):
 * 29 fps with the sim tick at ~12.9 ms and the rig at 11.7 — every distance
 * LOD this renderer has attenuates with range, and a press deletes range.
 * The governor is the CPU sibling of console dynamic resolution: when the
 * frame is provably over budget for long enough, it trades visual fidelity
 * the player is not studying mid-fight (pose sample rate, skinned-avatar
 * count) for frame rate, and gives it back when the load passes.
 *
 * STRICTLY RENDER-SIDE, by rule: the sim is deterministic across clients and
 * a wall-clock-driven knob must never reach it (D-rules). The consumers are
 * the rig's stride (`RigRenderer.loadShed`) and the hero-avatar budget
 * (`AvatarSync.setLoadShed`); player-possessed bodies are exempt inside the
 * rig, so the player's own pose never degrades.
 *
 * The decision is a pure function over counters — testable headlessly, and
 * deliberately slow-twitch: leveling UP takes ~a third of a second of
 * sustained overload (a single hitch never degrades anything), leveling
 * DOWN takes seconds of clear headroom (no oscillation at a boundary; the
 * same hysteresis shape as every other flip in this codebase).
 */

/** Two levels: 1 halves pose rates and the avatar budget, 2 halves again.
 *  Past that the degradation is the problem — the sim needs Phase 2. */
export const GOV_MAX_LEVEL = 2
/** Consecutive overloaded frames before a level engages (~0.3 s at 60). */
export const GOV_UP_FRAMES = 20
/** Consecutive relaxed frames before a level releases (~4 s at 60) —
 *  recovery is cheap to delay and expensive to flap. */
export const GOV_DOWN_FRAMES = 240
/** Smoothed render-thread CPU (sim+rig+avatars ms) above this = overloaded:
 *  a 60 Hz frame cannot close over ~15 ms of it. */
export const GOV_HI_MS = 15
/** …and below this = relaxed, and also the floor under which a catch-up step
 *  is not evidence of anything this governor can fix (`governorSignals`). The
 *  gap between the two thresholds is the hysteresis band. */
export const GOV_LO_MS = 10
/**
 * How many relaxed frames ONE non-relaxed frame costs on the way back up.
 *
 * It used to cost all of them: the release needed 240 CONSECUTIVE relaxed
 * frames, and a single catch-up frame — a GC pause, a pipeline compile, any
 * 33 ms hitch — reset the count to zero. On a busy main thread those come
 * more often than every four seconds, so the governor ratcheted down at boot
 * and never came back: measured at shed level 2 on a machine at 36% of its
 * CPU budget, halving the pose rate twice for nothing. Half a second per
 * hitch keeps the hysteresis and lets a merely jittery frame recover.
 */
export const GOV_COOL_PENALTY = 30

/**
 * THE TWO SIGNALS, DERIVED FROM THE WORK THIS GOVERNOR CAN ACTUALLY SHED
 * (ADR 0126).
 *
 * `shedCpuMs` is sim + rig + avatars. It is deliberately NOT the frame: the
 * render submit is the largest row in a frame here (8–10 ms at LOW against
 * 3–7 for the sim, `docs/performance.md` §4) and no lever this governor owns
 * touches it.
 *
 * `ticks >= 2` says the accumulator had to catch up, which is a real overload
 * signal for the MACHINE — and it used to be read on its own, both to engage
 * and (by its absence) to release. That is wrong in a way that only shows on
 * a machine that is slow for some other reason, because **at a 60 Hz sim,
 * "the frame stepped two ticks" is very nearly "the frame rate is under 60"**.
 * Any frame longer than DT eventually owes a second step, so on a machine
 * held at 40 fps by its render submit the signal is true several times a
 * second, for ever, whatever the pose rate is. Measured live at
 * `?mode=sandbox&horde=100` on a discrete desktop: the level sat at 2 for
 * 287 consecutive frames while the work it can shed ran at **5.8 ms of its
 * 15 ms allowance** — 39% — and 4% of frames stepped twice, which is enough
 * to drain `GOV_COOL_PENALTY` faster than calm frames repay it. That is the
 * exact failure `GOV_COOL_PENALTY`'s own note describes ("shed level 2 on a
 * machine at 36% of its CPU budget, halving the pose rate twice for
 * nothing"), arriving by a second road.
 *
 * So a catch-up step is evidence only when there is something worth shedding,
 * and a machine whose sheddable half is inside `GOV_LO_MS` is relaxed whether
 * or not the frame is closing at 60. Both halves fall out of one predicate.
 */
export function governorSignals(
  ticks: number,
  shedCpuMs: number,
): { overloaded: boolean; relaxed: boolean } {
  // Above the floor there is enough sheddable work that halving it can pay
  // for a frame; below it, shedding buys a fraction of a millisecond and
  // costs the pose rate the whole horde is drawn at.
  const worthShedding = shedCpuMs > GOV_LO_MS
  return {
    overloaded: shedCpuMs > GOV_HI_MS || (ticks >= 2 && worthShedding),
    relaxed: !worthShedding,
  }
}

export interface GovernorState {
  level: number
  hot: number
  cool: number
}

export const mkGovernor = (): GovernorState => ({ level: 0, hot: 0, cool: 0 })

/**
 * One frame's decision. `overloaded` and `relaxed` are the caller's two
 * signals (they must not both be true); anything between them holds the
 * current level. Returns the level for THIS frame.
 */
export function governorStep(g: GovernorState, overloaded: boolean, relaxed: boolean): number {
  if (overloaded) {
    g.cool = Math.max(0, g.cool - GOV_COOL_PENALTY)
    if (++g.hot >= GOV_UP_FRAMES) {
      g.hot = 0
      if (g.level < GOV_MAX_LEVEL) g.level++
    }
  } else {
    // A calm frame bleeds the hot counter rather than clearing it: a load
    // that flickers across the threshold still accumulates toward a shed.
    if (g.hot > 0) g.hot--
    if (relaxed && g.level > 0) {
      if (++g.cool >= GOV_DOWN_FRAMES) {
        g.cool = 0
        g.level--
      }
    } else if (g.level > 0) {
      g.cool = Math.max(0, g.cool - GOV_COOL_PENALTY)
    }
  }
  return g.level
}

/**
 * THE RESOLUTION GOVERNOR — the GPU sibling of the load governor above
 * (ADR 0117). The one above sheds CPU work; nothing degraded when the GPU was
 * behind, which left a throttling phone one answer to a slow frame: the menu.
 * Same shape as its sibling — pure over counters, slow-twitch, wide
 * hysteresis — with three properties that are the design:
 *
 *  · IT ONLY EVER REPAIRS. Clamped to 1, so it can never sharpen past what
 *    the tier and the Resolution row asked for — it is not a second owner of
 *    the buffer, it gives some of the tier's intent back to hold the frame.
 *  · IT STEPS. `setPixelRatio` reallocates every buffer-sized target (AO,
 *    eleven bloom mips, six DoF targets), so the ladder is discrete and a
 *    step is held for {@link RES_HOLD_MS}.
 *  · IT WORKS WITHOUT `gpuMs`. Most phones lack `timestamp-query`, and a
 *    phone is what this is for: a frame that misses its budget while the CPU
 *    half is provably clear can only be late for one reason.
 */

/** The rungs, sharpest first. Discrete because a step reallocates targets;
 *  0.5 at the bottom because half scale is a quarter of the fragments, which
 *  is as far as any dynamic-resolution system should go before the picture is
 *  the problem rather than the frame rate. */
export const RES_LADDER: readonly number[] = [1, 0.9, 0.8, 0.7, 0.6, 0.5]

/** Over-budget frames before a step down (~0.4 s). Longer than the CPU
 *  governor's 20 because a resolution change is VISIBLE: a hitch must never
 *  move the picture. */
export const RES_UP_FRAMES = 24
/** Comfortable frames before a step back up (~4 s). Recovery is cheap to
 *  delay and expensive to flap. */
export const RES_DOWN_FRAMES = 240
/** Hold between steps (ms): ~7 s to the bottom rung — slower than a cliff,
 *  faster than a player's patience. */
export const RES_HOLD_MS = 1500
/** Share of budget the smoothed cost must exceed to be overloaded (the 4%
 *  is the noise floor), and stay under to be comfortable. The gap is the
 *  hysteresis band, wide because a wrong guess upward is a visible wobble. */
export const RES_HI = 0.96
export const RES_LO = 0.7
/** CPU share below which a missed frame may be BLAMED on the GPU, where there
 *  is no `timestamp-query`. An inference, so cautious: a CPU near budget is an
 *  explanation shedding pixels will not fix. */
export const RES_CPU_SHARE = 0.7
/** For a CAPPED loop with no GPU time: how far past the cap counts as missing
 *  it (1.15 — a non-divisor cap paces unevenly, 60 on 144 Hz alternates 13.9
 *  and 20.8 ms) and how close counts as meeting it (the recovery signal;
 *  without one a capped device stepped down once and stayed there). */
export const RES_MISS = 1.15
export const RES_MEET = 1.02
/** The frame rate chased when the player picked none: 60, never the panel's
 *  refresh. At 144 Hz the refresh is 5.94 ms, so a healthy 90 fps read as
 *  permanent overload and halved the picture. A player who wants 144 picks it
 *  in the Frame Rate row, and a cap IS chased. */
export const RES_UNCAPPED_TARGET_MS = 1000 / 60
/** Frames of quiet after a boot or a buffer change before the governor may
 *  act (~2 s): pipelines compile on those frames and they prove nothing. */
export const RES_SETTLE_FRAMES = 120

export interface ResolutionGovernorState {
  /** The rung in force, as an index into {@link RES_LADDER}. */
  step: number
  hot: number
  cool: number
  /** Has `costMs` ever been written? A sentinel, because 0 is a legal
   *  reading and "no reading yet" is not. */
  seeded: boolean
  /** Wall-clock ms after which another step may be taken. */
  holdUntil: number
  /** Frames of settling left before this may act at all. */
  settle: number
  /** Smoothed frame cost, ms — whichever signal is being used. */
  costMs: number
}

export const mkResolutionGovernor = (): ResolutionGovernorState => ({
  step: 0,
  hot: 0,
  cool: 0,
  seeded: false,
  holdUntil: 0,
  settle: RES_SETTLE_FRAMES,
  costMs: 0,
})

export interface ResolutionSignals {
  /** GPU frame time from `timestamp-query`, or null where the adapter has
   *  none — which is most phones, and the reason for the fallback path. */
  gpuMs: number | null
  /** Wall-clock ms since the previous drawn frame. */
  frameMs: number
  /** The render thread's own share: sim + rig + avatars. */
  cpuMs: number
  /** What a frame is allowed to cost — the refresh period, or the player's
   *  frame-rate cap, less a little headroom. */
  budgetMs: number
  /** True when the player has picked a frame rate. A capped loop IDLES by
   *  design (ADR 0043), so its frame interval says nothing about headroom and
   *  the governor must not read it as overload. */
  capped: boolean
  focused: boolean
  /** `performance.now()`. */
  now: number
}

/** Smoothing on the cost signal. Matches the app loop's own `simMs`/`rigMs`
 *  EMAs, so the three numbers move at the same rate and can be compared. */
const RES_ALPHA = 0.1

/**
 * One frame's decision. Returns the scale to render at, 0.5…1.
 *
 * Call once per drawn frame. Idempotent in the sense that matters: handing it
 * the same comfortable signals forever converges on 1 and stays there.
 */
export function resolutionGovernorStep(g: ResolutionGovernorState, s: ResolutionSignals): number {
  // An unfocused window's numbers are noise; hold the rung rather than reset
  // it, so alt-tabbing away from a struggling frame is not a fresh collapse.
  if (!s.focused) return RES_LADDER[g.step] ?? 1
  if (g.settle > 0) {
    g.settle--
    return RES_LADDER[g.step] ?? 1
  }

  // The signal: a real GPU time where there is one, else the frame interval.
  // `seeded` rather than `costMs === 0` — a reading of zero is a reading.
  const measured = s.gpuMs !== null
  const raw = s.gpuMs ?? s.frameMs
  g.costMs = g.seeded ? g.costMs + (raw - g.costMs) * RES_ALPHA : raw
  g.seeded = true

  const budget = Math.max(1, s.budgetMs)
  const blameable = measured || s.cpuMs < budget * RES_CPU_SHARE

  let overloaded: boolean
  let relaxed: boolean
  if (measured || !s.capped) {
    overloaded = blameable && g.costMs > budget * RES_HI
    relaxed = g.costMs < budget * RES_LO
  } else {
    // Capped with no GPU time: the interval says nothing about headroom, only
    // whether the cap is MISSED or MET. Both readings are needed — a loop
    // idling to ~100% of budget can never satisfy a 70% `relaxed`, and the
    // first version froze such a device at whatever rung it reached.
    overloaded = blameable && g.costMs > budget * RES_MISS
    relaxed = g.costMs <= budget * RES_MEET
  }

  if (overloaded) {
    g.cool = Math.max(0, g.cool - GOV_COOL_PENALTY)
    if (++g.hot >= RES_UP_FRAMES && s.now >= g.holdUntil) {
      g.hot = 0
      if (g.step < RES_LADDER.length - 1) {
        g.step++
        g.holdUntil = s.now + RES_HOLD_MS
        // The history describes a buffer that no longer exists; re-seed, or
        // the next 24 frames earn a second step against the old readings.
        g.costMs = 0
        g.seeded = false
      }
    }
  } else {
    // A calm frame bleeds the hot counter rather than clearing it, so a load
    // flickering across the threshold still accumulates (as the CPU one does).
    if (g.hot > 0) g.hot--
    if (relaxed && g.step > 0) {
      if (++g.cool >= RES_DOWN_FRAMES && s.now >= g.holdUntil) {
        g.cool = 0
        g.step--
        g.holdUntil = s.now + RES_HOLD_MS
        g.costMs = 0
        g.seeded = false
      }
    } else if (g.step > 0) {
      // A hitch costs half a second of progress, not all of it — see
      // `GOV_COOL_PENALTY` for the ratchet this prevents.
      g.cool = Math.max(0, g.cool - GOV_COOL_PENALTY)
    }
  }
  return RES_LADDER[g.step] ?? 1
}

/** Re-arm the settling window after somebody else changed the buffer — the
 *  frames while pipelines compile are not evidence. */
export function resolutionGovernorSettle(g: ResolutionGovernorState): void {
  g.settle = RES_SETTLE_FRAMES
  g.hot = 0
  g.cool = 0
  g.costMs = 0
  g.seeded = false
}
