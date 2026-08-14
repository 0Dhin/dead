import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { STOCK_MOVES } from '@schizo/client/moves'
import { Registry } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { views as fixtureViews } from '../../engine/test/fixtures/views'
import { buildStage } from '@schizo/stage'
import { sampleBones } from '../../client/test/golden-util'
import { SCENARIOS } from '@schizo/stage'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '../src'
import { withRiseIntent } from './fixtures'
import { deagle } from './fixtures/weapons/deagle'
import { rifle } from './fixtures/weapons/rifle'

/**
 * The doll blend, end to end through the RENDER path (schizo ADR 0026): both
 * lanes. R2 — a hit rides the flinch lane, the write-out blend reveals the
 * doll's actual bodies, and when the envelope dies the drawn pose is the
 * rig again. R3 — a shove opens the STAGGER window, whose replicated flag
 * keeps the reveal alive far past any flinch envelope, then lets go. The
 * goldens prove the tone-1 side (nothing moves un-hit); these prove the
 * OTHER side — that the physics visibly moves DRAWN bones, then releases.
 *
 * Method: paired runs of the idle scenario, identical except one takes the
 * disturbance. During it the drawn bones must part by centimetres; after
 * it, the runs must agree again (windows and tolerances annotated inline —
 * capsule knocks, foot-plant memory, and idle-break scheduling are real
 * non-blend residuals the asserts step around).
 */

const liveRegistry = (tuning = DEFAULT_PAWN_TUNING): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities))
    r.register(name, name === 'player' ? pawnEntity(tuning, { wield: true }) : def)
  r.register('deagle', deagle)
  r.register('rifle', rifle)
  return r
}
// The shipped pawn's moves are declared by content (ADR 0005); a test that
// stages `pawnView()` directly has to say so, or the traversal scenarios have
// no traversal.
const livePawn = pawnView()
const liveViews = {
  ...fixtureViews,
  player: { ...livePawn, rig: { ...livePawn.rig!, moves: STOCK_MOVES } },
}

const HIT_TICK = 120

async function run(
  disturb: 'none' | 'hit' | 'shove',
  ticks = 260,
  tuning = DEFAULT_PAWN_TUNING,
): Promise<Record<string, Record<string, number[]>>> {
  const s = SCENARIOS.find((x) => x.name === 'idle')!
  const stage = await buildStage(s, new THREE.Scene(), { registry: liveRegistry(tuning), views: liveViews })
  const out: Record<string, Record<string, number[]>> = {}
  for (let t = 0; t < ticks; t++) {
    if (t === HIT_TICK && disturb === 'hit') {
      const ent = stage.world.entities.get(stage.pawnId)!
      const c = stage.world.bodies.get(ent.partIds.get('body')!)!.currPos
      stage.world.step([
        {
          seq: 900,
          op: {
            t: 'hit', target: stage.pawnId, part: 'body',
            point: [c[0], c[1] + 0.35, c[2] + 0.3], dir: [0, 0, -1],
            amount: 5, impulse: 12, kind: 'bullet', source: 99,
          },
        },
      ])
    }
    if (t === HIT_TICK && disturb === 'shove') {
      stage.world.entities.get(stage.pawnId)!.ctx.part('body').applyImpulse([400, 0, 0])
    }
    stage.stepOne(t)
    out[`t${t}`] = sampleBones(stage.rig, stage.pawnId)
  }
  stage.dispose()
  return out
}

