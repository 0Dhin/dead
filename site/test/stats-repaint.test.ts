/**
 * THE DEV READOUT IS ON A CLOCK, NOT ON ITS DATA.
 *
 * `Panel.paint` redraws a canvas and sets `texture.needsUpdate`, and that is a
 * `copyExternalImageToTexture` of the whole panel plus a mipmap regeneration,
 * both landing synchronously inside the transparent pass. So a `rev` that moves
 * every frame buys a full texture upload every frame.
 *
 * `statsRev` used to key on `s.drawCalls` UNROUNDED. Draw calls change on any
 * frame where culling changes — which is every frame the camera turns — so the
 * instrument charged the frame it was measuring, and only while the player was
 * moving. Caught from a DevTools trace where `copyExternalImageToTexture` was
 * 52% of the time in the stalled frames.
 *
 * The other half is correctness: `simMs`, `rigMs`, `avatarMs`, `renderMs`,
 * `ticks` and `cam.dist` are all painted and none were ever in the key. They
 * refreshed only as a side effect of `drawCalls` moving, so standing still they
 * silently froze. Both facts are one rule, and this is it.
 */
import { describe, expect, it } from 'vitest'
import { statsRev, type DevInfo } from '../../content/ui/hud/stats.view'

/** A reading. `over` lets a case move one field without restating twenty. */
const info = (over: Partial<DevInfo['stats']> = {}): DevInfo =>
  ({
    tier: 'high',
    unfocused: false,
    stats: {
      fps: 60,
      gpuMs: 4.2,
      p99Ms: 17,
      hitches: 0,
      faults: 0,
      dynamicScale: 1,
      device: 'nvidia',
      buffer: '2560×1440',
      drawCalls: 300,
      entities: 700,
      bodies: 900,
      simMs: 3.1,
      rigMs: 2.2,
      avatarMs: 1.4,
      renderMs: 8.3,
      ticks: 1,
      cam: { engaged: true, byPad: false, blurred: false, dist: 4.5 },
      online: null,
      ...over,
    },
  }) as unknown as DevInfo

describe('the dev readout repaints on a clock', () => {
  it('does not repaint when only the per-frame numbers move', () => {
    const base = statsRev(info())
    // Everything here changes frame to frame in real play — draw calls most of
    // all, because culling changes the instant the camera turns. None of it may
    // move the rev on its own.
    expect(statsRev(info({ drawCalls: 431 }))).toBe(base)
    expect(statsRev(info({ gpuMs: 4.2137 }))).toBe(base)
    expect(statsRev(info({ fps: 59 }))).toBe(base)
    expect(statsRev(info({ p99Ms: 23 }))).toBe(base)
    expect(statsRev(info({ entities: 712, bodies: 931 }))).toBe(base)
    expect(statsRev(info({ simMs: 4.9, rigMs: 3.3, renderMs: 11.2 }))).toBe(base)
    expect(statsRev(info({ hitches: 4 }))).toBe(base)
  })

  it('still repaints AT ONCE for what a reading would be wrong without', () => {
    const base = statsRev(info())
    // The header's three rules: a number means nothing without its tier, an
    // unfocused window lies, and the buffer is what the number was drawn into.
    expect(statsRev({ ...info(), tier: 'medium' } as DevInfo)).not.toBe(base)
    expect(statsRev({ ...info(), unfocused: true } as DevInfo)).not.toBe(base)
    expect(statsRev(info({ buffer: '1920×1080' }))).not.toBe(base)
    expect(statsRev(info({ dynamicScale: 0.9 }))).not.toBe(base)
    // A zero that becomes a one must not wait for the next tick.
    expect(statsRev(info({ faults: 1 }))).not.toBe(base)
  })

  it('advances on its own so the live rows are live', async () => {
    const first = statsRev(info())
    // Same data, later clock: it must eventually repaint, or every row that is
    // painted-but-unkeyed freezes — which is the bug the clock replaced.
    await new Promise((r) => setTimeout(r, 260))
    expect(statsRev(info())).not.toBe(first)
  })
})
