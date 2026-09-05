import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, AnimState, Registry, unitLane, type SimWorld } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '@schizo/stage'
import type { RigRenderer } from '@schizo/client'
import { STOCK_MOVES } from '../../packages/client/src/render/rig/stock-moves'
import { entities } from '../../packages/engine/test/fixtures'
import { views as fixtureViews } from '../../packages/engine/test/fixtures/views'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '@schizo/body'
import { braceStep } from '../../packages/body/src/moves/hang'
import { findLedgeEnd, resolveLip, type LipCast } from '../../packages/client/src/render/rig/states/hang'
import type { RigInst } from '../../packages/client/src/render/rig/types'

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
  /** How far past the wall's own face the deepest ARM bone sits, metres.
   *  Negative is inside the geometry the body is gripping. */
  armPastFace: number
  /** …and the same for the LEG bones. */
  legPastFace: number
  brace: number
  tired: number
  resting: number
  thighDeg: number
  /** Drawn hand relative to the drawn CHEST, along the facing: + is toward the
   *  wall it grips, − is behind the body. */
  handFwd: number
  lipHit: boolean
  tone: { legL: number; legR: number; armL: number; armR: number; spine: number }
  lane: { leg: number; arm: number }
  foot: THREE.Vector3
  hand: THREE.Vector3
  handRel: THREE.Vector3
  cap: THREE.Vector3
  chestZ: number
}

/**
 * The near FACE of the crate every hang scenario stages: it sits at z −7.5
 * with `size` 2.6, so its half-depth puts the face the body grips at −6.2.
 */
const WALL_FACE_Z = -6.2
/** …and it runs x ±1.3. A bone BESIDE the crate is not inside it, however far
 *  past the face plane it sits — a hand wrapped round the corner (ADR 0112)
 *  is on the side face, outside that range. */
const WALL_HALF_X = 1.3
const ARM_BONES = ['handL', 'handR', 'foreArmL', 'foreArmR', 'armL', 'armR'] as const
const LEG_BONES = ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'] as const
/** Metres a bone sits past the face, within the crate's footprint; +∞ beside it. */
const pastFace = (p: THREE.Vector3): number => (Math.abs(p.x) < WALL_HALF_X - 0.01 ? p.z - WALL_FACE_Z : Infinity)

/** Every frame of a scenario, with the hanging ones picked out. `hit` fires a
 *  zombie swipe (15 damage, 48 N·s) on that tick. */
