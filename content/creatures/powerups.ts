/**
 * THE DROPS — three COD-shaped pickups, one at a time.
 *
 * World-keyed like the death ledger (waves.ts, ADR 0027): a script cannot
 * write another entity's state, so the buff cannot live on the pawn. The
 * owner of the horde (hub in a match, the client in solo) grants it and the
 * zombies read it on that same machine. It is not on the wire.
 *
 * Three kinds, and that is the set:
 *   KILL   — any hit dumps the bar (the late-game one-tap comes back)
 *   DAMAGE — ×2 after zone math
 *   SLOW   — the horde crawls (Mad Max / Max Payne, without touching DT)
 */
import type { Ctx, V3 } from '@schizo/engine'

export const BUFF_NONE = 0
export const BUFF_KILL = 1
export const BUFF_DAMAGE = 2
export const BUFF_SLOW = 3

/** 20 s — long enough to clear a crush, short enough to not delete the wave. */
export const KILL_TICKS = 1200
/** 25 s — the workhorse. */
export const DAMAGE_TICKS = 1500
/** 8 s — a moment, not a minute. The horde is molasses; you are not. */
export const SLOW_TICKS = 480
/** How slow the horde gets. 0.35 still closes if you stand still. */
export const SLOW_SCALE = 0.35

/** No drops in the tutorial waves — the first three teach the gun. */
const DROP_FROM_WAVE = 3
/** ~1 in 16 normals. Elites drop more because you notice the body. */
const DROP_COMMON = 0.06
const DROP_ELITE = 0.14

interface Buff {
  kind: number
  until: number
}

const buffs = new WeakMap<object, Buff>()

export function peekBuff(ctx: Ctx): Buff | null {
  const b = buffs.get(ctx.worldKey)
  if (b === undefined || b.until <= ctx.tick) return null
  return b
}

export function grantBuff(ctx: Ctx, kind: number): void {
  const ticks = kind === BUFF_KILL ? KILL_TICKS : kind === BUFF_DAMAGE ? DAMAGE_TICKS : SLOW_TICKS
  buffs.set(ctx.worldKey, { kind, until: ctx.tick + ticks })
}

export function timeScaleOf(ctx: Ctx): number {
  return peekBuff(ctx)?.kind === BUFF_SLOW ? SLOW_SCALE : 1
}

/**
 * Maybe leave an orb on the corpse. One on the ground at a time — a pile of
 * glowing balls is a second game. Deterministic: spends this entity's rng.
 */
export function tryDrop(ctx: Ctx, pos: V3, defName: string, wave: number): void {
  if (wave < DROP_FROM_WAVE) return
  if (ctx.entityIds('powerup').length > 0) return
  const elite = defName === 'zombie-tank' || defName === 'zombie-super'
  if (ctx.rng() >= (elite ? DROP_ELITE : DROP_COMMON)) return
  const r = ctx.rng()
  const kind = r < 0.34 ? BUFF_KILL : r < 0.67 ? BUFF_DAMAGE : BUFF_SLOW
  ctx.spawn('powerup', { pos: [pos[0], pos[1] + 0.35, pos[2]], params: { kind } })
}
