/**
 * Revision numbers — the one thing every panel computes and nothing shared.
 *
 * A panel repaints only when its `rev` changes, which is what makes a still
 * frame cost nothing. Every painter therefore needs to reduce "everything that
 * can change what I draw" to one number, and before this existed each of them
 * wrote its own `h = h * 31 + s.charCodeAt(i)` loop — five copies of the same
 * ten lines, each free to drift.
 *
 * Two things it has to get right, both of which a hand-rolled version got
 * wrong at least once here:
 *
 * - **Round the floats.** Keying on a raw `fps` or a raw health value
 *   rasterises the panel on every frame forever, which defeats the entire
 *   point of having a `rev`. Pass `Math.round(x)` or a formatted string.
 * - **Distinguish absent from zero.** `null` and `0` must not collide, or a
 *   readout that vanishes looks identical to one reading zero and the panel
 *   never repaints.
 */

/**
 * Fold any mix of values into one 32-bit number.
 *
 * Order matters, and that is deliberate: `hash('a', 1)` and `hash(1, 'a')`
 * differ, so a painter cannot accidentally alias two different states by
 * passing the same values in a different order.
 */
export function hash(...parts: ReadonlyArray<string | number | boolean | null | undefined>): number {
  let h = 17
  for (const p of parts) {
    // Each type gets its own tag so `0`, `false`, `'0'` and `null` cannot
    // collapse onto the same number.
    if (p === null || p === undefined) {
      h = (h * 31 + 1) | 0
      continue
    }
    if (typeof p === 'boolean') {
      h = (h * 31 + (p ? 2 : 3)) | 0
      continue
    }
    if (typeof p === 'number') {
      // NaN would make every frame differ from every other; treat it as absent.
      h = Number.isFinite(p) ? (h * 31 + Math.round(p * 1000)) | 0 : (h * 31 + 4) | 0
      continue
    }
    h = (h * 31 + 5) | 0
    for (let i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) | 0
  }
  return h
}
