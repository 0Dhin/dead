import { readSettingIndex } from './ui/hud'

/**
 * THE FRAME RATE CAP — how often the app loop is allowed to draw.
 *
 * Pure arithmetic and a polled setting key: no `three`, no DOM beyond
 * `localStorage`, so the pacing can be argued about in a test instead of on a
 * GPU (the shape `content/world/quality.view.ts` already uses for the presets).
 * `createApp`'s loop owns the only call site; everything else here is data.
 *
 * WHY IT IS NOT A `Quality` FIELD (ADR 0043). The graphics presets are a
 * monotone ladder — "down is never dearer" — and this is not on that ladder: a
 * machine that can hold HIGH may still want 60 for heat, fans, battery or a
 * steady picture, and a machine on OFF may want everything its panel will give
 * it. Coupling the two means neither can move alone, which is the same argument
 * the BODIES setting makes one file over. `quality.test.ts` pins the tier key
 * set precisely so that a new knob has to answer this question out loud.
 *
 * WHY THE LADDER LIVES IN THE FRAMEWORK rather than in content, when the
 * presets do not: a preset is the LOOK, and the look is dead's identity. A
 * frame interval names no colour, panel, tab, readout or key (docs/ui.md's
 * test) — it is a property of the loop, which is framework. Content still owns
 * the ROW: `content/world/environment.view.ts` declares the `SettingSpec` and
 * the menu paints it. One definition of the key and one of the ladder, imported
 * by both sides, which is what stops a URL toggle and a menu row from becoming
 * two settings (`AVATARS_SETTING_KEY` is the precedent).
 *
 * WHAT IT IS NOT: a sim knob. The sim runs a fixed 60 Hz accumulator whatever
 * this says — `dt` simply accumulates across the callbacks the gate refuses, so
 * an admitted frame steps the ticks its elapsed time owes. Nothing here can
 * reach a number the sim reads, so the CONTENT stamp and the goldens are
 * untouched by construction (ADR 0016). If `npm run check` asks for a re-stamp
 * after a change in this file, something has leaked and THAT is the bug.
 */

/** Where the pick is remembered — the same key the sidebar writes, read
 *  through the framework's helper so the storage prefix has one home. */
export const FPS_CAP_SETTING_KEY = 'gfx.fps'

/**
 * The ladder, cheapest first, `0` meaning "whatever the display gives you".
 *
 * Stored as a choice INDEX (that is what the menu's control writes), so this
 * order is the persisted format: reordering it silently moves every player's
 * remembered pick. Append, don't insert.
 */
export const FPS_CAPS: readonly number[] = [30, 60, 90, 120, 144, 0]

/**
 * The labels, index-for-index with {@link FPS_CAPS}.
 *
 * The last one is **Display**, not "Unlimited", and the distinction is not
 * pedantry: `requestAnimationFrame` is vsync-locked, so there is no
 * above-refresh mode in a browser at all. A menu offering one would be
 * promising a thing the platform cannot do, and the player who picked it would
 * blame the game for the number their panel was always going to give them.
 */
export const FPS_CAP_LABELS: readonly string[] = ['30', '60', '90', '120', '144', 'Display']

/** 60 on a machine that has never chosen. High enough to feel like a game,
 *  low enough that a strong machine stops spinning its fans to draw frames
 *  nobody asked for — and it is the sim's own rate, so a capped frame and a
 *  tick line up instead of beating against each other. */
export const FPS_CAP_DEFAULT_INDEX = 1

/**
 * The cap in Hz right now, or 0 for the display's own rate.
 *
 * Polled per frame, like `render/audio.ts`'s volumes and `avatarsEnabled()`: a
 * setting is a plain localStorage key with no change event, so polling is what
 * makes the menu pick land on the next frame rather than the next reload. That
 * is also why the `SettingSpec` in content needs no `onSelect` work — writing
 * the key IS the action.
 */
