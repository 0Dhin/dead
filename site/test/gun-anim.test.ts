import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput } from '@schizo/engine'
import { buildStage, SCENARIOS, type Scenario } from '@schizo/stage'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { pointStanceOverlay } from '../../packages/client/src/render/rig/overlays'
import { POINT_BLADE, POINT_HEAD, POINT_LEAN } from '../../packages/client/src/render/rig/tuning'
import {
  RECOIL_ENV,
  RECOIL_HEAD_ENV,
  RECOIL_LEAD_ARM,
  RECOIL_LEAD_ELBOW,
  RECOIL_SUPPORT_ELBOW,
  RECOIL_TIME,
  recoilEnv,
} from '../../packages/client/src/render/rig/tuning'
import { addClipToRig, applyClipToRig, type Angles } from '../../content/clips/rig.view'
import { CLIPS } from '../../content/clips/sample'
import { weaponParts } from '../../content/weapons/kit.view'
import { WeaponFlags } from '../../content/weapons/kit'

/**
 * THE GUN ANIMATION LANES, unit-side — the three pieces that are pure enough to
 * test without a stage, and one that is not but matters more than the others.
 *
 * The stage-side halves live where they can see a real body: the off hand's
 * magazine fetch is pinned in `gun-pose.test.ts` (it needs the drawn rig to
 * measure a hand against a forend), and the seat/reach/sight floors stay in
 * `gun-mount.test.ts` and `pistol-hold.test.ts` where they always were.
 */

// ---------------------------------------------------------------------------
describe('the recoil envelope (measured off VRM|PistolShoot)', () => {
  it('peaks on the shot tick, recovers through rest, and settles', () => {
    // ON the shot, not a frame after it: the game raises recoil the tick the
    // round leaves, and an envelope that started at zero would open the arm for
    // one frame on every round of a burst.
    expect(recoilEnv(RECOIL_ENV, 0)).toBe(1)
    // Through rest and INTO an undershoot — the part that reads as a gun being
    // controlled rather than a limb relaxing. The clip's own was −0.257.
    const min = Math.min(...RECOIL_ENV)
    expect(min).toBeLessThan(-0.15)
    expect(min).toBeGreaterThan(-0.35)
    // …and home. A tail that does not return leaves the arm permanently bent.
    expect(Math.abs(recoilEnv(RECOIL_ENV, 1))).toBeLessThan(0.02)
    // It crosses zero exactly once on the way down (one settle, not a wobble).
    let crossings = 0
    for (let i = 1; i < RECOIL_ENV.length; i++) {
      if (Math.sign(RECOIL_ENV[i]!) !== Math.sign(RECOIL_ENV[i - 1]!)) crossings++
    }
    expect(crossings, 'one crossing down, one back').toBeLessThanOrEqual(2)
  })

  it('the head lags the arms and never crosses rest', () => {
    // A head nods AFTER a shot; it does not recoil with it. Measured: the arms
    // peak at u 0, the head an eighth of a second later.
    const headMax = Math.max(...RECOIL_HEAD_ENV)
    const headPeak = RECOIL_HEAD_ENV.findIndex((v) => v === headMax)
    expect(headPeak, 'the head peaks later than the arms').toBeGreaterThan(1)
    expect(Math.min(...RECOIL_HEAD_ENV), 'the head never goes past rest').toBeGreaterThanOrEqual(0)
    expect(recoilEnv(RECOIL_HEAD_ENV, 1)).toBeLessThan(0.02)
  })

  it('both arms absorb, and the firing arm harder', () => {
    // The single-bone version moved the firing forearm and nothing else. The
    // clip moves the support elbow 85% as far and rolls both shoulders in.
    expect(RECOIL_SUPPORT_ELBOW / RECOIL_LEAD_ELBOW).toBeGreaterThan(0.6)
    expect(RECOIL_SUPPORT_ELBOW).toBeLessThan(RECOIL_LEAD_ELBOW)
    expect(RECOIL_LEAD_ARM.some((v) => Math.abs(v) > 0.1), 'the shoulder goes with it').toBe(true)
    // Nearly twice what was here before, which is the whole point of measuring.
    expect(RECOIL_LEAD_ELBOW).toBeGreaterThan(0.28)
  })

  it('sampling holds past the end rather than wrapping', () => {
    // A one-shot that overruns must not snap back to its first frame.
    expect(recoilEnv(RECOIL_ENV, 2)).toBe(recoilEnv(RECOIL_ENV, 1))
    expect(RECOIL_TIME).toBeGreaterThan(0.4) // the clip's own length, not the old 0.22
  })
})

