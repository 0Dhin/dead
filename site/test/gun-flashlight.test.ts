import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { LocalSequencer, Registry, SimWorld, qIdent, type V3, type WielderCtx } from '@schizo/engine'
import { LampSync } from '@schizo/client'
import { registerAll } from './fixtures'
import { views } from '../manifest.client'
import { WeaponFlags } from '../../content/weapons/kit'
import deagle from '../../content/weapons/deagle/entity'
import rifle from '../../content/weapons/rifle/entity'
import deagleView from '../../content/weapons/deagle/view'
import rifleView from '../../content/weapons/rifle/view'

/**
 * The gun flashlight (F): a physical switch on the weapon, OFF until the
 * player asks, latching through stow and drop, published on the gun's own
 * animFlags so every replica's LampSync throws the beam for free. The lamp
 * arrangement follows the truck-headlight rules (headlights.test.ts has the
 * cost story) — this file pins both the latch behavior and that arrangement.
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

/**
 * The two distances a CARRIED beam lives between, and the ratio it may not
 * exceed across them.
 *
 * `HAND_REACH` is a hand on the grip — or the forend, which is the rifle's
 * worse case, its torch sitting a hand's width ahead of the support palm.
 * `WORK_RANGE` is what the torch is FOR: the distance a body walks out of the
 * dark at. `WIELDER_EXPOSURE_MAX` is deliberately generous — the wielder is
 * ALLOWED to be the brightest thing in frame, they are holding a light — and
 * it is still an order of magnitude tighter than what shipped: at the
 * headlights' 1.15 falloff the ratio is 54, which is not a bright hand, it is
 * a white shape where a hand was.
 */
const HAND_REACH = 0.25
const WORK_RANGE = 8
const WIELDER_EXPOSURE_MAX = 10

/** A crafted wielder frame — the same unit seam hit.test.ts drives. */
const frame = (light: boolean): WielderCtx => ({
  eye: [0, 1.5, 0],
  fwd: [0, 0, -1],
  look: qIdent(),
  bodyPos: [0, 1.25, 0],
  yaw: qIdent(),
  vel: [0, 0, 0],
  crouched: false,
  wielder: 99,
  use: false,
  aim: false,
  drop: false,
  light,
})

