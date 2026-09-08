import { describe, expect, it } from 'vitest'
import {
  LocalSequencer,
  Registry,
  SimWorld,
  qIdent,
  vNorm,
  vSub,
  type HitInfo,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { surfaceImpactKind } from '@schizo/client'
import { DIP_REF_IMPULSE } from '@schizo/body'
import { registerAll } from './fixtures'
import { surfaceOfTone, TONE } from '../../content/scenery/kit'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { ACTION_FIRE as DEAGLE_FIRE, FIRE as DEAGLE_SPEC, MAG as DEAGLE_MAG } from '../../content/weapons/deagle/entity'
import { ACTION_FIRE as RIFLE_FIRE, FIRE as RIFLE_SPEC, MAG as RIFLE_MAG } from '../../content/weapons/rifle/entity'
import { ACTION_FIRE as CP_FIRE, FIRE as CP_SPEC, MAG as CP_MAG } from '../../content/weapons/combat-pistol/entity'
import { DealtMarker, gunSpreadPx } from '../../content/ui/hud/crosshair.view'

/**
 * The shot-feedback seam (ADR 0066): a weapon DECLARES its shot — the fire
 * action id the replicated effects key on, the per-tick spread the honest
 * crosshair reads, and the struck entity the kill-confirm watches. These pins
 * are the contract between the guns' sim state and the framework's readers
 * (createApp / rig / HUD), which cannot be unit-tested against a browser here.
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 21, localClient: 1 })
  const requests: HitInfo[] = []
  world.reconfigure({ localClient: 1, onLocalHitRequest: (req) => requests.push(req) })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, requests, seq }
}

/** One driven wield tick: the gun's own onUse, then the world's step —
 *  the hit.test.ts harness shape. */
const drive = (
  world: SimWorld,
  gunId: number,
  w: Partial<WielderCtx> & { eye: V3; fwd: V3; wielder: number },
): void => {
  const gun = world.entities.get(gunId)!
  gun.def.onUse!(gun.ctx, {
    look: qIdent(),
    bodyPos: [w.eye[0], w.eye[1] - 0.25, w.eye[2]],
    yaw: qIdent(),
    vel: [0, 0, 0],
    crouched: false,
    use: false,
    aim: false,
    drop: false,
    ...w,
  })
  world.step()
}

interface ShotStateView {
  spread: number
  shotRef: number
  shotHit: number
  shotSurface: string
  shotNormal: [number, number, number]
  shotStill: boolean
}
const gunState = (world: SimWorld, id: number): ShotStateView =>
  world.entities.get(id)!.state as unknown as ShotStateView

describe('the shot is declared (ADR 0066)', () => {
  it('every gun names its fire action, and it IS its ACTION_FIRE', () => {
    // The rig's recoil and the remote-shot scanner key on WieldSpec.fireAction;
    // a gun whose declaration drifts from the id it actually triggers would
    // kick on reloads and stay still on shots.
    expect(defs.deagle.wieldable?.fireAction).toBe(DEAGLE_FIRE)
    expect(defs.rifle.wieldable?.fireAction).toBe(RIFLE_FIRE)
    expect(defs['combat-pistol'].wieldable?.fireAction).toBe(CP_FIRE)
    // …and every wieldable in the manifest declares one (a new gun that
    // forgets is a gun whose teammates never see it kick).
    for (const [name, def] of Object.entries(defs)) {
      if (def.wieldable) expect(def.wieldable.fireAction, `${name}.wieldable.fireAction`).toBeTypeOf('number')
    }
  })

  it('the rifle declares a learnable recoil pattern that always climbs', () => {
    // The camera walks this per-burst sequence (ShotSpec.kick.pattern) and
    // the player learns to counter it. Every entry must pitch UP — a
    // negative entry would push the aim below where the player left it,
    // which reads as the gun fighting FOR you.
    const pat = views.rifle?.shot?.kick?.pattern
    expect(pat).toBeDefined()
    expect(pat!.length).toBeGreaterThanOrEqual(8)
    for (const [pitch] of pat!) expect(pitch).toBeGreaterThan(0)
    // Front-loaded: the first rounds climb harder than the settled tail.
    expect(pat![1][0]).toBeGreaterThan(pat![pat!.length - 1][0])
  })

  it('every gun exports its ballistic identity whole — the future stats-UI read', () => {
    // FIRE and MAG are one definition per gun, exported: a loadout screen or
    // stats panel reads the object the shot actually fires with, never a
    // copy of its numbers. This pin is the shape of that promise.
    const guns = [
      ['deagle', DEAGLE_SPEC, DEAGLE_MAG],
      ['rifle', RIFLE_SPEC, RIFLE_MAG],
      ['combat-pistol', CP_SPEC, CP_MAG],
    ] as const
    // The list is written out so the SPECS can be imported whole, but the
    // invariants below claim to hold for every shipped gun — so prove the
    // list is every shipped gun, or a fourth one escapes them in silence.
    //
    // A wieldable is no longer necessarily a GUN (ADR 0074), and since ADR
    // 0123 it is not necessarily a MELEE weapon either — the particle axe is
    // thrown, so it names no `swingFlag` and has no ballistics all the same.
    // The partition is therefore `mount`: a gun is the thing that SEATS
    // against the body (a plate in a shoulder pocket, a grip under the eye),
    // and both axes say in as many words that they seat against nothing and
    // the pin owns their pose. That is the structural fact that actually
    // means "has ballistics", where the absence of a melee flag only ever
    // meant "is not the melee axe".
    //
    // Both halves are pinned, because the point of this is that nothing
    // escapes: the shooters must be exactly this list, AND the non-shooters
    // must be exactly the weapons we know are not guns — so a fourth gun that
    // forgot its mount is caught by the second assertion rather than silently
    // joining the melee bucket.
    const wieldables = Object.entries(defs).filter(([, d]) => d.wieldable !== undefined)
    const shooters = wieldables.filter(([, d]) => d.wieldable!.mount !== undefined)
    const notGuns = wieldables.filter(([, d]) => d.wieldable!.mount === undefined).map(([n]) => n)
    expect(guns.length, 'a gun is missing from this list').toBe(shooters.length)
    expect(notGuns.sort(), 'a weapon that is not a gun appeared, or a gun lost its mount').toEqual([
      'axe',
      'particle-axe',
    ])
    for (const [name, fire, mag] of guns) {
      expect(fire.damage, `${name} damage`).toBeGreaterThan(0)
      expect(fire.range, `${name} range`).toBeGreaterThan(0)
      expect(fire.impulse, `${name} impulse`).toBeGreaterThan(0)
      // …and hard enough that the hit READS: `dollImpact` clamps dip depth at
      // `impulse / DIP_REF_IMPULSE`, so a gun on that floor flinches like a
      // gun with no punch at all (ADR 0073).
      expect(fire.impulse / DIP_REF_IMPULSE, `${name}: a gun may be weak, not unreadable`).toBeGreaterThanOrEqual(0.65)
      expect(fire.falloffFar, `${name} falloff`).toBeGreaterThan(fire.falloffNear)
      expect(mag.size, `${name} mag`).toBeGreaterThan(0)
      expect(mag.emptyTicks, `${name} dry reload`).toBeGreaterThan(mag.ticks)
    }
    // …and the other half of the partition: a MELEE weapon declares the window
    // its holder's body poses from (ADR 0074). Without both halves of that pair
    // the weapon swings and the body stands still, which is the exact failure
    // the seam was added to prevent — and it fails silently, because a missing
    // optional field is just a weapon that never tells anyone anything.
    for (const [name, d] of wieldables) {
      if (d.wieldable!.swingFlag === undefined) continue
      expect(views[name]?.shot?.tracer, `${name}: a weapon with no muzzle draws no tracer`).toBe(false)
    }
  })

  it('every gun declares its own shot read (ViewDef.shot)', () => {
    for (const [name, def] of Object.entries(defs)) {
      if (def.wieldable) expect(views[name]?.shot, `${name} view.shot`).toBeDefined()
    }
  })

  it('spread is republished every tick: hip open, aimed true, movement blooms', async () => {
    const { world, seq } = await setup()
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('deagle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()

    const eye: V3 = [0, 0.8, 4]
    const fwd: V3 = [0, 0, -1]
    // Settle the equip, then read the standing hip cone.
    for (let t = 0; t < 5; t++) drive(world, gun, { eye, fwd, wielder: shooter })
    const hip = gunState(world, gun).spread
    expect(hip).toBeGreaterThan(0)

    // Movement blooms it (the 0.5 m/s gate is well behind 4 m/s).
    drive(world, gun, { eye, fwd, wielder: shooter, vel: [4, 0, 0] })
    expect(gunState(world, gun).spread).toBeGreaterThan(hip)

    // A settled aim is promised TRUE — the crosshair may close to exactly 0.
    for (let t = 0; t < 20; t++) drive(world, gun, { eye, fwd, wielder: shooter, aim: true })
    expect(gunState(world, gun).spread).toBe(0)
  })

  it('the rifle wears its recoil as published spread — the reticle climbs under fire', async () => {
    const { world, seq } = await setup()
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('rifle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()

    const eye: V3 = [0, 0.8, 4]
    const fwd: V3 = [0, 0, -1]
    for (let t = 0; t < 5; t++) drive(world, gun, { eye, fwd, wielder: shooter })
    const rest = gunState(world, gun).spread
    drive(world, gun, { eye, fwd, wielder: shooter, use: true }) // full-auto: fires this tick
    // The publish is tick-start (pre-kick) — the climb shows from the NEXT
    // tick, while the shot itself wore its own kick inside the fire branch.
    drive(world, gun, { eye, fwd, wielder: shooter })
    expect(gunState(world, gun).spread).toBeGreaterThan(rest)
  })

  it('a flesh hit records WHICH entity (shotRef) — the kill watch’s input', async () => {
    const { world, seq } = await setup()
    const target = seq.spawn('pawn', [0, 1, 0], qIdent(), 2)
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('deagle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()

    const eye: V3 = [0, 0.8, 4]
    const at = world.entities.get(target)!.ctx.part('body').position()
    const fwd = vNorm(vSub(at, eye))
    drive(world, gun, { eye, fwd, wielder: shooter }) // sync the fire edge
    drive(world, gun, { eye, fwd, wielder: shooter, use: true })

    const st = gunState(world, gun)
    expect(st.shotHit).toBe(2)
    expect(st.shotRef).toBe(target)
    // Flesh is never `still` — a decal on a body would hang in the air.
    expect(st.shotStill).toBe(false)
  })

  it('a ground hit records surface, normal and stillness — the decal/impact keys', async () => {
    const { world, seq } = await setup()
    const shooter = seq.spawn('crate', [0, 0.5, 4], qIdent(), 0)
    const gun = seq.spawn('deagle', [0, 1, 3.6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()

    const eye: V3 = [0, 1.2, 4]
    const fwd = vNorm(vSub([0, 0, 1] as V3, eye)) // down at the plaza floor
    drive(world, gun, { eye, fwd, wielder: shooter })
    drive(world, gun, { eye, fwd, wielder: shooter, use: true })

    const st = gunState(world, gun)
    expect(st.shotHit).toBe(1)
    expect(st.shotStill).toBe(true) // the ground is fixed — a hole may mark it
    expect(st.shotSurface).toBe('tarmac') // props.ts tags the plaza (schizo ADR 0021)
    expect(st.shotNormal[1]).toBeGreaterThan(0.9) // the hole lies flat on the floor
  })
})

describe('surface vocabulary', () => {
  it('surface tags map to impact kinds, unknown falls back to dust', () => {
    expect(surfaceImpactKind('metal')).toBe('metal')
    expect(surfaceImpactKind('wood')).toBe('wood')
    expect(surfaceImpactKind('tarmac')).toBe('concrete')
    expect(surfaceImpactKind('concrete')).toBe('concrete')
    expect(surfaceImpactKind('glass')).toBe('glass')
    expect(surfaceImpactKind('dirt')).toBe('dust')
    expect(surfaceImpactKind(undefined)).toBe('dust')
  })

  it('scenery infers surface from tone — the palette IS the material', () => {
    expect(surfaceOfTone(TONE.steel)).toBe('metal')
    expect(surfaceOfTone(TONE.lip)).toBe('metal')
    expect(surfaceOfTone(TONE.plank)).toBe('wood')
    expect(surfaceOfTone(TONE.glass)).toBe('glass')
    expect(surfaceOfTone(TONE.floor)).toBe('concrete')
    expect(surfaceOfTone(0x123456)).toBe('concrete') // a building's own local colour
  })
})

describe('the reticle arithmetic (crosshair.view)', () => {
  it('gunSpreadPx is monotonic, quantized to 2 px, and capped', () => {
    expect(gunSpreadPx(0)).toBeGreaterThan(0) // aimed brackets sit snug, never on the dot
    expect(gunSpreadPx(0.02)).toBeGreaterThan(gunSpreadPx(0))
    for (const v of [0, 0.007, 0.02, 0.05]) expect(gunSpreadPx(v) % 2).toBe(0)
    expect(gunSpreadPx(9)).toBe(gunSpreadPx(1)) // the cap
  })

  it('a kill confirm outranks a follow-up hitmarker', () => {
    const m = new DealtMarker()
    m.pulse('kill')
    m.update(0.05)
    m.pulse('hit') // the same burst's next round must not shrink the confirm
    expect(m.tick?.kill).toBe(true)
    m.update(10)
    expect(m.tick).toBeNull()
  })
})
