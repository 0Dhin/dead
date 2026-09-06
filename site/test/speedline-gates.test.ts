import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Registry } from '@schizo/engine'
import { buildStage, SCENARIOS } from '../../packages/stage/src/index'
import { strokeGain } from '@schizo/client'
import { humanoidStrokes } from '../../content/fx/speedlines.view'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * DO THE MARKS ACTUALLY FIRE, AND ONLY WHEN THEY SHOULD (ADR 0115)?
 *
 * The one question about this effect that no other test can answer, and the
 * one that decides whether it works at all. `speedlines.test.ts` pins the ink
 * and the composition; `packages/client/test/speedlines.test.ts` pins the
 * geometry. Neither of them can tell you that the gate is set somewhere a real
 * body ever crosses — and a stylisation that is always on is wallpaper while
 * one that is never on is dead code, and BOTH pass every other test in the
 * repo.
 *
 * So this drives the REAL scenarios through the REAL rig (`@schizo/stage`, the
 * same harness the goldens digest) and measures exactly what `SpeedLines`
 * measures: the drawn hand's path length in the body's own frame over the
 * limb `span`, and the body's own speed over the wake's window. The gates in
 * `content/fx/speedlines.view.ts` were SET from this — see the table in that
 * file's comment — so this is the assertion the numbers came from, not a
 * restatement of them.
 *
 * It is also the test that fails when somebody retunes the pawn's speeds.
 * That is the point: `RUN_SPEED` moving and the wake's gate not moving with it
 * is a silent look regression, and the only place it shows is here.
 */

const DT = 1 / 60
const SPEC = humanoidStrokes()
const LIMB_WIN = Math.round(SPEC.limbs!.span / DT)
/** `WAKE_WIN` in `packages/client/src/render/speedlines.ts`. */
const WAKE_WIN = Math.round(0.14 / DT)

interface Sample {
  /** Body speed over the wake's window (m/s). */
  speed: number
  /** The faster hand's body-relative path speed over the limb span (m/s). */
  hand: number
}

/** Run a scenario and measure the two gated quantities on every tick. */
async function measure(name: string): Promise<Sample[]> {
  const sc = SCENARIOS.find((s) => s.name === name)
  expect(sc, `scenario "${name}"`).toBeDefined()
  const registry = new Registry()
  for (const [n, d] of Object.entries(defs)) registry.register(n, d)
  // The stage spawns a def literally called `player`; the game's pawn is
  // `pawn`. Aliasing both sides is `pawn-beats.test.ts`'s recipe.
  registry.register('player', defs.pawn)
  const stage = await buildStage(sc!, new THREE.Scene(), { registry, views: { ...views, player: views.pawn } })
  const bodies: THREE.Vector3[] = []
  const hands: Array<Record<string, THREE.Vector3>> = []
  const out: Sample[] = []
  const v = new THREE.Vector3()
  for (let t = 0; t < (sc!.ticks ?? 300); t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const hb = stage.world.bodies.get([...ent.partIds.values()][0]!)!
    bodies.push(new THREE.Vector3(hb.currPos[0], hb.currPos[1], hb.currPos[2]))
    const frame: Record<string, THREE.Vector3> = {}
    for (const b of SPEC.limbs!.bones) if (stage.rig.drawnBonePos(ent.id, b, v)) frame[b] = v.clone()
    hands.push(frame)
    if (bodies.length <= Math.max(LIMB_WIN, WAKE_WIN)) continue
    const n = bodies.length
    let hand = 0
    for (const b of SPEC.limbs!.bones) {
      let len = 0
      for (let i = n - LIMB_WIN; i < n; i++) {
        const p = hands[i - 1]![b]
        const c = hands[i]![b]
        if (!p || !c) continue
        // The bone's step MINUS the body's — the same subtraction `stampLimbs`
        // makes, and the reason a body travelling fast in a fixed pose is the
        // wake's business rather than this family's.
        len += c.clone().sub(p).sub(bodies[i]!.clone().sub(bodies[i - 1]!)).length()
      }
      hand = Math.max(hand, len / (LIMB_WIN * DT))
    }
    out.push({ speed: bodies[n - 1]!.clone().sub(bodies[n - 1 - WAKE_WIN]!).length() / (WAKE_WIN * DT), hand })
  }
  return out
}

