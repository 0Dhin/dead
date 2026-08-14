import * as THREE from 'three'

/**
 * Soft radial sprite texture — a square point reads as confetti; a radial
 * gradient reads as a puff. Shared by the continuous emitters (exhaust + tire
 * dust) so every smoke sprite draws from one warmed canvas. Built once, memoized.
 * (render/fx.ts keeps its own copy for the combat bursts; sharing that one is a
 * deferred micro-optimisation — a second 64² canvas is negligible.)
 */
let cached: THREE.CanvasTexture | null = null

export function puffTexture(): THREE.CanvasTexture {
  if (cached) return cached
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.55, 'rgba(255,255,255,0.55)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  cached = new THREE.CanvasTexture(c)
  return cached
}

const smooth01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

/**
 * Tire-tread ALPHA texture for the skid decal (white RGB; the mark colour comes
 * from the material). Alpha is soft at the WIDTH edges (v) so a mark melts into
 * the ground instead of showing a hard rectangle, has a few longitudinal RIBS
 * across the width (so it reads as tyre tread, not a bar), and a gentle
 * lengthwise (u) unevenness that returns to the same value at u=0/1 so
 * consecutive segments seam cleanly. Built once, memoized.
 */
let skidCached: THREE.CanvasTexture | null = null

export function skidTexture(): THREE.CanvasTexture {
  if (skidCached) return skidCached
  const W = 96
  const H = 48
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const img = g.createImageData(W, H)
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1) // across the WIDTH
    const edge = smooth01(Math.min(v, 1 - v) / 0.22) // soft outer ~22%
    const ribs = 0.62 + 0.38 * Math.abs(Math.cos(v * Math.PI * 3.5)) // ~3 tread ribs + grooves
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1) // along the LENGTH (seam-safe: sin returns to 0 at u=0/1)
      const lengthVar = 0.85 + 0.15 * Math.sin(u * Math.PI * 2)
      const a = clamp01(edge * ribs * lengthVar)
      const i = (y * W + x) * 4
      img.data[i] = 255
      img.data[i + 1] = 255
      img.data[i + 2] = 255
      img.data[i + 3] = Math.round(a * 255)
    }
  }
  g.putImageData(img, 0, 0)
  skidCached = new THREE.CanvasTexture(c)
  return skidCached
}
