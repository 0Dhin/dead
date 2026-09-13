/**
 * HAND-WRITTEN (this kit has no codegen): the browser-side manifest —
 * views (which may import three/assets) + the optional camera/hud
 * overrides, beside the sim defs. Keyed by the same registry names as
 * manifest.sim.ts.
 */
import type { Views } from '@schizo/client/def'
import schoolMapView, { collisionView, openingView } from '../content/scenery/school-map/view'
import electricScooterView from '../content/vehicles/electric-scooter/view'
import type { HudExtra } from '@schizo/client'
import type { SimWorld } from '@schizo/engine'
import type { ModeUi } from '../content/modes/kit.view'
import { CameraBrain } from '@schizo/client'
import { ColdLightHud, MenuCameraRig } from '../content/ui/kit.view'
import { shotBook } from '../content/world/camera.view'
import { MAX_PLAYERS, MULTIPLAYER } from './config'
import { views as props_views } from '../content/props'
import axe_view from '../content/weapons/axe/view'
import deagle_view from '../content/weapons/deagle/view'
import combatPistol_view from '../content/weapons/combat-pistol/view'
import exitsign_view from '../content/scenery/exitsign/view'
import jetpack_view from '../content/gear/jetpack/view'
import pawn_view from '../content/pawn/view'
import powerup_view from '../content/creatures/powerup/view'
import rifle_view from '../content/weapons/rifle/view'
import mushroom_view from '../content/scenery/mushroom/view'
import rock_view from '../content/scenery/rock/view'
import trailer_view from '../content/vehicles/trailer/view'
import tree_view from '../content/scenery/tree/view'
import truck_view from '../content/vehicles/truck/view'
import wheelchair_view from '../content/vehicles/wheelchair/view'
import zombie_view from '../content/creatures/zombie/view'
import tinyzombie_view from '../content/creatures/tinyzombie/view'
import tankzombie_view from '../content/creatures/tankzombie/view'
import superzombie_view from '../content/creatures/superzombie/view'

export const views: Views = {
  'school-map': schoolMapView,
  'school-collision': collisionView,
  'school-opening': openingView,
  'electric-scooter': electricScooterView,
  ...props_views,
  axe: axe_view,
  deagle: deagle_view,
  'combat-pistol': combatPistol_view,
  exitsign: exitsign_view,
  jetpack: jetpack_view,
  pawn: pawn_view,
  powerup: powerup_view,
  rifle: rifle_view,
  mushroom: mushroom_view,
  rock: rock_view,
  trailer: trailer_view,
  tree: tree_view,
  truck: truck_view,
  wheelchair: wheelchair_view,
  zombie: zombie_view,
  'zombie-tiny': tinyzombie_view,
  'zombie-tank': tankzombie_view,
  'zombie-super': superzombie_view,
}

// COLD LIGHT (ADR 0017): the in-scene interface. The camera rig is the HUD's
// partner rather than a separate choice — the menu's HOME tab frames the REAL
// pawn by moving the REAL camera, so the two are wired together below in
// `main.ts` and neither is useful alone.
// The play camera is the game's shot book behind the kit's brain (ADR 0114);
// the menu's portrait rig wraps it so the HOME tab keeps framing the pawn.
export const camera = new MenuCameraRig(new CameraBrain(shotBook))
export const hud = new ColdLightHud()
hud.cameraRig = camera
// The hub's cap, for the Multiplayer tab's readout. It travels this way round
// because content must not import the site (P2) — one definition, in
// config.ts, read by the hub's door and by the menu.
hud.maxPlayers = MAX_PLAYERS
// Whether this site has matches at all (ADR 0053). Same route, same reason:
// the flag is the site's, and the menu only draws what it is told. Read once,
// in `controls()`, so it is a property of the build.
hud.multiplayer = MULTIPLAYER

