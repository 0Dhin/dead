/**
 * COLD LIGHT — dead's interface, and the only thing the site imports from it.
 *
 * The split this sits on top of is the one that decides where any UI file
 * belongs: **does it name a colour, a panel, a tab, a readout, or a key?**
 * Then it is here, in content. If it only knows rectangles, textures, focus
 * and events, it is `@schizo/ui` and it is reusable by a different game.
 *
 * What that buys, concretely: copy this repo, delete `content/`, and the
 * package still gives you an angled in-scene UI system with no opinion about
 * how it looks. That boundary is a hypothesis the kit has never tested — this
 * is the first thing built to test it (PLAN.md §2).
 */

export { ColdLightHud } from './hud/hud.view'
export { MenuCameraRig } from './menu/character.view'
export { DEAD_SCHEME } from './bindings.view'
export { uiSurface, surfaceIfBuilt } from './surface.view'
export { settings, KEY, DEFAULTS, resetAll } from './settings/store.view'
export * from './tokens.view'
