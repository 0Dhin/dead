import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimState, Registry, unitLane, type SimWorld } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '@schizo/stage'
import type { RigRenderer } from '@schizo/client'
import { STOCK_MOVES } from '../../packages/client/src/render/rig/stock-moves'
import { entities } from '../../packages/engine/test/fixtures'
import { views as fixtureViews } from '../../packages/engine/test/fixtures/views'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '@schizo/body'

/**
 * THE WALL HANG — the legs are gravity's, and the traverse is hand over hand
 * (ADR 0063).
 *
 * Both halves of the report were measurable. A hang held EVERY tone lane at
 * 1.00, which means "the rig owns this bone entirely": the sim muscled the
 * legs into a standing pose while the capsule dangled, and the renderer gated
 * the doll blend off wholesale for any move that owns the body. And travelling
 * the lip had no pose at all — over 281 shimmying ticks the drawn foot moved
 * 88 mm relative to the body, every millimetre of it the same idle pendulum
 * that runs when standing still.
 *
 * These pin the SHAPE of the fix rather than its frames: which lanes go slack,
 * that the hands take turns, and — the one that keeps a traverse from reading
 * as a slide — that a planted hand stays put in the world.
 */

/**
 * The SHIPPED pawn on the studio's own hang scenarios.
 *
 * The stage's frozen fixture pawn has ONE part and no doll at all, so it
 * cannot answer a single question this file asks — the whole subject is what
 * the doll does with the legs. `golden-parity.test.ts` builds the live pack
 * the same way, for the mirror-image reason.
 */
const livePack = (): { registry: Registry; views: typeof fixtureViews } => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) {
    r.register(
      name,
      name === 'player' ? pawnEntity({ ...DEFAULT_PAWN_TUNING, AUTO_PICKUP_RANGE: 0 }, { wield: true }) : def,
    )
  }
  const lp = pawnView()
  return { registry: r, views: { ...fixtureViews, player: { ...lp, rig: { ...lp.rig!, moves: STOCK_MOVES } } } }
}

const stageOf = async (name: string): Promise<Stage> => {
  const sc = SCENARIOS.find((s) => s.name === name)
  expect(sc, `scenario "${name}" exists`).toBeDefined()
  return buildStage(sc!, new THREE.Scene(), livePack() as never)
}

const stateOf = (world: SimWorld, id: number): number =>
  (world.entities.get(id) as { animState?: number }).animState ?? -1

const bone = (rig: RigRenderer, id: number, n: string): THREE.Vector3 =>
  new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(id)!.get(n)!)

const capsuleOf = (world: SimWorld, id: number): THREE.Vector3 => {
  const t = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!.rb.translation()
  return new THREE.Vector3(t.x, t.y, t.z)
}

interface Row {
  t: number
  hanging: boolean
  tone: { legL: number; legR: number; armL: number; armR: number; spine: number }
  lane: { leg: number; arm: number }
  foot: THREE.Vector3
  hand: THREE.Vector3
  handRel: THREE.Vector3
  cap: THREE.Vector3
  chestZ: number
}

/** Every frame of a scenario, with the hanging ones picked out. */
const runHang = async (name: string): Promise<{ stage: Stage; hang: Row[] }> => {
  const stage = await stageOf(name)
  const id = stage.pawnId
  const rows: Row[] = []
  for (let t = 0; t <= stage.scenario.ticks; t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(id)!
    const cap = capsuleOf(stage.world, id)
    const hand = bone(stage.rig, id, 'handL')
    const m = stage.rig.boneWorldOf(id)!.get('chest')!
    const word = (ent as { animTone?: number }).animTone ?? 0xffffff
    rows.push({
      t,
      hanging: stateOf(stage.world, id) === AnimState.HANG,
      tone: { ...(ent.state as { doll: { tone: Row['tone'] } }).doll.tone },
      lane: { leg: unitLane(word, 4), arm: unitLane(word, 2) },
      foot: bone(stage.rig, id, 'footL').sub(cap),
      hand,
      handRel: hand.clone().sub(cap),
      cap,
      chestZ: new THREE.Euler().setFromQuaternion(
        new THREE.Quaternion().setFromRotationMatrix(m), 'YXZ',
      ).z,
    })
  }
  return { stage, hang: rows.filter((r) => r.hanging) }
}

/** Widest horizontal extent of a set of points, metres. */
const spread = (v: THREE.Vector3[]): number => {
  const box = new THREE.Box3()
  for (const p of v) box.expandByPoint(p)
  const s = box.getSize(new THREE.Vector3())
  return Math.max(s.x, s.z)
}
const median = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!
/** The settled part of a hang — past the catch, before anything else. */
const settled = (h: Row[]): Row[] => h.slice(Math.floor(h.length * 0.25))