// ---------------------------------------------------------------------------
describe('clip application modes', () => {
  const clip = CLIPS.pistolReload!

  it('spineW 0 leaves the spine alone, where spineScale 0 zeroes it', () => {
    // This is the distinction the field exists for. A held weapon is seated in
    // the CHEST frame, so a clip that means "arms only" must not touch the
    // chest — and `spineScale: 0` does touch it, by blending it toward zero.
    const scaled: Angles = { chest: { x: 0.4, y: 0.3, z: 0 }, belly: { x: 0.2, y: 0.15, z: 0 } }
    applyClipToRig(scaled, clip, 0.3, 1, { legW: 0, armW: 0, headW: 0, spineScale: 0 })
    expect(Math.abs(scaled.chest!.x!), 'spineScale 0 flattens the chest').toBeLessThan(0.01)

    const excluded: Angles = { chest: { x: 0.4, y: 0.3, z: 0 }, belly: { x: 0.2, y: 0.15, z: 0 } }
    applyClipToRig(excluded, clip, 0.3, 1, { legW: 0, armW: 0, headW: 0, spineW: 0 })
    expect(excluded.chest!.x, 'spineW 0 leaves it exactly').toBe(0.4)
    expect(excluded.chest!.y).toBe(0.3)
    expect(excluded.belly!.x).toBe(0.2)
  })

  it('addClipToRig adds the clip’s own motion, leaving the base pose under it', () => {
    // The head is the case that forced this: the reload's turn onto the
    // magazine is worth having and its ABSOLUTE head carries the authored
    // idle's standing yaw, which would stop the character looking where the
    // player is aiming for the length of the swap.
    const base = 0.35
    const additive: Angles = { head: { x: 0, y: base, z: 0 }, neck: { x: 0, y: base, z: 0 } }
    addClipToRig(additive, clip, 0.6, 1, { legW: 0, armW: 0, spineW: 0 })
    const absolute: Angles = { head: { x: 0, y: base, z: 0 }, neck: { x: 0, y: base, z: 0 } }
    applyClipToRig(absolute, clip, 0.6, 1, { legW: 0, armW: 0, spineW: 0 })
    // The additive pass moved the head, but kept the base underneath it…
    expect(additive.head!.y).not.toBeCloseTo(base, 3)
    // …and the absolute pass did not: it landed on the clip's value outright,
    // which is exactly the base pose being thrown away.
    expect(Math.abs(absolute.head!.y! - base)).toBeGreaterThan(
      Math.abs(additive.head!.y! - base),
    )
  })

  it('a clip at its own frame 0 adds NOTHING, additively', () => {
    // The identity that makes the mode safe: at rest the layer is a no-op, so
    // a reload that has not started cannot tilt a head.
    const t: Angles = { head: { x: 0.1, y: 0.2, z: -0.05 }, armL: { x: 1, y: 2, z: 3 } }
    addClipToRig(t, clip, 0, 1, { legW: 0, spineW: 0 })
    expect(t.head!.x).toBeCloseTo(0.1, 6)
    expect(t.head!.y).toBeCloseTo(0.2, 6)
    expect(t.armL!.x).toBeCloseTo(1, 6)
    expect(t.armL!.z).toBeCloseTo(3, 6)
  })
})

