import * as THREE from 'three'
import type { Node, UniformNode } from 'three/webgpu'
import { screenSize, screenUV, uniform, vec2, vec4 } from 'three/tsl'
import { godrays } from 'three/addons/tsl/display/GodraysNode.js'
import type { View } from '@schizo/client'

/**
 * GOD RAYS — shafts of the KEY LIGHT itself, which is the one thing the
 * volumetric raymarch next door structurally cannot do.
 *
 * `volumetric.view.ts` puts light in the air for every SpotLight in the scene:
 * headlights, lamps, the beam a zombie cuts a shadow out of. It has a stated
 * blind spot, and the note there names it — three's `VolumetricLightingModel`
 * skips any light with no `distance`, and a `DirectionalLight` has none. So the
 * sun and the moon, the two brightest things in this world, have never put a
 * single shaft in the air.
 *
 * That gap is exactly what three's own `GodraysNode` covers, and the two
 * modules are complements rather than alternatives — the same comment that
 * rules `GodraysNode` out for the lamps ("branches on isPointLight/
 * isDirectionalLight only") is what makes it right here. One of them does every
 * local light; this one does the one light that is not local.
 *
 * ── IT IS SHADOW-MARCHED, NOT SCREEN-SPACE ──
 *
 * Worth knowing because it decides where the effect works. The classic god-ray
 * is a radial blur from the sun's screen position, which needs the sun to be ON
 * SCREEN and produces nothing when it is not. This one marches the light's own
 * SHADOW MAP, so the shafts are cast by the real geometry that is really
 * blocking the real sun, and they are there whether or not you are looking at
 * it. Turn your back on a low sun and the warehouse still throws bars across
 * the plaza in front of you.
 *
 * The consequence, and the limit to know before widening anything: the shafts
 * exist only where the shadow map does. `defaultLights` gives the key a ±45 m
 * orthographic box centred on the origin, so the effect covers the plaza and
 * stops at the car park. That is the same box the shadows themselves stop at,
 * so nothing disagrees — it is simply the edge of where this world casts.
 *
 * ── WHY IT IS A TIER LEVER ──
 *
 * It marches, and it needs a shadow map to march. A tier with `shadowMap: 0`
 * has no map to sample, so this cannot be a mood field that a player might
 * switch on at OFF — the mood scales its DENSITY and the tier decides whether
 * it exists at all, which is the same division of labour `dustDensity` uses.
 */

/**
 * Steps down the ray, from the node's own default of 60.
 *
 * 60 is sized for a showcase; this runs behind two hundred zombies. The march
 * is at half resolution (`GODRAY_RESOLUTION`) over a volume our fog already
 * keeps small, and the shafts are low-frequency by nature — the same argument
 * `volumetric.view.ts` makes for getting away with 16. 32 is where a further
 * cut starts showing banding in the softest part of a shaft.
 */
const GODRAY_STEPS = 32

/** Half res, then composited up. Volumetric light has no high-frequency detail
 *  to lose, which is the whole reason both of this game's scattering effects
 *  can afford to exist. */
const GODRAY_RESOLUTION = 0.5

/**
 * The ceiling on how bright a shaft may get, whatever the density.
 *
 * This is the guard rail on the mood: `density` is the mood's to drive and it
 * drives it hard at dawn, and without a cap a low sun through thick air washes
 * the whole frame to white. 0.42 leaves shafts that read as light rather than
 * as an exposure mistake.
 */
const GODRAY_MAX = 0.42

/** How fast a shaft gives up with distance from the light. Higher keeps the
 *  effect near the camera, where the fog it is scattering through actually is. */
const GODRAY_ATTENUATION = 2.4

/**
 * The node's accumulation rate, and it is left FIXED rather than driven.
 *
 * `density` decides the SHAPE of a shaft — how fast light piles up along the
 * ray, which is what makes the difference between a crisp bar and a soft wash.
 * How BRIGHT the result is, and what colour, is a separate question, and
 * `GODRAY_GAIN` below answers it. Driving both from one mood field made the
 * shafts change shape when they should only have changed strength.
 */
const GODRAY_DENSITY = 0.6