describe('standing-doll render blend (R2)', () => {
  it('a chest hit moves the DRAWN chest by centimetres, then the blend dies out', async () => {
    const calm = await run('none')
    const hit = await run('hit')
    const dist = (t: number, bone: string): number => {
      const a = calm[`t${t}`][bone]
      const b = hit[`t${t}`][bone]
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    }
    // Root-relative: the hit's capsule knock legitimately displaces the whole
    // pawn a few mm (HIT-2's shove, pre-R2 behavior) — convergence is about
    // the POSE, so measure bones against the pelvis root.
    const relDist = (t: number, bone: string): number => {
      const ar = calm[`t${t}`].pelvis
      const br = hit[`t${t}`].pelvis
      const a = calm[`t${t}`][bone]
      const b = hit[`t${t}`][bone]
      return Math.hypot((a[0] - ar[0]) - (b[0] - br[0]), (a[1] - ar[1]) - (b[1] - br[1]), (a[2] - ar[2]) - (b[2] - br[2]))
    }
    // Identical until the hit lands…
    expect(dist(HIT_TICK - 1, 'chest')).toBe(0)
    // …then the flinch parts the drawn chests by real centimetres…
    let peak = 0
    for (let t = HIT_TICK; t < HIT_TICK + 30; t++) peak = Math.max(peak, dist(t, 'chest'))
    expect(peak).toBeGreaterThan(0.02)
    // …and a second later the blend is gone: back on the rig to sub-mm of
    // pose (root-relative — the capsule keeps the knock's few-mm shove).
    for (let t = HIT_TICK + 110; t < 260; t++) {
      expect(relDist(t, 'chest'), `t${t}`).toBeLessThan(0.001)
      expect(relDist(t, 'head'), `t${t}`).toBeLessThan(0.001)
    }
  }, 60_000)

  it("the blend lasts as long as the SIM's recovery dial says, not a render constant", async () => {
    // THE cohesion contract, as a build failure (ADR 0006). The blend weight
    // is `1 − tone`, and tone is the sim's — so lengthening the sim's tone
    // recovery must lengthen what you SEE, with nothing on the render side
    // edited to match.
    //
    // This is the test the old design could not pass. The weight used to come
    // from a render-side envelope of fixed duration (FLINCH_TIME, 0.38 s), so
    // a world that dialled DOLL_RECOVER_TICKS got a body whose physics and
    // whose drawing disagreed about how long it had been hit — silently, and
    // in the direction of the reaction being drawn for less time than it
    // actually lasted. Both runs below would have converged on the same tick.
    const slow = { ...DEFAULT_PAWN_TUNING, DOLL_RECOVER_TICKS: DEFAULT_PAWN_TUNING.DOLL_RECOVER_TICKS * 3 }
    const calm = await run('none')
    const quick = await run('hit')
    const lazy = await run('hit', 260, slow)
    // Root-relative, as above: the capsule knock is not the pose.
    const apart = (runA: typeof calm, t: number, bone: string): number => {
      const ar = calm[`t${t}`].pelvis
      const br = runA[`t${t}`].pelvis
      const a = calm[`t${t}`][bone]
      const b = runA[`t${t}`][bone]
      return Math.hypot((a[0] - ar[0]) - (b[0] - br[0]), (a[1] - ar[1]) - (b[1] - br[1]), (a[2] - ar[2]) - (b[2] - br[2]))
    }
    // Last tick each run's drawn chest is still visibly off the calm pose.
    const lastApart = (runA: typeof calm): number => {
      let last = HIT_TICK
      for (let t = HIT_TICK; t < 260; t++) if (apart(runA, t, 'chest') > 0.004) last = t
      return last
    }
    const fast = lastApart(quick)
    const slowEnd = lastApart(lazy)
    // Both actually reacted (a dead blend would pass a "longer" test trivially).
    expect(fast).toBeGreaterThan(HIT_TICK + 5)
    // …and the slower dial is visibly slower, by a margin no jitter explains.
    expect(slowEnd).toBeGreaterThan(fast + 20)
  }, 120_000)

  it('a crash puts the WHOLE drawn body on the doll (R5), then the get-up hands it back', async () => {
    // Self-comparison — one run, its own pre-crash pose as the reference —
    // so idle-break random-stream divergence can't confound the tail.
    const s = SCENARIOS.find((x) => x.name === 'idle')!
    let stRef: import('../src').PlayerState | null = null
    const stage = await buildStage(withRiseIntent(s, () => stRef as never), new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
    const relChest = (): [number, number] => {
      const b = sampleBones(stage.rig, stage.pawnId)
      return [b.chest[0] - b.pelvis[0], b.chest[1] - b.pelvis[1]]
    }
    for (let t = 0; t < 119; t++) stage.stepOne(t)
    const rest = relChest()
    // Crash: throw the pawn — the doll takes over in place (schizo ADR 0027).
    const ent = stage.world.entities.get(stage.pawnId)!
    const st = ent.state as unknown as import('../src').PlayerState
    stRef = st
    ent.ctx.part('body').setVelocity([6, 3, -4])
    const { dollCrash } = await import('../src/doll')
    dollCrash(ent.ctx, st)
    // Tumble: the drawn chest must LEAVE the upright pose — root-relative,
    // so this is the body genuinely toppling, not just travelling.
    let maxDev = 0
    let t = 119
    for (; t < 800 && st.doll.mode === 1; t++) {
      stage.stepOne(t)
      const [cx, cy] = relChest()
      maxDev = Math.max(maxDev, Math.hypot(cx - rest[0], cy - rest[1]))
    }
    expect(maxDev).toBeGreaterThan(0.15) // the torso really went down on screen
    expect(st.doll.mode).toBe(0) // …and the get-up handed the body back
    // Blend-out + tone recovery: the drawn pose returns to the rig's stand.
    for (let i = 0; i < 120; i++) stage.stepOne(t + i)
    const [cx, cy] = relChest()
    expect(Math.hypot(cx - rest[0], cy - rest[1])).toBeLessThan(0.03)
    stage.dispose()
  }, 60_000)

  it('a shove staggers the DRAWN body for the whole window (R3), then lets go', async () => {
    const T = 340
    const calm = await run('none', T)
    const shoved = await run('shove', T)
    const relDist = (t: number, bone: string): number => {
      const ar = calm[`t${t}`].pelvis
      const br = shoved[`t${t}`].pelvis
      const a = calm[`t${t}`][bone]
      const b = shoved[`t${t}`][bone]
      return Math.hypot((a[0] - ar[0]) - (b[0] - br[0]), (a[1] - ar[1]) - (b[1] - br[1]), (a[2] - ar[2]) - (b[2] - br[2]))
    }
    // The stumble shows WELL past any flinch envelope (0.38 s): a second in,
    // the STAGGER lane still reveals the doll — arms out, torso recovering.
    let late = 0
    for (let t = HIT_TICK + 40; t < HIT_TICK + 65; t++) late = Math.max(late, relDist(t, 'armR'))
    expect(late).toBeGreaterThan(0.02)
    // The window (75 ticks, closing ~t195) + the eased blend drain: by t240
    // the two runs agree to ~0.1 mm again. The assert window ends at t325 —
    // past that the runs' IDLE BREAKS fire at phase-shifted times (the
    // shove's drift changed canIdle timing, splitting the pinned cosmetic
    // random stream), which is scheduling jitter, not blend residue.
    for (let t = 240; t < 325; t++) {
      expect(relDist(t, 'chest'), `t${t}`).toBeLessThan(0.001)
      expect(relDist(t, 'armR'), `t${t}`).toBeLessThan(0.001)
    }
  }, 60_000)
})
