import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { LampSync } from '../src/render/lamps'

/**
 * LampSync layers taillight states on ONE lens by priority (later group wins):
 * parked = off-lens, driving = dim-red running glow, braking = bright red.
 * This pins the per-part resolution the running-light feature needs — the old
 * per-group toggle would restore the base colour when brake dropped, blowing
 * away the running glow underneath.
 */

// Truck lamp palette (truck.ts): off lens → running → brake.
const TAIL_OFF = 0x701418
const TAIL_RUN = 0xc21a16
const TAIL_BRAKE = 0xff2016
const BRAKE_FLAG = 1 << 0
const REVERSE_FLAG = 1 << 1

/** Records the last colour written per body id — a PrimPools stand-in. */
class ColorSpy {
  colors = new Map<number, number>()
  setColor(bodyId: number, color: number): void {
    this.colors.set(bodyId, color)
  }
}

describe('LampSync taillight layering', () => {
  const setup = async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 1, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    const ent = world.entities.get(truck)!
    const spy = new ColorSpy()
    const lamps = new LampSync(spy as never, views)
    const tailId = ent.partIds.get('tailL')!
    return { world, ent, spy, lamps, tailId }
  }

  it('parked = off, driving = dim running, braking = bright — layered on one lens', async () => {
    const { world, ent, spy, lamps, tailId } = await setup()

    // Parked (neutral): the running group's `possessed` is false → base lens.
    lamps.frame(world)
    expect(spy.colors.get(tailId)).toBe(TAIL_OFF)

    // Driving (possessed, no brake): the running group lights it dim red.
    ent.possessedBy = 1
    lamps.frame(world)
    expect(spy.colors.get(tailId)).toBe(TAIL_RUN)

    // Braking: the later brake group outranks running → bright red.
    ent.animFlags = BRAKE_FLAG
    lamps.frame(world)
    expect(spy.colors.get(tailId)).toBe(TAIL_BRAKE)

    // Release the brake but keep driving: MUST fall back to running, NOT off —
    // the exact regression the per-part resolution fixes.
    ent.animFlags = 0
    lamps.frame(world)
    expect(spy.colors.get(tailId)).toBe(TAIL_RUN)

    // Reverse doesn't touch the tail lens (different parts) — still running.
    ent.animFlags = REVERSE_FLAG
    lamps.frame(world)
    expect(spy.colors.get(tailId)).toBe(TAIL_RUN)
    expect(spy.colors.get(ent.partIds.get('revL')!)).toBe(0xffffff) // white reverse lens

    // Exit the vehicle: back to the off lens.
    ent.possessedBy = null
    ent.animFlags = 0
    lamps.frame(world)
    expect(spy.colors.get(tailId)).toBe(TAIL_OFF)
  })
})

/**
 * LampBeam — a lamp group that also throws a real light (ADR 0009's night
 * work). The beam only exists while its group's condition holds, and only
 * when the LampSync was given a scene; the shadow settings are opt-in
 * because a shadow-casting light is a whole depth pass over its cone.
 *
 * Headless on purpose: three's lights are plain objects, so the wiring can
 * be checked without a GPU. What cannot be checked here is how it LOOKS.
 */
describe('LampSync beams', () => {
  const beamViews = {
    ...views,
    truck: {
      ...(views as Record<string, { lamps?: unknown[] }>).truck,
      lamps: [
        {
          parts: ['headL', 'headR'],
          color: 0xffefaa,
          when: { possessed: true },
          beam: { distance: 60, intensity: 42, decay: 1.15, shadow: true },
        },
      ],
    },
  } as typeof views

  const setup = async (v: typeof views) => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 1, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    const ent = world.entities.get(truck)!
    const scene = new THREE.Scene()
    const lamps = new LampSync(new ColorSpy() as never, v, scene)
    return { world, ent, lamps, scene }
  }
  const spots = (scene: THREE.Scene): THREE.SpotLight[] => {
    const out: THREE.SpotLight[] = []
    scene.traverse((o) => {
      if ((o as THREE.SpotLight).isSpotLight) out.push(o as THREE.SpotLight)
    })
    return out
  }

  it('builds each beam ONCE and toggles it with intensity, never the scene graph', async () => {
    const { world, ent, lamps, scene } = await setup(beamViews)
    // Built with the entity, whether or not it is lit: adding a light later
    // would change the scene's light count and recompile every material,
    // which players felt as a 1–2 s freeze on every headlight toggle.
    lamps.frame(world, 1)
    expect(spots(scene), 'one per lamp part, from the first frame').toHaveLength(2)
    expect(spots(scene).every((l) => l.intensity === 0), 'but dark').toBe(true)
    // Dark and still drawing: the warm-up frames exist so the shadow depth
    // pipelines compile HERE, during load, and not under the first keypress.
    expect(spots(scene).every((l) => l.shadow.autoUpdate === true), 'warming').toBe(true)
    for (let i = 0; i < 8; i++) lamps.frame(world, 1)
    expect(spots(scene).every((l) => l.shadow.autoUpdate === false), 'then frozen').toBe(true)

    ent.possessedBy = 1
    lamps.frame(world, 1)
    expect(spots(scene), 'still exactly two — no scene-graph churn').toHaveLength(2)
    expect(spots(scene).every((l) => l.intensity > 0), 'now lit').toBe(true)
    expect(spots(scene).every((l) => l.shadow.autoUpdate === true), 'and casting again').toBe(true)

    ent.possessedBy = null
    lamps.frame(world, 1)
    expect(spots(scene), 'off is a dimmer, not a removal').toHaveLength(2)
    expect(spots(scene).every((l) => l.intensity === 0)).toBe(true)
    expect(spots(scene).every((l) => l.shadow.autoUpdate === false), 'and dark again').toBe(true)
  })

  it('carries the beam spec onto the light, shadows included', async () => {
    const { world, ent, lamps, scene } = await setup(beamViews)
    ent.possessedBy = 1
    lamps.frame(world, 1)
    const [light] = spots(scene)
    expect(light.distance).toBe(60)
    expect(light.intensity).toBe(42)
    // Flatter than three's physical 2 — the number that makes a headlight
    // reach down the road instead of burning out at the bumper.
    expect(light.decay).toBe(1.15)
    expect(light.castShadow, 'opted in').toBe(true)
    expect(light.shadow.camera.far, 'shadow reaches exactly as far as the beam').toBe(60)
  })

  it('leaves shadows OFF unless the beam asks — the default is the cheap one', async () => {
    const noShadow = {
      ...beamViews,
      truck: {
        ...(beamViews as Record<string, { lamps?: unknown[] }>).truck,
        lamps: [
          { parts: ['headL'], color: 0xffefaa, when: { possessed: true }, beam: {} },
        ],
      },
    } as typeof views
    const { world, ent, lamps, scene } = await setup(noShadow)
    ent.possessedBy = 1
    lamps.frame(world, 1)
    const [light] = spots(scene)
    expect(light.castShadow).toBe(false)
    expect(light.decay, 'and physical falloff, like three').toBe(2)
  })
})