/**
 * The wave/score readout's source, supplied to the kit as `hudExtra`.
 *
 * IT LIVES HERE BECAUSE THE DEF NAME DOES. This scan used to sit inside
 * `packages/client/src/createApp.ts` as two IIFEs looking for
 * `defName === 'director'` — the kit's only hardcoded content def name, run
 * over every entity twice per frame, and something another game built on this
 * kit would have inherited for free. A HUD is handed `HudState` and no world,
 * so a readout driven by an entity's state needs a selector, and the site is
 * the layer that may know which entity.
 *
 * The id is CACHED and re-found only when it goes missing — this is on the
 * frame path, and the Director is one bodyless entity among a horde. Same
 * shape as `content/world/soundscape.view.ts`, which reads the same entity for
 * the same reason.
 */
let directorId: number | null = null

/**
 * SUPPRESSED IN A MATCH, and that is a correctness decision rather than a
 * feature flag.
 *
 * The Director is `hubDriven`: the hub claims it, the client's copy stops
 * ticking, and script state ships exactly once — at welcome. Verified against
 * a real hub: the horde replicates perfectly while the Director's state freezes
 * at the claim tick, so a player who joins at world start reads WAVE 1 / 0 for
 * the rest of the session and a late joiner reads whatever was true the instant
 * they arrived. `content/ui/hud/wave.view.ts` documented this since the feature
 * landed, and the opening whispers worked around it by running off a wall
 * clock rather than the wave index — those whispers are gone and this
 * paragraph is now the only record, which is why it states the whole fact
 * rather than pointing at one. The readout itself kept painting the number.
 *
 * A frozen number that looks live is worse than no number: it is the one a
 * player makes decisions on. So set this only in solo, and the card hides.
 * Replicating it needs a lane for hub-driven script state — ADR 0036 names it
 * as the next work, and this stays until that exists.
 *
 * TWO REASONS NOW, AND BOTH MUST HOLD (ADR 0042). The match rule above is
 * one; the other is that a game mode may simply not have rounds — sandbox
 * declares `wave: false` in `content/modes/kit.view.ts` because nothing there
 * counts them. Both are decided once at boot in `site/main.ts` and never
 * again, which is what lets this stay a plain module flag rather than
 * something the frame path has to ask about.
 *
 * It is a POLICY OBJECT rather than a boolean so the next readout a mode wants
 * to drop is a field in `ModeUi` and a line in `MODE_UI` — never an `if` naming
 * a mode inside `content/ui/hud/hud.view.ts`, which is the shape ADR 0005 warns
 * about and ADR 0042 follows.
 *
 * It IS `ModeUi`, not a copy of it. A second interface with the same fields
 * would defeat the promise above: adding `ModeUi.score` would leave this one
 * behind, and the field would be silently dropped on the way through rather
 * than failing to compile.
 */
export type HudPolicy = ModeUi

let policy: HudPolicy = { wave: true }
export const setHudPolicy = (p: HudPolicy): void => {
  policy = p
}

const directorOf = (world: SimWorld): Record<string, unknown> | undefined => {
  let ent = directorId === null ? undefined : world.entities.get(directorId)
  if (ent === undefined || ent.defName !== 'director') {
    directorId = null
    for (const [id, e] of world.entities) {
      if (e.defName === 'director') {
        directorId = id
        ent = e
        break
      }
    }
  }
  return ent?.state as Record<string, unknown> | undefined
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

export const hudExtra = (world: SimWorld): HudExtra => {
  if (!policy.wave) {
    hud.round = null
    return { primary: null, secondary: null }
  }
  const st = directorOf(world)
  const wave = num(st?.wave)
  const points = num(st?.points) ?? 0
  // The RICH card goes straight to this site's own HUD; the kit gets the two
  // numbers its stock DOM HUD can draw. One lookup feeds both.
  hud.round =
    wave === null
      ? null
      : {
          wave,
          points,
          kills: num(st?.waveKills) ?? 0,
          target: num(st?.waveTarget) ?? 0,
          pauseCd: num(st?.pauseCd) ?? 0,
          buff: num(st?.buff) ?? 0,
          buffLeft: num(st?.buffLeft) ?? 0,
        }
  return { primary: wave, secondary: wave === null ? null : points }
}

export { defs, bootstrap } from './manifest.sim'