// ---------------------------------------------------------------------------
describe('a weapon’s own moving parts', () => {
  const FIRE = 1
  const RELOAD = 2
  const ctx = (over: Partial<{ flags: number; action: number; actionSeq: number; dt: number }> = {}) => {
    const move: Record<string, { x: number; y: number; z: number }> = {
      slide: { x: 0, y: 0, z: 0 },
      mag: { x: 0, y: 0, z: 0 },
    }
    const st = { flags: 0, action: 0, actionSeq: 0, ...over }
    return {
      ent: {},
      dt: over.dt ?? 1 / 60,
      move,
      intent: () => ({ state: 0, flags: st.flags, action: st.action, actionSeq: st.actionSeq }),
      _st: st,
    }
  }

  it('the slide travels on a shot and springs home', () => {
    const drive = weaponParts({
      fire: FIRE, reload: RELOAD,
      cycle: { bones: ['slide'], travel: 0.03, time: 0.09 },
    })
    const c = ctx()
    drive(c) // first sight of the weapon: seq recorded, nothing cycles
    expect(c.move.slide!.z).toBe(0)
    // A round leaves — the seq bumps with FIRE on it.
    c._st.action = FIRE
    c._st.actionSeq = 1
    drive(c)
    expect(c.move.slide!.z, 'back on the shot').toBeGreaterThan(0.015)
    // …and home again inside the cycle time, with no overshoot past rest.
    for (let i = 0; i < 8; i++) drive(c)
    expect(c.move.slide!.z, 'home').toBe(0)
  })

  it('a seq bump that is NOT this weapon’s fire id does not cycle it', () => {
    // Action ids are per-def, and a weapon shares the lane with its own reload.
    const drive = weaponParts({
      fire: FIRE, reload: RELOAD,
      cycle: { bones: ['slide'], travel: 0.03, time: 0.09 },
    })
    const c = ctx()
    drive(c)
    c._st.action = RELOAD
    c._st.actionSeq = 1
    drive(c)
    expect(c.move.slide!.z).toBe(0)
  })

  it('the magazine leaves the well while the RELOAD flag is up, and seats after', () => {
    const drive = weaponParts({ fire: FIRE, reload: RELOAD, mag: { bones: ['mag'], drop: 0.14 } })
    const c = ctx()
    drive(c)
    expect(c.move.mag!.y).toBe(0)
    // Flag up: released within the first fifth of a second.
    c._st.flags = WeaponFlags.RELOAD
    for (let i = 0; i < 15; i++) drive(c)
    expect(c.move.mag!.y, 'out of the well').toBeLessThan(-0.1)
    // Held out while the swap runs — this is the window the off hand is away.
    for (let i = 0; i < 15; i++) drive(c)
    expect(c.move.mag!.y).toBeLessThan(-0.1)
    // …and seated again by the end of its own timeline, flag or no flag: the
    // reload's LENGTH is script state and never streams, so the view cannot be
    // told when to finish and runs an authored one instead.
    for (let i = 0; i < 90; i++) drive(c)
    expect(c.move.mag!.y, 'seated').toBe(0)
  })
})

// ---------------------------------------------------------------------------
describe('the mount raise settles', () => {
  it('a rifle coming to the shoulder goes a shade past its seat and comes back', async () => {
    // docs/weapon-hold.md, "still owed": *"The raise is a lerp. `mountBlend`
    // eases linearly into the shoulder. A weapon coming up should overshoot
    // slightly and settle."* An exponential ease arrives and stops, which is
    // what a weightless thing does.
    //
    // Measured on the seat WEIGHT rather than on a drawn position, and that is
    // a correction worth recording: the first version of this test watched the
    // buttplate's distance to the chest and passed with the overshoot clamped
    // OFF, because the sway, the mount lag and the aim blade all move that
    // plate too. A test that cannot fail is not a test.
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const scenario = SCENARIOS.find((sc) => sc.name === 'rifle hold')!
    const stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })
    const mount: number[] = []
    for (let t = 0; t <= 340; t++) {
      stage.stepOne(t)
      if (t >= 236) mount.push(stage.rig.mountBlendOf(stage.pawnId)) // the aim is asked for at 240
    }
    const peak = Math.max(...mount)
    const settled = mount[mount.length - 1]!
    // Past the seat on the way in — which an exponential ease can never do,
    // because it approaches its target from one side and stops.
    expect(peak, 'the weapon goes past its seat').toBeGreaterThan(1.02)
    // …a settle, not a lurch. The clamp is the backstop; the damping is what
    // should actually decide this, and ζ ≈ 0.68 puts it around 7%.
    expect(peak, 'a settle, not a lurch').toBeLessThan(1.1)
    // …and it comes back and STAYS. A spring that keeps ringing is worse than
    // the lerp it replaced.
    expect(settled, 'settles on the seat').toBeGreaterThan(0.995)
    expect(settled, 'and not past it').toBeLessThan(1.005)
    // Monotone in: the plate travels one way to the peak, not in steps.
    const upTo = mount.slice(0, mount.indexOf(peak))
    expect(upTo.every((v, i) => i === 0 || v >= upTo[i - 1]! - 1e-6), 'one clean travel').toBe(true)
    stage.dispose()
  }, 120_000)
})

