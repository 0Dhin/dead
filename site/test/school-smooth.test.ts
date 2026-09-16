import { expect, it } from 'vitest'
import { schoolSmoothQuality, schoolSmoothWanted, schoolBundlesWanted, SCHOOL_SMOOTH_HORDE } from '../../content/world/school-profile.view'
import { resolveQuality } from '../../content/world/quality.view'
import { titleWanted } from '../boot'

it('defaults School to the approved profile and preserves source quality and resolution', () => {
  expect(schoolSmoothWanted('')).toBe(true)
  expect(schoolSmoothWanted('?schoolPerf=smooth')).toBe(true)
  expect(schoolSmoothWanted('?schoolPerf=original')).toBe(false)
  expect(schoolSmoothWanted('?map=arena')).toBe(false)
  const source = resolveQuality('high'), before = structuredClone(source)
  const smooth = schoolSmoothQuality(source)
  expect(source).toEqual(before)
  expect(smooth.shadowMap).toBe(0); expect(smooth.mist).toBe(false)
  expect(smooth.volumetric).toBe(false); expect(smooth.godRays).toBe(false); expect(smooth.froxel).toBe(0)
  expect(smooth.renderScale).toBe(source.renderScale); expect(smooth.maxPixels).toBe(source.maxPixels)
  expect(smooth.grade).toBe(source.grade)
})

it('enables cached draws by default with an explicit comparison override', () => {
  expect(schoolBundlesWanted('')).toBe(true)
  expect(schoolBundlesWanted('?schoolBundles=off')).toBe(false)
  expect(schoolBundlesWanted('?schoolPerf=original')).toBe(false)
  expect(schoolBundlesWanted('?map=arena')).toBe(false)
})

it('keeps the menu before play on both desktop and mobile default links', () => {
  expect(SCHOOL_SMOOTH_HORDE).toBe(12)
  for (const query of ['', '?schoolDetail=mobile', '?schoolPerf=smooth&gfx=low']) {
    expect(titleWanted(query, 'solo')).toBe(true)
    expect(schoolSmoothWanted(query)).toBe(true)
  }
})
