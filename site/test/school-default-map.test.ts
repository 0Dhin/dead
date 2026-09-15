import { describe, expect, it } from 'vitest'
import { LocalSequencer } from '@schizo/engine'
import { schoolMapWanted } from '../../content/world/map-choice'
import { bootstrapSchoolGround, schoolGroundAt, schoolShells, seedSchoolPopulation } from '../../content/world/school'
import { titleWanted } from '../boot'

describe('School default map and title population', () => {
  it('shows the existing title on a plain visit and keeps direct-play links', () => {
    for (const query of ['', '?gfx=low', '?map=school']) {
      expect(schoolMapWanted(query)).toBe(true)
      expect(titleWanted(query, 'solo')).toBe(true)
    }
    expect(schoolMapWanted('?map=arena')).toBe(false)
    for (const query of ['?play', '?mode=survival', '?map=school&horde=0']) expect(titleWanted(query, 'solo')).toBe(false)
  })
  it('boots only School and its kit before a mode is picked', () => {
    const seq = new LocalSequencer()
    bootstrapSchoolGround(seq)
    const spawns = seq.drain().map(entry => entry.op).filter(op => op.t === 'spawn')
    expect(spawns.some(op => op.def === 'school-map')).toBe(true)
    expect(spawns.some(op => op.def === 'electric-scooter')).toBe(true)
    expect(spawns.some(op => ['director', 'zombie', 'terrain', 'platform'].includes(op.def))).toBe(false)
  })
  it('starts Survival with exactly one director and no duplicate map', () => {
    const seq = new LocalSequencer()
    seedSchoolPopulation(seq, 'survival', 50)
    const ops = seq.drain().map(entry => entry.op)
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({t:'spawn', def:'director', params:{target:50, shells:schoolShells}})
    expect(schoolShells.length).toBeGreaterThan(0)
  })
  it('places the sandbox crowd on school ground outside building footprints', () => {
    const seq = new LocalSequencer()
    seedSchoolPopulation(seq, 'sandbox', 50)
    const spawns = seq.drain().map(entry => entry.op).filter(op => op.t === 'spawn')
    expect(spawns).toHaveLength(50)
    for (const op of spawns) {
      expect(op.def).not.toBe('director')
      const [x,y,z] = op.pos
      expect(y).toBeGreaterThan(schoolGroundAt(x,z))
      expect(y-schoolGroundAt(x,z)).toBeLessThan(2)
      expect(schoolShells.some(b => x>b[0] && x<b[1] && z>b[2] && z<b[3])).toBe(false)
    }
  })
})
