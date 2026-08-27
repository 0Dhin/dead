/**
 * LAND, LIE, FREEZE, GO — the retirement clock for a body and for what came
 * off it, and the horde-wide ledger that decides which corpse leaves next.
 *
 * A CATEGORY MODULE for the same reason `waves.ts` is one: two brains need it
 * and neither may reach into the other's folder (P3). It arrived in
 * `zombie/entity.ts` and stayed there, so for one merge cycle the normal zombie
 * dissolved on a rest-gated clock while the three variants ran the flat count
 * it had replaced — three of four bodies in the same wave vanishing mid-tumble,
 * with a comment in the shared brain claiming the two were "the same contract".
 * That is what a shared behaviour living inside one folder costs.
 *
 * ## Why the linger was 1.5 s, and why it is 45 now (ADR 0060)
 *
 * It was 90 ticks with a comment saying 5 s "hid the fade unless you stared".
 * True, and not the reason it had to be short: **a settled corpse was the most
 * expensive body in the game.** Measured (node, 2026-08-27, the `corpses`
 * bench scene):
 *
 * | body | µs/tick |
 * |---|---|
 * | hibernating zombie (ADR 0009) | ~19 |
 * | zombie in a live crush | 31–60 |
 * | settled corpse | **210–292** |
 *
 * (`HORDE_BENCH=1 HORDE_SCENE=corpses npx vitest run -c site/vitest.config.ts
 * site/test/horde-bench.test.ts` — the scene, and the A/B, are in
 * docs/horde.md and ADR 0060.)
 *
 * 120 corpses read **31 ms/tick** — twice the whole budget, from bodies doing
 * nothing. Probed: **0 of 560 corpse parts were asleep.** A 13-part jointed
 * ragdoll lying on the ground rings below the sleep threshold and never leaves
 * the solver, which is ADR 0048's trailer lattice exactly ("all 34 parts awake
 * at 1–6.5 cm/s, indefinitely"). Sleeping it by hand does not stick: re-sleeping
 * every 10 or 30 ticks measured no better than not sleeping at all, and only a
 * re-sleep EVERY tick held — at 104 µs, half the cost and still 5× a live body.
 * A corpse cannot be made cheap inside the solver; it has to leave it.
 *
 * So it does. Past `CORPSE_SOLID` a settled corpse goes PHANTOM (ADR 0047:
 * fixed-type, colliderless, a free transform holder) and costs **1.3–3.7 µs**
 * — cheaper than a hibernating live zombie. 120 corpses: **31 ms → 0.35 ms**.
 * That is the whole reason a pile is affordable, and the linger is 45 s
 * because it can now be.
 *
 * ## The four tiers
 *
 * (ADR 0060 is the whole argument, including what a longer linger broke
 * elsewhere and had to be fixed with it.)
 *
 * 1. **Falling** — full ragdoll + behaviour stack, already bounded by the
 *    tumble budget (`kit.ts`). Ends when the body stops moving.
 * 2. **Solid** — settled, still dynamic, for `CORPSE_SOLID`. This is what
 *    makes a PILE: the next body to drop lands on this one instead of through
 *    it. Bounded by `CORPSE_SOLID_MAX`, oldest frozen first.
 * 3. **Frozen** — phantom. The pose is locked where it settled; the body is
 *    still drawn, still shot (the weapons' rays opt into the phantom sweep),
 *    and still bowled by a heavy mover, because `onHit` and the heavy-index
 *    promote both already exist and both apply here unchanged.
 * 4. **Retiring** — dissolving, then despawned. Chosen by `CORPSE_CAP`,
 *    FARTHEST first, so the body that leaves is the one nobody is looking at.
 *
 * THE SIM HALF IS ONLY THE CLOCK AND THE LEDGER. Nothing here moves, hides or
 * fades anything: what these functions return is the one number both halves
 * read. The drawing is `content/creatures/kit.view.ts`, off these same
 * counters.
 */

