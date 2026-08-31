import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { EmitterSync } from '../src/render/emitters'
import type { ParticleEmitter, Views } from '../src/def'
import type { VehicleFxState } from '../src/render/vehicleFx'

/**
 * THE EMITTER'S FX SEAMS — the ramp (ADR 0077), the bone anchor and velocity
 * inheritance (0079), and the tongue shape and stretch (0080).
 *
 * The ramp is colour over a particle's life: the one thing separating fire
 * from smoke, and the reason this system could not draw a flame before.
 *
 * These run the REAL `EmitterSync` rather than testing an exported helper,
 * because the two bugs worth pinning are both about the seams around the maths:
 * the ramp has to be scaled into HDR or an emissive flame silently stops
 * blooming, and the last frame of a particle's life reads at exactly `f === 1`,
 * where an unclamped index walks off the end of the array into zeros — which
 * draws black, on additive blending, on every particle that ever expires.
 */

const stubCanvas = (): void => {
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData: () => {},
      }),
    }),
  })
}

/** A world with one entity carrying the emitter def, and nothing worn. */
const fakeWorld = (worn: { animState: number; animFlags: number } | null = null) =>
  ({
    entities: new Map([
      [1, { id: 1, defName: 'rig', partIds: new Map([['hull', 9]]), possessedBy: null, animFlags: 0, animState: 0 }],
      [2, { id: 2, defName: 'wearer', partIds: new Map(), possessedBy: null, animFlags: worn?.animFlags ?? 0, animState: worn?.animState ?? 0 }],
    ]),
    bodies: new Map([[9, { currPos: [0, 0, 0], currRot: [0, 0, 0, 1] }]]),
    wornOn: (id: number) => (worn && id === 1 ? { wearer: 2, slot: 'back' } : null),
  }) as unknown as Parameters<EmitterSync['frame']>[0]

const sprites = (scene: THREE.Scene): THREE.Sprite[] => {
  const out: THREE.Sprite[] = []
  scene.traverse((o) => {
    if ((o as THREE.Sprite).isSprite) out.push(o as THREE.Sprite)
  })
  return out
}

/** Colours of every sprite that is currently alive on screen. */
const liveColors = (scene: THREE.Scene): THREE.Color[] =>
  sprites(scene)
    .filter((s) => s.visible)
    .map((s) => (s.material as THREE.SpriteMaterial).color)

const RAMP = [0xff0000, 0x00ff00, 0x0000ff]

const emitterWith = (over: Partial<ParticleEmitter> = {}): ParticleEmitter => ({
  rate: 60,
  life: 1,
  size: [0.1, 0.2],
  color: 0x808080,
  ramp: RAMP,
  emissive: true,
  drive: () => 1,
  ...over,
})

const run = (em: ParticleEmitter, steps: number, dt: number, worn: Parameters<typeof fakeWorld>[0] = null) => {
  stubCanvas()
  const scene = new THREE.Scene()
  const views = { rig: { emitters: { fire: em } } } as unknown as Views
  const sync = new EmitterSync(scene, views, new THREE.PerspectiveCamera())
  const world = fakeWorld(worn)
  for (let i = 0; i < steps; i++) sync.frame(world, dt, new Map() as unknown as VehicleFxState)
  const colors = liveColors(scene)
  vi.unstubAllGlobals()
  return colors
}

