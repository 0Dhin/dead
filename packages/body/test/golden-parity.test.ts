import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { STOCK_MOVES } from '@schizo/client/moves'
import { Registry } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { views as fixtureViews } from '../../engine/test/fixtures/views'
import { buildStage } from '@schizo/stage'
import { fixturePack } from '../../client/test/fixture-pack'
import { sampleBones } from '../../client/test/golden-util'
import { SCENARIOS, type Scenario } from '@schizo/stage'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '../src'
import { deagle } from './fixtures/weapons/deagle'
import { rifle } from './fixtures/weapons/rifle'

/**
 * Golden parity: the SHIPPED pawn (`pawnEntity(DEFAULT_PAWN_TUNING)`) must
 * pose indistinguishably from the frozen fy fixture the golden digests pin —
 * closing the coverage asymmetry where invariant 4 protected only the frozen
 * copy while the package every world actually imports drifted unpinned.
 *
 * Method: run every studio scenario twice through the same stage harness —
 * once with the frozen fixture (the goldens' world), once with the live pawn
 * def + view swapped in — and compare bone transforms along the timeline.
 * Runs are SEQUENTIAL, never interleaved: each boot reseeds the stage's
 * pinned Math.random, and interleaving would split the cosmetic-jitter
 * stream between the two rigs, failing parity spuriously.
 *
 * CONTRACT — re-scoped at schizo ADR 0026 R2, exercising the deliberate-divergence
 * clause below: parity is the 4-decimal HUMAN contract (sampleBones) with a
 * one-rounding-step tolerance, not raw digests. The standing doll gives the
 * live pawn nine real ghosted bodies the fixture doesn't have, and Rapier's
 * contact bookkeeping is ULP-sensitive to moving neighbors: 15 of 18
 * scenarios still match BIT-FOR-BIT, but the contact-heavy three (hang ×2,
 * wield+fire) drift up to exactly one last-digit rounding flip — solver
 * noise, not behavior (measured at R2; a real pose regression moves bones
 * ≥1e-2). The raw byte contract lives where it stays provable: the
 * golden-pose / golden-scenarios digests on the fixture world, untouched.
 *
 * When the pawn package deliberately diverges from the fixture (a feel
 * change), this test is the conscious casualty: re-scope it to the still-
 * shared scenarios or retire it with an ADR line — never loosen digests.
 */

/**
 * The shipped tuning, with AUTOMATIC PICKUP off.
 *
 * Parity is a claim about the shared POSE pipeline — run both pawns through one
 * script and the bones must agree. It is not a claim that the two pawns BEHAVE
 * alike, and since 2026-08-16 they deliberately do not: the live pawn takes a
 * weapon it walks over with empty hands, and the frozen fixture predates that
 * by months. Left on, `wield + fire` diverges 0.28 rad at t90 for the honest
 * reason that one pawn is holding a deagle and the other is still walking
 * toward it, which tells you nothing about whether they POSE the same.
 *
 * So the behaviour is neutralised here, in one line, rather than the scenario
 * being dropped — the wield pipeline is exactly the half of this suite worth
 * keeping, and it matches bit for bit once both pawns pick the gun up on the
 * same tick.
 */
/** …and the jump WIND-UP off, the same clause a second time (ADR 0083): the
 *  wind shifts every liftoff 4 ticks later than the fixture's, so 'jump arc'
 *  and 'wallrun R' (which jumps onto the wall) diverge for the honest reason
 *  that the two pawns are airborne on different ticks — which says nothing
 *  about whether they POSE the same. Neutralised, the pose pipeline is
 *  compared tick-for-tick as before. */
const LIVE_TUNING = { ...DEFAULT_PAWN_TUNING, AUTO_PICKUP_RANGE: 0, JUMP_WIND_TICKS: 0 }

const liveRegistry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities))
    r.register(name, name === 'player' ? pawnEntity(LIVE_TUNING, { wield: true }) : def)
  // The wield+fire scenario stages the frozen weapon fixtures (same defs the
  // stage's default registry adds — there is no live/frozen weapon pair).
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

/** One rounding step of the 4-decimal contract (~0.1 mm / 0.0001 rad) —
 *  admits the measured solver noise, two orders under a real regression.
 *  The epsilon-over covers the float error of the rounding itself. */
const TOLERANCE = 1.0001e-4

/** Sample cadence: every 30th tick + the final tick — dense enough that a
 *  divergence names its onset window, cheap enough to run all scenarios. */
