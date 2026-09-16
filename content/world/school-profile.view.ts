import type { Quality } from './quality.view'

/** The approved profile is School's default; retain the old renderer for
 * explicit comparisons without changing the arena. */
export const schoolSmoothWanted = (search: string): boolean => {
  const query = new URLSearchParams(search)
  return query.get('map') !== 'arena' && query.get('schoolPerf') !== 'original'
}

export const SCHOOL_SMOOTH_HORDE = 12

export const schoolBundlesWanted = (search: string): boolean => {
  const query = new URLSearchParams(search)
  return query.get('schoolBundles') === 'on' || (schoolSmoothWanted(search) && query.get('schoolBundles') !== 'off')
}

/** Keep the authored lighting/materials, while removing the measured expensive
 * shadow and atmospheric paths. Resolution remains owned by graphics settings. */
export const schoolSmoothQuality = (quality: Quality): Quality => ({
  ...quality, shadowMap: 0, mist: false, volumetric: false, godRays: false, froxel: 0,
})

/** One choice for the asset loader and startup warm. The URL override is
 * session-only so the phone path can be checked on a desktop browser. */
export function schoolMobileWanted(search: string, handheld: boolean): boolean {
  const detail = new URLSearchParams(search).get('schoolDetail')
  return detail === 'mobile' || (detail !== 'full' && handheld)
}