describe('the fire ramp', () => {
  it('starts a particle at the ramp HEAD, not at the previous one it recycled', () => {
    // One frame: everything alive is newborn, so every sprite must be the first
    // stop. Without the seed in `spawn` a recycled sprite wears the colour it
    // died on for one frame — a dull fleck at the nozzle mouth, once per
    // particle, forever.
    const colors = run(emitterWith(), 1, 1 / 60)
    expect(colors.length, 'nothing was emitted').toBeGreaterThan(0)
    for (const c of colors) {
      expect(c.r, 'a newborn particle is not at the ramp head').toBeGreaterThan(c.g)
      expect(c.r).toBeGreaterThan(c.b)
    }
  })

  it('scales an EMISSIVE ramp past the bloom threshold', () => {
    // The whole reason fire reads as fire in this frame: the post chain blooms
    // anything over 1.15 (`view.ts`). A ramp written in plain 0..1 hex would
    // land at 1.0 and never bloom — the failure is a flame that looks like
    // orange paper.
    const colors = run(emitterWith(), 1, 1 / 60)
    expect(Math.max(...colors.map((c) => c.r)), 'the ramp never reached HDR').toBeGreaterThan(1.15)
  })

  it('leaves a NON-emissive ramp in LDR', () => {
    // The same ramp on a smoke emitter must not be silently brightened.
    const colors = run(emitterWith({ emissive: false }), 1, 1 / 60)
    expect(Math.max(...colors.map((c) => c.r))).toBeLessThanOrEqual(1)
  })

  it('travels the ramp as a particle ages, and only as it ages', () => {
    // Emit for one frame, then SHUT THE EMITTER OFF and keep stepping. The
    // gate matters: with emission left on, a live set spanning the ramp proves
    // only that particles are born at different times. Cutting the drive means
    // every survivor is from that first frame, so a colour past the head can
    // only have come from ageing.
    stubCanvas()
    const scene = new THREE.Scene()
    let burning = true
    const em = emitterWith({ rate: 60, drive: () => (burning ? 1 : 0) })
    const views = { rig: { emitters: { fire: em } } } as unknown as Views
    const sync = new EmitterSync(scene, views, new THREE.PerspectiveCamera())
    const world = fakeWorld()
    const step = (): void => sync.frame(world, 1 / 60, new Map() as unknown as VehicleFxState)

    step()
    const born = liveColors(scene).map((c) => c.clone())
    burning = false
    for (let i = 0; i < 40; i++) step()
    const aged = liveColors(scene)
    vi.unstubAllGlobals()

    expect(born.length, 'nothing was emitted to age').toBeGreaterThan(0)
    for (const c of born) expect(c.r, 'a newborn was not at the head').toBeGreaterThan(c.g)
    expect(aged.length, 'every particle expired before it could be read').toBeGreaterThan(0)
    // Two-thirds of a 1 s life at 60 Hz puts the survivors past the middle
    // (green) stop and heading for blue — the claim the feature rests on.
    expect(aged.every((c) => c.g > c.r), 'a particle never left the ramp head').toBe(true)
  })

  it('never reads past the end of the ramp, however long it runs', () => {
    // `f` reaches exactly 1 on the frame a particle expires. An unclamped index
    // reads two floats past the array into zeros and writes BLACK — invisible
    // on alpha blending, a visible dark fleck on additive. Run well past a full
    // lifetime and assert nothing is ever black.
    const colors = run(emitterWith({ life: 0.2 }), 120, 1 / 60)
    expect(colors.length).toBeGreaterThan(0)
    for (const c of colors) {
      expect(c.r + c.g + c.b, 'a particle went black — the ramp index ran off the end').toBeGreaterThan(0)
    }
  })
})