export function frameCapHz(): number {
  return FPS_CAPS[readSettingIndex(FPS_CAP_SETTING_KEY, FPS_CAPS.length, FPS_CAP_DEFAULT_INDEX)] ?? 0
}

/**
 * Refresh periods below this are not a display (ms). A `requestAnimationFrame`
 * delta of ~0 happens — two callbacks coalesced, a timer resolution artefact,
 * the first frame after a resume — and letting one define the refresh period
 * would collapse the tolerance to nothing and turn the gate into the naive
 * version. 2 ms is 500 Hz: past any panel that exists, and comfortably below
 * 240 Hz's 4.17.
 */
const MIN_VSYNC_MS = 2

/**
 * Refresh periods above this are a stall, not a display (ms). 20 ms is 50 Hz —
 * below the slowest panel anyone renders on, so anything longer is a dropped
 * frame, a GC pause or a backgrounded tab, and must not be mistaken for a slow
 * monitor.
 *
 * A machine so slow that EVERY callback exceeds this never produces a sample at
 * all, and the estimate stays at {@link ASSUMED_VSYNC_MS}. That is the harmless
 * case by construction: a loop that cannot reach 50 fps is not being limited by
 * a cap of 60 or above, and the widest tolerance this can produce is 8.3 ms.
 */
const MAX_VSYNC_MS = 20

/** Refresh assumed until the loop has seen enough callbacks to measure one
 *  (ms). 60 Hz — the commonest panel, and the conservative guess: assuming a
 *  FAST display would make the tolerance too small and undershoot the cap for
 *  the first handful of frames. */
const ASSUMED_VSYNC_MS = 1000 / 60

/** How many raw callback deltas the refresh estimate is taken over. A running
 *  minimum, because the shortest gap between two callbacks IS the refresh
 *  period — every longer one is a frame the browser missed. Re-measured over a
 *  window rather than kept forever so that moving a laptop between a 60 Hz
 *  built-in panel and a 144 Hz external one is followed rather than pinned to
 *  whichever booted first. */
const VSYNC_WINDOW = 120

/**
 * The gate itself.
 *
 * THE NAIVE VERSION IS WRONG, in the direction that costs frames, and it is
 * worth spelling out because it is what everyone writes first:
 *
 * ```ts
 * if (now - last < 1000 / cap) return   // ← undershoots, and drifts
 * ```
 *
 * `requestAnimationFrame` fires only on refresh boundaries, so a threshold the
 * display cannot land on exactly is always crossed LATE — by a whole vsync, not
 * by a rounding error. On a 144 Hz panel (6.94 ms) a 60 cap (16.67 ms) is first
 * satisfied at 20.83 ms — three vsyncs, an honest **48 fps**. Worse on a 120 Hz
 * panel asking for 90, which lands on **60**. The player sets a number, gets
 * two-thirds of it, and the setting looks broken rather than conservative. And
 * `last = now` throws away the remainder every time, so the error compounds.
 *
 * Two corrections, both cheap:
 *
 *  1. **A deadline that advances by the interval, not to `now`.** `nextAt +=
 *     interval` keeps the long-run average exactly at the cap; the frames land
 *     on alternating vsyncs (2, 3, 2, 3 …) and average out instead of drifting
 *     down. A re-arm guards it: being more than a WHOLE interval behind is not
 *     rounding — it is a tab switch, a GC pause, or a cap set above the panel's
 *     refresh — and paying that debt back would release a burst of back-to-back
 *     frames at exactly the moment the loop is already recovering a sim debt.
 *  2. **A tolerance of half the measured refresh period.** It lets a callback
 *     that arrives fractionally early through, which is what turns "the first
 *     vsync at or after the deadline" into "the vsync NEAREST the deadline".
 *
 * WHAT THIS CANNOT FIX, and the honest thing to say about it: a cap that is not
 * an integer divisor of the refresh rate cannot be evenly PACED. 60 on a 144 Hz
 * panel alternates 13.9 ms and 20.8 ms gaps forever. The average is exactly 60
 * and the sim is unaffected, but the 7 ms sawtooth is visible to some people —
 * on that panel 72 is genuinely smoother than 60, despite being faster. The
 * only real cure is offering fractions of the refresh (½, ⅓) rather than
 * absolute numbers, which is a menu decision and not a gate one.
 */
