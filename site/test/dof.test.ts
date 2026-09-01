// The gather DoF, headlessly — the same construction-only honesty every TSL
// suite here states: the kernel and the tile geometry are DATA and provable;
// whether the blur reads as a lens is real hardware's question (C3).
import { describe, expect, it } from 'vitest'
import { DOF_KERNEL } from '../../content/world/dof.view'

describe('the gather kernel', () => {
  it('is the declared ring structure, radii monotone on the unit disc', () => {
    const taps = DOF_KERNEL.rings.reduce((n, r) => n + r.taps, 0)
    expect(DOF_KERNEL.taps).toBe(taps)
    let last = 0
    for (const ring of DOF_KERNEL.rings) {
      expect(ring.r).toBeGreaterThan(last)
      expect(ring.r).toBeLessThanOrEqual(1)
      last = ring.r
    }
  })

  it('cannot out-reach the dilation', () => {
    // MAX_COC is in HALF-res pixels (≈2× on screen); the dilate pass reaches
    // ±2 tiles. A kernel allowed past the dilation prints a tile-quantised
    // halo edge that crawls with the camera — the exact bug a 3×3 dilate had.
    const screenReach = DOF_KERNEL.maxCoc * 2
    const dilateReach = DOF_KERNEL.tilePx * 2
    expect(screenReach).toBeLessThanOrEqual(dilateReach)
  })
})
