import type { PartMotionCtx } from '@schizo/client/def'
import { WeaponFlags } from './kit'

/**
 * A WEAPON'S OWN MOVING PARTS — the slide, the bolt, the magazine.
 *
 * Render domain (`.view.ts`), which is the whole reason this is not in
 * `kit.ts`: that file is reached from every `entity.ts` and is therefore inside
 * the determinism domain, where the clocks and the `Math.*` below are banned.
 * Same category, same folder level, opposite side of the seam.
 *
 * ── WHAT THIS EXISTS TO FIX ───────────────────────────────────────────────
 *
 * `ACTION_FIRE` and `ACTION_RELOAD` drove audio and nothing else. The rifle has
 * modelled `bolt`, `knob`, `mag` and `magPlate` bones and the deagle a whole
 * `slide` assembly, and not one of them had ever moved — the guns fired and
 * reloaded as solid lumps. Cycling them is the oldest read in the genre and
 * costs a clock per weapon.
 *
 * ── HOW IT IS DRIVEN, AND WHY THAT MATTERS ────────────────────────────────
 *
 * Off the REPLICATED lanes only (`PartMotionCtx.intent`): the one-shot action
 * seq for the shot, the level flag for the reload. So a teammate's slide cycles
 * and their magazine drops, which is more than the body's recoil manages — that
 * still reads the holder's own `shotTick` and stops at the edge of the local
 * client.
 *
 * ── THE MAGAZINE'S TIMING IS THE VIEW'S OWN, AND HAS TO BE ────────────────
 *
 * A reload's LENGTH is script state on the holder and never streams (ADR 0031
 * put the flag on the wire precisely because the countdown could not go). So
 * the magazine runs a fixed authored timeline off the flag's rising edge and
 * simply stays seated if the weapon's own countdown outlasts it. The windows
 * below are set against the pawn's fetch (`content/pawn/gun-clips.view.ts`):
 * the off hand bottoms out at the belt around 0.26 s and is back at the magwell
 * by 0.58, so the well is empty exactly while the hand is away from it.
 */

/** Slide/bolt travel: snap back on the shot, spring home. */
export interface CycleSpec {
  /** Bones that travel together — a slide carries its serrations and its port. */
  bones: readonly string[]
  /** How far back, in metres. A weapon's local −z is its muzzle, so this is +z. */
  travel: number
  /** Seconds to return. The trip BACK is not timed: it is one frame, because
   *  that is what a recoiling slide does and anything slower reads as syrup. */
  time: number
}

/** The magazine leaving its well and coming back. */
export interface MagMoveSpec {
  bones: readonly string[]
  /** How far it drops, in metres — down is −y in every weapon here. */
  drop: number
}

/** Seconds for the magazine to release, and to seat again. The pair straddles
 *  the pawn's own fetch: out before the hand reaches the belt, back as the hand
 *  returns to the magwell. */
const MAG_OUT_S = 0.18
const MAG_AWAY_S = 0.55
const MAG_IN_S = 0.3

/**
 * Build a `RigDef.partMotion` driver for one weapon.
 *
 * Scratch lives in the closure rather than on the ctx: one weapon def is one
 * driver, and a wielded weapon is one entity. (A world with two of the same gun
 * lying about would share this clock — they are static props at rest and
 * nothing is animating them, so it costs nothing until somebody picks up two
 * rifles at once, which this kit cannot do.)
 */
export function weaponParts(spec: {
  fire: number
  reload: number
  cycle?: CycleSpec
  mag?: MagMoveSpec
}): (c: PartMotionCtx) => void {
  let seenSeq = -1
  let cycleT = -1 // seconds since the shot, or -1 for idle
  let reloadT = -1
  let wasReloading = false
  return (c: PartMotionCtx): void => {
    const it = c.intent()

    if (spec.cycle) {
      // The one-shot lane: a bumped seq with our FIRE id on it is a round gone.
      if (it.actionSeq !== seenSeq) {
        if (it.action === spec.fire && seenSeq >= 0) cycleT = 0
        seenSeq = it.actionSeq
      }
      let back = 0
      if (cycleT >= 0) {
        cycleT += c.dt
        if (cycleT >= spec.cycle.time) cycleT = -1
        // Linear home rather than eased: a recoil spring is a hard return, and
        // an ease-out here reads as the slide floating shut.
        else back = spec.cycle.travel * (1 - cycleT / spec.cycle.time)
      }
      for (const b of spec.cycle.bones) {
        const m = c.move[b]
        if (m) m.z = back
      }
    }

    if (spec.mag) {
      const reloading = (it.flags & WeaponFlags.RELOAD) !== 0
      if (reloading && !wasReloading) reloadT = 0
      wasReloading = reloading
      let drop = 0
      if (reloadT >= 0) {
        reloadT += c.dt
        if (reloadT < MAG_OUT_S) drop = reloadT / MAG_OUT_S
        else if (reloadT < MAG_AWAY_S) drop = 1
        else if (reloadT < MAG_AWAY_S + MAG_IN_S) drop = 1 - (reloadT - MAG_AWAY_S) / MAG_IN_S
        else reloadT = -1
      }
      for (const b of spec.mag.bones) {
        const m = c.move[b]
        // Exact zero at rest rather than `-0`, the same snap-the-tails habit the
        // guns' own eases keep: a seated magazine should compare equal to
        // seated, not to a signed zero that happens to render the same.
        if (m) m.y = drop === 0 ? 0 : -spec.mag.drop * drop
      }
    }
  }
}
