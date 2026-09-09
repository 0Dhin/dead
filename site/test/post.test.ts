// The post stack, headlessly (ADR 0016). Node CONSTRUCTION is pure JS — no
// GPU is touched until a renderer compiles the graph — which is the same
// property `client/test/sky.test.ts` leans on, and it buys three real things:
// every tier's graph is proven to BUILD, the uniforms are proven to survive a
// tier switch, and the mist curve's numbers are pinned rather than asserted
// in a comment.
//
// What this cannot cover: whether any of it LOOKS right. Headless GPU is
// SwiftShader and lies (C3); the tone is verified on real hardware or not at
// all.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { View } from '@schizo/client'
import { pass, uniform } from 'three/tsl'
import {
  AO_VALID,
  aoTexelsAt,
  POST_REST,
  REACT_TUNING,
  applyPost,
  driveUniforms,
  initialDrive,
  makePostUniforms,
  reactTo,
  restFor,
  type PostDrive,
} from '../../content/world/post.view'
import {
  MIST_AERIAL,
  MIST_DENSITY,
  MIST_EXP_CLAMP,
  MIST_HEIGHT,
  MIST_SHAPE,
  MIST_THICKEST,
  MIST_TAU_MAX,
  mistFactor,
  mistSigma,
  mistTau,
} from '../../content/world/mist.view'
import { QUALITY, QUALITY_NAMES } from '../../content/world/quality.view'
import { makeVolumetrics } from '../../content/world/volumetric.view'
import { makeGodRays } from '../../content/world/godrays.view'
import { makeFroxels } from '../../content/world/froxel.view'

/** The sky facts the mist reads: a baked horizon colour plus the sky's live
 *  sun uniforms, which the inscattering term follows. */
function stubMistEnv() {
  return {
    fogColor: new THREE.Color(0x1b2a42),
    deepColor: new THREE.Color(0x121c2e),
    horizon: uniform(new THREE.Color(0x28456e)),
    sunDir: uniform(new THREE.Vector3(0, 1, 0)),
    sunColor: uniform(new THREE.Color(0xaec4e8)),
  }
}

/** Everything `applyPost` actually touches: the scene and camera it passes to
 *  `pass()`, the pass handle it swaps, and the three pipeline fields it
 *  writes. A RenderPipeline needs a renderer, and a renderer needs a GPU —
 *  but nothing here does. */
function stubView(): View {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  return {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: {},
    render: () => {},
  } as unknown as View
}

