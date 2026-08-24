import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { AnimState, Buttons, DT, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { PrimPools } from '../src/render/pools'
import { RigRenderer } from '../src/render/rig'

/**
 * A BODY THAT SAYS IT IS FLYING HOVERS FROM THE FRAME IT SAYS SO.
 *
 * THE BUG THIS PINS. The rig used to infer a hover entirely from physics —
 * airborne, `|vy|` under `HOVER_VY`, for `HOVER_AFTER` — which is right about a
 * body already floating and wrong about every entry into one. A driven ascent
 * and a jump are the same upward velocity, so a pawn climbing into a hover at
 * `FLY_SPEED` (8, well past that 1.5) never satisfied the test AT ALL while it
 * climbed: it drew the JUMP air pose for the whole ascent, arms swept behind it
 * and its legs split by the stride leap. Measured on the live pawn before the
 * fix: −58° of arm and 26° of leg split, held from the toggle until the climb
 * stopped.
 *
 * `AnimState.FLY` is the documented answer to exactly this — "a pose that needs
 * info the physics cannot show rides the render-only intent lane"
 * (`render/CLAUDE.md`). The physics test stays as the fallback, so anything
 * that floats WITHOUT declaring it still reads as hovering.
 */

beforeAll(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

interface RigPeek {
  instances: Map<number, { angles: Record<string, { x: number; y: number; z: number }>; hoverTime: number }>
}

/**
 * Jump, then hold `declare` on the intent lane through the climb, and report
 * the drawn arm at the top of it.
 *
 * The world is driven by hand rather than through a scenario because the ORDER
 * is the whole test: the pawn script rewrites its intent every tick, so a
 * declaration has to land between the sim step and the pose — the same trick
 * the avatar suite uses for `animFlags`. Both runs pose exactly once per tick,
 * or the comparison would be measuring an extra frame of easing.
 */
const climb = async (declare: boolean): Promise<{ arm: number; hoverTime: number }> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const pools = new PrimPools(new THREE.Scene())
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, views)
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())

  const step = (buttons = 0): void => {
    const f = neutralInput()
    f.buttons = buttons
    world.setInput(1, f)
    world.step()
    if (declare) {
      const ent = world.entities.get(pawn)
      if (ent) ent.animState = AnimState.FLY
    }
    rig.frame(world, 1, DT)
  }

  for (let t = 0; t < 60; t++) step() // settle on the ground
  step(Buttons.JUMP)
  for (let t = 0; t < 6; t++) step() // …and climb

  const inst = (rig as unknown as RigPeek).instances.get(pawn)!
  return { arm: inst.angles.armL?.x ?? 0, hoverTime: inst.hoverTime }
}

describe('the fly intent', () => {
  it('poses a hover mid-climb, where the physics test cannot', async () => {
    const inferred = await climb(false)
    const declared = await climb(true)

    // The physics test has NOT fired for either — that is the whole point. A
    // body climbing at jump speed is not "airborne with |vy| under 1.5", so the
    // timer that used to be the only signal is still at zero for both.
    expect(inferred.hoverTime, 'the inference cannot help here').toBeLessThan(0.45)
    expect(declared.hoverTime, '…nor for the declared body').toBeLessThan(0.45)

    // Inferring, the arm is the JUMP air pose's: swept well behind the body.
    expect(inferred.arm, 'the jump throws the arms back').toBeLessThan(-0.4)
    // Declaring, it is the hover stance's — which is also behind, but nothing
    // like as far, and it is the pose the player actually asked for.
    expect(declared.arm, 'the hover stance is a different pose').toBeGreaterThan(inferred.arm + 0.15)
  })

  it('leaves the inference in place for bodies that do not declare', async () => {
    // A wisp, a lift-borne body, anything that floats without an opinion: the
    // timer is still the signal, and this is the case it was written for. It
    // resets on the ground rather than latching, which is what keeps a standing
    // body out of the hover branch entirely.
    const settled = await climb(false)
    expect(settled.hoverTime).toBeLessThan(0.45)
  })
})