const runHang = async (
  name: string, hit?: number, impulse = 48,
): Promise<{ stage: Stage; hang: Row[] }> => {
  const stage = await stageOf(name)
  const id = stage.pawnId
  const rows: Row[] = []
  for (let t = 0; t <= stage.scenario.ticks; t++) {
    if (t === hit) {
      const p = stage.world.bodies.get(stage.world.entities.get(id)!.partIds.get('body')!)!.rb.translation()
      stage.world.step([{ seq: 9000, op: {
        t: 'hit', target: id, part: '', point: [p.x, p.y - 0.3, p.z], dir: [0, 0, -1],
        amount: 15, impulse, kind: 'melee', source: 0,
      } }] as never)
    }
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
      armPastFace: Math.min(...ARM_BONES.map((b) => pastFace(bone(stage.rig, id, b)))),
      legPastFace: Math.min(...LEG_BONES.map((b) => pastFace(bone(stage.rig, id, b)))),
      handFwd: (() => {
        const ch = bone(stage.rig, id, 'chest')
        const hd = bone(stage.rig, id, 'handL')
        // The pawn faces the crate, which sits at −z, so "toward the wall" is
        // −z in this scenario's world.
        return ch.z - hd.z
      })(),
      lipHit: (stage.rig as unknown as {
        instances: Map<number, { hang: { lipHit: boolean } }>
      }).instances.get(id)!.hang.lipHit,
      brace: (ent.state as { hangBrace: number }).hangBrace,
      tired: (ent.state as { hangTired: number }).hangTired,
      resting: (ent.state as { hangRest: number }).hangRest,
      thighDeg: (() => {
        const q = (n: string): THREE.Quaternion =>
          new THREE.Quaternion().setFromRotationMatrix(stage.rig.boneWorldOf(id)!.get(n)!)
        return (new THREE.Euler().setFromQuaternion(
          q('pelvis').invert().multiply(q('thighL')), 'YXZ',
        ).x * 180) / Math.PI
      })(),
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

describe('a hit while hanging', () => {
  it('does not put the arms through the wall they are gripping', async () => {
    // THE REPORT, and it was a regression from the change directly above:
    // `Keep.DOLL` let a hang's tone lanes through the blend, and `dollImpact`
    // drops the struck region's lane on any hit. A zombie swipe took the SPINE
    // to 0.09, the drawn chest followed it toward a physical torso swinging on
    // the end of a pin, and the arm chain — whose bones are positioned by their
    // parent (ADR 0061) — went with it. Measured: the drawn hand 246 mm INSIDE
    // the crate it was holding on to.
    //
    // The fix is a statement about what a hanging body IS: the arms and torso
    // are carrying its whole weight through two hands, and that chain is the
    // one part that does not go slack when something hits you. Only the legs
    // are free.
    const { stage, hang } = await runHang('hang shimmy', 260)
    const after = hang.filter((r) => r.t >= 260 && r.t < 340)
    expect(after.length, 'the hit did not land inside the hang').toBeGreaterThan(40)
    // The hit really did land — the head still flinches, deliberately: it is a
    // leaf, nothing hangs off it, and it is the reaction worth keeping.
    expect(Math.min(...after.map((r) => r.tone.legL)), 'nothing reacted to the hit')
      .toBeLessThan(0.9)
    // …and the load-bearing chain held.
    for (const r of after) {
      expect(r.tone.spine, `the spine went slack at t${r.t}`).toBe(1)
      expect(r.tone.armL, `the arm went slack at t${r.t}`).toBe(1)
    }
    const deepest = Math.min(...after.map((r) => r.armPastFace))
    expect(deepest, `an arm bone reached ${(-deepest * 1000).toFixed(0)} mm into the wall`)
      .toBeGreaterThan(-0.02)
    stage.dispose()
  }, 120_000)

  it('keeps the grip through a traverse too', async () => {
    // The same claim over the whole shimmy, unhit: the hand-over-hand reaches
    // ALONG the lip and lifts clear of it, so no part of the cycle is allowed
    // to push a hand through the face.
    const { stage, hang } = await runHang('hang shimmy')
    const deepest = Math.min(...settled(hang).map((r) => r.armPastFace))
    expect(deepest, `an arm bone reached ${(-deepest * 1000).toFixed(0)} mm into the wall`)
      .toBeGreaterThan(-0.02)
    stage.dispose()
  }, 120_000)
})

describe('the legs tense to travel and relax to hang', () => {
  it('stops the shimmy scissoring the legs, without locking the dangle', async () => {
    // Measured on a still hang the legs are already right — hips splay −3°…−1°,
    // feet 229–268 mm apart against hips 190 apart. The SHIMMY was what came
    // loose: the body translates and the slack legs pendulum after it with
    // nothing to oppose them, ranging from 86 mm (crossed) to 533 mm (spread).
    //
    // So the legs tense to move and relax to hang, which is what a climber
    // does. Asserted as the RELATIONSHIP rather than as either number: a
    // traverse must hold the feet together better than a free swing would, and
    // a still hang must not be stiffened to get there.
    const still = await runHang('hang + mantle')
    const moving = await runHang('hang shimmy')
    const legTone = (h: Row[]): number => median(settled(h).map((r) => r.tone.legL))
    expect(legTone(moving.hang), 'a traverse did not tense the legs at all')
      .toBeGreaterThan(legTone(still.hang) + 0.03)
    // …and the still hang keeps its slack — the dangle is the feature.
    expect(legTone(still.hang), 'a hanging body stiffened its legs').toBeLessThan(0.35)
    still.stage.dispose()
    moving.stage.dispose()
  }, 180_000)
})

describe('the world can stop the hanging legs', () => {
  it('a kicked leg does not swing through the wall it hangs on', async () => {
    // THE REPORT: "when we jump into a wall that is a solid wall sometimes our
    // legs will go through it… when there is no wall there to block our legs it
    // makes sense to swing how it currently does, but if there is something in
    // the way it looks bad."
    //
    // Exactly right, and the cause was that a standing doll is GHOSTED — every
    // part gets `collidesWith: 0`, because the capsule does the colliding and
    // "footwork is the capsule's". A hanging body's legs do no footwork at all,
    // so nothing could ever stop them: the swing was free-space physics with
    // the world switched off. Measured on a zombie swipe, the drawn shin
    // reached 43 mm inside the crate; a harder hit reached further, and the
    // only reason it is not worse here is that the hang stands 179 mm off the
    // face to begin with.
    //
    // Tested with a HEAVY hit rather than a swipe, so the assertion is about
    // the collider existing and not about the swipe being gentle.
    const { stage, hang } = await runHang('hang shimmy', 260, 200)
    const after = hang.filter((r) => r.t >= 260 && r.t < 340)
    expect(after.length, 'the hit did not land inside the hang').toBeGreaterThan(40)
    const deepest = Math.min(...after.map((r) => r.legPastFace))
    expect(deepest, `a leg bone reached ${(-deepest * 1000).toFixed(0)} mm into the wall`)
      .toBeGreaterThan(-0.02)
    stage.dispose()
  }, 120_000)

  it('…and the dangle survives being solid — it is stopped, not stiffened', async () => {
    // A collider that killed the swing would trade one bad look for another.
    // The free hang has nothing in the legs' way at this standoff, so it must
    // read exactly as it did: the world only shows up when there is something
    // to hit.
    const { stage, hang } = await runHang('hang + mantle')
    const feet = settled(hang).map((r) => r.foot)
    const box = new THREE.Box3()
    for (const f of feet) box.expandByPoint(f)
    const size = box.getSize(new THREE.Vector3())
    expect(Math.max(size.x, size.y, size.z), 'the legs stopped dangling').toBeGreaterThan(0.1)
    let worst = 0
    for (let i = 1; i < feet.length; i++) worst = Math.max(worst, feet[i]!.distanceTo(feet[i - 1]!))
    // A leg resting on a collider can buzz. This is the same bound the free
    // dangle passes, so a contact that chattered would fail here.
    expect(worst, `the drawn foot jumped ${(worst * 1000).toFixed(0)} mm in one frame`).toBeLessThan(0.25)
    stage.dispose()
  }, 120_000)
})

describe('the feet look for something to stand on', () => {
  it('braces hard enough to read, where it used to be blended away', async () => {
    // The rig has posed a climber-feet tuck since long before any of this, and
    // the legs going physical is what stopped it reading: at the hanging leg
    // tone the doll blends three quarters of it away, so the drawn thigh
    // lifted 12° where the pose asks for 53°. A brace TENSES the legs — the
    // same "act, then relax" rule the shimmy uses — and the tuck comes back.
    const { stage, hang } = await runHang('hang + mantle')
    const r = settled(hang)
    expect(r.length, 'never hung').toBeGreaterThan(80)
    // A crate the pawn can catch always has wall at knee height, so this is
    // the RESTFUL brace, and it should be fully engaged.
    // A crate the pawn can catch always has wall at knee height, so this is
    // the RESTFUL brace: the feet find it, the tuck reads faintly, and the
    // dangle survives — "sort of like how it currently is".
    expect(median(r.map((x) => x.brace)), 'the feet never found the wall').toBeGreaterThan(0.05)
    expect(median(r.map((x) => x.brace)), 'a wall at knee height was treated as a haul-up')
      .toBeLessThan(0.5)
    expect(median(r.map((x) => x.tone.legL)), 'a restful brace stiffened the legs')
      .toBeLessThan(0.5)
    stage.dispose()
  }, 120_000)

  it('a restful brace never tires — there is somewhere to stand', async () => {
    // Held for the whole scenario. The tiring case is the one with nothing at
    // knee height, and no staged geometry can produce it: a block the pawn can
    // catch reaches the ground, so it always has a knee-height face. The clock
    // itself is unit-tested below rather than faked here.
    const { stage, hang } = await runHang('hang + mantle')
    expect(Math.max(...hang.map((r) => r.tired)), 'a wall at knee height tired the legs').toBe(0)
    expect(Math.max(...hang.map((r) => r.resting)), 'the legs gave up on a good wall').toBe(0)
    stage.dispose()
  }, 120_000)
})

describe('a strenuous brace tires', () => {
  // `braceStep` is the clock, pure and exported for exactly this: the geometry
  // that produces a tuck-only hold is a raised parapet, which the studio does
  // not stage. What IS staged covers the restful branch end-to-end (above).
  const run = (n: number, rest: boolean, tuck: boolean, st = { hangTired: 0, hangRest: 0 }) => {
    let last = 0
    for (let i = 0; i < n; i++) last = braceStep(st, rest, tuck)
    return { ...st, last }
  }

  it('holds a knees-to-chest tuck for a while, then lets go', () => {
    const short = run(60, false, true)
    expect(short.last, 'gave up almost immediately').toBe(1)
    // A tuck is FULL effort where standing on a wall is nearly free — the two
    // braces are not the same act and must not read the same.
    expect(braceStep({ hangTired: 0, hangRest: 0 }, true, false), 'a rest costs as much as a tuck')
      .toBeLessThan(0.5)
    expect(short.hangTired, 'the hold cost nothing').toBeGreaterThan(50)
    const long = run(200, false, true)
    expect(long.last, 'held a tuck indefinitely').toBe(0)
    expect(long.hangRest, 'let go without needing to rest').toBeGreaterThan(0)
  })

  it('rests, and only then tries again', () => {
    const st = { hangTired: 0, hangRest: 0 }
    run(200, false, true, st) // tire out
    expect(braceStep(st, false, true), 'went straight back to the tuck').toBe(0)
    // Wait the rest out — still refusing the whole way. The bound is captured
    // because the counter it reads is the one being decremented.
    const owed = st.hangRest
    for (let i = 0; i < owed; i++) {
      expect(braceStep(st, false, true), `braced again ${owed - i} ticks into the rest`).toBe(0)
    }
    expect(braceStep(st, false, true), 'never recovered').toBe(1)
  })

  it('a wall at knee height pays the debt down instead of adding to it', () => {
    // "If there is a wall still there we would use that as the rest point."
    const st = { hangTired: 0, hangRest: 0 }
    run(100, false, true, st)
    const owed = st.hangTired
    expect(owed, 'the tuck cost nothing').toBeGreaterThan(50)
    run(100, true, false, st) // …then find somewhere to stand
    expect(st.hangTired, 'standing on a wall did not recover anything').toBeLessThan(owed)
    expect(braceStep(st, true, false), 'a restful brace was refused').toBeGreaterThan(0)
  })

  it('and nothing to push on is a plain hang, not a hold', () => {
    const st = { hangTired: 0, hangRest: 0 }
    expect(braceStep(st, false, false), 'braced against thin air').toBe(0)
    expect(st.hangTired, 'hanging in free space cost something').toBe(0)
  })
})

describe('the hands stay on the ledge', () => {
  it('never throws the arms behind the head', async () => {
    // THE REPORT, with a screenshot: hanging on a pole, the arms end up behind
    // the head and body. The lip IK overrides the arm bones on every frame it
    // finds an edge, so what was UNDER it went unseen for a long time — and
    // `HANG_POSE` asked for the hand 425 mm BEHIND the chest. Overhead, and
    // thrown back over the head. Any frame the probe missed drew that.
    //
    // Asserted as the physical fact rather than as an angle, because the angle
    // depends on a convention and this does not: a body hanging off a ledge has
    // its hands IN FRONT of it, between it and the thing it is holding.
    for (const name of ['hang + mantle', 'hang shimmy']) {
      const { stage, hang } = await runHang(name)
      const worst = Math.min(...settled(hang).map((r) => r.handFwd))
      expect(worst, `${name}: the drawn hand went ${(-worst * 1000).toFixed(0)} mm BEHIND the chest`)
        .toBeGreaterThan(0.1)
      stage.dispose()
    }
  }, 180_000)

  it('finds the ledge on every frame of a hang, and keeps it', async () => {
    // Two fixes behind this, and the second is the one that matters on a thin
    // hold: the probe now runs at several heights (the sim's own catch uses
    // three, "to cover thin lips anywhere in the window" — this used ONE, at
    // 0.15 m under the lip, exactly grazing the bottom edge of a thin one),
    // and a lip once found is REMEMBERED. A hang always has a ledge — the sim
    // pinned the body to one — so a miss is a fact about the raycast, not
    // about the world, and throwing the grip away for it is what drew the
    // screenshot.
    for (const name of ['hang + mantle', 'hang shimmy']) {
      const { stage, hang } = await runHang(name)
      const misses = settled(hang).filter((r) => !r.lipHit).length
      expect(misses, `${name}: lost the ledge on ${misses} settled frames`).toBe(0)
      stage.dispose()
    }
  }, 180_000)

  it('does not hang on to a STALE ledge through a traverse', async () => {
    // The memory has to be bounded, or it trades one stretched-arm bug for the
    // other: a shimmy walks the body along the wall, and an edge remembered
    // two metres back would pull the hands just as far the wrong way.
    const { stage, hang } = await runHang('hang shimmy')
    const reach = settled(hang).map((r) => r.hand.distanceTo(r.cap))
    expect(Math.max(...reach), 'the hands were left behind by the traverse').toBeLessThan(1.3)
    stage.dispose()
  }, 120_000)
})

describe('finding a thin ledge', () => {
  // `resolveLip` takes its raycast as an argument for exactly this: the two
  // ways it used to fail need geometry the studio has no scenario for — a
  // pole, and a probe that misses mid-hang — and both drew the same picture.
  const HANG = { braced: 0, bracedWant: false, mantlePhase: 0, lipX: 0, lipY: 0, lipZ: 0, lipHit: false,
    shimmy: 0, shimmyPhase: 0, lastX: 0, lastZ: 0, has: false }
  const inst = (): RigInst =>
    ({ hang: { ...HANG }, body: { arm: 1 } } as unknown as RigInst)

  /** A body hanging at the origin, facing −z. Its ledge is at z −0.5, with a
   *  face `thick` metres tall whose top is `topY` above the body. */
  const ledge = (thick: number, topY = 1): LipCast => (o, d, r) => {
    if (d[1] === -1) {
      // The down probe finds the top, from anywhere above it.
      return o[1] >= topY ? { point: [o[0], topY, o[2]], normal: [0, 1, 0] } : null
    }
    // The forward probe only finds the face across its own thickness.
    if (o[1] > topY || o[1] < topY - thick || r < 0.5) return null
    return { point: [o[0], o[1], -0.5], normal: [0, 0, 1] }
  }

  it('finds a POLE — a face one probe height would fall straight through', () => {
    // 0.12 m of face, hanging 1 m below its top. The single height this used
    // to run sat 0.15 m under the lip: past the bottom of a hold like this,
    // every frame, so the arms never gripped it at all.
    const i = inst()
    expect(resolveLip(i, 0, 0, 0, 0, -1, 1, false, ledge(0.12)), 'lost a thin ledge').toBe(true)
    expect(i.hang.lipY).toBeCloseTo(1, 6)
    // …and the height that used to be the only one really does miss it.
    const single: LipCast = (o, d, r) => (d[1] === -1 || Math.abs(o[1] - 0.85) < 1e-9 ? ledge(0.12)(o, d, r) : null)
    const j = inst()
    expect(resolveLip(j, 0, 0, 0, 0, -1, 1, false, single), 'the old probe found it after all').toBe(false)
  })

  it('keeps the ledge when a probe misses mid-hang', () => {
    const i = inst()
    expect(resolveLip(i, 0, 0, 0, 0, -1, 1, false, ledge(0.5))).toBe(true)
    const found = { ...i.hang }
    // The world stops answering. A hang always has a ledge — the sim pinned
    // the body to one — so the grip must survive it.
    expect(resolveLip(i, 0, 0, 0, 0, -1, 1, false, () => null), 'dropped the grip on one miss').toBe(true)
    expect(i.hang.lipX).toBe(found.lipX)
    expect(i.hang.lipY).toBe(found.lipY)
  })

  it('…but lets go of one it has travelled away from', () => {
    // The bound is what stops the memory becoming the same bug pointing the
    // other way: a shimmy walks the body along the wall.
    const i = inst()
    expect(resolveLip(i, 0, 0, 0, 0, -1, 1, false, ledge(0.5))).toBe(true)
    expect(resolveLip(i, 5, 0, 0, 0, -1, 1, false, () => null), 'held an edge 5 m back').toBe(false)
    expect(i.hang.lipHit).toBe(false)
  })

  it('never invents one it has not found', () => {
    const i = inst()
    expect(resolveLip(i, 0, 0, 0, 0, -1, 1, false, () => null), 'gripped thin air').toBe(false)
  })
})


/**
 * THE HANG LEANS IN, THE LEDGE HAS AN END, AND THE MANTLE HAS FEET (ADR 0112).
 *
 * Three reports on one move. "Something seems off with how we are hanging"
 * measured as hands drawn 25 mm under the lip and 50 mm short of it at full
 * stretch — the geometry asked 0.65 m of a 0.57 m arm. "The hand at the edge
 * is just hanging up in the air" measured as the outer grip 0.19 m past the
 * end of the crate. And the climb-up planted a foot under the hip on the
 * frame the ground probe found the top, two thirds of the way up.
 */

/** The crate every hang scenario stages runs x ±1.3 and tops out at y 2.6. */
const CRATE_END_X = 1.3
const CRATE_TOP_Y = 2.6

interface Frame {
  t: number
  state: number
  flags: number
  cap: THREE.Vector3
  handL: THREE.Vector3
  handR: THREE.Vector3
  footL: THREE.Vector3
  footR: THREE.Vector3
  pelvis: THREE.Vector3
  head: THREE.Vector3
  /** Drawn chest yaw in the body frame, rad; + turns left. */
  chestYaw: number
  headYaw: number
  cornerW: number
  reach: number
  planted: [boolean, boolean]
}

const runFrames = async (name: string): Promise<{ stage: Stage; frames: Frame[] }> => {
  const stage = await stageOf(name)
  const id = stage.pawnId
  const frames: Frame[] = []
  const q = new THREE.Quaternion()
  const yawOf = (n: string): number => {
    const m = stage.rig.boneWorldOf(id)!.get(n)!
    return new THREE.Euler().setFromQuaternion(q.setFromRotationMatrix(m), 'YXZ').y
  }
  for (let t = 0; t <= stage.scenario.ticks; t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(id)!
    const inst = (stage.rig as unknown as { instances: Map<number, {
      hang: { cornerW: number; reach: number }
      footL: { planted: boolean }
      footR: { planted: boolean }
    }> }).instances.get(id)!
    frames.push({
      t, state: ent.animState, flags: ent.animFlags, cap: capsuleOf(stage.world, id),
      handL: bone(stage.rig, id, 'handL'), handR: bone(stage.rig, id, 'handR'),
      footL: bone(stage.rig, id, 'footL'), footR: bone(stage.rig, id, 'footR'),
      pelvis: bone(stage.rig, id, 'pelvis'), head: bone(stage.rig, id, 'head'),
      chestYaw: yawOf('chest'), headYaw: yawOf('head'),
      cornerW: inst.hang.cornerW, reach: inst.hang.reach,
      planted: [inst.footL.planted, inst.footR.planted],
    })
  }
  return { stage, frames }
}

describe('the hanging hands are on the lip', () => {
  it('puts the wrists at the lip, not under it and short of it', async () => {
    const { stage, frames } = await runFrames('hang + mantle')
    const hang = frames.filter((f) => f.state === AnimState.HANG)
    const r = hang[Math.floor(hang.length * 0.6)]!
    // The wrist sits the palm's own thickness above the top and the palm's
    // own length back from the fingers hooked over the edge — a few
    // centimetres either way. It used to be 25 mm BELOW and 50 mm short.
    for (const h of [r.handL, r.handR]) {
      expect(h.y - CRATE_TOP_Y, 'the wrist is not at the lip').toBeGreaterThan(0)
      expect(h.y - CRATE_TOP_Y, 'the wrist is high over the lip').toBeLessThan(0.08)
      // The face is at z −6.2 (the scenario faces −z): a wrist further than a
      // palm's length out from it is a hand that did not reach.
      expect(h.z - WALL_FACE_Z, 'the hand stopped short of the face').toBeLessThan(0.05)
      expect(h.z - WALL_FACE_Z, 'the hand is inside the wall').toBeGreaterThan(-0.06)
    }
    stage.dispose()
  }, 120_000)
})

describe('the end of the ledge', () => {
  it('bisects to the corner, and reports none where the lip goes on', () => {
    // The model: lip for the first 0.123 m along, nothing past it.
    const end = findLedgeEnd((s) => s <= 0.123, 0.4)
    expect(end).toBeGreaterThan(0.11)
    expect(end).toBeLessThanOrEqual(0.123)
    expect(findLedgeEnd(() => true, 0.4)).toBe(Infinity)
    // …and a lip that is gone already at the body's own point still answers
    // with the corner AT the body, never with something past it.
    expect(findLedgeEnd(() => false, 0.4)).toBe(0)
  })

  it('the outer hand grips the corner instead of the air past it', async () => {
    const { stage, frames } = await runFrames('hang ledge end')
    // The body parks with its centre at the crate's end; from there on the
    // right hand is on the crate, never past it.
    const parked = frames.filter((f) => f.state === AnimState.HANG && Math.abs(f.cap.x - CRATE_END_X) < 0.02)
    expect(parked.length, 'never reached the end of the ledge').toBeGreaterThan(100)
    const settled = parked.filter((f) => f.t >= 440) // after the stick lets go
    expect(settled.length).toBeGreaterThan(20)
    for (const f of settled) {
      // The wrist sits a palm's thickness outside the side face by design
      // (SIDE_OUT + the palm pivot ≈ 45 mm); past that is a hand in the air.
      expect(f.handR.x, `at t${f.t} the right hand hangs ${((f.handR.x - CRATE_END_X) * 1000).toFixed(0)} mm past the corner`)
        .toBeLessThan(CRATE_END_X + 0.08)
      expect(f.handR.x, `at t${f.t} the right hand is well inboard of the corner`).toBeGreaterThan(CRATE_END_X - 0.12)
      expect(f.cornerW).toBeGreaterThan(0.9)
    }
    // …and the body turns toward it: the chest and the head yaw RIGHT (−y)
    // against a hang mid-ledge, which faces the wall square.
    const mid = frames.find((f) => f.state === AnimState.HANG && f.t === 200)!
    const last = settled[settled.length - 1]!
    // The chest's turn is deliberately small — a yaw carries the inner
    // shoulder into the wall — and the head does the looking.
    expect(last.chestYaw - mid.chestYaw, 'the chest does not turn toward the corner').toBeLessThan(-0.07)
    expect(last.headYaw - mid.headYaw, 'the head does not look round the corner').toBeLessThan(-0.3)
    stage.dispose()
  }, 120_000)

  it('feels along the wall past the corner while the stick pushes into the void', async () => {
    const { stage, frames } = await runFrames('hang ledge end')
    const pushing = frames.filter((f) => f.state === AnimState.HANG && f.t >= 290 && f.t < 420)
    expect(pushing.length).toBeGreaterThan(100)
    // The sim says so — the one thing about this a replica could not derive.
    expect(pushing.every((f) => (f.flags & AnimFlags.HANG_REACH_R) !== 0), 'the refused push is not on the flags').toBe(true)
    expect(Math.min(...pushing.map((f) => f.reach)), 'the reach never took').toBeGreaterThan(0.8)
    // The hand goes OUT past the corner and DOWN the far side, and comes back:
    // a pat, repeated.
    const xs = pushing.map((f) => f.handR.x)
    expect(Math.max(...xs) - CRATE_END_X, 'the hand never reached past the corner').toBeGreaterThan(0.2)
    expect(Math.min(...xs) - CRATE_END_X, 'the hand never came back to it').toBeLessThan(0.1)
    const lowest = Math.min(...pushing.map((f) => f.handR.y))
    expect(CRATE_TOP_Y - lowest, 'the hand never felt down the far side').toBeGreaterThan(0.05)
    // Released, it returns to the corner and stays.
    const after = frames.filter((f) => f.state === AnimState.HANG && f.t >= 450)
    expect(Math.max(...after.map((f) => f.reach))).toBeLessThan(0.05)
    expect(Math.max(...after.map((f) => f.handR.x)) - CRATE_END_X).toBeLessThan(0.08)
    stage.dispose()
  }, 120_000)
})

describe('the mantle has feet', () => {
  it('hooks the lead foot on the top, lands the other beside it, and hands both to the walk', async () => {
    const { stage, frames } = await runFrames('hang + mantle')
    const mantle = frames.filter((f) => f.state === AnimState.MANTLE)
    expect(mantle.length, 'never mantled').toBeGreaterThan(40)
    const first = mantle[0]!.t
    const last = mantle[mantle.length - 1]!.t
    // By the time the body's centre passes the lip, the LEAD foot is on the
    // top (the ankle sits `ANKLE_H` over the sole) and in from the edge.
    const over = mantle.find((f) => f.cap.y > CRATE_TOP_Y + 0.1)!
    expect(over, 'the body never came over the lip').toBeDefined()
    expect(over.footL.y - CRATE_TOP_Y, 'the lead foot is not on the top').toBeGreaterThan(0.02)
    expect(over.footL.y - CRATE_TOP_Y).toBeLessThan(0.15)
    expect(WALL_FACE_Z - over.footL.z, 'the lead foot is not in from the edge').toBeGreaterThan(0.08)
    // …and by the end both are, within a centimetre or two of the top.
    const end = mantle[mantle.length - 1]!
    for (const foot of [end.footL, end.footR]) {
      expect(foot.y - CRATE_TOP_Y).toBeGreaterThan(0.02)
      expect(foot.y - CRATE_TOP_Y).toBeLessThan(0.15)
    }
    // The hands come off the ledge before the end and never go overhead: from
    // the release on, no wrist is higher than the head.
    for (const f of mantle.slice(Math.floor(mantle.length * 0.85))) {
      expect(f.handL.y, `at t${f.t} the hand is over the head`).toBeLessThan(f.head.y)
    }
    // THE HANDOFF: the first standing frames are the climb's own feet. The IK
    // used to plant a foot under the hip the frame the probe found the top —
    // 138 mm of foot and 73 mm of pelvis in one frame.
    // (The scenario holds W, so the exit is a run and the trailing foot may
    // already be lifting into its first stride; the lead foot carries it.)
    const standing = frames[last + 1]!
    expect(standing.planted[0], 'the walk did not inherit the climb\'s lead foot').toBe(true)
    for (let t = first; t <= last + 3; t++) {
      const a = frames[t]!
      const b = frames[t - 1]!
      const rel = (f: Frame, v: THREE.Vector3): THREE.Vector3 => v.clone().sub(f.cap)
      const dp = rel(a, a.pelvis).distanceTo(rel(b, b.pelvis)) * 1000
      expect(dp, `the pelvis jumped ${dp.toFixed(0)} mm at t${t}`).toBeLessThan(40)
      const df = rel(a, a.footL).distanceTo(rel(b, b.footL)) * 1000
      expect(df, `the lead foot jumped ${df.toFixed(0)} mm at t${t}`).toBeLessThan(200)
    }
    stage.dispose()
  }, 120_000)
})