/**
 * THE SHAPE OF A SHAFT — the exponent the accumulated light is raised to, and
 * the single change that turns this effect from weather into drama.
 *
 * `GodraysNode` accumulates smoothly along the ray, so its raw output is a soft
 * gradient: a lot of dim light everywhere the light is not fully blocked, a
 * little more where it is not blocked at all. Multiplied by a flat tint — which
 * is all this module used to do — that reads as HAZE. The scene gets brighter
 * near the sun and there is nothing in it you could point at and call a beam.
 *
 * Raising the normalised accumulation to a power fixes exactly that, because
 * the two halves behave differently under it: the ambient half sits in the low
 * end of the range and is crushed toward nothing, while the peaks are at the
 * top and barely move. What survives is the DIFFERENCE between air the light
 * reaches and air it does not — which is what a shaft is.
 *
 * 2.2 is where the bars become objects without the soft edges going brittle;
 * past ~3 a shaft's edge gets hard enough to alias against the half-resolution
 * march.
 */
const GODRAY_SHAPE = 2.2

/**
 * HOW MUCH SURVIVES AWAY FROM THE LIGHT, and how far "away" is in screen radii.
 *
 * Crepuscular rays are not spread evenly across a view. They are strongest
 * looking toward the light and fall away around it, and that gradient is most
 * of what makes a photograph of them read as one. The march has no idea where
 * the light is on screen, so it lit the whole frame equally and lost it.
 *
 * A BIAS rather than a mask, deliberately. A hard radial cut would throw away
 * the property that makes shadow-marching worth doing at all — that the
 * warehouse throws bars across the plaza whether or not you are looking at the
 * sun. The floor keeps that; the peak just puts the drama where the eye already
 * expects it.
 */
const GODRAY_RADIAL_FLOOR = 0.22
const GODRAY_RADIAL_SPAN = 0.8

/**
 * THE NODE IS COLOURLESS, AND THAT IS THE WHOLE REASON THIS TINT EXISTS.
 *
 * `GodraysNode` outputs `vec3(illum)` — a greyscale accumulation, with no
 * reference anywhere in it to the light's colour or its intensity. Added
 * straight into the scene that means two things that are both wrong here:
 *
 *  · Shafts come out WHITE. Over a blue-black night that does not read as
 *    moonlight in the air, it reads as the picture being washed out — which is
 *    exactly what it did on the first look, grey sky and blown stars.
 *  · A 0.34-intensity moon throws the same shafts as a 2.2 noon sun, because
 *    nothing in the pass knows the difference.
 *
 * So the output is multiplied by a tint this module owns: the luminary's own
 * colour, scaled by the mood's `godRays`. The shafts are then the same colour
 * as the light casting them, by construction rather than by two palettes being
 * kept in agreement — the same coupling the mist's inscattering already uses.
 *
 * The gain is what turns an authored 0…1.3 into linear light. It went 0.16 →
 * 0.3 together with `GODRAY_SHAPE`, and the two are one decision rather than
 * two: the curve throws away most of the effect's energy — specifically the
 * ambient half of it — so the peaks have to come up or the whole thing just
 * gets dimmer. Roughly four times the peak brightness for about the same total
 * light in the frame, which IS the change in one sentence: the same energy,
 * spent on beams instead of on fog.
 */
const GODRAY_GAIN = 0.3

export interface GodRays {
  /**
   * The mood's strength, 0 = nothing in the air.
   *
   * The colour is the LUMINARY's, so shafts match the light that casts them
   * without anybody keeping two palettes in step (see `GODRAY_GAIN`).
   *
   * The tint uniform is this module's own and OUTLIVES every graph, the way
   * `PostUniforms` does — which matters here more than usual, because the
   * node's own uniforms do not: `GodraysNode` takes the scene depth in its
   * CONSTRUCTOR, so the node and everything on it is rebuilt when the tier
   * rebuilds the pass. Holding the mood's value on this side is what stops a
   * preset change mid-dawn resetting the shafts to a default nobody chose.
   */
  setLook(lightHex: number, amount: number): void
  /**
   * Where the light is ON SCREEN, in UV, and whether it is in front of the
   * camera at all — the two facts the radial bias needs and the march cannot
   * know (see `GODRAY_RADIAL_FLOOR`).
   *
   * Driven per frame because it is a fact about the CAMERA, not about the look:
   * turning your head moves it without anything in the mood changing.
   */
  setSun(u: number, v: number, facing: number): void
  /**
   * Build the pass for a tier, against that tier's scene depth. Returns null
   * when the tier has no shadow map to march, which is not a failure — it is
   * the tier saying it cannot afford this.
   *
   * OWNED here: the node allocates a render target, and the previous one is
   * disposed on every rebuild for the reason `Volumetrics.buildNode` gives —
   * otherwise every trip through the graphics menu leaks a half-res target
   * that nothing can reach any more.
   */
  buildNode(view: View, depthTexture: unknown, shadowed: boolean): Node<'vec4'> | null
  dispose(): void
}