describe('the hanging body', () => {
  it('hands its LEGS to the doll and keeps its arms', async () => {
    const { stage, hang } = await runHang('hang + mantle')
    expect(hang.length, 'never caught the lip').toBeGreaterThan(100)
    const r = settled(hang)[0]!
    // THE LEGS go slack — the whole point. A lane at 1 is "the rig owns this
    // bone", and the drawn bone is blended toward the physical one by 1 − tone.
    expect(r.tone.legL, 'the left leg is still being held straight').toBeLessThan(0.5)
    expect(r.tone.legR, 'the right leg is still being held straight').toBeLessThan(0.5)
    // …and the ARMS and SPINE do NOT. The arms are IK'd onto the real lip and
    // the rig owns them; a doll blend there would drag the grip off the edge.
    expect(r.tone.armL, 'the hanging arm went slack').toBe(1)
    expect(r.tone.armR, 'the hanging arm went slack').toBe(1)
    expect(r.tone.spine, 'the hanging spine went slack').toBe(1)
    // …and it is PUBLISHED, so a replica dangles too — the tone word is the
    // replicated dial (ADR 0006), not something the holder alone can see.
    expect(r.lane.leg, 'the leg lane was not published slack').toBeLessThan(0.6)
    expect(r.lane.arm, 'the arm lane was published slack').toBe(1)
    stage.dispose()
  }, 120_000)

  it('actually dangles, and smoothly — a pendulum, not a solver fight', async () => {
    const { stage, hang } = await runHang('hang + mantle')
    const feet = settled(hang).map((r) => r.foot)
    expect(feet.length, 'the hang ended early').toBeGreaterThan(80)
    const box = new THREE.Box3()
    for (const f of feet) box.expandByPoint(f)
    const size = box.getSize(new THREE.Vector3())
    // The static table plus its 2.9° sine moved the foot 88 mm and no more,
    // whatever the body was doing. A leg that hangs is worth more than that.
    expect(Math.max(size.x, size.y, size.z), 'the legs are still a statue').toBeGreaterThan(0.1)
    let worst = 0
    for (let i = 1; i < feet.length; i++) worst = Math.max(worst, feet[i]!.distanceTo(feet[i - 1]!))
    expect(worst, `the drawn foot jumped ${(worst * 1000).toFixed(0)} mm in one frame`).toBeLessThan(0.25)
    stage.dispose()
  }, 120_000)
})

describe('the shimmy', () => {
  it('moves the hands along the lip, and a still hang does not', async () => {
    const still = await runHang('hang + mantle') // dangles, never travels
    const moving = await runHang('hang shimmy')
    const travel = (h: Row[]): number => spread(h.map((r) => r.cap))
    expect(travel(moving.hang), 'the shimmy scenario did not travel').toBeGreaterThan(1)
    expect(travel(still.hang), 'the dangle scenario travelled').toBeLessThan(0.2)

    // The hand moves RELATIVE TO THE BODY — that is the hand-over-hand. The
    // old grip was a fixed offset off the body, so this number was ~0.
    const relMoving = spread(settled(moving.hang).map((r) => r.handRel))
    const relStill = spread(settled(still.hang).map((r) => r.handRel))
    expect(relMoving, 'the hands did not move relative to the body').toBeGreaterThan(0.15)
    expect(relStill, 'a body just hanging there is walking its hands').toBeLessThan(relMoving * 0.5)
    still.stage.dispose()
    moving.stage.dispose()
  }, 180_000)

  it('does not SKATE: a planted hand stays put in the world', async () => {
    // The property that separates a traverse from a slide, and the reason the
    // reach is DERIVED from the stride rather than tuned. While a hand is
    // planted it is still in the world and the body slides past it; with a
    // free amplitude the hold would creep along the ledge every cycle.
    const { stage, hang } = await runHang('hang shimmy')
    const run = settled(hang)
    const hand: number[] = []
    const body: number[] = []
    for (let i = 1; i < run.length; i++) {
      if (run[i]!.t !== run[i - 1]!.t + 1) continue
      body.push(run[i]!.cap.distanceTo(run[i - 1]!.cap))
      hand.push(run[i]!.hand.distanceTo(run[i - 1]!.hand))
    }
    const bodyMed = median(body)
    expect(bodyMed, 'the body was not travelling').toBeGreaterThan(0.01)
    // A hand that skated would track the body every frame. A hand that plants
    // is near-still for most of them — the cycle is planted 64 % of the time.
    expect(median(hand), 'the drawn hand tracks the body — it is skating, not gripping')
      .toBeLessThan(bodyMed * 0.5)
    stage.dispose()
  }, 120_000)

  it('leans into the direction of travel, and back the other way', async () => {
    // The scenario shimmies right for 110 ticks, then left. A body hangs off
    // its leading arm, so the two halves must roll opposite ways.
    const { stage, hang } = await runHang('hang shimmy')
    const right = hang.filter((r) => r.t >= 240 && r.t < 310).map((r) => r.chestZ)
    const left = hang.filter((r) => r.t >= 350 && r.t < 420).map((r) => r.chestZ)
    expect(right.length, 'no rightward traverse in the window').toBeGreaterThan(30)
    expect(left.length, 'no leftward traverse in the window').toBeGreaterThan(30)
    const mr = median(right)
    const ml = median(left)
    expect(Math.abs(mr - ml), 'the torso does not lean with the traverse').toBeGreaterThan(0.08)
    expect(Math.sign(mr), 'both directions lean the same way').not.toBe(Math.sign(ml))
    stage.dispose()
  }, 120_000)
})
