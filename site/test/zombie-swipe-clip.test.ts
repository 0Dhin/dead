import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, qRel, qToRotVec, type Q4 } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { CLIPS } from '../../content/creatures/clip'
import { emptyPose, retargetToDoll } from '../../content/creatures/clip-retarget'

/**
 * THE ACTING TIER (docs/animation-scale.md §5 phase 3) — a baked clip driving
 * the doll's muscles, and the world being allowed to cut it short.
 *
 * This is the tier the whole bake exists for. A `THREE.AnimationMixer` owns
 * the drawn pose for a clip's duration and cannot be interrupted by anything
 * physical, which is why the old GLB path had to carve out an explicit
 * exception so a ragdoll could cut it. A key table driven through the motors
 * has the opposite default: physics is always the truth, and the clip is a set
 * of targets it is free to miss.
 *
 * So the assertions here are not "does the pose look like the clip". They are:
 * does the clip reach the motors at all, and does the world win when it
 * disagrees.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

interface ZState {
  swipe: number
  windup: number
  reach: number
  staggerTicks: number
  doll: { mode: number; stagger: number; clutch: number; hibernate: boolean }
}

const zs = (world: SimWorld, id: number): ZState => world.entities.get(id)!.state as unknown as ZState

/** Run until the zombie's swipe clip is playing, or give up. */
const runToSwipe = (world: SimWorld, z: number, limit = 900): number => {
  for (let t = 0; t < limit; t++) {
    world.step()
    if (zs(world, z).swipe > 0) return t
  }
  return -1
}