describe('applyPost', () => {
  it('builds a graph for every tier', () => {
    const mistEnv = stubMistEnv()
    for (const name of QUALITY_NAMES) {
      const view = stubView()
      const u = makePostUniforms()
      // WITH the volumetrics handle: passing null would skip the raymarch
      // branch entirely and quietly leave the most complex node in the stack
      // untested. The volume mesh and material construct without a GPU like
      // everything else here.
      const vol = makeVolumetrics(view)
      // …and WITH the god-ray handle, for exactly the same reason: it is the
      // other marching pass, it is the newest node in the stack, and passing
      // null would leave the tier that turns it on building a graph without it.
      const rays = makeGodRays(new THREE.DirectionalLight())
      // …and WITH the froxel handle, for the same reason again: on the tier
      // that carries `froxel > 0` it is the graph's whole inscattering slot,
      // and passing null would leave that tier building the legacy passes the
      // shipped build never runs.
      const frox = makeFroxels(view, new THREE.DirectionalLight())
      expect(() => applyPost(view, QUALITY[name], u, mistEnv, vol, rays, frox), name).not.toThrow()
      expect(view.post.outputNode, name).toBeTruthy()
      expect(view.post.needsUpdate, name).toBe(true)
      vol.dispose()
      rays.dispose()
      frox.dispose()
    }
  })

  it('takes a screen-space sun without needing a graph to exist yet', () => {
    // The probe runs every frame from the environment, and the node it drives
    // is rebuilt on every tier switch — so `setSun` has to be safe against
    // there being no node at all, exactly as `setLook` is. Its uniforms belong
    // to the handle, which is what lets the value survive the rebuild.
    const rays = makeGodRays(new THREE.DirectionalLight())
    expect(() => rays.setSun(0.5, 0.5, 1)).not.toThrow()
    const view = stubView()
    expect(rays.buildNode(view, view.scenePass.getTextureNode('depth'), true)).not.toBeNull()
    expect(() => rays.setSun(0.1, 0.9, 0)).not.toThrow()
    rays.dispose()
  })

  it('refuses to build god rays for a tier with no shadow map', () => {
    // The pass marches the key's SHADOW MAP. A tier with `shadowMap: 0` has
    // none, so there is nothing to sample and the node must not be built at
    // all — sampling a map that does not exist is not a softer failure than
    // skipping the effect, it is a broken frame.
    const view = stubView()
    const rays = makeGodRays(new THREE.DirectionalLight())
    expect(rays.buildNode(view, view.scenePass.getTextureNode('depth'), false)).toBeNull()
    expect(rays.buildNode(view, view.scenePass.getTextureNode('depth'), true)).not.toBeNull()
    rays.dispose()
  })

  it("carries the mood's strength across a tier rebuild", () => {
    // `GodraysNode` owns its uniforms and takes the depth texture in its
    // CONSTRUCTOR, so a tier switch throws the uniforms away with the node.
    // The handle holding the value is what stops a preset change mid-dawn
    // resetting the shafts to a default nobody picked.
    const view = stubView()
    const rays = makeGodRays(new THREE.DirectionalLight())
    rays.setLook(0xffffff, 1)
    const first = rays.buildNode(view, view.scenePass.getTextureNode('depth'), true)
    expect(first).not.toBeNull()
    // A second build is a genuinely new node — the depth texture it closes over
    // belongs to the tier's pass, so it cannot be reused.
    const second = rays.buildNode(view, view.scenePass.getTextureNode('depth'), true)
    expect(second).not.toBe(first)
    // …and the strength survives it, because the tint is the HANDLE's uniform
    // and not the node's. Set once, before either build.
    rays.setLook(0xffffff, 0)
    const dark = rays.buildNode(view, view.scenePass.getTextureNode('depth'), true)
    expect(dark).not.toBeNull()
    rays.dispose()
  })

  it('hands the output transform back to the pipeline only at OFF', () => {
    // Everything above OFF calls renderOutput() itself, mid-chain, because
    // FSR1 and the grain want display space and the bloom threshold wants
    // linear. Getting this backwards is a double-gamma'd frame, not an error.
    const mistEnv = stubMistEnv()
    const off = stubView()
    applyPost(off, QUALITY.off, makePostUniforms(), mistEnv)
    expect(off.post.outputColorTransform).toBe(true)

    for (const name of ['low', 'medium', 'high'] as const) {
      const view = stubView()
      applyPost(view, QUALITY[name], makePostUniforms(), mistEnv)
      expect(view.post.outputColorTransform, name).toBe(false)
    }
  })

  it('swaps the scene pass and frees the old one', () => {
    // MSAA is a render-target property, so a tier change has no option but a
    // fresh pass(); leaving the old one attached leaks its render target.
    const view = stubView()
    const first = view.scenePass
    const freed = vi.spyOn(first, 'dispose')
    applyPost(view, QUALITY.high, makePostUniforms(), stubMistEnv())
    expect(view.scenePass).not.toBe(first)
    expect(freed, 'the replaced pass is disposed, not orphaned').toHaveBeenCalled()
  })

  it('frees the VOLUMETRIC pass on a tier switch too', () => {
    // The same leak, one layer down and easier to miss: the raymarch pass is
    // rebuilt with the graph, so a player walking up and down the graphics
    // menu stranded a quarter-res render target on every step. `Volumetrics`
    // owns it for exactly that reason.
    const view = stubView()
    const u = makePostUniforms()
    const mistEnv = stubMistEnv()
    const vol = makeVolumetrics(view)

    // Every PassNode shares one prototype, so this catches the volumetric
    // pass without needing a handle on it. Baseline first: the scene pass is
    // disposed on every call and would otherwise be counted as the fix.
    applyPost(view, QUALITY.medium, u, mistEnv, vol)
    const proto = Object.getPrototypeOf(view.scenePass) as { dispose(): void }
    const freed = vi.spyOn(proto, 'dispose')

    applyPost(view, QUALITY.medium, u, mistEnv, vol)
    // Two: the outgoing scene pass, and the outgoing volumetric pass.
    expect(freed).toHaveBeenCalledTimes(2)

    freed.mockRestore()
    vol.dispose()
  })

  it('does not build a volumetric pass on tiers that do not raymarch', () => {
    // The volume, its material and its dials are built unconditionally (ADR
    // 0016 — a lazy build puts a pipeline compile on a menu click). The PASS
    // is the part that must not exist when the tier cannot use it.
    const view = stubView()
    const vol = makeVolumetrics(view)
    const build = vi.spyOn(vol, 'buildNode')
    applyPost(view, QUALITY.low, makePostUniforms(), stubMistEnv(), vol)
    expect(build).not.toHaveBeenCalled()
    applyPost(view, QUALITY.medium, makePostUniforms(), stubMistEnv(), vol)
    expect(build).toHaveBeenCalledOnce()
    vol.dispose()
  })

  it('mists above OFF and leaves the stock linear band at OFF', () => {
    const mistEnv = stubMistEnv()
    const off = stubView()
    applyPost(off, QUALITY.off, makePostUniforms(), mistEnv)
    expect(off.scene.fogNode).toBeNull()

    const med = stubView()
    applyPost(med, QUALITY.medium, makePostUniforms(), mistEnv)
    expect(med.scene.fogNode).toBeTruthy()
  })

  it('keeps the SAME uniforms across a tier switch', () => {
    // The point of building uniforms once: changing preset mid-fight must not
    // make the vignette forget it was halfway through a damage spike.
    const view = stubView()
    const u = makePostUniforms()
    const mistEnv = stubMistEnv()
    applyPost(view, QUALITY.medium, u, mistEnv)
    u.vignette.value = 0.88
    applyPost(view, QUALITY.low, u, mistEnv)
    expect(u.vignette.value).toBe(0.88)
  })
})

