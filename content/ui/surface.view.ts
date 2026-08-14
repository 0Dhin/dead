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

import { UiSurface } from '@schizo/ui'

let surface: UiSurface | null = null

/** Build (or fetch) the surface. Called by the HUD, in a browser, once. */
export function uiSurface(): UiSurface {
  if (!surface) surface = new UiSurface()
  return surface
}

/** The surface if one exists — never builds one. The post chain's question. */
export function surfaceIfBuilt(): UiSurface | null {
  return surface
}

/** Test-only: drop the singleton so a suite can build a fresh one. */
export function resetSurface(): void {
  surface?.dispose()
  surface = null
}
