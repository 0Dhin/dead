/**
 * HAND-WRITTEN (this kit has no codegen): the browser-side manifest —
 * views (which may import three/assets) + the optional camera/hud
 * overrides, beside the sim defs. Keyed by the same registry names as
 * manifest.sim.ts.
 */
import type { Views } from '@schizo/client/def'
import { ColdLightHud, MenuCameraRig } from '../content/ui/kit.view'
import { MAX_PLAYERS } from './config'
import { views as props_views } from '../content/props'
import deagle_view from '../content/weapons/deagle/view'
import combatPistol_view from '../content/weapons/combat-pistol/view'
import pawn_view from '../content/pawn/view'
import rifle_view from '../content/weapons/rifle/view'
import trailer_view from '../content/vehicles/trailer/view'
import truck_view from '../content/vehicles/truck/view'
import wisp_view from '../content/creatures/wisp/view'
import zombie_view from '../content/creatures/zombie/view'
import tinyzombie_view from '../content/creatures/tinyzombie/view'
import tankzombie_view from '../content/creatures/tankzombie/view'
import superzombie_view from '../content/creatures/superzombie/view'
import director_view from '../content/creatures/director/view'

export const views: Views = {
  ...props_views,
  deagle: deagle_view,
  'combat-pistol': combatPistol_view,
  pawn: pawn_view,
  rifle: rifle_view,
  trailer: trailer_view,
  truck: truck_view,
  wisp: wisp_view,
  zombie: zombie_view,
  'zombie-tiny': tinyzombie_view,
  'zombie-tank': tankzombie_view,
  'zombie-super': superzombie_view,
  director: director_view,
}

// COLD LIGHT (ADR 0017): the in-scene interface. The camera rig is the HUD's
// partner rather than a separate choice — the menu's HOME tab frames the REAL
// pawn by moving the REAL camera, so the two are wired together below in
// `main.ts` and neither is useful alone.
export const camera = new MenuCameraRig()
export const hud = new ColdLightHud()
hud.cameraRig = camera
// The hub's cap, for the Multiplayer tab's readout. It travels this way round
// because content must not import the site (P2) — one definition, in
// config.ts, read by the hub's door and by the menu.
hud.maxPlayers = MAX_PLAYERS

export { defs, bootstrap } from './manifest.sim'
