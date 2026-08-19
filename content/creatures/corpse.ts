/**
 * LAND, LIE, GO — the retirement clock for a body and for what came off it.
 *
 * A CATEGORY MODULE for the same reason `waves.ts` is one: two brains need it
 * and neither may reach into the other's folder (P3). It arrived in
 * `zombie/entity.ts` and stayed there, so for one merge cycle the normal zombie
 * dissolved on a rest-gated clock while the three variants ran the flat count
 * it had replaced — three of four bodies in the same wave vanishing mid-tumble,
 * with a comment in the shared brain claiming the two were "the same contract".
 * That is what a shared behaviour living inside one folder costs.
 *
 * THE SIM HALF IS ONLY THE CLOCK. Nothing here moves, hides or fades anything:
 * a corpse lies exactly where it fell for as long as it is visible, and what
 * these functions return is the one number both halves read. The drawing is
 * `content/creatures/kit.view.ts`, off these same counters.
 */

import { dollParts } from '@schizo/body'
import type { Ctx } from '@schizo/engine'

/** m/s below which a thing counts as having LANDED. Generous: a corpse on a
 *  slope creeps, and waiting for a true zero means waiting forever. */
const REST_SPEED = 0.4

/** Ticks a corpse lies where it fell before it goes. 1.5 s — long enough
 *  to read the ragdoll, short enough the dissolve is the death you see.
 *  5 s hid the fade unless you stared (usually at a tank/super). */
export const CORPSE_LINGER = 90

/** …and for a limb, which is smaller, more numerous, and less interesting to
 *  look at once it has stopped moving. */
export const LIMB_LINGER = 180

/** Ticks the dissolve itself takes. Slow enough not to read as a pop, quick
 *  enough that the body is gone before you have looked back at it. Exported
 *  because the view divides by it to get the 0..1 the renderer wants, and two
 *  copies of a fade length is a fade that ends twice. */
export const FADE_TICKS = 96

/** Total life of a corpse or limb from the moment it lands: lie, then fade.
 *  Past this the caller is free to despawn or sleep it. */
export const retireTotal = (linger: number): number => linger + FADE_TICKS

/**
 * One beat of a thing's retirement, for one set of parts. Returns the advanced
 * counter; the caller owns where it is stored, which is the only difference
 * between a corpse (one counter) and a severed limb (one per joint) — the
 * arithmetic is identical, so it is written once.
 *
 * The counter only advances while the parts are SLOW, which is what makes
 * "after it lands" the trigger rather than "after it was killed": a body still
 * rolling down a bank, or one a truck is shunting, holds at 0 and its five
 * seconds start when it comes to rest. A flat count from the crash — which is
 * what the variants ran before this module existed — deletes it mid-roll, in
 * front of you.
 */
export function retire(ctx: Ctx, parts: readonly string[], t: number, linger: number): number {
  // Past the fade there is nothing left to time; the caller decides what
  // becoming invisible means for its kind of thing.
  if (t > retireTotal(linger)) return t
  let fastest = 0
  for (const name of parts) {
    const v = ctx.part(name).velocity()
    const sp = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
    if (sp > fastest) fastest = sp
  }
  // Still moving: it has not landed, so nothing is counting yet.
  if (t === 0 && fastest > REST_SPEED * REST_SPEED) return 0
  return t + 1
}

/** Every doll part, once, at module scope — a corpse retires all of them and
 *  the list is the framework's rather than a copy of it here. */
export const DOLL_PART_NAMES: readonly string[] = Object.keys(dollParts())

/**
 * How far through its retirement a thing is, as the 0..1 the renderer wants:
 * 1 while it lies there, falling to 0 across the fade.
 *
 * Here rather than in a view file because it is the OTHER half of the constants
 * above, and splitting a fade's length from the curve that reads it is how two
 * copies of a fade length happen. View code may import it; nothing in it
 * touches the render domain.
 */
export function fadeAt(t: number, linger: number): number {
  if (t <= linger) return 1
  const f = 1 - (t - linger) / FADE_TICKS
  return f < 0 ? 0 : f
}
