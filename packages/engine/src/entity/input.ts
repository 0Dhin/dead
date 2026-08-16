/**
 * One quantized input frame per tick per client. This is the ONLY channel
 * from a player into the simulation, which is what makes possession generic:
 * pawns, cars, cranes all just read the same frame.
 */
export interface InputFrame {
  /** Wish direction in look space: [right, up, forward], each -1..1. */
  move: [number, number, number]
  yaw: number
  pitch: number
  buttons: number
  /** Held-object distance adjust (wheel), -1/0/1 steps this tick. */
  reach: number
  /**
   * Which carried slot the player is asking for this tick.
   *
   * `0` none · `1..n` that slot, by the wearer's own slot order · `-1` the
   * next occupied one. A SCALAR rather than a bit per slot, for the reason
   * `reach` is one: a bitmask can say "the player pressed something" and
   * cannot say WHICH, so N slots would cost N bits and still not extend to
   * the N+1th. One field covers direct select and the cycle a controller
   * needs, and the engine stays ignorant of what a slot holds — resolving
   * `-1` against what is actually worn is the wearer script's job.
   */
  slot: number
}

/**
 * The framework-DEFAULT input vocabulary. The engine carries these bits
 * OPAQUELY — possession is generic (`InputFrame` is the only player→sim
 * channel), so the sim never branches on a specific verb; pawns and world
 * scripts assign the meaning. The names lean humanoid (crouch/aim/fly/
 * holster/emote) because the stock pawn defines them; a world with a
 * different control scheme reuses the same bits under its own names.
 */
export const Buttons = {
  GRAB: 1 << 0,
  THROW: 1 << 1,
  BOOST: 1 << 2,
  INTERACT: 1 << 3,
  JUMP: 1 << 4,
  FLY_TOGGLE: 1 << 5,
  CROUCH: 1 << 6,
  AIM: 1 << 7,
  /** Play a one-shot emote (edge-triggered by the pawn → ctx.triggerAnim). */
  EMOTE: 1 << 8,
  /** Holster / re-draw the equipped weapon (edge-triggered toggle). */
  HOLSTER: 1 << 9,
  /** Toggle the held/driven thing's own light (edge-triggered latch — the
   *  weapon flashlight, the vehicle headlights: one "lights" verb, whatever
   *  is in hand). */
  LIGHT: 1 << 10,
  /**
   * Put the held/wielded thing DOWN — the gentle counterpart to THROW.
   *
   * Its own bit rather than a mode of THROW because the two differ in
   * consequence rather than in degree: a throw sends your only weapon into
   * the dark, and a player reaching for "set this down" must never get that
   * by holding the wrong one a beat too long.
   */
  DROP: 1 << 11,
  /**
   * Reload the held/wielded thing — edge-triggered by the pawn, like LIGHT.
   *
   * A verb rather than a mode of GRAB, for the reason DROP is one: a dry
   * press already reloads, so the whole point of this bit is asking for it
   * EARLY, with rounds still in the magazine — which a trigger pull cannot
   * express without also firing the round you are trying to keep.
   *
   * Opaque here like every other: the engine never learns that a magazine
   * exists. `WielderCtx.reload` carries the press to whatever is in hand,
   * and the item decides what "reload" means for it — or ignores it.
   */
  RELOAD: 1 << 12,
} as const

export const neutralInput = (): InputFrame => ({
  move: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  buttons: 0,
  reach: 0,
  slot: 0,
})