describe('makePostUniforms', () => {
  it('starts at the documented resting look', () => {
    const u = makePostUniforms()
    expect(u.vignette.value).toBe(POST_REST.vignette)
    expect(u.saturation.value).toBe(POST_REST.saturation)
    expect(u.mistDensity.value).toBe(POST_REST.mistDensity)
    expect(u.mistHeight.value).toBe(POST_REST.mistHeight)
    // Not fringing — the one that must start at zero, or the world boots
    // mid-effect.
    expect(u.aberration.value).toBe(0)
  })
})

describe('restFor', () => {
  it('stops fringing on the tiers that do not carry it — which is now all of them', () => {
    // No SHIPPED tier rests fringing any more: HIGH used to, and on a 1×
    // panel that made the top preset the softest one (its `pixelRatio: 2`
    // clamps to 1 there, so it bought no pixels to pay for the fringe).
    // The MECHANISM is what this pins, not the table — a tier set to
    // `'always'` must still rest at CA_REST.
    expect(restFor({ ...QUALITY.high, aberration: 'always' }).aberration).toBe(POST_REST.aberration)
    expect(restFor(QUALITY.high).aberration).toBe(0)
    expect(restFor(QUALITY.medium).aberration).toBe(0) // damage-only
    expect(restFor(QUALITY.off).aberration).toBe(0)
  })

  it('stops grain on the tiers that do not carry it', () => {
    expect(restFor(QUALITY.medium).grain).toBe(POST_REST.grain)
    // OFF, not LOW — and the tier that moved is the interesting half.
    //
    // LOW carries grain since ADR 0116 retuned it as the tier a phone boots
    // into. It is the cheapest thing in the whole look: grade, local contrast,
    // grain and the vignette compose into ONE full-screen node with no
    // intermediate target (`applyPost`), and LOW was already paying for that
    // node to draw the vignette. So the tier gets most of dead's colour
    // identity for close to no new fill — which is exactly the trade a low
    // preset should be making, and the opposite of what it was doing before.
    expect(restFor(QUALITY.off).grain).toBe(0)
  })
})

