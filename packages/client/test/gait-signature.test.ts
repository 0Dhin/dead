import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { PrimPools } from '../src/render/pools'
import { RigRenderer } from '../src/render/rig'
import { GAIT_PLAIN, gaitSigOf } from '../src/render/rig/types'
import type { Views } from '../src/def'

/**
 * THE GAIT SIGNATURE (`RigDef.signature`, docs/horde-procgen.md A5).
 *
 * A crowd of procedurally identical bodies marches in PERFECT UNISON: every
 * rig starts its gait phase at 0 and integrates the same dt, so a hundred
 * zombies at one speed put the same foot down on the same frame. It is the
 * strongest "these are copies" tell a horde has and it costs nothing to fix,
 * because the bodies are already generated — so their gaits can be too.
 *
 * Two properties, and the second is the one that protects everything else:
 * bodies that ask for a signature must differ, and bodies that do NOT ask must
 * be byte-identical to before. The golden digests are the second one's real
 * net; this suite states it directly so a failure names itself.
 */

beforeAll(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

/** The fixture views, with the player rig opted in — rather than editing the
 *  frozen fixtures, which every other suite reads. */
const signed: Views = {
  ...views,
  player: { ...views.player, rig: { ...views.player.rig!, signature: true } },
}

const boot = async (v: Views) => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const pools = new PrimPools(new THREE.Scene())
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, v)
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  // ONE walking body, compared across two RUNS rather than two bodies in one
  // world: a second pawn would belong to a second client, and a remote pawn is
  // not simulated locally — it never falls, never walks, and the comparison
  // measures nothing. (It measured 3.05 m of thigh height, which is a body
  // still hanging where it spawned.)
  const walk = (n: number): void => {
    for (let i = 0; i < n; i++) {
      const f = neutralInput()
      f.move = [0, 0, -1]
      world.setInput(1, f)
      world.step()
      rig.frame(world, 1, 1 / 60)
    }
  }
  return { world, rig, pawn, walk }
}

/** The drawn left FOOT's world position — where in its stride this body is.
 *  The foot, not the thigh: a thigh is a hip joint and barely moves through
 *  the cycle (measured, 8 mm between a plain walk and a signed one), while a
 *  foot swings through most of a stride length and says the same thing loudly. */
const foot = (rig: RigRenderer, id: number): THREE.Vector3 => {
  const m = rig.boneWorldOf(id)!.get('footL')!
  return new THREE.Vector3().setFromMatrixPosition(m)
}

describe('every body can walk differently', () => {
  it('derives a stable signature from the entity id alone', () => {
    // No state, no wire: the id is already replicated, so every replica reaches
    // the same walk for the same body. If this stops being a pure function of
    // the id, two clients draw the same character mid-different-stride.
    for (const id of [1, 2, 17, 4096]) {
      expect(gaitSigOf(id)).toEqual(gaitSigOf(id))
    }
    const phases = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => gaitSigOf(i).phase)
    // Spread across the cycle rather than clustered — an incrementing spawn
    // counter must not fall into a pattern (the golden-ratio trick, as used
    // for morphs in world.ts).
    expect(Math.max(...phases) - Math.min(...phases)).toBeGreaterThan(4)
    for (const id of [1, 9, 55, 400]) {
      const s = gaitSigOf(id)
      expect(s.stride).toBeGreaterThan(0.85)
      expect(s.stride).toBeLessThan(1.15)
      expect(Math.abs(s.limp)).toBeLessThanOrEqual(0.5)
    }
  })

  it('is exactly the identity when a def does not ask for it', () => {
    // The clause the goldens depend on. `GAIT_PLAIN` is multiplied into the
    // stride and the limp scales, so anything other than 1/1/0 here moves
    // every digest in the repo.
    expect(GAIT_PLAIN).toEqual({ phase: 0, stride: 1, limp: 0 })
  })

  it('does not touch a def that has not asked', async () => {
    // The baseline, stated so the next assertion is measured against something
    // rather than asserted into the void: the unmodified rig is deterministic,
    // so two runs land on the same leg in the same place to the last bit. This
    // is the same property the golden digests protect, in miniature and by
    // name.
    const one = await boot(views)
    one.walk(50)
    const two = await boot(views)
    two.walk(50)
    const a = foot(one.rig, one.pawn)
    const b = foot(two.rig, two.pawn)
    expect(a.y).toBeCloseTo(b.y, 9)
    expect(a.z).toBeCloseTo(b.z, 9)
  })

  it('puts a body somewhere else in its stride once it does', async () => {
    // Same world, same seed, same body, same input, same frame count — the
    // ONLY difference is the def asking for a signature. Anything the legs do
    // differently came from there.
    const plain = await boot(views)
    plain.walk(50)
    const signedRun = await boot(signed)
    signedRun.walk(50)
    const a = foot(plain.rig, plain.pawn)
    const b = foot(signedRun.rig, signedRun.pawn)
    const apart = Math.abs(a.y - b.y) + Math.abs(a.z - b.z)
    // Deliberately loose: WHICH way the walk differs is the signature's
    // business, not this test's. That it differs at all is the whole feature.
    expect(apart, 'the signature never reached the pose').toBeGreaterThan(0.05)
  })
})
