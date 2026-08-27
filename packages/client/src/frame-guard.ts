/**
 * THE FRAME LOOP MUST NOT BE ONE EXCEPTION AWAY FROM A BLACK SCREEN.
 *
 * `createApp`'s frame ended with `requestAnimationFrame(frame)` as its last
 * statement, with nothing catching. That is the whole failure: a single throw
 * anywhere in a frame — a view hook, an overlay, a pose, a HUD read — skips the
 * reschedule, and the loop is gone. Not slow, not glitching: gone, permanently,
 * on one bad frame, with the last drawn picture left on screen.
 *
 * So the report is "the game freezes", and it is the most expensive shape a bug
 * can have. The picture is frozen, the tab is still responsive, the sim has
 * stopped, and the console line that says why has scrolled off (or was never
 * looked at, because nothing on screen suggests looking). Every fault, from a
 * typo in a content view to a genuine engine bug, arrives wearing the same
 * costume and carrying no evidence.
 *
 * This makes the reschedule unconditional and the fault LOUD:
 *
 *   * the loop always continues — a frame that throws is a DROPPED frame, and
 *     the next one gets a fresh try. Recoverable faults (a transient null, one
 *     bad interpolation) become a hitch instead of the end of the session.
 *   * the fault is reported, and it is reported ONCE per distinct site. A
 *     throw on the frame path usually repeats at 60 Hz, and a console with
 *     three thousand copies of one error is as unreadable as an empty one.
 *
 * ADR 0064 has the full reasoning.
 *
 * NOT a way to ignore exceptions. Nothing here swallows quietly: the first of
 * each is printed with its stack, and {@link FrameGuard.faults} keeps the tally
 * for a readout to show. The intent is that a broken frame is *visible and
 * survivable* rather than *invisible and terminal* — the loop keeps running so
 * there is something to read the console next to.
 */

/** What a guarded loop has caught, for a readout or a test to look at. */
export interface FrameGuard {
  /** The wrapped callback. Hand THIS to `requestAnimationFrame`. */
  readonly frame: (now: number) => void
  /** Total frames dropped to a throw since start. */
  faults(): number
  /** The distinct faults, first-seen first, as their `message`. */
  seen(): readonly string[]
}

/** One line per distinct fault; a frame path repeats itself 60 times a second. */
const keyOf = (e: unknown): string => {
  if (!(e instanceof Error)) return String(e)
  // Message AND the top frame: two different call sites failing the same way
  // are two bugs, and collapsing them hides the second one.
  const top = (e.stack ?? '').split('\n')[1]?.trim() ?? ''
  return `${e.name}: ${e.message} @ ${top}`
}

/**
 * Wrap a frame body so a throw drops the frame instead of the loop.
 *
 * @param body     the real frame work
 * @param schedule how to ask for the next frame (`requestAnimationFrame`)
 * @param report   where a first-of-its-kind fault goes (defaults to console)
 */
export function guardFrame(
  body: (now: number) => void,
  schedule: (cb: (now: number) => void) => void,
  report: (message: string, error: unknown) => void = (m, e) => console.error(m, e),
): FrameGuard {
  const seen: string[] = []
  let faults = 0
  const frame = (now: number): void => {
    try {
      body(now)
    } catch (e) {
      faults++
      const key = keyOf(e)
      if (!seen.includes(key)) {
        seen.push(key)
        report(
          `[frame] a frame threw and was dropped — the loop is still running.\n` +
            `        This is the ${seen.length === 1 ? 'first' : `${seen.length}th`} distinct fault; ` +
            `repeats of it will not be printed again.`,
          e,
        )
      }
    }
    // ALWAYS, and outside the catch: the reschedule is the one thing that must
    // happen whatever the frame did.
    schedule(frame)
  }
  return { frame, faults: () => faults, seen: () => seen }
}
