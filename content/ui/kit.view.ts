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

// Exactly what `site/` wires, and nothing else. A barrel is an import
// SURFACE, not an inventory of everything the folder happens to contain —
// re-exporting the tokens here would offer the site a way to reach into the
// look, which is the coupling the folder exists to prevent.
export { ColdLightHud } from './hud/hud.view'
export { MenuCameraRig } from './menu/character.view'
export { DEAD_SCHEME } from './bindings.view'
/**
 * The audio mix settings, for the WORLD rather than the UI.
 *
 * `content/world/soundscape.view.ts` had its own copy of the key string and
 * its own default of 0.8, against the store's 0.6 — so on a fresh profile the
 * slider read 0.6 while the world mixed at 0.8, and "reset all" audibly LOWERED
 * the ambience it claimed to restore. Two owners of one number, which is the
 * thing `DEFAULTS` exists to prevent.
 *
 * Re-exported here, at the category door, rather than importing
 * `ui/settings/store.view` from another category — the folder is the unit
 * portability is defined over (P1) and this file is what a sibling may reach.
 */
export { settings } from './settings/store.view'
