import { qIdent, type SpawnSubmitter } from '@schizo/engine'
import { SCHOOL_LAYOUT } from './school-layout'
import { rotOf } from './layout'

/** Optional solo playtest: School owns its ground and moving collisions. */
export function bootstrapSchool(s: SpawnSubmitter, opts: { horde?: number } = {}) {
  for (const p of SCHOOL_LAYOUT) s.spawn(p.def, p.pos, rotOf(p), 0, p.params)
  const count = Math.max(0, Math.min(12, Math.floor(opts.horde ?? 0)))
  for (let i = 0; i < count; i++) s.spawn('zombie', [-12 + (i % 6) * 4, .9, 11 + Math.floor(i / 6) * 4], qIdent(), 0, { bandRadius: 200, wave: 1 })
}
