/**
 * HAND-WRITTEN (this kit has no codegen): the node-safe sim manifest —
 * defs only, never views. The hub and the tests import this file with no
 * DOM and no assets. Adding a thing = one import + one key here (+ the
 * same in manifest.client.ts if it has a view). Keep the keys sorted:
 * import order is visible load order.
 */
import type { EntityDef } from '@schizo/engine'
import { withPickupDisplay } from '../content/pickup-display'
import schoolMap, { collisionEntity } from '../content/scenery/school-map/entity'
import schoolOpening from '../content/scenery/school-map/opening'
import electricScooter from '../content/vehicles/electric-scooter/entity'
import { defs as props_defs } from '../content/props'
import axe from '../content/weapons/axe/entity'
import deagle from '../content/weapons/deagle/entity'
import combatPistol from '../content/weapons/combat-pistol/entity'
import director from '../content/creatures/director/entity'
import exitsign from '../content/scenery/exitsign/entity'
import jetpack from '../content/gear/jetpack/entity'
import mushroom from '../content/scenery/mushroom/entity'
import office from '../content/scenery/office/entity'
import pawn from '../content/pawn/entity'
import platform from '../content/scenery/platform/entity'
import powerup from '../content/creatures/powerup/entity'
import rifle from '../content/weapons/rifle/entity'
import rock from '../content/scenery/rock/entity'
import superzombie from '../content/creatures/superzombie/entity'
import tankzombie from '../content/creatures/tankzombie/entity'
import terrain from '../content/terrain/heightfield/entity'
import tree from '../content/scenery/tree/entity'
import tinyzombie from '../content/creatures/tinyzombie/entity'
import trailer from '../content/vehicles/trailer/entity'
import truck from '../content/vehicles/truck/entity'
import warehouse from '../content/scenery/warehouse/entity'
import wheelchair from '../content/vehicles/wheelchair/entity'
import workshop from '../content/scenery/workshop/entity'
import zombie from '../content/creatures/zombie/entity'

export const defs: Record<string, EntityDef> = {
  'school-map': schoolMap,
  'school-collision': collisionEntity,
  'school-opening': schoolOpening,
  'electric-scooter': electricScooter,
  ...props_defs,
  axe: withPickupDisplay(axe),
  deagle: withPickupDisplay(deagle),
  'combat-pistol': withPickupDisplay(combatPistol),
  director,
  exitsign,
  jetpack: withPickupDisplay(jetpack),
  mushroom,
  office,
  pawn,
  platform,
  powerup,
  rifle: withPickupDisplay(rifle),
  rock,
  'zombie-super': superzombie,
  'zombie-tank': tankzombie,
  'zombie-tiny': tinyzombie,
  terrain,
  trailer,
  tree,
  truck,
  warehouse,
  wheelchair,
  workshop,
  zombie,
}

export { bootstrap } from '../content/world/world'