const sampleTicks = (s: Scenario): number[] => {
  const out: number[] = []
  for (let t = 0; t < s.ticks; t += 30) out.push(t)
  if (!out.includes(s.ticks - 1)) out.push(s.ticks - 1)
  return out
}

async function runSamples(s: Scenario, live: boolean): Promise<Record<string, Record<string, number[]>>> {
  const stage = await buildStage(
    s,
    new THREE.Scene(),
    live ? { registry: liveRegistry(), views: liveViews } : fixturePack(),
  )
  const ticks = sampleTicks(s)
  const out: Record<string, Record<string, number[]>> = {}
  const last = ticks[ticks.length - 1]
  for (let t = 0; t <= last; t++) {
    stage.stepOne(t)
    if (ticks.includes(t)) out[`t${t}`] = sampleBones(stage.rig, stage.pawnId)
  }
  stage.dispose()
  return out
}

describe('shipped pawn ≡ frozen fixture (golden parity)', () => {
  // Knockdown scenarios are studio-only and cannot be compared here: they
  // ragdoll the pawn, and the frozen fixture has no doll at all (it still
  // uses the pre-0027 op swap). Parity is a claim about the SHARED pose
  // pipeline, and a scenario the fixture cannot physically perform is
  // outside it. They earn their coverage in the body package's own get-up
  // suites instead.
  // …and `studioOnly` scenarios sit it out for the sibling reason: they are
  // built for the eye, not for lockstep, and their parity claim is carried by
  // a tighter scenario running the same pipeline (see Scenario.studioOnly).
  //
  // HOVER is the third, and it is this file's "deliberate divergence" clause
  // being used rather than dodged. The shipped pawn declares `AnimState.FLY`
  // when its fly toggle lands, so the rig poses a hover from that frame instead
  // of inferring one 0.45 s later from the physics; the frozen fixture predates
  // the intent and cannot say it. The two therefore pose a take-off
  // differently ON PURPOSE, which — like the auto-pickup case above — tells you
  // nothing about whether they share a pose pipeline. Everything the hover
  // scenario exercises besides the intent (the air pose, the FK dispatch, the
  // write-out) is covered by `jump arc` and `hard land`, which still match.
  // THE TWO HANGS are the same clause used a second time, and for a change
  // that is the whole point of the move rather than a side effect of it. The
  // shipped pawn hands its hanging LEGS to the doll — it drops their tone
  // lanes to 0.25 while `st.hang` is live, and its hang module declares
  // `Keep.DOLL` so the blend runs through a move that owns the pose
  // (ADR 0063). The frozen fixture has no doll at all, so it cannot dangle:
  // its legs are the static HANG_POSE and always will be. Measured, that is
  // 422 mm of drawn foot travel against 88, which is a behaviour difference
  // by design and says nothing about whether the two share a pose pipeline.
  //
  // What the hangs were carrying for this suite is not lost. The lip IK, the
  // arm ownership, the mantle beats and the write-out are all still compared —
  // the ARMS and SPINE stay at tone 1 through a hang, where the blend weight
  // is exactly 0, so those bones would still match; it is the four leg bones
  // that diverge. `site/test/hang.test.ts` pins the new behaviour directly,
  // and `pawn-coupling.test.ts` still pins the sim↔render span they share.
  const DIVERGED = new Set(['hover', 'hang + mantle', 'hang shimmy', 'hang ledge end'])
  for (const scenario of SCENARIOS.filter(
    (s) => s.group !== 'Knockdown' && !s.studioOnly && !DIVERGED.has(s.name),
  )) {
    it(`${scenario.name} — bone parity within one rounding step`, async () => {
      const fixture = await runSamples(scenario, false)
      const live = await runSamples(scenario, true)
      for (const [tick, bones] of Object.entries(fixture)) {
        for (const [bone, comps] of Object.entries(bones)) {
          const got = live[tick]?.[bone]
          expect(got, `${scenario.name} ${tick} ${bone} missing on the live rig`).toBeDefined()
          for (let c = 0; c < comps.length; c++) {
            const d = Math.abs(comps[c] - got![c])
            if (d > TOLERANCE) {
              expect.fail(
                `${scenario.name} ${tick} ${bone}[${c}]: fixture=${comps[c]} live=${got![c]} (Δ ${d} > ${TOLERANCE})`,
              )
            }
          }
        }
      }
    })
  }
})
