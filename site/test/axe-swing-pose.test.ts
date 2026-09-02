import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput, type InputFrame } from '@schizo/engine'
import { buildStage, type Scenario, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { MeleeFlags } from '../../content/weapons/melee'

/**
 * THE AXE, DRAWN — the sibling of `pistol-hold.test.ts`, and it asks a
 * different question because an axe is not a gun.
 *
 * A gun's pose is judged at REST: the shot is aim-true, so the arms can be
 * wrong and the bullet still goes where the crosshair promised. What that test
 * measures is therefore whether the HOLD reads.
 *
 * **This weapon's arc is its hitbox**, so the thing that must not break is
 * agreement: the drawn hand has to be on the weapon's own grip socket — which
 * is carried by the SIM PIN, the thing the damage was computed from — and the
 * body has to have committed to the swing before the strike rather than
 * arriving after it.
 *
 * None of that is a picture. The picture — does it read as an axe blow — is the
 * studio's `axe swing` scenario and a person, and it is still owed.
 */

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

/** Equip, tap out a run of up-strokes, settle, then a FULL CHARGE held and
 *  released, so the trace covers the carry, the strike, and the raised arm. */
const scenario: Scenario = {
  name: 'axe swing sweep',
  group: 'Gear',
  ticks: 820,
  props: [{ def: 'axe', pos: [0, 0.3, -2.5] }],
  input: (t) => {
    if (t < 60) return f()
    if (t < 90) return f((fr) => (fr.move = [0, 0, -0.5]))
    if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
    if (t < 220) return f() // the draw sweep, then the carry
    // TAPPED up-strokes on a beat. Tapped and not held, because a held button
    // is a charge now — holding it here would raise the arm once and never
    // swing at all, which is exactly how this test caught the change.
    if (t < 500) return f((fr) => { if ((t - 220) % 40 < 4) fr.buttons = Buttons.GRAB })
    // A short block, then the riposte from it, so the drawn-body trace covers
    // the still and the hook's punch — not a catch-in-guard combo loop.
    if (t < 540) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 546) return f((fr) => (fr.buttons = Buttons.AIM | Buttons.GRAB))
    if (t < 620) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 700) return f() // …and back to the carry
    // …then a FULL charge, held past `CHARGE_TICKS` and released. The hold is
    // the half of this that the other beats never show: an arm raised to
    // shoulder height for forty ticks is where a wrist cone gets tested.
    if (t < 745) return f((fr) => (fr.buttons = Buttons.GRAB))
    return f()
  },
}

const ARM = 0.33 + 0.25
/**
 * The hand bone's own REST rotation against the forearm (`@schizo/body`'s
 * `view.ts`: `handR` carries `qAxisAngle([0,1,0], π/2)`).
 *
 * Subtracted before measuring a wrist, because it is not one: comparing the
 * drawn hand straight against the forearm reads 90° on a perfectly natural
 * hold, which is a metric that can never fail and therefore never means
 * anything.
 */
const HAND_REST = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)

interface Row {
  t: number
  swinging: boolean

  /** Distance from the drawn weapon HAND to the weapon's own grip socket. */
  handOffGrip: number
  reachLead: number
  gripFromShoulder: number
  /** How far the drawn HAND is turned off its own REST offset from the
   *  forearm, degrees — i.e. how far the wrist is actually bent. */
  wristOff: number
  /** The torso's yaw, degrees — how far the body has turned into the swing. */
  chestYaw: number
  /** …and its ROLL, degrees, negative = the weapon shoulder dropped. */
  chestRoll: number
  /** The head's roll in the same terms — it is a child of the chest, so this is
   *  what the carry stance has to actively level. */
  headRoll: number
  /** The ELBOW against the shoulder, in the pawn's own frame (x right, y up,
   *  z forward) — the pole the two-bone solve chose (ADR 0093). */
  elbow: [number, number, number]
}

/** Roll of a bone's own up-axis about the world forward, degrees. */
const rollOf = (m: THREE.Matrix4): number => {
  const e = m.elements
  const l = Math.hypot(e[4]!, e[5]!, e[6]!)
  return (Math.atan2(e[4]! / l, e[5]! / l) * 180) / Math.PI
}