import { dollParts } from '@schizo/body'
import type { Ctx } from '@schizo/engine'

/** m/s below which a thing counts as having LANDED. Generous: a corpse on a
 *  slope creeps, and waiting for a true zero means waiting forever. */
const REST_SPEED = 0.4

/** Ticks a corpse lies where it fell before it goes. 45 s — long enough that
 *  a fought-over doorway is still wearing the fight when you back through it,
 *  and affordable only because tier 3 below costs less than a live body does.
 *  At 1.5 s (what this replaced) a kill was gone before you had looked away
 *  from it, which is what "they fade too fast" was. */
export const CORPSE_LINGER = 2700

/** …and for a limb, which is smaller, more numerous, and less interesting to
 *  look at once it has stopped moving. NOT raised with the body: a severed
 *  limb belongs to an entity that may still be walking, so it cannot ride the
 *  freeze below — it stays in the solver until it retires, and its own end
 *  state (collisions off, asleep — `zombie-brain.ts`) is the cap on what it
 *  can cost. `LIMB_DETACH` is off on every shipped zombie anyway (a VRM
 *  humanoid bone is welded to its parent), so this is the rare path. */
export const LIMB_LINGER = 180

/** Ticks the dissolve itself takes. Slow enough not to read as a pop, quick
 *  enough that the body is gone before you have looked back at it. Exported
 *  because the view divides by it to get the 0..1 the renderer wants, and two
 *  copies of a fade length is a fade that ends twice. */
export const FADE_TICKS = 96

/**
 * Ticks a SETTLED corpse stays dynamic before it freezes — the window in which
 * another body can land on it and stack.
 *
 * 3 s, which is the honest span of "bodies dropping in the same moment". Long
 * enough that a burst through a pack piles up; short enough that the tier-2
 * population is set by the KILL RATE rather than by the linger. At a realistic
 * 3–5 kills/s that is 9–15 solid corpses, ~2–3 ms — the same bill the old
 * 1.5 s linger already paid in a firefight, now bounded instead of growing.
 */
export const CORPSE_SOLID = 180

/**
 * …and the ceiling on that, because a truck through a pack makes seven bodies
 * on one tick and a kill rate is not a promise. Past this the OLDEST solid
 * corpse freezes early, one per tick — it has had its window, and the bodies
 * still arriving are the ones that need something to land on.
 */
export const CORPSE_SOLID_MAX = 12

/**
 * Ticks between a FROZEN corpse's two scans — nearest pawn (for the retirement
 * band and the eviction rank) and heavy mover (ADR 0047's promote). Staggered
 * by entity id, as every stride in this kit is.
 *
 * It cannot move, and the fastest thing that can reach it — a truck at its own
 * top speed — covers under a metre in four ticks against a 15 m promote ring.
 * The two scans are the only wasm the frozen tick does; everything else about
 * it is arithmetic.
 */
export const CORPSE_FROZEN_STRIDE = 4

/**
 * Ticks a corpse stays physical after something thawed it.
 *
 * Hysteresis in TIME, where ADR 0047's walkers use distance — a corpse cannot
 * move, so a distance band around it would never be crossed and buys nothing;
 * what varies is the speed of whatever came to disturb it. Without this a
 * truck crossing the promote ring flips the same body on every stride
 * (measured: thaw, re-freeze on the very next tick, thaw again), and that ADR
 * is explicit that the flip — a broadphase remove and re-insert — is the
 * expensive part.
 *
 * 2 s: a heavy mover crosses the whole 15 m promote ring at its own top speed
 * in ~64 ticks, so the hold outlasts the approach and the body is dynamic when
 * the wheel arrives. A slower mover re-arms it every stride it is still there.
 */
export const CORPSE_THAW_HOLD = 120