// ---------------------------------------------------------------------------
describe('the point-shoot stance', () => {
  it('leans into the weapon and drops the head over it', () => {
    // Hip fire had NO body at all: `aimStanceOverlay` keys on `aimBlend`, which
    // is 0 by definition when the trigger is down and the sights are not up, so
    // the pose was a weapon at the waist under a torso doing nothing.
    const t: Record<string, { x?: number; y?: number; z?: number }> = {}
    pointStanceOverlay(t, 1)
    expect(t.chest!.x!, 'the chest tips FORWARD (−x)').toBeLessThan(-0.05)
    expect(t.belly!.x!, 'and the belly takes a share of it').toBeLessThan(0)
    expect(Math.abs(t.belly!.x!), '…a smaller share').toBeLessThan(Math.abs(t.chest!.x!))
    expect(t.head!.x!, 'the head comes down over the barrel').toBeCloseTo(-POINT_HEAD, 5)
    // Squarer than the sighted stance, which is the whole read.
    expect(Math.abs(t.chest!.y! + t.belly!.y!), 'a small blade').toBeCloseTo(POINT_BLADE, 5)
    expect(POINT_BLADE, 'much smaller than the aimed blade').toBeLessThan(0.15)
  })

  it('follows the weapon’s blade SIGN, not its size', () => {
    // A long gun leads with its support shoulder (negative) and a pistol with
    // its firing one. A point-shoot leans the same way it would aim — but by
    // this overlay's own amount, not the weapon's.
    const rifle: Record<string, { x?: number; y?: number; z?: number }> = {}
    pointStanceOverlay(rifle, 1, -0.45)
    const pistol: Record<string, { x?: number; y?: number; z?: number }> = {}
    pointStanceOverlay(pistol, 1, 0.1)
    expect(Math.sign(rifle.chest!.y!)).toBe(-1)
    expect(Math.sign(pistol.chest!.y!)).toBe(1)
    expect(Math.abs(rifle.chest!.y!), 'the big blade did not leak in')
      .toBeCloseTo(Math.abs(pistol.chest!.y!), 6)
  })

  it('scales to zero, so a weapon that is not pointing is untouched', () => {
    const t: Record<string, { x?: number; y?: number; z?: number }> = { chest: { x: 0.3 } }
    pointStanceOverlay(t, 0)
    expect(t.chest!.x).toBe(0.3)
    expect(POINT_LEAN).toBeGreaterThan(0) // …and it is a real lean when it is on
  })
})

// ---------------------------------------------------------------------------
describe('aiming costs mobility', () => {
  it('a pawn moves slower with the sights up', async () => {
    // The loudest thing wrong with a rifle in motion, and it was not an
    // animation bug: the pawn walked its full 4.9 m/s with the weapon
    // shouldered, and at that pace the gait's 1.5 m stride splays the legs
    // nearly straight — a stance nobody could shoot from, under an upper body
    // the mount is holding perfectly still.
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const travel = async (aim: boolean): Promise<number> => {
      const sc: Scenario = {
        name: `travel ${aim}`, group: 'Gear', ticks: 400,
        props: [{ def: 'rifle', pos: [0, 0.3, -2.5] }],
        input: (t) => {
          const fr = neutralInput()
          if (t < 60) return fr
          if (t < 90) { fr.move = [0, 0, -0.5]; return fr }
          if (t === 94) { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1; return fr }
          if (t < 200) return fr
          fr.move = [0, 0, -1]
          if (aim) fr.buttons = Buttons.AIM
          return fr
        },
      }
      const stage = await buildStage(sc, new THREE.Scene(), {
        registry, views: { ...views, player: views.pawn },
      })
      let start = 0
      let end = 0
      for (let t = 0; t <= 395; t++) {
        stage.stepOne(t)
        const rec = stage.world.bodies.get(
          stage.world.entities.get(stage.pawnId)!.partIds.values().next().value!,
        )!
        if (t === 250) start = rec.currPos[2]
        if (t === 390) end = rec.currPos[2]
      }
      stage.dispose()
      return Math.abs(end - start)
    }
    const hip = await travel(false)
    const ads = await travel(true)
    expect(hip, 'the sanity check: it moved at all').toBeGreaterThan(2)
    // Measurably slower, and not merely a rounding difference — the whole point
    // is that the gait drops out of its run band and into its walk one.
    expect(ads / hip, 'aiming is slower').toBeLessThan(0.75)
    expect(ads / hip, '…but still a walk, not a crawl').toBeGreaterThan(0.35)
  }, 200_000)
})