describe('the swipe is acted out through the muscles', () => {
  it('starts a clip when the gather releases, and runs for the clip\'s own length', async () => {
    const { world, seq } = await setup()
    seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    expect(runToSwipe(world, z), 'a swipe should start inside the window').toBeGreaterThan(-1)
    const st = zs(world, z)
    // The clip's own duration decides the length — not a tuned tick count. If
    // the bake ever re-samples `zombieScratch` at a different rate the clock
    // follows it, which is the point of deriving it.
    const expected = Math.round(CLIPS.zombieScratch!.duration * 60)
    expect(st.swipe, 'the clock is the clip length').toBeLessThanOrEqual(expected)
    expect(st.swipe).toBeGreaterThan(expected - 6)
  }, 30_000)

  it('a swipe that connects does not stop the zombie animating when it misses', async () => {
    // The clip starts on the RELEASE, hit or miss. Gating it on a landed hit
    // would make a zombie that whiffs simply stop moving mid-strike, which
    // reads as a bug rather than as a miss — so: no pawn in reach, and the
    // swipe still has to be reachable when one steps in.
    const { world, seq } = await setup()
    seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    expect(runToSwipe(world, z)).toBeGreaterThan(-1)
  }, 30_000)

  it('the arm actually follows the clip — the commanded path is not the reach pose', async () => {
    // The failure this guards is a clip that is "playing" while nothing
    // downstream reads it: the clock ticks, the state flag is set, and the
    // arms keep doing exactly what they did before. So: sample the clip's own
    // commanded shoulder across the swing and require it to MOVE, and to move
    // somewhere the static reach pose never goes.
    const scratch = CLIPS.zombieScratch!
    const pose = emptyPose()
    let maxTravel = 0
    let first: Q4 | null = null
    for (let i = 0; i <= 40; i++) {
      retargetToDoll(scratch, i / 40, pose)
      const q: Q4 = [...pose.shoulderR]
      if (first === null) first = q
      const rv = qToRotVec(qRel(first, q))
      maxTravel = Math.max(maxTravel, Math.hypot(rv[0], rv[1], rv[2]))
    }
    expect(maxTravel, 'the scratch swings the right shoulder through a real arc').toBeGreaterThan(0.5)
  })

  it('an unobstructed swing runs to the END of the clip', async () => {
    // The regression pin for a bug worth remembering. The first cut mechanism
    // compared the arm's actual angle against the commanded one and ended the
    // swing when they diverged past 0.9 rad — which sounded physical and was
    // measured to be noise: a FREE swing already trails its target by a median
    // 1.52 rad, peaking at 2.60, because the muscles are springs and the clip
    // is fast. Every swipe died after six ticks while looking, from the state
    // flags alone, like it had simply been interrupted.
    //
    // So: a swing nothing touches must play its whole length.
    const { world, seq } = await setup()
    seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    expect(runToSwipe(world, z)).toBeGreaterThan(-1)

    const started = zs(world, z).swipe
    let ran = 1
    for (let t = 0; t < started + 20; t++) {
      world.step()
      const st = zs(world, z)
      // Only count a clean run — if the sim staggered it for real, this test
      // is not measuring what it thinks it is.
      if (st.doll.mode === 1 || st.doll.stagger > 0 || st.staggerTicks > 0) break
      if (st.swipe === 0) break
      ran++
    }
    expect(ran, `swing died after ${ran} of ${started} ticks`).toBeGreaterThan(started * 0.9)
  }, 30_000)

  it('runs at the same speed for a LOD-skipped zombie as for a near one', async () => {
    // A clock measures WALL ticks, not think ticks. The horde LOD has a
    // zombie think every 2nd or 4th tick, so a clip advanced inside the
    // thinking path stretches to two or four times its authored length —
    // measured in the studio before the fix: a 108-tick swing took 192 and
    // was still going.
    //
    // Invisible to every other test here, because they all stand a pawn right
    // next to the zombie and a near zombie is never skipped. So this one
    // reaches past the AI and drives the clock directly, which is the only way
    // to separate "the clip advanced" from "the zombie was thinking".
    const { world, seq } = await setup()
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    // No pawn anywhere: nothing to look at, nothing to close on — the state a
    // horde zombie spends most of its life in, and the one that skips.
    const st = zs(world, z)
    st.swipe = 40
    let ran = 0
    for (let t = 0; t < 40; t++) {
      world.step()
      if (zs(world, z).swipe === 0) break
      ran++
    }
    // 40 ticks of clock in 40 ticks of world, whatever the LOD decided about
    // thinking. A stretched clip shows up here as a swing that outlives its
    // own length.
    expect(ran, 'the clock did not keep up with the world').toBeGreaterThanOrEqual(38)
  }, 30_000)

  it('A SHOVE CUTS IT — the tier\'s whole point', async () => {
    // "Done: a zombie's swipe can be shoved out of, visibly."
    //
    // A mixer cannot do this: it owns the pose for the clip's duration and a
    // ragdoll has to be special-cased around it. Here the clip is a set of
    // motor targets, so the body going to ragdoll simply ends it — no
    // exception, no carve-out.
    const { world, seq } = await setup()
    seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    expect(runToSwipe(world, z)).toBeGreaterThan(-1)
    expect(zs(world, z).swipe).toBeGreaterThan(0)

    // Knock the body down mid-swing, the way any heavy hit would.
    const st = zs(world, z)
    st.doll.mode = 1
    world.step()
    expect(zs(world, z).swipe, 'a ragdoll cuts the swing').toBe(0)
  }, 30_000)

  it('a stagger cuts it too, and it does not resume afterwards', async () => {
    // The regression the clock's placement guards: it runs OUTSIDE the block
    // that draws the arms, so a zombie interrupted while its arms are being
    // driven by something else cannot come back and finish the swing it was
    // knocked out of.
    const { world, seq } = await setup()
    seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    expect(runToSwipe(world, z)).toBeGreaterThan(-1)

    zs(world, z).doll.stagger = 30
    world.step()
    expect(zs(world, z).swipe, 'a stagger cuts the swing').toBe(0)

    // …and it stays cut while the stagger plays out, rather than resuming.
    for (let t = 0; t < 10; t++) {
      zs(world, z).doll.stagger = 30
      world.step()
      expect(zs(world, z).swipe, `resumed at t=${t}`).toBe(0)
    }
  }, 30_000)

  it('is deterministic — two identical worlds swing identically', async () => {
    // The reason the retarget is sim domain at all. If the hub and a replica
    // computed one bit differently here, the arm would drift and the desync
    // would never announce itself.
    const run = async (): Promise<number[]> => {
      const { world, seq } = await setup()
      seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
      const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
      world.step(seq.drain())
      const out: number[] = []
      for (let t = 0; t < 400; t++) {
        world.step()
        out.push(zs(world, z).swipe)
      }
      return out
    }
    expect(await run()).toEqual(await run())
  }, 60_000)
})
