import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { TexLog } from '../src/texlog'

/**
 * THE UPLOAD LOG MUST COUNT WHAT THREE WOULD ACTUALLY SEND, AND NO MORE.
 *
 * `?texlog` exists to end a specific argument: a DevTools trace put 52 % of the
 * time inside this game's stalled frames in `copyExternalImageToTexture`, and
 * nothing three counts moves for a RE-upload, so four different theories were
 * formed and discarded without the evidence that would have settled it.
 *
 * An instrument that over-reports is worse than none — it would name every
 * bound texture on every frame and point at nothing. So the two facts pinned
 * here are the two that make a reading trustworthy:
 *
 *   1. A call three would EARLY-OUT on is not counted as an upload.
 *   2. A report covers the window SINCE THE LAST REPORT, because boot uploads
 *      four hundred textures once each and those must not sit in the totals
 *      for ever, drowning the one texture uploading every frame.
 */

/** three's `Textures` as this reads it: an uploader and a backend-data map. */
const fakeRenderer = () => {
  const data = new Map<object, { initialized?: boolean; version?: number }>()
  const calls: object[] = []
  return {
    data,
    calls,
    renderer: {
      _textures: {
        get: (t: object) => {
          let d = data.get(t)
          if (!d) data.set(t, (d = {}))
          return d
        },
        // Stands in for three's own upload: marks the backend copy current.
        updateTexture: (t: object) => {
          calls.push(t)
          data.set(t, { initialized: true, version: (t as { version: number }).version })
        },
      },
    },
  }
}

describe('the texture upload log', () => {
  it('counts a first upload and a re-upload, and NOT a call three would skip', () => {
    const f = fakeRenderer()
    const log = new TexLog()
    expect(log.install(f.renderer)).toBe(true)

    const tex = new THREE.Texture()
    const up = f.renderer._textures.updateTexture

    up(tex) // cold: the backend has never seen it
    expect(log.uploads).toBe(1)

    up(tex) // three early-outs here — same version, already initialized
    expect(log.uploads).toBe(1)

    tex.needsUpdate = true // version moves: a real re-upload
    up(tex)
    expect(log.uploads).toBe(2)
  })

  it('reports the window since the last report, not since boot', () => {
    const f = fakeRenderer()
    const log = new TexLog()
    log.install(f.renderer)
    const up = f.renderer._textures.updateTexture

    // Boot: a hundred textures, once each. This is an asset load, not a bug.
    const boot = Array.from({ length: 100 }, () => new THREE.Texture())
    for (const t of boot) up(t)
    log.tick()
    const first = log.report()
    expect(first).toContain('100 uploads')

    // Now the shape of the actual bug: ONE texture, every frame.
    const guilty = new THREE.Texture()
    guilty.name = 'the-guilty-one'
    for (let i = 0; i < 5; i++) {
      guilty.needsUpdate = true
      up(guilty)
      log.tick()
    }
    const second = log.report()
    // The window shows the five, and the hundred are gone from the ranking —
    // which is the whole reason the window exists.
    expect(second).toContain('the-guilty-one')
    expect(second).toContain('5 uploads over the last')
    expect(second).not.toContain('100 uploads over the last')
    // …while the since-boot total still accounts for everything.
    expect(second).toContain('105 uploads')
  })

  it('names the line that dirtied the worst texture', () => {
    const f = fakeRenderer()
    const log = new TexLog()
    log.install(f.renderer)
    const up = f.renderer._textures.updateTexture

    const tex = new THREE.Texture()
    tex.name = 'panel'
    // A named function, so the captured stack has something to point at.
    const repaint = (): void => {
      tex.needsUpdate = true
    }
    repaint()
    up(tex)
    log.tick()

    const out = log.report()
    expect(out).toContain('is dirtied by')
    expect(out).toContain('repaint')
  })

  it('reports rather than throws when three no longer exposes `_textures`', () => {
    expect(new TexLog().install({})).toBe(false)
  })

  it('hands a frame its own upload count and then resets', () => {
    const f = fakeRenderer()
    const log = new TexLog()
    log.install(f.renderer)
    const up = f.renderer._textures.updateTexture

    up(new THREE.Texture())
    up(new THREE.Texture())
    expect(log.tick()).toBe(2)
    expect(log.tick()).toBe(0)
  })
})