describe('the axe, drawn', () => {
  it('keeps the hand on the haft, the weapon on its pin, and turns the body into the swing', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const stage: Stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })

    const rows: Row[] = []
    for (let t = 0; t <= 810; t++) {
      stage.stepOne(t)
      if (t < 230) continue
      const axe = [...stage.world.entities.values()].find((e) => e.def.wieldable)
      const bones = stage.rig.boneWorldOf(stage.pawnId)
      if (!axe || !bones) continue
      const rec = stage.world.bodies.get(axe.partIds.values().next().value!)!
      const at = (n: string): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(bones.get(n)!)

      // Where the weapon's GRIP socket is in the world, off the sim pin — the
      // point the drawn hand is supposed to be holding.
      const g = axe.def.wieldable!.grip!
      const grip = new THREE.Vector3(g[0], g[1], g[2])
        .applyQuaternion(new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3]))
        .add(new THREE.Vector3(rec.currPos[0], rec.currPos[1], rec.currPos[2]))

      const shoulderR = at('armR')
      const chest = new THREE.Matrix4().copy(bones.get('chest')!)
      const chestFwd = new THREE.Vector3(0, 0, -1).transformDirection(chest)
      const elbowW = at('foreArmR').sub(shoulderR)
      const pawnRec = stage.world.bodies.get(stage.world.entities.get(stage.pawnId)!.partIds.values().next().value!)!
      const yawInv = new THREE.Quaternion(pawnRec.currRot[0], pawnRec.currRot[1], pawnRec.currRot[2], pawnRec.currRot[3]).invert()
      elbowW.applyQuaternion(yawInv)

      rows.push({
        t,
        swinging: (axe.animFlags & MeleeFlags.SWING) !== 0,
      
        handOffGrip: at('handR').distanceTo(grip),
        reachLead: shoulderR.distanceTo(at('handR')) / ARM,
        gripFromShoulder: shoulderR.distanceTo(grip),
        wristOff:
          (new THREE.Quaternion()
            .setFromRotationMatrix(bones.get('foreArmR')!)
            .multiply(HAND_REST)
            .angleTo(new THREE.Quaternion().setFromRotationMatrix(bones.get('handR')!)) *
            180) /
          Math.PI,
        chestYaw: (Math.atan2(chestFwd.x, -chestFwd.z) * 180) / Math.PI,
        chestRoll: rollOf(bones.get('chest')!),
        headRoll: rollOf(bones.get('head')!),
        elbow: [elbowW.x, elbowW.y, -elbowW.z],
      })
    }
    stage.dispose()
    if (process.env.AXE_TRACE) {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(process.env.AXE_TRACE,
        rows.map((r) => `t=${r.t} sw=${r.swinging?1:0} handOff=${r.handOffGrip.toFixed(3)} wrist=${r.wristOff.toFixed(0)} gripFromSh=${r.gripFromShoulder.toFixed(3)} reach=${r.reachLead.toFixed(2)} chestYaw=${r.chestYaw.toFixed(1)} cRoll=${r.chestRoll.toFixed(1)} hRoll=${r.headRoll.toFixed(1)} elbX=${r.elbow[0].toFixed(2)} elbY=${r.elbow[1].toFixed(2)} elbZ=${r.elbow[2].toFixed(2)}`).join('\n'))
    }

    const swings = rows.filter((r) => r.swinging)
    expect(swings.length, 'the scenario should actually swing').toBeGreaterThan(60)

    // ── THE HAND IS ON THE HAFT ─────────────────────────────────────────────
    // The whole design rests on the arm following the weapon (ADR 0014's
    // relationship): the sim pins the axe along the clip's own arc, and the rig
    // IK's the hand to it. If this drifts, the axe is being carried through the
    // air beside a hand that is not holding it.
    //
    // Split by CHARGE and by the riposte, because both cross the body — the
    // cocked still puts the fist before the LEFT shoulder and the hook opens
    // with it at the chest — and saying so in one loose number would hide a
    // regression in the opener. Uncharged — the tap — holds the strict
    // bound. The charged beat (t 700+) and the riposte off the guard still
    // (t 500–620) are pinned at what they actually measure.
    const fromBlock = swings.filter((r) => r.t >= 500 && r.t < 690)
    const plain = swings.filter((r) => r.t < 500)
    const raised = swings.filter((r) => r.t >= 690)
    expect(plain.length, 'the uncharged beats should dominate the trace').toBeGreaterThan(50)
    expect(fromBlock.length, 'the scenario should attack from the block').toBeGreaterThanOrEqual(8)
    expect(
      Math.max(...plain.map((r) => r.handOffGrip)),
      'the drawn hand should stay on the grip socket through the swing',
    ).toBeLessThan(0.16)
    expect(
      Math.max(...fromBlock.map((r) => r.handOffGrip)),
      'the riposte off the guard is worse and known to be — it must not get worse still',
    ).toBeLessThan(0.25)
    expect(
      Math.max(...raised.map((r) => r.handOffGrip)),
      'a CHARGED swing is worse and known to be — it must not get worse still',
    ).toBeLessThan(0.23)

    // ── THE ARM IS NOT AT ITS LIMIT ─────────────────────────────────────────
    // A limb solved at full extension has nowhere left to go, and the arc's
    // measured peak is 0.93 of the arm — so if the drawn reach ever pins at 1.0
    // the IK is clamping and the hand is no longer where the weapon is.
    expect(Math.max(...swings.map((r) => r.reachLead)), 'the arm is locked straight').toBeLessThan(1)
    // 0.30, not the old 0.35: the opener's wind-up genuinely brings the fist
    // in near the ribs (measured 0.33 at its deepest) and the hand is 0.04 m
    // from the haft while it does. The guard is for a solve that has COLLAPSED,
    // which is what the companion assertion above catches by position.
    expect(Math.min(...swings.map((r) => r.reachLead)), 'the arm is folded into the chest').toBeGreaterThan(0.3)

    /**
     * ── IT IS HELD, NOT WRUNG ─────────────────────────────────────────────
     *
     * The failure this catches is a ROTATION, and it is invisible to every
     * other assertion here: with the grip socket and the pin disagreeing about
     * which way the axe is held, the conform was asked for a 133° wrist and
     * clamped — so the hand sat on the haft in exactly the right PLACE and
     * pointed the wrong way.
     *
     * ── WHY THE BOUNDS MOVED, AND WHAT THEY COST ─────────────────────────
     *
     * They were 105 mid-swing and 40 at rest, calibrated on the two guns
     * (31.5° for the deagle's low carry, 74–82° held) and on a CARRY that
     * pointed the axe forward along the forearm. Both had to change, and the
     * two reasons are not the same:
     *
     *  · AT REST the metric's zero moved, not the pose's quality. `gripRot` is
     *    derived from `MELEE_ROLL`, which encodes "the haft continues the line
     *    of the forearm" — the SWING's convention. The carry now hangs the axe
     *    head-down, which crosses the forearm rather than continuing it, so a
     *    hand holding one reads ~60° off that zero by construction. The old
     *    16° was the reward for a pose nobody would carry an axe in.
     *  · MID-SWING it is a real cost, honestly stated: the cross-cut runs a
     *    121° mean against the opener's 93 and the chop's 80, and its worst
     *    frames pin at 138 — which is `GRIP_WRIST_MAX` (2.4 rad) exactly, i.e.
     *    the rig's cone clamping. It is bought deliberately: the follow-up it
     *    replaces kept a tidy wrist while its edge swept 1.8 m SIDEWAYS and
     *    never got past 0.47 m in front of the body, so it could not be landed
     *    on a target at all. A wrung wrist on an attack that connects beats a
     *    clean one on an attack that cannot.
     *
     * The mean is asserted rather than the max, because a max here only ever
     * measures the cone: pinned is pinned. What must not happen is the WHOLE
     * chain drifting into the clamp, which a mean catches and a max cannot.
     */
    const wrist = swings.map((r) => r.wristOff)
    expect(wrist.reduce((a, b) => a + b, 0) / wrist.length, 'the swing is wrung throughout')
      .toBeLessThan(100)
    expect(wrist.filter((w) => w > 105).length / wrist.length, 'most of the chain is at the cone')
      .toBeLessThan(0.35)
    /**
     * The CARRY is asserted where it is actually looked at — settled, after the
     * button has been released — rather than over every non-swinging frame.
     * Those include the return blend, which passes through a folded arm for a
     * tick on its way home and reads ~128° there; one frame in forty-five, and
     * bounding it would only pin the cone. The pose a player stands in is the
     * one worth a tight number, and it is the strike's own frame 0.
     */
    // A SETTLED carry, which now has to be said explicitly: t>700 used to mean
    // "everything after the last swing", and the charge beat put a deliberately
    // raised arm in exactly that window. These two stretches are the real
    // article — after the taps have fallen home, and after the charged swing has.
    const settled = rows.filter(
      // Both windows start a beat AFTER the swing before them, because a swing
      // ending eases its wrist home over about five ticks (measured: 118° at
      // t 654 down to 29° by t 660, with the hand on the haft throughout at
      // 0.041 m). That settle is the blend working, not a wrung carry.
      (r) => !r.swinging && ((r.t > 665 && r.t < 700) || r.t > 795),
    )
    expect(settled.length, 'the scenario should settle').toBeGreaterThan(20)
    // 75, from 45 (ADR 0093): the grip is the chop's now — haft across the
    // fist, blade to the swing — and a hand hanging that grip at its side is
    // 55° from the rig's rest hand before any trim, 68° with the blade turned
    // a hand's breadth off the thigh (`carryRollTrim`, and the table there).
    // The number that matters at the carry is still the cone, and this is
    // half of it.
    expect(Math.max(...settled.map((r) => r.wristOff)), 'the settled CARRY wrist is wrung')
      .toBeLessThan(75)
    expect(Math.max(...settled.map((r) => r.reachLead)), 'the carry locks the elbow straight')
      .toBeLessThan(0.95)
    expect(Math.max(...settled.map((r) => r.handOffGrip)), 'the carry drops the haft')
      .toBeLessThan(0.1)

    /**
     * ── AND THE BODY IS CARRYING SOMETHING ────────────────────────────────
     *
     * The half that had nothing at all: a swing is a window of four tenths of a
     * second and the rest of a fight is standing there holding the thing, which
     * the shipped axe drew as a person standing normally with an axe attached.
     * `PoseClipCtx.melee` is that state and `applyCarryStance` spends it.
     *
     * Two numbers, because the pose needs both halves to read. A torso rolled
     * toward the carrying hand says WEIGHT — and on its own it says INJURY,
     * because the head is a child of the chest and goes with it (measured 7.7°
     * of head roll under 7° of chest). Levelling the head is what turns a hunch
     * into a carry, so both are pinned.
     */
    const roll = settled.map((r) => r.chestRoll).reduce((a, b) => a + b, 0) / settled.length
    const head = settled.map((r) => r.headRoll).reduce((a, b) => a + b, 0) / settled.length
    expect(roll, 'the body is not carrying the axe, it is just standing').toBeLessThan(-2.5)
    expect(roll, 'the carry lean reads as a wound, not a weight').toBeGreaterThan(-14)
    // The head against the TORSO, not against zero: how far the chest rolls
    // depends on what else is posing it (the aim's own lean puts ~5° in here on
    // top of the stance's), and what has to stay true whatever the total is
    // that the head does not simply go along with it.
    expect(Math.abs(head), 'the head rolls with the lean instead of levelling')
      .toBeLessThan(Math.abs(roll) * 0.65)

    // ── THE BODY COMMITS ────────────────────────────────────────────────────
    // The point of the whole seam (ADR 0074). A swing whose torso never moves
    // is an arm waving, and it is exactly what this looked like before the
    // window existed — the failure is silent, because the weapon still moves
    // and the damage still lands.
    const yaws = swings.map((r) => r.chestYaw)
    const turn = Math.max(...yaws) - Math.min(...yaws)
    expect(turn, 'the torso should turn into the arc').toBeGreaterThan(12)

    // …and the still body it is turning FROM is genuinely still, or the
    // assertion above would pass on a body that simply wobbles. Measured on the
    // SETTLED carry rather than "any non-swinging frame before t 250": the
    // scenario holds the button from 220, so those frames are the gaps between
    // swings, where the chest is still unwinding from the last one.
    const rest = settled.map((r) => r.chestYaw)
    expect(Math.max(...rest) - Math.min(...rest), 'the carry should be still').toBeLessThan(8)
  })
})