export class FrameGate {
  /** 0 = draw on every callback (the display's own rate). */
  private capHz = 0
  private interval = 0
  /** The timestamp the next admitted frame is DUE. */
  private nextAt = 0
  private prevRaw = 0
  private vsyncMs = ASSUMED_VSYNC_MS
  /** The running minimum being built for the next window. */
  private vsyncMin = Number.POSITIVE_INFINITY
  private vsyncSeen = 0

  /** The cap in Hz, or 0 for the display rate. Idempotent — the loop hands it
   *  the polled value every callback, and the same value is not a change. */
  setCap(hz: number): void {
    if (hz === this.capHz) return
    this.capHz = hz > 0 ? hz : 0
    this.interval = this.capHz > 0 ? 1000 / this.capHz : 0
    // Re-arm rather than carry a deadline computed against the old interval:
    // switching 30 → 144 with a stale `nextAt` would hold the loop dark for up
    // to a thirtieth of a second, which reads as a hitch on the pick.
    this.nextAt = 0
  }

  /** The cap in force, in Hz — 0 for the display rate. What the dev panel
   *  reports, so its fps label names what is actually limiting the number
   *  rather than assuming vsync. */
  get cap(): number {
    return this.capHz
  }

  /** The measured refresh period in ms — the display's, not the cap's. Read
   *  only by the tests: the estimator is half of why the gate hits its cap, and
   *  testing it through the admit rate alone would not distinguish a bad
   *  estimate from a bad deadline. */
  get refreshMs(): number {
    return this.vsyncMs
  }

  /**
   * May this callback draw? Call ONCE per `requestAnimationFrame`, before
   * anything else in the frame — a refused callback must do no work at all
   * (see the loop's note about `input.pump`).
   */
  admit(now: number): boolean {
    this.measure(now)
    if (this.interval === 0) return true
    if (this.nextAt === 0) {
      // First admitted frame under this cap: due immediately, and the ladder
      // starts from here.
      this.nextAt = now + this.interval
      return true
    }
    if (now < this.nextAt - this.vsyncMs * 0.5) return false
    // BY THE INTERVAL, not to `now` — this one line is the drift-free property.
    // Advancing the deadline to the moment the frame happened to land would
    // throw the remainder away every time and let the rate sag below the cap;
    // advancing it by exactly one interval makes the lateness of this frame the
    // earliness of the next, so the long-run rate is the cap by construction.
    this.nextAt += this.interval
    // …unless we are more than a WHOLE interval behind, which is not rounding.
    // It is a tab that was hidden, a GC pause, or a cap set above the panel's
    // refresh — and re-arming is what stops the loop banking that credit and
    // spending it as a burst of back-to-back frames on the way back.
    if (this.nextAt < now) this.nextAt = now + this.interval
    return true
  }

  /** Track the display's refresh from the RAW callback cadence — every
   *  callback, admitted or not, because a refused one still arrives on a
   *  vsync and is in fact the cleanest sample there is. */
  private measure(now: number): void {
    const raw = now - this.prevRaw
    this.prevRaw = now
    if (raw < MIN_VSYNC_MS || raw > MAX_VSYNC_MS) return
    this.vsyncMin = Math.min(this.vsyncMin, raw)
    if (++this.vsyncSeen >= VSYNC_WINDOW) {
      this.vsyncMs = this.vsyncMin
      this.vsyncMin = Number.POSITIVE_INFINITY
      this.vsyncSeen = 0
    } else if (this.vsyncMin < this.vsyncMs) {
      // Adopt a FASTER reading immediately — the assumed 60 Hz start would
      // otherwise undershoot a 144 Hz panel for the first two seconds, which
      // is exactly the window someone watches after changing the setting.
      this.vsyncMs = this.vsyncMin
    }
  }
}
