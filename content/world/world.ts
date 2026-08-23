import { qAxisAngle, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { seedMode, type ModeId } from '../modes/kit'

const PLATFORM_Z = 6
const PLATFORM_DECK_TOP = 3.0

/**
 * The starting world: the GROUND every mode plays on, then whichever mode owns
 * the population (ADR 0042).
 *
 * The split is the point. Everything below is the map — it is the same map in
 * survival and in sandbox, and a mode that re-placed the warehouse would be a
 * second world pretending to be a setting. What varies is who is out there and
 * who decides how many, and that is one call at the bottom.
 */
export function bootstrap(
  s: SpawnSubmitter,
  opts?: { mode?: ModeId; horde?: number },
): void {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  s.spawn('platform', [0, 0, PLATFORM_Z], qIdent(), 0)
  s.spawn('deagle', [-1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z - 0.8], qIdent(), 0)
  s.spawn('combat-pistol', [-1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z + 0.8], qIdent(), 0)
  s.spawn('rifle', [1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z + 0.8], qIdent(), 0)
  s.spawn('warehouse', [0, 0, -40], qIdent(), 0)
  s.spawn('carpark', [-56, 0, 22], qIdent(), 0)
  s.spawn('workshop', [50, 0, -22], qIdent(), 0)
  s.spawn('office', [40, 0, 36], qIdent(), 0)

  // EXIT SIGNS — plate sits on local +Z. West walls need −90° so that
  // face points at the plaza; east walls +90°.
  const YAW_EAST = qAxisAngle([0, 1, 0], 1.5708)
  const YAW_WEST = qAxisAngle([0, 1, 0], -1.5708)
  s.spawn('exitsign', [0, 5.7, -24.72], qIdent(), 0) // warehouse, south shutter
  s.spawn('exitsign', [32.75, 2.75, 36], YAW_WEST, 0) // office, west door, face plaza
  s.spawn('exitsign', [38.75, 4.55, -22], YAW_WEST, 0) // workshop, west lintel, face plaza
  s.spawn('exitsign', [-29.8, 3.75, 36], YAW_EAST, 0) // car park L1 east, face plaza

  // LOOT — later spawns of the same defs. Opening guns stay first so
  // platform.test's find() still lands on the deck.
  s.spawn('rifle', [-62, 6.4 + 0.3, 18], qIdent(), 0) // carpark L2, west bays
  s.spawn('combat-pistol', [46, 1.25, -26], qIdent(), 0) // workshop bench
  s.spawn('deagle', [40, 3.2 + 0.3, 36], qIdent(), 0) // office L2
  s.spawn('crate', [48, 0.55, -18], qIdent(), 0)
  s.spawn('crate', [-50, 3.2 + 0.55, 14], qIdent(), 0)
  s.spawn('drum', [54, 0.55, -20], qIdent(), 0)
  s.spawn('drum', [38, 0.55, 32], qIdent(), 0)

  // The pickup + its car-hauler trailer, east of the plaza, nose pointed at
  // the warehouse — ready to drive (E takes the wheel, H hitches the trailer).
  s.spawn('truck', [10, 0.7, -8], qIdent(), 0)
  s.spawn('trailer', [10, 0.5, -2], qIdent(), 0)

  // THE POPULATION, and the one line that varies between modes. Survival
  // spawns the Director and lets waves own the count; sandbox places a fixed
  // field and spawns no Director at all. Exactly one of them runs — two
  // authorities over one population is what `ffcd6ea` removed the old
  // bootstrap horde to escape, and `content/modes/kit.ts` says why the fix is
  // switching the Director off rather than placing bodies underneath it.
  seedMode(s, opts?.mode, opts?.horde)
}
