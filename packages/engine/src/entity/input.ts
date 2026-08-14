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
} as const

export const neutralInput = (): InputFrame => ({
  move: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  buttons: 0,
  reach: 0,
})
