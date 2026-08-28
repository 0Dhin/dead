import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimState, LocalSequencer, Registry, SimWorld, flinchAction, qIdent, qRotate, unitLane, type V3 } from '@schizo/engine'
import { PrimPools, RigRenderer } from '@schizo/client'
import { pawnView } from '@schizo/body'
import { defs } from '../manifest.sim'

/**
 * THE DRAWN BODY IS ONE BODY (ADR 0061).
 *
 * The standing-doll blend (ADR 0006) mixes the rig's pose with the physics
 * doll's, per bone, weighted by `1 − tone`. It used to mix POSITIONS as well
 * as rotations, and a chain cannot survive that: each bone was pulled toward
 * its own part independently, so the drawn arm came apart by roughly
 * f·(1 − f) times however much the rig and the doll disagreed — worst around
 * f = 0.5, which is exactly where a zombie's slack arms live. Measured on an
 * ordinary shambling zombie: the drawn elbow sat 61.5 mm from the end of its
 * own 330 mm upper arm, mean, and 92 mm at the peak. That is what "the arms
 * look disconnected" was, and nothing in the suite could see it — the goldens
 * sample poses at full tone, where no blend runs at all.
 *
 * So this file asserts the thing itself, at every weight the blend can take.
 */

const DT = 1 / 60
const base = pawnView()
const BONES = base.rig!.bones
const VIEWS = { pawn: base, zombie: { ...base, rig: { ...base.rig!, moves: [] } } }

/** Bones whose drawn position must be their parent's — everything with a
 *  parent, which is every bone but the pelvis. The doll tracks only nine of
 *  them; the rest ride their blended ancestors and are continuous for free,
 *  and asserting over all of them is what keeps that true. */
const CHILDREN = Object.keys(BONES).filter((n) => BONES[n]!.parent !== undefined)