describe('reactTo', () => {
  // `focusTarget` widened off POST_REST's literal type — `as const` would
  // otherwise pin every override in this file to 55.
  const calm = {
    dt: 1 / 60,
    wound: 0,
    hit: false,
    tension: 0,
    aiming: false,
    focusTarget: POST_REST.focus as number,
  }
  // The mood half of `PostRest` is pinned at the SHIPPED defaults here on
  // purpose: these cases are about the reaction's curves, and a mood moving the
  // floor underneath them is `mood.test.ts`'s subject, not this file's.
  const FLOOR = {
    vignette: POST_REST.vignette,
    saturation: POST_REST.saturation,
    localContrast: POST_REST.localContrast,
  }
  const REST = { aberration: 0, grain: POST_REST.grain, ...FLOOR }
  const ALWAYS = { aberration: POST_REST.aberration, grain: POST_REST.grain, ...FLOOR }

  /** Run n frames of the same input — the curves are integrators, so a single
   *  step says almost nothing about where they settle. */
  function run(input: Partial<typeof calm>, frames: number, rest = REST): PostDrive {
    let d = initialDrive()
    for (let i = 0; i < frames; i++) d = reactTo({ ...calm, ...input }, d, rest)
    return d
  }

  it('sits at rest when nothing is happening', () => {
    const d = run({}, 120)
    expect(d.vignette).toBe(POST_REST.vignette)
    expect(d.saturation).toBe(POST_REST.saturation)
    expect(d.aberration).toBe(0)
    expect(d.aim).toBeCloseTo(0, 3)
  })

  it('closes in and drains the colour as health goes', () => {
    const hurt = run({ wound: 1 }, 1)
    expect(hurt.vignette).toBeGreaterThan(POST_REST.vignette)
    expect(hurt.saturation).toBeLessThan(POST_REST.saturation)
    // The world drains hard, and it is ALLOWED to now: this is the GLOBAL
    // term, and red no longer depends on it. `selectiveSaturation` holds
    // blood, ember eyes and brake lights at their own (boosted) level however
    // far this falls, which is why the old "must stay above 0.3 so blood
    // reads" floor moved down with it. Still non-zero — a fully monochrome
    // frame is a different game.
    expect(hurt.saturation).toBeGreaterThan(0.15)

    // And it is a RUBBER BAND, not a state: the pawn regenerates, so full
    // health has to return the frame to exactly its resting look.
    const healed = reactTo({ ...calm, wound: 0 }, hurt, REST)
    expect(healed.vignette).toBe(POST_REST.vignette)
    expect(healed.saturation).toBe(POST_REST.saturation)
  })

  it('spikes on a hit and clears within HIT_DECAY', () => {
    let d = reactTo({ ...calm, hit: true }, initialDrive(), REST)
    expect(d.hit).toBe(1)
    expect(d.vignette).toBeCloseTo(POST_REST.vignette + REACT_TUNING.vigHit, 5)
    expect(d.aberration).toBeCloseTo(REACT_TUNING.caHit, 5)

    // One decay window of 60 Hz frames later, gone.
    const frames = Math.ceil(REACT_TUNING.hitDecay * 60) + 1
    for (let i = 0; i < frames; i++) d = reactTo(calm, d, REST)
    expect(d.hit).toBe(0)
    expect(d.vignette).toBe(POST_REST.vignette)
    expect(d.aberration).toBe(0)
  })

  it('returns aberration to the tier rest, not to zero', () => {
    // HIGH fringes always; a hit has to decay back to that, not past it.
    let d = reactTo({ ...calm, hit: true }, initialDrive(), ALWAYS)
    for (let i = 0; i < 60; i++) d = reactTo(calm, d, ALWAYS)
    expect(d.aberration).toBeCloseTo(POST_REST.aberration, 5)
  })

  it('follows the Director in, and hardens the picture with it', () => {
    // A mood, not a proximity alarm: after a single frame it has barely
    // moved, and it takes seconds to arrive.
    const oneFrame = run({ tension: 1 }, 1)
    expect(oneFrame.tension).toBeLessThan(0.02)

    // One time-constant in, an exponential ease is ~63% of the way there —
    // pin the SHAPE, since that is what "slowly" actually means here.
    const oneTau = run({ tension: 1 }, Math.round(REACT_TUNING.tensionEase * 60))
    expect(oneTau.tension).toBeCloseTo(1 - Math.exp(-1), 2)

    const settled = run({ tension: 1 }, 60 * 20)
    expect(settled.tension).toBeCloseTo(1, 2)
    expect(settled.vignette).toBeCloseTo(POST_REST.vignette + REACT_TUNING.vigTension, 2)
    // …and the fourth filmic effect climbs with it — the world gets grittier
    // as the fight does, rather than being uniformly gritty.
    expect(settled.localContrast).toBeCloseTo(POST_REST.localContrast + REACT_TUNING.lcTension, 2)
  })

  it('relaxes the frame back out when the Director does', () => {
    // The valley is the point of the pacing model — a vignette that only ever
    // tightened would be a difficulty meter, not a rhythm.
    let d = run({ tension: 1 }, 60 * 20)
    for (let i = 0; i < 60 * 20; i++) d = reactTo(calm, d, REST)
    expect(d.tension).toBeCloseTo(0, 2)
    expect(d.vignette).toBeCloseTo(POST_REST.vignette, 3)
    expect(d.localContrast).toBeCloseTo(POST_REST.localContrast, 3)
  })

  it('racks the focus toward what the probe sees, and does not snap', () => {
    // The bug this replaced: a FIXED focal plane blurred any enemy standing
    // further away than the guess. The plane now follows the probe, so the
    // subject is sharp wherever it is.
    const near = run({ focusTarget: 6 }, 60 * 2)
    expect(near.focus).toBeCloseTo(6, 1)
    const far = run({ focusTarget: 45 }, 60 * 2)
    expect(far.focus).toBeCloseTo(45, 1)

    // …but it RACKS rather than cuts. One frame after a 6 m → 45 m change it
    // has barely moved; a lens that teleported would read as a glitch.
    let d = near
    const oneFrame = reactTo({ ...calm, focusTarget: 45 }, d, REST)
    expect(oneFrame.focus).toBeLessThan(10)
    // One time-constant in, ~63% of the way — the shape of the rack.
    d = near
    for (let i = 0; i < Math.round(REACT_TUNING.focusEase * 60); i++) {
      d = reactTo({ ...calm, focusTarget: 45 }, d, REST)
    }
    expect(d.focus).toBeCloseTo(6 + (45 - 6) * (1 - Math.exp(-1)), 0)
  })

  it('never blinds you completely', () => {
    // Everything at once — dying, at the Director's peak, and just bitten.
    const worst = run({ wound: 1, hit: true, tension: 1 }, 60 * 10)
    expect(worst.vignette).toBeLessThanOrEqual(REACT_TUNING.vigMax)
  })

  it('relieves the frame while aiming, and puts it back', () => {
    // Aiming used to engage depth of field, which blurred the enemy you were
    // aiming at. It now does the opposite: the vignette eases and the grain
    // thins, so looking down the sights opens your view instead of narrowing
    // it.
    const aimed = run({ aiming: true }, 60) // 1 s >> AIM_RAMP
    expect(aimed.aim).toBeGreaterThan(0.99)
    expect(aimed.vignette).toBeCloseTo(POST_REST.vignette * (1 - REACT_TUNING.aimVignetteRelief), 3)
    expect(aimed.grain).toBeCloseTo(POST_REST.grain * (1 - REACT_TUNING.aimGrainRelief), 3)

    let d = aimed
    for (let i = 0; i < 60; i++) d = reactTo(calm, d, REST)
    expect(d.aim).toBeLessThan(0.01)
    expect(d.vignette).toBeCloseTo(POST_REST.vignette, 2)
  })

  it('is frame-rate independent', () => {
    // The eased terms integrate, so 30 Hz and 120 Hz must arrive together —
    // otherwise the look changes with the machine, which is the one thing a
    // graphics preset is supposed to prevent.
    let slow = initialDrive()
    for (let i = 0; i < 30; i++) slow = reactTo({ ...calm, dt: 1 / 30, aiming: true }, slow, REST)
    let fast = initialDrive()
    for (let i = 0; i < 120; i++) fast = reactTo({ ...calm, dt: 1 / 120, aiming: true }, fast, REST)
    expect(slow.aim).toBeCloseTo(fast.aim, 3)
  })
})

