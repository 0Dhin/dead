import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { partPos, registerAll } from './fixtures'
import { DOLL_PART_NAMES } from '../../content/creatures/corpse'

/**
 * A CORPSE MAY NOT LAUNCH ([ADR 0118](../../docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
 *
 * The live report — *"sometimes the zombies will just go flinging up in the
 * air … mostly when a zombie dies or when our player dies"* — is two
 * independent instances of the same pathology ADR 0033 first measured: a
 * thirteen-box chain with nothing holding it, answering one solver step with
 * hundreds of m/s.
 *
 * Both doors are pinned here rather than in `packages/body`, because both
 * need the SHIPPED content to open: the zombie's doll LOD (ADR 0009) is what
 * lets a doll drift metres from its own capsule, and the pawn's
 * `HEADSHOT_LETHAL` is what reaches the death branch in one shot.
 *
 * The bounds are speeds a body actually reaches falling over — a chest death
 * measures 4.5-4.7 m/s and ADR 0033 used 7.4 m/s as its clean number. What
 * they are keeping out is three orders of magnitude away, so they can be
 * generous and still have teeth:
 *
 * | case | before | after |
 * |---|---|---|
 * | pawn headshot death | 8/8 seeds launched, **202.6 m/s**, a part **5.83 m** up | 0/8, 4.6 m/s, 1.69 m |
 * | zombie killed with a hibernating doll (25 m) | 7/8, 99.8 m/s | 0/8 over 12, 9.2 m/s |
 * | …at 40 m | 7/8, **243.2 m/s**, 2.67 m up | 0/8 over 12, 9.0 m/s |
 * | zombie chest death, hibernating doll | 7/8, 30.4 m/s | 0/8, 6.9 m/s |
 *
 * The corpse's POSE is the other half of the contract and lives in
 * `packages/body/test/corpse-pose.test.ts`: the drain's floors are not a
 * monotone dial, and the value that stops the launch most cheaply is not the
 * value that leaves the settled arms lying flat. Change either constant and
 * run BOTH files.
 */

/** A doll part's speed past this is not a fall, it is a launch. A body death
 *  measures 4.5-4.7 m/s; ADR 0033's clean chest number was 7.4. */
const FALL_SPEED = 8
/** …and the same for a body that stayed a stale-doll crash: the re-lay costs
 *  a limb one firmer beat as the held root hands over (measured 9.2 m/s
 *  worst of eight seeds), which is a tumble, not a fling. */
const RELAID_SPEED = 12
/** No part of a corpse that died STANDING on flat ground may get above this.
 *  A standing zombie's own head is 1.7 m, so this is "never left its feet
 *  going up". Before: 5.83 m. */
const CEILING = 2.0

let seqN = 40_000

/** Kill `target` by shooting the named doll part, then watch every part of
 *  the corpse for four seconds. Returns the worst speed and height seen. */
const killAndWatch = async (
  kind: 'pawn' | 'zombie',
  seed: number,
  pawnDist: number,
  part: string,
  amount: number,
): Promise<{ speed: number; part: string; tick: number; height: number }> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [kind === 'pawn' ? 0 : pawnDist, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  const target = kind === 'pawn' ? pawn : seq.spawn('zombie', [0, 0.95, 0], qIdent(), 0)
  world.step(seq.drain())
  // Long enough for a distant zombie's doll to have been granted the LOD's
  // hibernation and drifted metres behind its own walking capsule — which is
  // the state the crash re-lay exists for, and the one that used to explode.
  for (let t = 0; t < 120; t++) world.step(seq.drain())
  const aim = partPos(world, target, part)
  world.step([
    {
      seq: seqN++,
      op: { t: 'hit', target, part: 'body', point: aim, dir: [0, 0, -1], amount, impulse: 10, kind: 'bullet', source: 0 },
    },
  ] as never)

  let speed = 0
  let worst = ''
  let tick = -1
  let height = 0
  for (let t = 0; t < 240; t++) {
    world.step()
    const e = world.entities.get(target)
    if (!e) break // the corpse retired; nothing left to launch
    for (const p of DOLL_PART_NAMES) {
      const cap = e.ctx.part(p)
      const v = cap.velocity()
      const s = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
      if (s > speed) {
        speed = s
        worst = p
        tick = t
      }
      const y = cap.position()[1]
      if (y > height) height = y
    }
  }
  return { speed, part: worst, tick, height }
}

describe('a corpse falls over, it does not launch (ADR 0118)', () => {
  it('THE PAWN: a headshot death drains to a floor, not to a free chain', async () => {
    // The drain used to reach a LITERAL zero at DEATH_DRAIN, which hands all
    // twelve joints to world.ts's relax path on the same tick. Measured on
    // this exact harness: a corpse idling at 1.3 m/s threw an arm at
    // 54.2 m/s on tick 67 and, left running, reached 202.6 m/s and 5.83 m.
    for (let seed = 1; seed <= 4; seed++) {
      const r = await killAndWatch('pawn', seed, 0, 'head', 50)
      expect.soft(r.speed, `seed ${seed}: ${r.part} @t${r.tick}`).toBeLessThan(FALL_SPEED)
      expect.soft(r.height, `seed ${seed}`).toBeLessThan(CEILING)
    }
  })

  it('THE PAWN: a chest death is unchanged — the wound press still runs', async () => {
    const r = await killAndWatch('pawn', 1, 0, 'torso', 500)
    expect(r.speed).toBeLessThan(FALL_SPEED)
    expect(r.height).toBeLessThan(CEILING)
  })

  it('A ZOMBIE whose doll was HIBERNATING when it died is re-laid, not launched', async () => {
    // Past the doll LOD's sleepDist the parts sleep in place while the
    // capsule walks on, so the crash has to teleport thirteen jointed bodies
    // onto their carrier — on the same tick the root goes dynamic. That pair
    // is the launch; ROOT_HOLD_TICKS is the fix.
    for (const dist of [25, 40]) {
      for (let seed = 1; seed <= 4; seed++) {
        const head = await killAndWatch('zombie', seed, dist, 'head', 50)
        expect.soft(head.speed, `head d=${dist} seed ${seed}: ${head.part} @t${head.tick}`).toBeLessThan(RELAID_SPEED)
        expect.soft(head.height, `head d=${dist} seed ${seed}`).toBeLessThan(CEILING)
        const chest = await killAndWatch('zombie', seed, dist, 'torso', 200)
        expect.soft(chest.speed, `chest d=${dist} seed ${seed}: ${chest.part} @t${chest.tick}`).toBeLessThan(FALL_SPEED)
        expect.soft(chest.height, `chest d=${dist} seed ${seed}`).toBeLessThan(CEILING)
      }
    }
  })

  it('a zombie killed in plain sight — the doll awake and tracking — is unchanged', async () => {
    // The other half of the contract: bodies that never needed a re-lay must
    // behave exactly as they did, which is what keeps the fix targeted.
    for (const dist of [3, 8]) {
      const r = await killAndWatch('zombie', 1, dist, 'head', 50)
      expect.soft(r.speed, `d=${dist}: ${r.part} @t${r.tick}`).toBeLessThan(FALL_SPEED + 1)
      expect.soft(r.height, `d=${dist}`).toBeLessThan(CEILING)
    }
  })
})