describe('the gun flashlight (F)', () => {
  it('is OFF by default, toggles on the press edge, and latches', async () => {
    const { world, seq } = await setup()
    const gunId = seq.spawn('deagle', [0, 1, 0], qIdent(), 0)
    world.step(seq.drain())
    const ent = world.entities.get(gunId)!
    const lit = (): boolean => (ent.animFlags & WeaponFlags.LIGHT) !== 0

    // Held and driven, but never asked for: dark.
    ent.def.onUse!(ent.ctx, frame(false))
    world.step()
    expect(lit(), 'dark until the player asks').toBe(false)

    // One press (the pawn edge-detects, so onUse sees ONE true tick): on.
    ent.def.onUse!(ent.ctx, frame(true))
    expect(lit(), 'F switched it on').toBe(true)

    // Held-but-unpressed ticks: still on (a latch, not a level).
    for (let t = 0; t < 5; t++) {
      world.step()
      ent.def.onUse!(ent.ctx, frame(false))
    }
    expect(lit(), 'stays on across ticks').toBe(true)

    // Second press: off again.
    ent.def.onUse!(ent.ctx, frame(true))
    expect(lit(), 'F switched it off').toBe(false)
  })

  it('survives a stow gap — a physical switch, like the mag', async () => {
    const { world, seq } = await setup()
    const gunId = seq.spawn('deagle', [0, 1, 0], qIdent(), 0)
    world.step(seq.drain())
    const ent = world.entities.get(gunId)!

    ent.def.onUse!(ent.ctx, frame(true))
    expect((ent.animFlags & WeaponFlags.LIGHT) !== 0).toBe(true)

    // A gap in the drive (stowed/dropped: onUse simply stops running) and a
    // fresh equip after it — the draw sweep resets recoil/aim, NOT the torch.
    for (let t = 0; t < 30; t++) world.step()
    ent.def.onUse!(ent.ctx, frame(false))
    expect((ent.animFlags & WeaponFlags.LIGHT) !== 0, 'still on after redraw').toBe(true)
  })

  it('the rifle carries the same switch', async () => {
    const { world, seq } = await setup()
    const gunId = seq.spawn('rifle', [0, 1, 0], qIdent(), 0)
    world.step(seq.drain())
    const ent = world.entities.get(gunId)!
    const lit = (): boolean => (ent.animFlags & WeaponFlags.LIGHT) !== 0

    ent.def.onUse!(ent.ctx, frame(false))
    expect(lit(), 'dark by default').toBe(false)
    ent.def.onUse!(ent.ctx, frame(true))
    expect(lit(), 'F switched it on').toBe(true)
  })

  it('a WORN lit gun throws no beam, whatever left the switch on', async () => {
    // The RENDER rule, and since ADR 0023 it is the second line rather than
    // the first: a gun the player holsters now has its switch turned off for
    // it (`WielderCtx.stow`), so this covers the cases that never went through
    // a stow at all — a world gearing a lit gun onto an NPC, a save restored
    // mid-torch, a future item that ignores the notice.
    //
    // The beam is the flashlight's whole cost — an uncullable depth pass over
    // every instanced pool, every lit frame — and a torch riding a back sling
    // points it into its wearer. LampSync forces worn beams dark and relights
    // on draw: intensity is a dimmer, never a pipeline event (ADR 0011).
    const { world, seq } = await setup()
    const gunId = seq.spawn('deagle', [0, 1, 0], qIdent(), 0)
    const wearerId = seq.spawn('pawn', [2, 1, 0], qIdent(), 2)
    world.step(seq.drain())
    const gun = world.entities.get(gunId)!
    gun.def.onUse!(gun.ctx, frame(true)) // F: light on
    expect((gun.animFlags & WeaponFlags.LIGHT) !== 0).toBe(true)

    const scene = new THREE.Scene()
    const spy = { setColor: () => {} }
    const lamps = new LampSync(spy as never, views, scene)
    const beam = (): THREE.SpotLight => {
      const l = scene.children.find((o): o is THREE.SpotLight => (o as THREE.SpotLight).isSpotLight)
      expect(l, 'the beam exists (built once, ADR 0011)').toBeDefined()
      return l!
    }

    lamps.frame(world)
    expect(beam().intensity, 'lit in hand').toBeGreaterThan(0)

    // Stow it: the wearer's gear map is the replicated fact LampSync reads.
    world.entities.get(wearerId)!.gear['hipR'] = gunId
    lamps.frame(world)
    expect(beam().intensity, 'dark in the holster').toBe(0)

    // Draw it back out: the same light relights — no rebuild, no stall.
    delete world.entities.get(wearerId)!.gear['hipR']
    lamps.frame(world)
    expect(beam().intensity, 'relit on draw').toBeGreaterThan(0)
  })

  // The lamp arrangement, pinned per gun (headlights.test.ts has the whys).
  for (const [name, view, def] of [
    ['deagle', deagleView, deagle],
    ['rifle', rifleView, rifle],
  ] as const) {
    describe(`the ${name}'s beam`, () => {
      const lamps = view.lamps ?? []
      const beams = lamps.filter((g) => g.beam)

      it('throws exactly ONE beam, gated behind the flashlight flag', () => {
        // One gun, one torch, one depth pass — and never simply on: an
        // ungated beam is a shadow pass the player can't switch off.
        expect(beams).toHaveLength(1)
        for (const g of beams) expect((g.when.flag ?? 0) & WeaponFlags.LIGHT).not.toBe(0)
      })

      it('pays a quarter-size shadow map — the silhouette is a soft blob on purpose', () => {
        // 512² is a quarter of the default 1024² depth fill per lit frame,
        // and the blur it buys IS the look. Someone "fixing" the blob back
        // to crisp quadruples the flashlight's biggest per-frame cost.
        expect(beams[0].beam!.mapSize).toBe(512)
      })

      it('emits from past the muzzle, straight down the barrel', () => {
        // A source behind the muzzle lights the gun's own housing from
        // inside; a dip of its own would put the beam under the barrel it
        // is bolted to. The torch is true to the BARREL — which is not the
        // same promise as "true to the crosshair", and the difference is
        // the carry pose: at low ready this gun points 48.7° down
        // (`HOLD_TILT`) and the beam goes with it, by design. Measured at
        // 27.3° off the crosshair for the pistol and 61.6° for the rifle
        // (muzzle up and across the body). Deliberate, and the reason the
        // two tests below exist: if the beam is going to spend its time
        // pointing somewhere other than where you are looking, what it must
        // not do is cook the person holding it.
        const b = beams[0].beam!
        const muzzle = (def as unknown as { wieldable: { muzzle: V3 } }).wieldable.muzzle
        expect(b.offset![2]).toBeLessThan(muzzle[2])
        expect(b.dir).toEqual([0, 0, -1])
      })

      it('is no brighter on the hand than on what it is lighting', () => {
        // THE INVARIANT A CARRIED LIGHT HAS AND A MOUNTED ONE DOES NOT.
        // A headlight's nearest subject is metres away, so 1/d^decay never
        // gets near its own singularity; a torch is held 20 cm from a hand
        // and half a metre from a hip, and those are the distances where the
        // curve is a cliff. Reported as the wielder being blown out in third
        // person, and the arithmetic is the whole of it: intensity CANCELS
        // in the ratio, so this is a statement about the exponent alone.
        const b = beams[0].beam!
        const ratio = (WORK_RANGE / HAND_REACH) ** (b.decay ?? 2)
        expect(ratio).toBeLessThan(WIELDER_EXPOSURE_MAX)
      })

      it('can shadow the hand that holds it', () => {
        // Geometry nearer than the shadow camera's near plane is clipped out
        // of the map and therefore cannot occlude — so at the 0.5 default a
        // gun torch shone THROUGH the arm holding it and lit the body
        // behind. It has to be able to see the hand to shadow it.
        const b = beams[0].beam!
        expect(b.shadow, 'the beam casts at all').toBe(true)
        expect(b.shadowNear!).toBeLessThan(HAND_REACH)
      })
    })
  }
})
