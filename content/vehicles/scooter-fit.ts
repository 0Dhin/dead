// Shared sim/render measurements for Dead's bundled short-limbed VRM.
export const SCOOTER_SCALE = .72
export const SCOOTER_HALF = .6 * SCOOTER_SCALE
export const SCOOTER_DECK = .16 * SCOOTER_SCALE
export const BOARD_TICKS = 75
export const KICK_TICKS = 66
export const EXIT_TICKS = 69
export const RECOVER_TICKS = 14
export const ScooterPhase = { PARKED: 0, BOARD: 1, KICK: 2, RIDE: 3, EXIT: 4, RECOVER: 5 } as const
export const ScooterBits = { BRAKE: 1 << 18, LIGHT: 1 << 19, LEFT: 1 << 20 } as const
export function smoothBand(value: number, from = 0, to = 1) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