describe('driveUniforms', () => {
  it('writes the drive onto the live handles', () => {
    const u = makePostUniforms()
    driveUniforms(u, { ...initialDrive(), vignette: 0.8, aberration: 0.2, saturation: 0.4, grain: 0.01 })
    expect(u.vignette.value).toBe(0.8)
    expect(u.aberration.value).toBe(0.2)
    expect(u.saturation.value).toBe(0.4)
    expect(u.grain.value).toBe(0.01)
  })
})

describe('the mist curve (mist.view.ts, ADR 0123)', () => {
  // THE GAMEPLAY GUARANTEE, pinned so a retune has to move it deliberately
  // rather than quietly invalidating the prose. The curve changed shape once
  // (a clipped layer became a scale height, evaluated along the ray) and
  // these two numbers were the terms of that change: the ground at the
  // plaza fogs exactly as it did.
  it('swallows the ground at horde range', () => {
    expect(mistFactor(25, 0, MIST_DENSITY, MIST_HEIGHT, MIST_AERIAL)).toBeCloseTo(0.6, 1)
    expect(mistFactor(40, 0, MIST_DENSITY, MIST_HEIGHT, MIST_AERIAL)).toBeCloseTo(0.91, 1)
  })

  it('dissolves a body from the ground UP, not all at once', () => {
    // A standing body is fogged unevenly, and that gradient is the effect —
    // but the number that matters is the HEAD, because a silhouette at
    // 30-50 m is read by its head and shoulders against the sky. It is
    // pinned at the value the clipped curve gave, and `MIST_SHAPE` exists to
    // hold it there: the first exponential cut put it at 0.64 and the horde
    // visibly thinned out.
    const FEET = 0
    const HEAD = 1.7
    expect(mistFactor(40, FEET)).toBeCloseTo(0.91, 2)
    expect(mistFactor(40, HEAD)).toBeCloseTo(0.51, 2)
    expect(mistFactor(40, HEAD)).toBeLessThan(mistFactor(40, FEET) - 0.3)
    // …and the head only catches up further out.
    expect(mistFactor(72, HEAD)).toBeGreaterThan(0.9)
  })

  it('leaves the horde ring (92 m) entirely inside the fade', () => {
    // At every height a body occupies, not just at its feet — this is the
    // claim that "the pack arrives out of nothing" rests on.
    expect(mistFactor(92, 0)).toBeGreaterThan(0.99)
    expect(mistFactor(92, 1.7)).toBeGreaterThan(0.97)
  })

  it('has a top, not a lid', () => {
    // The old curve was exactly zero above 3.5 m; from the rim that printed
    // the valley as a plate with a razor edge. The shaped exponential keeps
    // thinning instead: a quarter of the ground density survives at the old
    // lid, an eighth a metre above it, and it is gone by the rim's height.
    expect(mistSigma(3.5) / mistSigma(0)).toBeCloseTo(Math.exp(-1 / MIST_SHAPE), 6)
    expect(mistSigma(3.5)).toBeGreaterThan(mistSigma(0) * 0.2)
    expect(mistSigma(4.5)).toBeGreaterThan(mistSigma(0) * 0.1)
    expect(mistSigma(26)).toBeLessThan(mistSigma(0) * 0.001)
    // …and is monotone in height, so nothing above is ever foggier than below.
    // Not STRICTLY: below the cap it is flat, which is the next test.
    let last = Infinity
    for (let y = -10; y <= 30; y += 0.5) {
      const s = mistSigma(y)
      expect(s).toBeLessThanOrEqual(last)
      last = s
    }
  })

  it('has a BOTTOM as well as a top — the layer stops thickening (ADR 0127)', () => {
    // The other end of "no lid", and the one the water paid for. `exp` of a
    // world coordinate has no floor either: a hollow four metres down carried
    // nine times the plaza's extinction on a clear day, and under `e^(−τ²)`
    // that is not "foggier", it is gone. The pools are the lowest ground in
    // the world by construction and cannot be raised (`poolSpill`), so the
    // curve gives instead.
    const sat = -Math.log(MIST_THICKEST) * MIST_HEIGHT * MIST_SHAPE
    expect(mistSigma(sat) / mistSigma(0)).toBeCloseTo(MIST_THICKEST, 9)
    // Flat below it, at exactly the cap, however far down you go.
    for (const y of [sat - 0.01, -8, -50, -1e4]) {
      expect(mistSigma(y) / mistSigma(0)).toBeCloseTo(MIST_THICKEST, 9)
    }
    // …and a ray with both ends under the cap is the constant-σ answer
    // exactly — the closed form falls through its own level branch to get
    // there, which is why no new case was needed.
    expect(mistTau(20, -8, -12)).toBeCloseTo(mistSigma(-8) * 20, 9)
    // THE BILL, measured (mist.view.ts, `MIST_THICKEST`). Standing on the
    // mere's bank at noon, twenty metres of water: 95 % fog before, 28 %
    // after. Nothing on the plaza moves, because the plaza IS the floor.
    const NOON_RHO = 0.0055
    const NOON_H = 2.6
    const fogOf = (tau: number): number => 1 - Math.exp(-tau * tau)
    expect(fogOf(mistTau(20, -2.5, -4.2, NOON_RHO, NOON_H))).toBeLessThan(0.35)
    expect(fogOf(mistTau(20, 1.7, 0, NOON_RHO, NOON_H))).toBeLessThan(0.1)
    // …and the far bank of the mere is STILL gone, which is what a misty
    // valley looks like and what the mood asked for.
    expect(fogOf(mistTau(64, -2.5, -4.2, NOON_RHO, NOON_H))).toBeGreaterThan(0.9)
  })

  it('keeps the horde cloaked on the field, which is what the cap had to not break', () => {
    // The guarantee is quoted at the plaza (the test above), but the horde
    // walks in down on the field at ≈ −3 m, which is exactly where a cap on
    // the hollow's density could have undressed it. Measured from a player
    // standing out there (eye at −1.3), at every mood's own air.
    const AIRS = [
      ['noon', 0.0055, 2.6],
      ['dawn', 0.006, 3.4],
      ['night', MIST_DENSITY, MIST_HEIGHT],
      ['dusk', 0.008, 3.8],
    ] as const
    const fogOf = (tau: number): number => 1 - Math.exp(-tau * tau)
    for (const [name, rho, H] of AIRS) {
      // The ring arrives out of nothing, head and feet, at every hour.
      expect(fogOf(mistTau(92, -1.3, -3, rho, H)), `${name}: feet at 92 m`).toBeGreaterThan(0.99)
      expect(fogOf(mistTau(92, -1.3, -1.3, rho, H)), `${name}: head at 92 m`).toBeGreaterThan(0.99)
      // …and is still most of the way gone at sixty.
      expect(fogOf(mistTau(60, -1.3, -3, rho, H)), `${name}: feet at 60 m`).toBeGreaterThan(0.9)
    }
  })

  it('integrates along the ray, so the valley reads from the rim', () => {
    // The vantage the slab was seen from: 10 m over the north rim (y ≈ 25)
    // looking down into the bowl. Under the old curve every fragment below
    // 3.5 m was at full fog and every fragment above it at none — a binary
    // plate. Now the hollow (−3 m) is deep in it, the field's knolls (+1 m)
    // are half in it, and the skirt (+5 m) is nearly clear: the fog follows
    // the relief, which is what gives it a surface.
    // The LAYER alone (haze off): the haze is distance, the same at every
    // height, and it is the layer that has to carry the relief.
    const RIM = 25
    const hollow = mistFactor(150, -3, MIST_DENSITY, MIST_HEIGHT, 0, RIM)
    const knoll = mistFactor(145, 1, MIST_DENSITY, MIST_HEIGHT, 0, RIM)
    const skirt = mistFactor(120, 5, MIST_DENSITY, MIST_HEIGHT, 0, RIM)
    // The hollow was pinned at > 0.9 before `MIST_THICKEST` capped it and is
    // 0.70 now — the layer alone, which is not the frame. The ORDER is the
    // claim, and the frame is the line below: with the haze back on, a rim
    // vantage sees the same 92 % it always did, because 150 m of distance
    // haze is most of what fogs a valley you are looking at from 150 m.
    expect(hollow).toBeGreaterThan(0.65)
    expect(knoll).toBeGreaterThan(0.1)
    expect(knoll).toBeLessThan(0.8)
    expect(skirt).toBeLessThan(0.05)
    // …and with the haze back on the order survives it, and so does the
    // number: the hollow from the rim is over 90 % fogged as it always was.
    const withHaze = (d: number, y: number) => mistFactor(d, y, MIST_DENSITY, MIST_HEIGHT, MIST_AERIAL, RIM)
    expect(withHaze(150, -3)).toBeGreaterThan(0.9)
    expect(withHaze(150, -3)).toBeGreaterThan(withHaze(145, 1))
    expect(withHaze(145, 1)).toBeGreaterThan(withHaze(120, 5))
    // The integral is a fact about the ray, not about which end the camera
    // is: looking up out of the hollow reads the same air as looking down.
    expect(mistTau(150, RIM, -3)).toBeCloseTo(mistTau(150, -3, RIM), 9)
    // …and a level ray is σ(y)·d exactly, the case the shipped numbers quote.
    expect(mistTau(40, 1.7, 1.7)).toBeCloseTo(mistSigma(1.7) * 40, 9)
    expect(mistTau(40, 1.7, 1.7 + 1e-6)).toBeCloseTo(mistSigma(1.7) * 40, 5)
  })

  it('is FINITE wherever a world can put a fragment (ADR 0125)', () => {
    // THE BLACK FRAME, as an arithmetic statement. `exp` of a world
    // coordinate has no ceiling: a fragment far below the floor used to send
    // the height term to +Inf, which made τ infinite. The transmittance
    // survived that (exp(−Inf²) is a clean 0) and the COLOUR did not — the
    // mix that weighs layer against haze is τ²/(τ² + aerial²), and Inf/Inf
    // is NaN. One NaN fragment, spread by the bloom, is a black frame.
    //
    // ⚠ WHAT THIS CANNOT PIN, because it runs in node: the overflow was f32's,
    // at −227 m, and doubles do not overflow until −1e5 m. So the ceiling
    // below (`τ ≤ MIST_TAU_MAX`) is what actually fails on a revert, and it is
    // the ceiling that makes f32 safe. That the GPU agrees was checked by
    // reading the compiled WGSL and by counting NaN pixels in a live scene
    // pass (ADR 0125) — a headless double-precision test can only pin the
    // SHAPE.
    //
    // The mere's bed (−7.6) is the deepest ground the shipped world has; the
    // rest are arithmetic edges — −227 is where the unclamped exponent
    // overflows f32, and −1e6 is past anything a world could hold.
    //
    // ⚠ `share` below RESTATES `mistColorNode`'s own mix (mist.view.ts: `wg /
    // max(wg + wa, 1e-6)`), because that half of the curve lives only in TSL
    // and cannot be called from node. It is the one place in this file that
    // can drift from the shader, so move them together.
    const share = (d: number, y: number): number => {
      const tau = mistTau(d, 4.7, y)
      const aerial = MIST_AERIAL * d
      const wg = tau * tau
      return wg / Math.max(wg + aerial * aerial, 1e-6)
    }
    for (const y of [1.7, 0, -7.6, -50, -225, -1000, -1e6, 40, 1000]) {
      for (const d of [0.05, 1, 40, 800, 2000]) {
        const tau = mistTau(d, 4.7, y)
        expect(Number.isFinite(tau), `tau at y=${y} d=${d}`).toBe(true)
        expect(tau).toBeLessThanOrEqual(MIST_TAU_MAX)
        expect(Number.isFinite(share(d, y)), `share at y=${y} d=${d}`).toBe(true)
        const f = mistFactor(d, y, MIST_DENSITY, MIST_HEIGHT, MIST_AERIAL, 4.7)
        expect(f).toBeGreaterThanOrEqual(0)
        expect(f).toBeLessThanOrEqual(1)
        expect(Number.isFinite(mistSigma(y)), `sigma at y=${y}`).toBe(true)
      }
    }
    // …and from under the water too, where the camera itself is the low end.
    expect(Number.isFinite(mistTau(60, -5, -1000))).toBe(true)
    // A mood that closes the layer entirely is a clear sky, not a divide by
    // zero: `height = 0` used to put 0/0 through the level-ray branch.
    expect(Number.isFinite(mistTau(40, 1.7, 1.7, MIST_DENSITY, 0))).toBe(true)
    expect(mistTau(40, 1.7, 1.7, MIST_DENSITY, 0)).toBe(0)
  })

  it('saturates INTO fog below the band, not out of it', () => {
    // The trap in a clamp: saturate the two exponentials and their DIFFERENCE
    // goes to exactly zero for a ray whose ends are both past the band, so
    // `(ec − ef)/Δ` is 0 and the air 41 m under the world reads perfectly
    // CLEAR — the opposite of the truth, and a cliff a level ray falls off on
    // its own. Saturating the heights instead keeps Δ meaningful: both ends
    // clamped means Δ = 0 means the level branch means solid fog.
    //
    // The saturated value is `MIST_THICKEST` now rather than `e^16`
    // (ADR 0127) — the deep bound became a look decision — so what these pin
    // is the SHAPE and not the ceiling: a level ray deep under the world is
    // the constant-σ answer, is the same whichever way it tilts, and is fog.
    const deep = [
      [20, -50, -50], // level
      [20, -50, -60], // tilted
      [20, -45, -45.5],
      [10, -100, -100.001], // a millimetre apart
    ] as const
    for (const [d, yCam, yFrag] of deep) {
      // Every one of them is the constant-σ answer for its own length — not
      // zero, and not a cliff between the level branch and its neighbour.
      expect(mistTau(d, yCam, yFrag), `${d} m at ${yCam}…${yFrag}`).toBeCloseTo(mistSigma(-50) * d, 6)
    }
    // …and over any length worth looking down, that is fog.
    expect(1 - Math.exp(-Math.pow(mistTau(20, -50, -60), 2))).toBeGreaterThan(0.9)
    // …and the shipped vantages are nowhere near the ceiling.
    expect(mistTau(40, 1.7, 1.7)).toBeLessThan(1)
    expect(mistTau(150, 25, -3)).toBeLessThan(10)
  })

  it('saturates ABOVE far outside the picture, so nothing over the floor moved', () => {
    // The upper clamp is a tripwire, not a look knob: it may not move a
    // number anybody can see. 16 scale heights is 41 m over the floor, and
    // the rim tops out at +26. (The LOWER bound is a look knob now and is
    // pinned by "has a BOTTOM as well as a top" above — the two ends of this
    // exponent are deliberately not the same kind of number any more.)
    const band = MIST_EXP_CLAMP * MIST_HEIGHT * MIST_SHAPE
    expect(band).toBeGreaterThan(40)
    // The exact shipped numbers, recomputed WITHOUT any clamp, agree to nine
    // decimal places along every ray that stays over the cap — which at the
    // shipped night is everything down to −1.77 m, so the plaza, the rim and
    // the whole sight line the guarantees are quoted on. A ray with an end
    // BELOW that is capped on purpose and is pinned by "has a BOTTOM as well
    // as a top".
    const unclamped = (d: number, yCam: number, yFrag: number): number => {
      const h = MIST_HEIGHT * MIST_SHAPE
      const ec = Math.exp(-(yCam - 0) / h)
      const ef = Math.exp(-(yFrag - 0) / h)
      const delta = (yFrag - yCam) / h
      return MIST_DENSITY * MIST_HEIGHT * d * (Math.abs(delta) < 1e-4 ? ec : (ec - ef) / delta)
    }
    const capAt = -Math.log(MIST_THICKEST) * MIST_HEIGHT * MIST_SHAPE
    for (const [d, yCam, yFrag] of [
      [40, 1.7, 1.7],
      [40, 4.7, 0],
      [150, 25, -1.5],
      [92, 1.7, 1.7],
      [800, 4.7, 0],
      [2000, 30, 26],
    ] as const) {
      expect(Math.min(yCam, yFrag), 'the ray stays over the cap').toBeGreaterThan(capAt)
      expect(mistTau(d, yCam, yFrag)).toBeCloseTo(unclamped(d, yCam, yFrag), 9)
    }
  })

  it('only shows AO while GTAO\'s own radius still resolves', () => {
    // THE PIN THIS REPLACES ASKED THE WRONG QUESTION, and that is the whole
    // bug. It pinned the fade against the MIST — "only let AO go where the fog
    // has already taken the picture" — which is a statement about whether the
    // LOSS would be noticed, not about whether the VALUE is true. Measured, the
    // estimate degenerates at ~22 m and that test REQUIRED the fade to start no
    // closer than 28 m and end no closer than 55 m. The two windows did not
    // overlap, so the mitigation was locked inside the region it existed to
    // fix, and tightening it failed CI.
    //
    // What is pinned now is the relation to the ESTIMATE. GTAO offsets by
    // `radius` in view space, projects that to the screen and reads a depth, so
    // once the radius spans only a few texels every sample lands on the same
    // texel centres and the result is sub-texel phase rather than occlusion.
    // Measured on the shipped build: banding from 20-25 m at radius 0.25, which
    // is where the span passes ~5 texels.
    expect(AO_VALID.texelsMin, 'a handful of texels is not an estimate').toBeGreaterThanOrEqual(3)
    expect(AO_VALID.texelsOk, 'full AO needs the measured floor of ~5').toBeGreaterThanOrEqual(5)
    expect(AO_VALID.texelsOk).toBeGreaterThan(AO_VALID.texelsMin)
  })

  it('puts the fade where the artifact actually was, on the shipped buffer', () => {
    // The criterion is only worth anything if it lands on the measured range.
    // A 1252 px canvas at renderScale 1, half-res AO, 75° vertical fov — the
    // configuration the banding was measured on.
    const aoH = 1252 * 1 * AO_VALID.resolutionScale
    const p11 = 1 / Math.tan((75 * Math.PI) / 180 / 2)
    const at = (d: number) => aoTexelsAt(d, aoH, p11)
    // Full AO where the estimate was sound…
    expect(at(15), '15 m is comfortably resolved').toBeGreaterThan(AO_VALID.texelsOk)
    // …and gone by the time it was printing bands. The artifact was measured
    // strongest over 20-47 m; the fade must be complete inside that, not after.
    expect(at(30), '30 m is where the bands were').toBeLessThan(AO_VALID.texelsMin)
    // The old constants for contrast: AO ran at FULL strength to 30 m and did
    // not stop until 60, both deep inside the broken range.
    expect(at(60), 'the old far edge was never resolvable').toBeLessThan(AO_VALID.texelsMin)
  })

  it('follows the buffer instead of assuming one, which metres could not', () => {
    // Why this is computed. Every term is something a player or a preset moves,
    // and a metres constant is right for exactly one of them — the shape of bug
    // this codebase already met as the volumetric seam that "only shows
    // fullscreen". Halve the buffer and the honest fade distance halves with it.
    const p11 = 1 / Math.tan((75 * Math.PI) / 180 / 2)
    const big = aoTexelsAt(30, 1252 * AO_VALID.resolutionScale, p11)
    const small = aoTexelsAt(30, 626 * AO_VALID.resolutionScale, p11)
    expect(small).toBeCloseTo(big / 2, 6)
    // …and a wider radius buys distance linearly, which is the documented lever.
    expect(aoTexelsAt(30, 1252 * AO_VALID.resolutionScale, p11, 0.5)).toBeCloseTo(big * 2, 6)
  })

  it('keeps the roof worth climbing', () => {
    // A roof (y ≈ 8) looking LEVEL — at other roofs, at the rim — sees
    // through what is left of the layer up there plus the haze: hazy, not
    // blind, which is the point of climbing.
    const roof = mistFactor(150, 8)
    expect(roof).toBeGreaterThan(0.5) // hazy…
    expect(roof).toBeLessThan(0.9) // …but you can still see across
    expect(mistFactor(150, 8)).toBeLessThan(mistFactor(150, 0))
  })

  it('is clear at the camera and monotonic with distance', () => {
    expect(mistFactor(0, 0)).toBe(0)
    let previous = -1
    for (const d of [1, 5, 10, 20, 40, 80, 160]) {
      const f = mistFactor(d, 0)
      expect(f).toBeGreaterThan(previous)
      previous = f
    }
  })
})
