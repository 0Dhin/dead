import type { PartialMorph } from '@schizo/engine'

/**
 * Three height bands for custom VRMs. Measuring every mesh into a unique
 * fit is what put the camera in a chibi neck-hole and in front of a tall
 * chest. Pick a band; the sim capsule matches; the VRM scales to THAT
 * capsule (avatarFitScale). Camera and gun already ride the drawn bones.
 *
 *   short    ~1.4 m   chibi / kid
 *   average  1.75 m   identity adult (ADR 0007)
 *   tall     ~2.2 m   adult / tall VRM
 */
export const HEIGHT_BANDS = ['short', 'average', 'tall'] as const
export type HeightBand = (typeof HEIGHT_BANDS)[number]

export const HEIGHT_MORPH: Record<HeightBand, PartialMorph> = {
  short: { height: 0.8, girth: 0.95 },
  average: {},
  tall: { height: 1.25, girth: 1.1 },
}

export const isHeightBand = (s: string): s is HeightBand =>
  (HEIGHT_BANDS as readonly string[]).includes(s)
