import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimState, Registry } from '@schizo/engine'
import { buildStage, SCENARIOS } from '../../packages/stage/src/index'
import { SPEEDLINE_SAMPLES } from '@schizo/client'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * DOES THE PUNCTUATION LAND ON THE MOMENT (ADR 0115)?
 *
 * The third and last of the speed lines' tests, and the one that exists
 * because of a bug that every other test in the repo was happy with.
 *
 * Edges are read every frame; marks are laid on the CEL STEP (12 Hz). The
 * first cut noticed an edge, found the step was not due, and set the phase so
 * the next frame would be one — but did not keep the EDGE, which by the next
 * frame had been overwritten by the frame's own state read. At 60 fps four
 * frames in five, the moment was silently dropped: `jump arc` produced two
 * strokes in five seconds, both by luck. A stylisation that mostly does not
 * fire looks exactly like one that is subtly mistuned, which is why this
 * counts marks per tick and puts them next to the edge they belong to rather
 * than asserting a total.
 *
 * It runs the real scenarios through the real stage with the real system
 * attached (`StageOpts.speedLines`), so what it counts is what the game draws.
 */

const SAMPLES = SPEEDLINE_SAMPLES

/** Per-tick count of strokes born, plus the ticks the edges fell on. */
interface Run {
  born: number[]
  takeoff: number[]
  touchdown: number[]
  total: number
}

async function run(name: string): Promise<Run> {
  const sc = SCENARIOS.find((s) => s.name === name)
  expect(sc, `scenario "${name}"`).toBeDefined()
  const registry = new Registry()
  for (const [n, d] of Object.entries(defs)) registry.register(n, d)
  registry.register('player', defs.pawn)
  const scene = new THREE.Scene()
  const stage = await buildStage(sc!, scene, { registry, views: { ...views, player: views.pawn } }, { speedLines: true })
  stage.camPx = 632
  let mesh: THREE.Mesh | undefined
  scene.traverse((o) => {
    if (o.name === 'speed-lines') mesh = o as THREE.Mesh
  })
  expect(mesh, 'the stage built a speed-lines mesh').toBeDefined()
  const clock = mesh!.geometry.getAttribute('aClock').array as Float32Array
  const CAP = clock.length / 4 / (SAMPLES * 2)
  const seen = new Set<string>()
  const out: Run = { born: [], takeoff: [], touchdown: [], total: 0 }
  let prevState = -1
  let prevAir = false
  for (let t = 0; t < (sc!.ticks ?? 293); t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const hb = stage.world.bodies.get([...ent.partIds.values()][0]!)!
    // Keep the viewer near, so the range gate never explains a zero.
    stage.camPos.set(hb.currPos[0] + 4, hb.currPos[1] + 1.5, hb.currPos[2] + 4)
    const air = stage.rig.beatsOf(stage.pawnId)?.air ?? false
    if (prevState === AnimState.WIND && ent.animState !== AnimState.WIND) out.takeoff.push(t)
    if (prevAir && !air) out.touchdown.push(t)
    prevState = ent.animState
    prevAir = air
    let n = 0
    for (let s = 0; s < CAP; s++) {
      const base = s * SAMPLES * 2 * 4
      const life = clock[base + 1]!
      if (life <= 0) continue
      const key = `${s}:${clock[base]!.toFixed(4)}`
      if (seen.has(key)) continue
      seen.add(key)
      n++
    }
    out.born.push(n)
    out.total += n
  }
  return out
}

/** Marks born in the `w` ticks after `t` — the window a burst has to land in.
 *  Generous by design: the cel step is 12 Hz, so a moment may wait up to five
 *  ticks for one, and the point is that it is not waiting FOREVER. */
const after = (r: Run, t: number, w = 8): number => r.born.slice(t, t + w).reduce((a, b) => a + b, 0)

describe('a jump is marked at both ends', () => {
  it('punctuates the push-off and the touchdown, not just one of them', async () => {
    const r = await run('jump arc')
    expect(r.takeoff.length, 'the scenario jumps').toBeGreaterThan(0)
    expect(r.touchdown.length, 'and lands').toBeGreaterThan(0)
    for (const t of r.takeoff) expect(after(r, t), `push-off at t${t} draws`).toBeGreaterThan(3)
    // The landing is the one that was silent, twice over: the moment was
    // dropped between cel steps, AND the rig's own `land` beat never fires for
    // an ordinary jump (its clock only resets above 4 m/s, because the absorb
    // POSE must not fold on a kerb). Hence the airborne edge plus a descent of
    // this system's own.
    for (const t of r.touchdown) expect(after(r, t), `touchdown at t${t} draws`).toBeGreaterThan(3)
  })

  it('draws enough to be seen at all', async () => {
    // Two, which is what the queue bug left, would pass any total-based bound
    // that also allowed a quiet jump. Ten is "the bursts fired".
    expect((await run('jump arc')).total).toBeGreaterThan(10)
  })
})

describe('a landing is marked in proportion to the fall', () => {
  it('marks a two-storey drop harder than a hop', async () => {
    const hard = await run('hard land')
    const hop = await run('jump arc')
    const at = (r: Run): number => (r.touchdown.length ? after(r, r.touchdown[0]!) : 0)
    expect(at(hard), 'a hard landing').toBeGreaterThan(at(hop))
  })
})

describe('standing still draws nothing at all', () => {
  it('is completely silent on an idle', async () => {
    const r = await run('idle')
    // Not "a few": none. The gates exist so that a body doing nothing leaves
    // no ink, and a stylisation that ticks over during an idle is the exact
    // failure that makes players turn effects off. The spawn drop at the top
    // of every scenario is a real landing and is allowed its punctuation.
    const afterSettle = r.born.slice(60).reduce((a, b) => a + b, 0)
    expect(afterSettle, 'nothing once the body has settled').toBe(0)
  })
})
