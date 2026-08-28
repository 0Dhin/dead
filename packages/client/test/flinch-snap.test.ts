/**
 * `flinchOverlay`'s DIRECTIONALITY — which had no coverage at all, and which
 * ADR 0073 leans on: the whole argument for giving a doll rig a share of this
 * pose back is that it carries a direction the six tone lanes cannot.
 *
 * The GATE that applies that share is pinned behaviourally in
 * `site/test/doll-blend.test.ts`, on a real doll-rigged body. This file is the
 * overlay underneath it.
 */
import { describe, expect, it } from 'vitest'
import { flinchOverlay } from '../src/render/rig/overlays'
import { FLINCH_DOLL_SNAP, FLINCH_CHEST, FLINCH_TWIST } from '../src/render/rig/tuning'
import type { FlinchState } from '../src/render/rig/types'

type Euler = Partial<{ x: number; y: number; z: number }>
/** The overlay reads only `oct`/`zone`; the clocks belong to the driver. */
const flinch = (oct: number, zone: number): FlinchState => ({ oct, zone, t: 0, glanceT: -1 })
const pose = (oct: number, zone: number, k: number): Record<string, Euler> => {
  const t: Record<string, Euler> = {}
  flinchOverlay(t, flinch(oct, zone), k)
  return t
}

describe('the flinch overlay carries DIRECTION — the half tone cannot', () => {
  it('jerks opposite ways for opposite octants', () => {
    const ahead = pose(0, 1, 1)
    const behind = pose(4, 1, 1)
    // Octant 0 is dead ahead, 4 dead behind: the torso pitch must invert.
    expect(Math.sign(ahead.chest!.x!)).toBe(-Math.sign(behind.chest!.x!))
    expect(Math.abs(ahead.chest!.x!)).toBeCloseTo(FLINCH_CHEST, 5)
  })

  it('twists the hit-side shoulder back, and mirrors it across the body', () => {
    const right = pose(2, 1, 1) // from the right
    const left = pose(6, 1, 1) // from the left
    expect(Math.sign(right.chest!.y!)).toBe(-Math.sign(left.chest!.y!))
    expect(Math.abs(right.chest!.y!)).toBeCloseTo(FLINCH_TWIST, 5)
  })

  it('a head hit snaps the head harder and spares the torso', () => {
    const head = pose(0, 0, 1)
    const chest = pose(0, 1, 1)
    expect(Math.abs(head.head!.x!)).toBeGreaterThan(Math.abs(chest.head!.x!))
    expect(Math.abs(head.chest!.x!)).toBeLessThan(Math.abs(chest.chest!.x!))
  })

  it('a leg hit hinges the pelvis — the buckle the foot IK reads', () => {
    expect(pose(0, 2, 1).pelvis?.x).toBeDefined()
    expect(pose(0, 1, 1).pelvis?.x).toBeUndefined()
  })

  it('scales linearly with k, which is what makes a SHARE of it meaningful', () => {
    const full = pose(2, 1, 1)
    const snap = pose(2, 1, FLINCH_DOLL_SNAP)
    expect(snap.chest!.x!).toBeCloseTo(full.chest!.x! * FLINCH_DOLL_SNAP, 6)
  })
})
