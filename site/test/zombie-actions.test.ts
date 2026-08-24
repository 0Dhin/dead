import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, AnimAction } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { ZOMBIE_ACTION } from '../../content/creatures/zombie-brain'

/**
 * THE ZOMBIE'S ONE-SHOT LANE.
 *
 * The action id space is PER DEF — "the deagle's own action namespace (per-def,
 * like anim flags)" — which is why two guns can both call their shot `1`. A
 * RIGGED creature is the exception nobody had noticed: the drawn rig also
 * consults a shared table of stock actions, so a low id there collides.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

describe('the zombie owns its action ids', () => {
  it('keeps them clear of the stock actions — the WAVE collision, pinned', () => {
    // THE BUG THIS PINS. The zombie fired `1` for its landed swipe, and
    // `AnimAction.WAVE` is `1`. `inst.action.id = ent.animAction`, and the rig
    // looked the id up in the shared table, so a swipe reached
    // `clipAction(WAVE_CLIP)` and drew the friendly wave emote over the strike.
    //
    // `AnimAction`'s own comment reserves "32 up" for content, and the pawn
    // already sits there with `ACTION_EQUIP = 32`.
    for (const [name, id] of Object.entries(ZOMBIE_ACTION)) {
      expect(id, `${name} must not sit on a stock action id`).toBeGreaterThanOrEqual(32)
    }
    expect(Object.values(ZOMBIE_ACTION)).not.toContain(AnimAction.WAVE)
    // …and clear of the flinch block, which is 8..31 and carries zone+octant.
    for (const id of Object.values(ZOMBIE_ACTION)) {
      expect(id).toBeGreaterThan(AnimAction.FLINCH_BASE + 23)
    }
  })

  it('gives every id a distinct meaning', () => {
    const ids = Object.values(ZOMBIE_ACTION)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('the yell', () => {
  it('is registered as an OVERLAY on the zombie\'s own rig', () => {
    // Registered per-def rather than globally: the id space is per-def, so two
    // creatures may legitimately both use 34 for different things.
    const rig = (views.zombie as { rig?: { actions?: Record<number, { duration: number }> } }).rig
    const yell = rig?.actions?.[ZOMBIE_ACTION.YELL]
    expect(yell, 'the zombie registers a yell').toBeDefined()
    // Cut well short of the clip's authored 3.71 s: a zombie that froze for
    // the length of a yell while it should be charging would be worse than no
    // yell at all.
    expect(yell!.duration).toBeLessThan(2)
    expect(yell!.duration).toBeGreaterThan(0.5)
  })

  it('fires on FIRST sight and not again while the target stays seen', async () => {
    // The trigger is the 0→1 edge of `seen`. Firing every tick a target is
    // visible would restart the pose continuously and read as a stutter.
    const { world, seq } = await setup()
    seq.spawn('pawn', [3, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    let yells = 0
    let prevSeq = -1
    for (let t = 0; t < 600; t++) {
      world.step()
      const ent = world.entities.get(z)!
      if (ent.animActionSeq !== prevSeq) {
        prevSeq = ent.animActionSeq
        if (ent.animAction === ZOMBIE_ACTION.YELL) yells++
      }
    }
    expect(yells, 'it should yell on sighting').toBeGreaterThan(0)
    expect(yells, '…once, not every tick it can see you').toBeLessThan(4)
  }, 30_000)

  it('rides the replicated anim lane, not script state', async () => {
    // The reason it is an action at all. A DRAWN pose driven from script state
    // plays where the brain runs and nowhere else — script state never reaches
    // a replica. The swipe gets away with a script clock only because it drives
    // MUSCLES and the physical result replicates; a yell has no physical trace.
    const { world, seq } = await setup()
    seq.spawn('pawn', [3, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    let sawOnTheLane = false
    for (let t = 0; t < 600 && !sawOnTheLane; t++) {
      world.step()
      if (world.entities.get(z)!.animAction === ZOMBIE_ACTION.YELL) sawOnTheLane = true
    }
    expect(sawOnTheLane, 'the yell must be visible on the replicated lane').toBe(true)
  }, 30_000)
})