describe('a moving emitter does not bead (ADR 0079)', () => {
  /**
   * A plume is born at rest in WORLD space, so an emitter that moves leaves
   * each particle exactly where it was made. At a jetpack's pace that is a
   * visible string of dots, and it is the artefact these two fixes exist for.
   */
  const movingWorld = (x: number) =>
    ({
      entities: new Map([
        [1, { id: 1, defName: 'rig', partIds: new Map([['hull', 9]]), possessedBy: null, animFlags: 0, animState: 0 }],
      ]),
      bodies: new Map([[9, { currPos: [x, 0, 0], currRot: [0, 0, 0, 1] }]]),
      wornOn: () => null,
    }) as unknown as Parameters<EmitterSync['frame']>[0]

  /** Run an emitter whose anchor slides along +x at `speed`, and report where
   *  the live particles ended up. */
  const sweep = (em: ParticleEmitter, speed: number, frames: number) => {
    stubCanvas()
    const scene = new THREE.Scene()
    const views = { rig: { emitters: { fire: em } } } as unknown as Views
    const sync = new EmitterSync(scene, views, new THREE.PerspectiveCamera())
    const dt = 1 / 60
    for (let i = 0; i < frames; i++) sync.frame(movingWorld(i * speed * dt), dt, new Map() as unknown as VehicleFxState)
    const xs = sprites(scene)
      .filter((s) => s.visible)
      .map((s) => s.position.x)
      .sort((a, b) => a - b)
    vi.unstubAllGlobals()
    return xs
  }

  /** The biggest gap between neighbouring particles along the sweep axis. */
  const widestGap = (xs: number[]): number => {
    let worst = 0
    for (let i = 1; i < xs.length; i++) worst = Math.max(worst, xs[i] - xs[i - 1])
    return worst
  }

  it('spawns ALONG the path travelled, not all at the frame end', () => {
    // Emission is continuous and frames are not. Without sub-frame spawning a
    // 60 Hz frame stamps every particle it owes into one 23 cm gap, so the
    // plume is a row of clumps at exactly the frame interval.
    const em = emitterWith({ rate: 240, life: 2, drive: () => 1 })
    const xs = sweep(em, 14, 8)
    expect(xs.length, 'nothing was emitted to measure').toBeGreaterThan(10)
    // One frame of travel at 14 m/s is 0.233 m. Clumped, the widest gap is
    // that whole step; spread along it, it is a fraction.
    expect(widestGap(xs), 'the batch is clumping at the frame boundary').toBeLessThan(0.12)
  })

  it('hands the emitter’s motion to each particle, so the plume follows', () => {
    // With no inheritance the particles sit still while the emitter runs away,
    // so the plume's spread over its lifetime IS the distance travelled.
    // Inheriting most of it keeps them together.
    //
    // `life` is deliberately short and the run deliberately longer than it: the
    // FIRST frame has no previous anchor and so no velocity to inherit, and
    // those particles would otherwise sit at the origin and define the spread
    // for the whole measurement. Outliving them is the fix — the first draft of
    // this test did not, measured the frame-0 stragglers, and reported that
    // inheritance did nothing.
    const still = sweep(emitterWith({ rate: 120, life: 0.2, inherit: 0 }), 14, 25)
    const carried = sweep(emitterWith({ rate: 120, life: 0.2, inherit: 0.75 }), 14, 25)
    const spread = (xs: number[]) => xs[xs.length - 1] - xs[0]
    expect(still.length, 'nothing was emitted to measure').toBeGreaterThan(5)
    expect(spread(still), 'nothing moved, so there is nothing to compare').toBeGreaterThan(1)
    expect(spread(carried), 'inheritance did not draw the plume together').toBeLessThan(spread(still) * 0.6)
  })
})

