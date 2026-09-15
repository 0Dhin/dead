import { qIdent, type SpawnSubmitter } from '@schizo/engine'
import { SCHOOL_LAYOUT } from './school-layout'
import { rotOf } from './layout'
import { COLLISION_BOXES } from '../scenery/school-collision-data'
import { seedMode, HORDE_DEFAULT, type ModeId } from '../modes/kit'
import { seedSandbox } from '../modes/sandbox'

// The School map is placed at [4, 0, -8]. Exclude overhead slab footprints
// from population placement, including roofs that groundAt can otherwise hit.
const schoolOffset = SCHOOL_LAYOUT.find(p => p.def === 'school-map')!.pos
export const schoolShells: [number, number, number, number][] = COLLISION_BOXES
  .filter(b => b[1] > 2.5 && b[4] - b[1] < .6 && b[3] - b[0] > 2 && b[5] - b[2] > 2)
  .map(b => [b[0] + schoolOffset[0], b[3] + schoolOffset[0], b[2] + schoolOffset[2], b[5] + schoolOffset[2]])
const groundSlabs = COLLISION_BOXES.filter(b => b[4] <= .2 && b[3] - b[0] > 2 && b[5] - b[2] > 2)
export function schoolGroundAt(x: number, z: number): number {
  x -= schoolOffset[0]; z -= schoolOffset[2]
  let y = -.56
  for (const b of groundSlabs) if (x >= b[0] && x <= b[3] && z >= b[2] && z <= b[5]) y = Math.max(y, b[4])
  return y + schoolOffset[1]
}

/** Same population seam for direct play and entering a mode from the title. */
export function seedSchoolPopulation(s: SpawnSubmitter, mode: ModeId, horde?: number): void {
  if (mode === 'sandbox') seedSandbox(s, Math.max(0, Math.round(horde ?? HORDE_DEFAULT)), schoolShells, schoolGroundAt, 80, undefined, false)
  else seedMode(s, mode, horde, schoolShells, schoolGroundAt, 80)
}

export function bootstrapSchoolGround(s: SpawnSubmitter): void {
  for (const p of SCHOOL_LAYOUT) s.spawn(p.def, p.pos, rotOf(p), 0, p.params)
}

/** Optional solo playtest: School owns its ground and moving collisions. */
export function bootstrapSchool(s: SpawnSubmitter, opts: { horde?: number } = {}) {
  bootstrapSchoolGround(s)
  const count = Math.max(0, Math.min(12, Math.floor(opts.horde ?? 0)))
  for (let i = 0; i < count; i++) s.spawn('zombie', [-12 + (i % 6) * 4, .9, 11 + Math.floor(i / 6) * 4], qIdent(), 0, { bandRadius: 200, wave: 1 })
}
