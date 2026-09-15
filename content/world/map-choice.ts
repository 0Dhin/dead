/** School is the main world; the previous arena remains an explicit preview. */
export const schoolMapWanted = (search: string): boolean =>
  new URLSearchParams(search).get('map') !== 'arena'