describe('a flame is a tongue, not a disc (ADR 0080)', () => {
  /**
   * The complaint these answer: "the flames still look like circles that are
   * too spaced apart" — after the beading fixes had already closed the GAPS.
   * A disc is the wrong silhouette for fire at any density, so packing them
   * tighter was never going to be the whole answer.
   */
  const stretched = (over: Partial<ParticleEmitter> = {}) =>
    emitterWith({ texture: 'flame', stretch: 2.6, jet: [0, -7, 0], life: 1, ...over })

  it('draws its shape per fragment, taking no texture at all', () => {
    // A stretched quad samples a texture anisotropically and smears its texels
    // into streaks along the stretch axis, so the shape has to be an
    // expression. If this ever falls back to a plain SpriteMaterial the flame
    // has quietly become a mipmapped disc again.
    stubCanvas()
    const scene = new THREE.Scene()
    const views = { rig: { emitters: { fire: stretched() } } } as unknown as Views
    const sync = new EmitterSync(scene, views, new THREE.PerspectiveCamera())
    sync.frame(fakeWorld(), 1 / 60, new Map() as unknown as VehicleFxState)
    const mats = sprites(scene).map((s) => s.material as THREE.SpriteMaterial & { opacityNode?: unknown })
    vi.unstubAllGlobals()
    expect(mats.length).toBeGreaterThan(0)
    for (const m of mats) {
      expect(m.opacityNode, 'the flame lost its per-fragment shape').toBeDefined()
      expect((m as unknown as { map?: unknown }).map, 'a flame should carry no texture').toBeFalsy()
      expect(m.alphaTest, 'ADR 0041 still applies').toBeGreaterThan(0)
    }
  })

  it('elongates a moving particle and leaves a still one round', () => {
    stubCanvas()
    const camera = new THREE.PerspectiveCamera()
    camera.updateMatrixWorld()
    const run = (em: ParticleEmitter) => {
      const scene = new THREE.Scene()
      const sync = new EmitterSync(scene, { rig: { emitters: { fire: em } } } as unknown as Views, camera)
      // Two frames: one to spawn, one to integrate (the stretch is applied
      // where velocity is already to hand, in the integrate pass).
      sync.frame(fakeWorld(), 1 / 60, new Map() as unknown as VehicleFxState)
      sync.frame(fakeWorld(), 1 / 60, new Map() as unknown as VehicleFxState)
      return sprites(scene)
        .filter((s) => s.visible)
        .map((s) => s.scale.y / s.scale.x)
    }
    // A jet straight down the screen: fast, so fully stretched.
    const fast = run(stretched({ spread: 0 }))
    // …and the same emitter with no jet and no scatter: nothing to align to.
    const still = run(stretched({ jet: undefined, spread: 0, buoyancy: 0 }))
    vi.unstubAllGlobals()
    expect(fast.length, 'nothing was emitted').toBeGreaterThan(0)
    expect(Math.max(...fast), 'a fast particle is still round').toBeGreaterThan(2)
    expect(Math.max(...still), 'a still particle was stretched anyway').toBeLessThan(1.3)
  })

  it('leaves an unstretched emitter exactly as it was', () => {
    // Every existing emitter — exhaust smoke, tyre dust, impact puffs — must
    // be byte-identical: `stretch` defaults to 0 and this is the guard.
    stubCanvas()
    const scene = new THREE.Scene()
    const sync = new EmitterSync(
      scene,
      { rig: { emitters: { smoke: emitterWith({ jet: [0, -7, 0], spread: 0 }) } } } as unknown as Views,
      new THREE.PerspectiveCamera(),
    )
    sync.frame(fakeWorld(), 1 / 60, new Map() as unknown as VehicleFxState)
    sync.frame(fakeWorld(), 1 / 60, new Map() as unknown as VehicleFxState)
    const ratios = sprites(scene)
      .filter((s) => s.visible)
      .map((s) => s.scale.y / s.scale.x)
    vi.unstubAllGlobals()
    expect(ratios.length).toBeGreaterThan(0)
    for (const r of ratios) expect(r, 'a round sprite got stretched').toBe(1)
  })
})

describe('a worn emitter reads its WEARER', () => {
  it('is null when nothing wears the entity', () => {
    let seen: unknown = 'unset'
    run(emitterWith({ drive: (s) => ((seen = s.worn), 0) }), 1, 1 / 60)
    expect(seen, 'an unworn entity claimed a wearer').toBeNull()
  })

  it('carries the wearer’s anim lanes through, so a worn thing can react', () => {
    // The jetpack's whole predicate. The pack has no script, so without this
    // the only way to draw a thruster is to give every wearable a script whose
    // one job is to copy its wearer.
    let seen: { animState: number; animFlags: number } | null = null
    run(emitterWith({ drive: (s) => ((seen = s.worn), 0) }), 1, 1 / 60, { animState: 7, animFlags: 3 })
    expect(seen).toEqual({ animState: 7, animFlags: 3 })
  })

  it('emits only while the wearer says so', () => {
    const drive: ParticleEmitter['drive'] = (s) => (s.worn?.animState === 7 ? 1 : 0)
    expect(run(emitterWith({ drive }), 2, 1 / 60, { animState: 0, animFlags: 0 }).length, 'burned while idle').toBe(0)
    expect(run(emitterWith({ drive }), 2, 1 / 60, { animState: 7, animFlags: 0 }).length, 'did not burn while flying').toBeGreaterThan(0)
  })
})