/**
 * How many corpses may be LYING there at once, across the whole horde.
 *
 * 150 frozen bodies measure **0.4 ms/tick** headless (~0.24 in a browser) —
 * a real budget line, deliberately spent: a field that visibly remembers a
 * fight is the feature. Bodies already dissolving do not count against it;
 * they are on their way out and counting them would stall the drain.
 */
export const CORPSE_CAP = 150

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
 * rolling down a bank, or one a truck is shunting, holds at 0 and its clock
 * starts when it comes to rest. A flat count from the crash — which is what the
 * variants ran before this module existed — deletes it mid-roll, in front of
 * you.
 */
export function retire(ctx: Ctx, parts: readonly string[], t: number, linger: number): number {
  // Past the fade there is nothing left to time; the caller decides what
  // becoming invisible means for its kind of thing.
  if (t > retireTotal(linger)) return t
  // Still moving: it has not landed, so nothing is counting yet.
  if (t === 0 && !atRest(ctx, parts)) return 0
  return t + 1
}

/**
 * Is every one of these parts slower than the rest threshold, right now?
 *
 * The clock's own landing test, pulled out because the FREEZE needs it too and
 * needs it as an answer rather than as a side effect. The counter above only
 * gates at zero — it is "ticks since it first came to rest", deliberately, so
 * that a corpse shunted at second 40 does not restart its whole linger. The
 * freeze cannot use that: a body being shoved when its window expires would
 * have its pose locked mid-slide, in the air.
 */
export function atRest(ctx: Ctx, parts: readonly string[]): boolean {
  const lim = REST_SPEED * REST_SPEED
  for (const name of parts) {
    const v = ctx.part(name).velocity()
    if (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] > lim) return false
  }
  return true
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

/**
 * Start the dissolve NOW, wherever the clock had got to.
 *
 * Eviction moves the CLOCK, not the linger, and that is the whole reason there
 * is still one `CORPSE_LINGER` for both halves to read: the view's `fadeAt`
 * needs no new field, no per-corpse linger and no second contract to drift
 * from. A body already fading is left alone (the jump is forward only, so a
 * dissolve can never restart).
 */
export function evict(st: { gone: number }): void {
  if (st.gone < CORPSE_LINGER) st.gone = CORPSE_LINGER
}

// --- THE CORPSE LEDGER -------------------------------------------------
//
// Which corpse freezes next, which one leaves next, and which entities the
// Director must not count as alive. All three are questions about the WHOLE
// horde that no single body can answer, which is the shape `kit.ts`'s attack
// and tumble budgets already have — same WeakMap-on-worldKey, same one-tick
// roll, same reason (ADR 0027: a module global would couple the bench's
// back-to-back worlds and a multi-room host's rooms through nothing but module
// identity).
//
// It differs from those in one way: it publishes a SET as well as a count,
// because the Director's census has to skip corpses by id and cannot read
// another entity's script state to find them. Readers get last tick's
// completed set; a tick of lag on "who is dead" is nothing.

/**
 * One highest-bid-wins pick, gathered across a tick and published as an id the
 * next — which is the same one-tick lag the attack budget runs on, for the same
 * reason: no body can see the others' bids until the tick they were made in is
 * over.
 *
 * There are two (farthest lying corpse → eviction, oldest solid corpse → early
 * freeze) and they are the same question with a different key, so the
 * arithmetic is written once. A key of −1 is "not eligible" and can never win,
 * because the opening `best` is −1 and the compare is strict.
 */
interface Pick {
  /** Bodies that bid this tick / last tick — what a cap is compared against. */
  now: number
  prev: number
  /** Best bid so far this tick, and whose. */
  bestKey: number
  bestId: number
  /** …resolved at the roll, or 0 when nobody bid. */
  id: number
}

const newPick = (): Pick => ({ now: 0, prev: 0, bestKey: -1, bestId: 0, id: 0 })

const bid = (p: Pick, id: number, key: number): void => {
  p.now++
  if (key > p.bestKey) {
    p.bestKey = key
    p.bestId = id
  }
}