type ColorU = UniformNode<'color', THREE.Color>
const asVec3 = (n: unknown): Node<'vec3'> => n as Node<'vec3'>
const asFloat = (n: unknown): Node<'float'> => n as Node<'float'>

export function makeGodRays(light: THREE.DirectionalLight): GodRays {
  let node: ReturnType<typeof godrays> | null = null
  /** The luminary's colour × the mood's amount × `GODRAY_GAIN`. Built once and
   *  surviving every rebuild — see `setLook`. */
  const tint: ColorU = uniform(new THREE.Color(0, 0, 0))
  /** The light's screen UV, and how far in front of the camera it is. Both
   *  outlive every rebuild, like the tint — see `setLook`. */
  const sunUv = uniform(new THREE.Vector2(0.5, 0.5))
  const sunFacing = uniform(0)

  const drive = (): void => {
    if (node === null) return
    node.density.value = GODRAY_DENSITY
    node.maxDensity.value = GODRAY_MAX
    node.distanceAttenuation.value = GODRAY_ATTENUATION
  }

  return {
    setLook(lightHex: number, amount: number): void {
      // `setHex` converts sRGB → working space, then the scalar puts it where
      // linear light lives. In place: nothing here allocates.
      tint.value.setHex(lightHex).multiplyScalar(Math.max(0, amount) * GODRAY_GAIN)
    },
    setSun(u: number, v: number, facing: number): void {
      sunUv.value.set(u, v)
      sunFacing.value = facing
    },
    buildNode(view: View, depthTexture: unknown, shadowed: boolean): Node<'vec4'> | null {
      node?.dispose()
      node = null
      if (!shadowed) return null
      const built = godrays(depthTexture as never, view.camera, light)
      // A PLAIN NUMBER, not `uint(n)`. The node declares this as
      // `uniform(uint(60))`, and the `uint()` there is what gives the uniform
      // its TYPE — it is not the shape of its value. Assigning a TSL node into
      // `.value` retypes the uniform as "node" and the shader fails to compile
      // with `Uniform "node" not implemented`, which is a console error and a
      // silently missing effect rather than anything visible in the picture.
      built.raymarchSteps.value = GODRAY_STEPS
      built.resolutionScale = GODRAY_RESOLUTION
      node = built
      // The node's own uniforms, restored onto ones that were just created.
      drive()
      // TINTED, and returned with a ZERO alpha. The node packs scene depth into
      // its alpha channel for its own use, and this result is ADDED to the
      // scene colour — so passing that through would add depth to the picture's
      // alpha. Nothing downstream reads it today, which is precisely why it
      // would never have been noticed.
      // --- SHAPED, then BIASED, then tinted. The node hands over a smooth
      //     greyscale accumulation; everything that makes it read as beams
      //     rather than as fog happens here.

      // Normalised against the node's own ceiling, so the curve below always
      // works over a full 0…1 whatever `maxDensity` is — otherwise retuning
      // that one number silently changes the shape of every shaft.
      const raw = asFloat(built.r).div(GODRAY_MAX).max(0).min(1)
      const shaped = asFloat(raw.pow(GODRAY_SHAPE))

      // The radial lean toward the light (see `GODRAY_RADIAL_FLOOR`). Aspect
      // corrected, or the falloff is an ellipse on a wide monitor and the rays
      // reach further sideways than up — which reads as the effect being
      // attached to the window rather than to the world.
      const aspect = screenSize.x.div(screenSize.y)
      const delta = screenUV.sub(sunUv)
      const dist = vec2(delta.x.mul(aspect), delta.y).length()
      const toward = asFloat(dist.smoothstep(0, GODRAY_RADIAL_SPAN).oneMinus()).mul(sunFacing)
      const bias = asFloat(toward).mix(GODRAY_RADIAL_FLOOR, 1)

      // TINTED, and returned with a ZERO alpha. The node packs scene depth into
      // its alpha channel for its own use, and this result is ADDED to the
      // scene colour — so passing that through would add depth to the picture's
      // alpha. Nothing downstream reads it today, which is precisely why it
      // would never have been noticed.
      return vec4(asVec3(tint).mul(shaped).mul(bias), 0) as unknown as Node<'vec4'>
    },
    dispose(): void {
      node?.dispose()
      node = null
    },
  }
}