/** Ticks inside a body-speed band. */
const band = (s: Sample[], lo: number, hi: number): Sample[] => s.filter((x) => x.speed >= lo && x.speed < hi)
/** What share of these ticks the family draws on at all. */
const firing = (s: Sample[], pick: (x: Sample) => number, gate: number, full: number): number =>
  s.length === 0 ? 0 : s.filter((x) => strokeGain(pick(x), gate, full) > 0.05).length / s.length

describe('the limb marks fire on a sprint and on nothing quieter', () => {
  const L = SPEC.limbs!

  it('is silent through a walk and a run', async () => {
    const s = await measure('walk → run → sprint')
    // A run's hands are the quiet case and the surprising one: its arm
    // carriage is TIGHTER than a walk's peak, so the band to clear is set by
    // the walk. Both must be essentially silent, or the marks are wallpaper.
    for (const [label, lo, hi] of [
      ['walk', 1, 4],
      ['run', 4, 8],
    ] as const) {
      const b = band(s, lo, hi)
      expect(b.length, `${label} ticks sampled`).toBeGreaterThan(30)
      expect(firing(b, (x) => x.hand, L.gate, L.full), `${label} draws almost never`).toBeLessThan(0.05)
    }
  })

  it('draws on a sprint — and PULSES rather than holding', async () => {
    const s = await measure('walk → run → sprint')
    const sprint = band(s, 8, 13)
    expect(sprint.length, 'sprint ticks sampled').toBeGreaterThan(50)
    const share = firing(sprint, (x) => x.hand, L.gate, L.full)
    // Fires on a real share of the stride…
    expect(share, 'a sprint must actually draw').toBeGreaterThan(0.2)
    // …and is off for a real share of it too. A family that draws on every
    // tick of a sprint is not marking the gait, it is painting a ribbon —
    // which is precisely what the cel step and the gate exist to prevent.
    expect(share, 'a sprint must not draw continuously').toBeLessThan(0.85)
  })

  /** A deliberate strike needs no special case: the hand holding the axe is
   *  the fastest thing on the body, so this family already draws it. That is
   *  why there is no `swing` moment in the burst table. */
  it('pegs on an axe swing, with no burst declared for it', async () => {
    const s = await measure('axe swing')
    expect(Math.max(...s.map((x) => x.hand)), 'a strike reaches full').toBeGreaterThan(L.full)
    expect(Object.keys(SPEC.bursts!)).not.toContain('swing')
  })
})

describe('the wake fires on a sprint and on nothing quieter', () => {
  const W = SPEC.wake!

  it('leaves a run alone', async () => {
    const s = await measure('walk → run → sprint')
    const run = band(s, 4, 8)
    expect(run.length).toBeGreaterThan(30)
    expect(firing(run, (x) => x.speed, W.gate, W.full)).toBe(0)
  })

  it('draws through a whole sprint, at real weight', async () => {
    const s = await measure('walk → run → sprint')
    const sprint = band(s, 8, 13)
    // Unlike the limbs, the wake SHOULD hold: it is the air, and the air does
    // not pulse with the stride. What keeps it from being wallpaper is the
    // cel step, the per-stroke variance and the surge, not a duty cycle.
    expect(firing(sprint, (x) => x.speed, W.gate, W.full)).toBeGreaterThan(0.9)
    const flatOut = Math.max(...s.map((x) => x.speed))
    const gain = strokeGain(flatOut, W.gate, W.full)
    // Flat out on foot is the headline case and must not land faint. The
    // first cut had `full: 14` and put it at 0.48 — under half weight for the
    // thing the player does most.
    expect(gain, 'a flat-out sprint is most of the wake').toBeGreaterThan(0.55)
    // …but not all of it: the top belongs to what is genuinely faster.
    expect(gain, 'headroom above running').toBeLessThan(0.95)
  })

  it('keeps something in hand for a fall', async () => {
    const s = await measure('hard land')
    const fastest = Math.max(...s.map((x) => x.speed))
    expect(fastest, 'a hard landing outruns a sprint').toBeGreaterThan(13)
    expect(strokeGain(fastest, W.gate, W.full)).toBe(1)
  })
})
