import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { schoolMobileWanted } from '../../content/world/school-profile.view'
import { startGame } from '../startup'

describe('mobile School startup', () => {
  it('uses the mobile profile on handhelds with a session-only test override', () => {
    expect(schoolMobileWanted('', true)).toBe(true)
    expect(schoolMobileWanted('', false)).toBe(false)
    expect(schoolMobileWanted('?schoolDetail=mobile', false)).toBe(true)
    expect(schoolMobileWanted('?schoolDetail=full', true)).toBe(false)
  })

  it('preserves the entire geometry, materials and interaction nodes in the mobile asset', () => {
    const root = new URL('../public/school/', import.meta.url)
    const full = JSON.parse(readFileSync(new URL('school.gltf', root), 'utf8'))
    const mobile = JSON.parse(readFileSync(new URL('school-mobile.gltf', root), 'utf8'))
    const { images: originals, ...fullScene } = full
    const { images, ...mobileScene } = mobile
    expect(mobileScene).toEqual(fullScene)
    expect(images).toHaveLength(originals.length)
    let pixels = 0
    for (const image of images) {
      const bytes = readFileSync(new URL(image.uri, root))
      // Every resized texture is PNG and must fit the phone's texture budget.
      if (!image.uri.startsWith('mobile/')) continue
      expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20)
      expect(Math.max(w, h)).toBeLessThanOrEqual(256)
      pixels += w * h
    }
    expect(pixels).toBeGreaterThan(0)
    expect(pixels * 16 / 3).toBeLessThan(70 * 1024 * 1024)
  })

  it('does not download School or other game modules when WebGPU is unavailable', async () => {
    const load = vi.fn(async () => {})
    const fail = vi.fn()
    expect(await startGame(false, load, fail)).toBe(false)
    expect(load).not.toHaveBeenCalled()
    expect(fail).toHaveBeenCalledWith(expect.stringContaining('WebGPU'))
  })

  it('reports an asset/module failure instead of leaving an endless loading screen', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const fail = vi.fn()
      expect(await startGame(true, async () => { throw new Error('asset unavailable') }, fail)).toBe(false)
      expect(fail).toHaveBeenCalledWith(expect.stringContaining('could not finish loading'))
      expect(await startGame(true, async () => {}, fail)).toBe(true)
      expect(fail).toHaveBeenCalledOnce()
    } finally { log.mockRestore() }
  })
})