const rollPick = (p: Pick): void => {
  p.prev = p.now
  p.now = 0
  p.id = p.bestKey >= 0 ? p.bestId : 0
  p.bestKey = -1
  p.bestId = 0
}

/** Did this body win the pick, with the field over `cap`? At most one body a
 *  tick, which is what makes both of these a DRAIN rather than a cull. */
const won = (p: Pick, cap: number, id: number): boolean => p.prev > cap && p.id === id

interface CorpseLedger {
  tick: number
  /** Every corpse id that reported this tick / last tick. Two sets, swapped
   *  and cleared rather than reallocated — this is per-tick horde code. */
  now: Set<number>
  prev: Set<number>
  /** Lying (not yet dissolving) corpses, keyed by distance from the nearest
   *  pawn — `CORPSE_CAP` bounds the count, the pick starts the fade. */
  lying: Pick
  /** Solid (settled, still dynamic) corpses, keyed by their rest clock —
   *  `CORPSE_SOLID_MAX` bounds the count, the pick freezes the oldest. */
  solid: Pick
}

const ledgers = new WeakMap<object, CorpseLedger>()

const ledgerIn = (ctx: Ctx): CorpseLedger => {
  let l = ledgers.get(ctx.worldKey)
  if (l === undefined) {
    l = { tick: -1, now: new Set(), prev: new Set(), lying: newPick(), solid: newPick() }
    ledgers.set(ctx.worldKey, l)
  }
  if (ctx.tick !== l.tick) {
    l.tick = ctx.tick
    const done = l.now
    l.now = l.prev
    l.prev = done
    l.now.clear()
    rollPick(l.lying)
    rollPick(l.solid)
  }
  return l
}

/**
 * Declare that this entity is a corpse, on every tick it is one.
 *
 * `lying` is false once it has started to dissolve — a body on its way out is
 * still invisible to the Director (it is not a threat), but must not hold a
 * slot against the cap or the drain would stall itself. `d2` and `solidT` are
 * the two picks' keys, and −1 on either means "counted, but not eligible":
 * a body that has not landed cannot be chosen to dissolve, and a frozen one is
 * not competing for a dynamic slot it no longer holds.
 *
 * Deterministic: every field is derived from replicated body state, and the
 * iteration order that fills it is the entity map's, which replicas share.
 */
export function reportCorpse(ctx: Ctx, opts: { lying: boolean; d2: number; solidT: number }): void {
  const l = ledgerIn(ctx)
  l.now.add(ctx.id)
  if (opts.lying) bid(l.lying, ctx.id, opts.d2)
  if (opts.solidT >= 0) bid(l.solid, ctx.id, opts.solidT)
}

/** Is this entity a corpse? For the Director's census, which sees ids and
 *  bodies and cannot see script state. */
export function isCorpse(ctx: Ctx, id: number): boolean {
  return ledgerIn(ctx).prev.has(id)
}

/**
 * Is THIS corpse the one to start dissolving? True for at most one body per
 * tick, and only while the field is over `CORPSE_CAP`: the farthest lying
 * corpse there is. One a tick is a drain of 60/s against a kill rate of a
 * handful, and picking the FARTHEST is what makes the removal invisible — the
 * body that goes is the one behind you, which is also the one whose fade a
 * replica's wall clock (ADR 0040) is least able to get wrong.
 */
export function evicting(ctx: Ctx): boolean {
  return won(ledgerIn(ctx).lying, CORPSE_CAP, ctx.id)
}

/**
 * …and is THIS one the oldest body still holding a dynamic slot, with the
 * field over `CORPSE_SOLID_MAX`? It has had its window; the bodies still
 * arriving are the ones that need something to land on.
 */
export function freezingEarly(ctx: Ctx): boolean {
  return won(ledgerIn(ctx).solid, CORPSE_SOLID_MAX, ctx.id)
}