const setup = async (opts: { detach?: boolean } = {}) => {
  const registry = new Registry()
  for (const [n, d] of Object.entries(defs)) registry.register(n, d)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const scene = new THREE.Scene()
  const pools = new PrimPools(scene)
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, VIEWS as never)
  const seq = new LocalSequencer()
  world.reconfigure({
    localClient: 1,
    onLocalDetach: (id, joint) => {
      const e = world.entities.get(id)
      if (!e) return
      const holder = world.effectiveHolder(e)
      if (holder === 1 || holder === null) seq.submit({ t: 'detach', id, joint })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [4, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  const zombie = seq.spawn('zombie', [0, 0.95, 0], qIdent(), 0, opts.detach === true ? { detach: true } : undefined)
  world.step(seq.drain())
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      world.step(seq.drain())
      rig.frame(world, 1, DT, [0, 1, 0])
    }
  }
  return { world, seq, rig, pawn, zombie, tick }
}

const shoot = (
  world: SimWorld, seq: LocalSequencer, target: number, source: number,
  point: V3, amount: number, impulse = 0,
): void => {
  seq.submit({ t: 'hit', target, part: '', point, dir: [-1, 0, 0], amount, impulse, kind: 'bullet', source })
}

/** The worst joint gap this frame: how far any bone's drawn origin sits from
 *  where its own parent puts it. Zero is the invariant. */
const worstGap = (rig: RigRenderer, id: number): { name: string; gap: number } => {
  const bones = rig.boneWorldOf(id)
  if (!bones) return { name: '', gap: 0 }
  const p = new THREE.Vector3()
  const want = new THREE.Vector3()
  let worst = { name: '', gap: 0 }
  for (const name of CHILDREN) {
    const child = bones.get(name)
    const parent = bones.get(BONES[name]!.parent!)
    if (!child || !parent) continue
    const piv = BONES[name]!.pivot
    want.set(piv[0], piv[1], piv[2]).applyMatrix4(parent)
    p.setFromMatrixPosition(child)
    const gap = p.distanceTo(want)
    if (gap > worst.gap) worst = { name, gap }
  }
  return worst
}

/** Was the sim saying "physics owns this outright" this frame? A limp lane
 *  (a severed limb, `SEVER_LANE`) or a RAGDOLL both mean the drawn bone
 *  belongs at its part, and the blend positions it there on purpose. */
const physicsOwns = (world: SimWorld, id: number): boolean => {
  const ent = world.entities.get(id) as { animTone?: number; animState?: number } | undefined
  if (!ent) return true
  if (ent.animState === AnimState.RAGDOLL) return true
  const tone = ent.animTone ?? 0xffffff
  for (let i = 0; i < 6; i++) if (unitLane(tone, i) === 0) return true
  return false
}

describe('the drawn body is one body', () => {
  it('every joint stays closed, at every blend weight a hunt can reach', async () => {
    // A hunt walks the whole tone range on its own: the arms sit slack at 0.6
    // while shambling, lift to 1.0 for each windup, and dip hard on a hit.
    // Sampled EVERY frame rather than at chosen moments — the break was
    // weight-dependent, so a spot check is exactly what would miss it.
    const { world, seq, rig, pawn, zombie, tick } = await setup()
    const seen = new Set<string>()
    let worst = { name: '', gap: 0, t: -1 }
    for (let t = 0; t < 500; t++) {
      if (t === 300) {
        const rec = world.bodies.get(world.entities.get(zombie)!.partIds.get('body')!)!.rb.translation()
        shoot(world, seq, zombie, pawn, [rec.x, rec.y + 0.3, rec.z], 10, 60)
      }
      tick()
      const ent = world.entities.get(zombie)
      if (!ent) break
      seen.add(unitLane((ent as { animTone?: number }).animTone ?? 0xffffff, 2).toFixed(3))
      if (physicsOwns(world, zombie)) continue
      const w = worstGap(rig, zombie)
      if (w.gap > worst.gap) worst = { ...w, t }
    }

    // The run really did cover the interesting weights — otherwise this
    // asserts continuity over a body that never blended at all.
    expect(seen.size, `only ${seen.size} tone values seen: ${[...seen].join(' ')}`).toBeGreaterThan(3)
    expect(seen.has('1.000'), 'never fully toned — no windup happened').toBe(true)
    expect([...seen].some((v) => Number(v) < 0.7), 'never went slack — no shamble').toBe(true)

    // …and every joint was closed the whole way. Float epsilon, not a
    // tolerance: the position IS the parent's, so the only difference is the
    // matrix multiply that produced it.
    expect(worst.gap, `${worst.name} was ${(worst.gap * 1000).toFixed(1)} mm off its parent at t=${worst.t}`)
      .toBeLessThan(1e-6)
  }, 60_000)

  it('a swipe releases without teleporting the hand', async () => {
    // The other half of the same report. A windup lifts the arm slack caps
    // outright, and the tick the strike released they used to reapply as a
    // hard `min` — tone 1.0 → 0.55 on one frame, which the rig took instantly.
    // Measured: 580 mm of drawn hand against 27 mm of actual forearm, on every
    // swipe of every zombie. `RELAX_EASE` ramps the caps back instead.
    const { world, rig, zombie, tick } = await setup()
    // Past the spawn settle. A body dropped into the world takes a few frames
    // to stop being placed and start being animated, and the metre-scale steps
    // in that window are the placement, not a pose.
    const WARM = 60
    tick(WARM)
    const hand = new THREE.Vector3()
    const prev = new THREE.Vector3()
    let worst = 0
    let worstAt = -1
    let swipes = 0
    let wasSwipe = 0
    for (let t = WARM; t < 500; t++) {
      tick()
      const ent = world.entities.get(zombie)
      if (!ent) break
      const sw = (ent.state as { swipe: number }).swipe
      if (sw > 0 && wasSwipe === 0) swipes++
      wasSwipe = sw
      hand.setFromMatrixPosition(rig.boneWorldOf(zombie)!.get('handL')!)
      if (t > WARM) {
        const step = hand.distanceTo(prev)
        if (step > worst) { worst = step; worstAt = t }
      }
      prev.copy(hand)
    }
    expect(swipes, 'no swipe happened — the test measured a walk').toBeGreaterThanOrEqual(1)
    // 150 mm/frame is 9 m/s of drawn hand: faster than any arm this body has,
    // and a quarter of what the snap used to produce.
    expect(worst, `drawn hand moved ${(worst * 1000).toFixed(0)} mm in one frame at t=${worstAt}`)
      .toBeLessThan(0.15)
  }, 60_000)

  it('…but a limb that is CUT OFF does leave the skeleton', async () => {
    // The escape hatch, and the reason it is keyed on the tone lane rather
    // than on a distance: `SEVER_LANE` pins a cut limb's lane at 0 forever,
    // which is the sim saying "the physics is the truth here, entirely". Take
    // that away and a severed arm would draw welded to the shoulder — the
    // doll parts are all `hideParts`, so the rig bones are the only drawing of
    // it there is (ADR 0015).
    const { world, seq, rig, pawn, zombie, tick } = await setup({ detach: true })
    tick(30)
    const shotAt = (lx: number): V3 => {
      const e = world.entities.get(zombie)!
      const rec = world.bodies.get(e.partIds.get('body')!)!
      const t = rec.rb.translation()
      const q = rec.rb.rotation()
      const dims = (e.state as { dims: { capsuleHalf: number; capsuleRadius: number } }).dims
      const w = qRotate([q.x, q.y, q.z, q.w], [lx * dims.capsuleRadius, 0, 0])
      return [t.x + w[0], t.y, t.z + w[2]]
    }
    for (let i = 0; i < 2; i++) {
      shoot(world, seq, zombie, pawn, shotAt(-0.9), 45, 20)
      tick()
    }
    expect((world.entities.get(zombie)!.state as { doll: { severed: string[] } }).doll.severed, 'the arm came off')
      .toContain('shoulderL')

    tick(120)
    const bones = rig.boneWorldOf(zombie)!
    const arm = new THREE.Vector3().setFromMatrixPosition(bones.get('armL')!)
    const shoulder = new THREE.Vector3().setFromMatrixPosition(bones.get('shoulderL')!)
    expect(arm.distanceTo(shoulder), 'the severed arm is still drawn welded to the shoulder')
      .toBeGreaterThan(0.5)
    // …and the hand went with it, through FK off the bone that left — which is
    // why the escape hatch names no bone but the one whose lane is limp.
    const hand = new THREE.Vector3().setFromMatrixPosition(bones.get('handL')!)
    expect(hand.distanceTo(arm), 'the hand stayed behind on the body').toBeLessThan(0.8)
  }, 60_000)
})

/**
 * THE DIRECTIONAL SNAP a doll rig keeps (ADR 0073).
 *
 * A doll-rigged body takes the PHYSICAL flinch, and the FK envelope that used
 * to approximate the whole reaction was removed because it drifted from the
 * sim's own recovery dial. What it keeps is `FLINCH_DOLL_SNAP` of the pose,
 * because tone is six SCALARS — it says how hard and never from where, while
 * the action id carries the octant on the same replicated event.
 *
 * The gate is isolated here by triggering the action WITHOUT a hit: tone stays
 * at 1, so the blend weight is 0 and the drawn pose is pure FK. Anything that
 * moves is the snap and only the snap — which is why this fails on the version
 * that skipped the overlay for doll rigs, where the answer was exactly zero.
 */
describe('the doll rig keeps a directional snap', () => {
  /** Where the chest's own +X axis points, in world Z. A yaw twist is the
   *  component that moves; the body's facing is identical across runs, so any
   *  difference between them is the flinch's doing. */
  const chestTwist = (rig: RigRenderer, id: number): number => {
    const chest = rig.boneWorldOf(id)?.get('chest')
    if (!chest) throw new Error('no chest bone')
    const q = new THREE.Quaternion()
    chest.decompose(new THREE.Vector3(), q, new THREE.Vector3())
    return new THREE.Vector3(1, 0, 0).applyQuaternion(q).z
  }

  /** Settle, then fire ONE flinch on the replicated action lane and pose. */
  const twistAfter = async (oct: number | null): Promise<number> => {
    const { world, rig, zombie, tick } = await setup()
    tick(30)
    if (oct !== null) {
      const ent = world.entities.get(zombie)!
      ent.ctx.triggerAnim(flinchAction(1, oct)) // zone 1 = chest
    }
    tick(1)
    return chestTwist(rig, zombie)
  }

  it('twists the chest, and the opposite way for the opposite side', async () => {
    const rest = await twistAfter(null)
    const fromRight = await twistAfter(2)
    const fromLeft = await twistAfter(6)
    // The snap is the ONLY thing that differs from rest here — no hit landed,
    // so no tone moved and the blend never ran.
    expect(Math.abs(fromRight - rest), 'a hit from the right twisted nothing').toBeGreaterThan(1e-4)
    expect(Math.abs(fromLeft - rest), 'a hit from the left twisted nothing').toBeGreaterThan(1e-4)
    // …and mirrored, which is the half tone cannot carry.
    expect(Math.sign(fromRight - rest)).toBe(-Math.sign(fromLeft - rest))
    // Magnitude is not asserted here on purpose: one tick of the pose ease
    // (~21 %) times flinchK times the share puts this near 0.012 rad, and a
    // bound loose enough to be stable would pass at any share in (0, 1] —
    // i.e. it would pin nothing. The share's linearity is pinned as a pure
    // function in `packages/client/test/flinch-snap.test.ts`.
  })

})
