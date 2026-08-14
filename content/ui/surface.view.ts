/**
 * dead's one UI surface (ADR 0017).
 *
 * A module singleton, and lazily created, and both halves matter:
 *
 * **Singleton** because two things need the same surface and they are created
 * at different moments — the HUD builds panels on it, and
 * `content/world/post.view.ts` composites it onto the end of the post chain.
 * Handing it between them through the framework would mean a new seam in the
 * client API for something that is entirely a property of this world.
 *
 * **Lazy** because `content/` is imported by the site's node test suite, and a
 * `UiSurface` built at module scope would try to make a canvas the moment
 * anything imported the post stack. `surfaceIfBuilt()` is how the post chain
 * asks without forcing one into existence: headless, there is no HUD, so there
 * is no surface, so the composite is simply not added.
 */

import { DEFAULT_FOV, UiSurface } from '@schizo/ui'

let surface: UiSurface | null = null

/**
 * The UI camera's field of view, in degrees — a dev sweep, like `?gfx` and
 * `?horde`.
 *
 * `?uifov=75` and reload. It is the ONE knob that changes how much perspective
 * the interface has: a panel keeps its screen size at any value (the CSS-px to
 * world conversion is derived from the same number), so the layout is
 * untouched and only the foreshortening and the apparent depth of the curve
 * move. Sweep it against the menu, which has the most curve to show.
 */
function fovFromUrl(): number {
  if (typeof location === 'undefined') return DEFAULT_FOV
  const raw = new URLSearchParams(location.search).get('uifov')
  if (raw === null) return DEFAULT_FOV
  const n = Number(raw)
  // Clamped rather than trusted: past ~120 the near corners of a tilted panel
  // pass behind the camera and the quad inverts, which reads as the UI
  // exploding rather than as a wide lens.
  return Number.isFinite(n) ? Math.max(20, Math.min(115, n)) : DEFAULT_FOV
}

/** Build (or fetch) the surface. Called by the HUD, in a browser, once. */
export function uiSurface(): UiSurface {
  if (!surface) surface = new UiSurface(fovFromUrl())
  return surface
}

/** The surface if one exists — never builds one. The post chain's question. */
export function surfaceIfBuilt(): UiSurface | null {
  return surface
}
