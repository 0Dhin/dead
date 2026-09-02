import { box, cylinder } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { BLACK_DEEP, STEEL, STEEL_DARK } from '../kit'
import { ACTION_BLUNT, ACTION_HEAVY, ACTION_IMPACT, ACTION_SWING } from './entity'
import heavyUrl from './heavy.wav?url'
import hitUrl from './hit.wav?url'

// Hickory — the axe's own, like the rifle's WOOD. The shared kit is gunmetal,
// and a haft is the one part of this weapon that is not metal at all.
//
// Darker and greyer than the first pass (0x8a6a45), which sat almost exactly on
// the pawn's own forearm tone: once the axe hangs at the side, a haft the colour
// of the arm holding it is a haft nobody can see.
const HAFT = 0x6f5335
const HAFT_DARK = 0x2f241a

/**
 * The axe's looks: a wood-and-steel build as a static skin riding the hidden
 * sim box.
 *
 * Local frame is the weapon's own (entity.ts): the haft runs along +Y with the
 * head at the top and the cutting face looking along −Z. Cylinders are y-axis
 * prims, so the haft needs no rotation at all — which is the small practical
 * reason this frame is the right one for a hafted weapon and the guns' −Z
 * barrel convention is not.
 *
 * ── ONE BIT, AND WHAT IT COSTS ────────────────────────────────────────────
 *
 * The head has been mirrored, single, mirrored again and now single, and every
 * move was the same fact seen from a different side.
 *
 * An UP-stroke and a DOWN-stroke travel in opposite directions, so the face
 * that leads one trails the other — swept SIGNED over every descending stretch
 * in the bank, not one scores positive at the roll the up-cut wants. Two
 * cutting faces make the sign stop mattering and both read 0.99; ONE face means
 * choosing, and `melee.MELEE_ROLL` is where that choice is recorded: the chop
 * cuts, the up-stroke leads with its poll.
 *
 * This is the shape, and the cost is stated rather than hidden. A mirrored head
 * is a mirrored SILHOUETTE — from the front a stick with a plate on top, from
 * any angle a mallet — and an axe that cannot say which way it faces is not
 * worth a blade orientation nobody can see anyway.
 *
 * Each bit is a throat plus a flared blade, because three stacked plates read
 * as a fork at fighting distance and a flare has to have mass to be a flare.
 */
export default {
  rig: {
    pose: 'static',
    hideParts: ['body'],
    // No `partMotion`: an axe has no slide, no bolt and no magazine. The whole
    // weapon moves, which is the pin's job, not a bone driver's.
    bones: {
      // The haft, in two tones: bare wood up top where the head is wedged on,
      // a darker wrapped grip where the hand actually closes. Thicker than a
      // real hickory handle by a few millimetres — at the distance a player
      // fights from, a scale-accurate 3.5 cm haft is a hairline.
      haft: { geom: cylinder(0.62, 0.023), pivot: [0, -0.05, 0], offset: [0, 0, 0], color: HAFT },
      grip: { geom: cylinder(0.19, 0.028), pivot: [0, -0.275, 0], offset: [0, 0, 0], color: HAFT_DARK },
      // A proud butt swell — what stops a one-handed axe leaving the hand, and
      // the thing that reads as "gripped near the end" from across a room.
      knob: { geom: cylinder(0.03, 0.035), pivot: [0, -0.378, 0], offset: [0, 0, 0], color: HAFT_DARK },
      // The steel collar the head is wedged onto, seated DOWN into the wood so
      // there is no float gap at the joint.
      collar: { geom: cylinder(0.055, 0.034), pivot: [0, 0.242, 0], offset: [0, 0, 0], color: STEEL_DARK },
      // The eye: the head's body, wrapped around the haft. Deliberately the
      // SMALLEST part of the head vertically — everything below flares out of
      // it, and a flare is only a flare against something narrower.
      eye: { geom: box(0.062, 0.12, 0.07), pivot: [0, 0.30, 0], offset: [0, 0, 0], color: STEEL_DARK },
      // THE BIT, in two steps: a throat off the eye, then a blade that flares
      // to more than twice the eye's height. The step is what makes the profile
      // read as an axe rather than as a block on a stick — a single box of the
      // same bulk reads as a mallet from every angle that is not dead side-on.
      throat: { geom: box(0.05, 0.17, 0.085), pivot: [0, 0.31, -0.068], offset: [0, 0, 0], color: STEEL_DARK },
      bit: { geom: box(0.044, 0.28, 0.1), pivot: [0, 0.315, -0.155], offset: [0, 0, 0], color: STEEL },
      // The POLL — the blunt hammer back. Small against the bit on purpose:
      // the ASYMMETRY is the thing that says which end cuts, and it says it
      // from behind and from above as well as from the side.
      poll: { geom: box(0.062, 0.09, 0.055), pivot: [0, 0.30, 0.058], offset: [0, 0, 0], color: STEEL_DARK },
      // A dark wedge in the crown, where the haft is split and pinned.
      wedge: { geom: box(0.034, 0.016, 0.055), pivot: [0, 0.372, 0], offset: [0, 0, 0], color: BLACK_DEEP },
    },
  },
  /**
   * A swing and a hit, on the weapon's own action lane — so a teammate's axe is
   * audible for free, exactly as a teammate's gun is.
   *
   * The SWING and the HIT are separate sounds on separate ids, and that is the
   * point rather than a detail: a whiff that sounds like a kill is the worst
   * lie a melee weapon tells, and the two ids let the ear tell them apart
   * before the eye has. Synthesized placeholders — an air whoosh, a heavier
   * one, and a wet crack over a low body (see ASSETS.md).
   *
   * Four ids since ADR 0089: the heavy's swing is the same whoosh, louder and
   * steadier, and a BLUNT landing (the poll, the flat, a cut that led with its
   * back) is the crack with its wet half turned down. Both are placeholders
   * standing where a real thud and a real chop belong.
   */
  audio: {
    swing: { src: heavyUrl, rateJitter: 0.06, refDistance: 11, volume: 0.65, onAction: ACTION_SWING },
    heavy: { src: heavyUrl, rateJitter: 0.03, refDistance: 13, volume: 0.85, onAction: ACTION_HEAVY },
    hit: { src: hitUrl, rateJitter: 0.09, refDistance: 14, volume: 0.9, onAction: ACTION_IMPACT },
    blunt: { src: hitUrl, rateJitter: 0.14, refDistance: 12, volume: 0.6, onAction: ACTION_BLUNT },
  },
  /**
   * What a landed axe blow looks and feels like.
   *
   * `tracer: false` is the load-bearing line (ADR 0074). The whole rest of the
   * chord — the impact burst, the flesh bleed, the hitmarker, the kill confirm,
   * the camera punch, the rumble — is keyed off the generic weapon shot record,
   * so recording a hit buys all of it. What an axe must NOT also get is a
   * bullet streak leaving its haft and a muzzle flash on its blade.
   *
   * And no `kick.pitch`/`yaw`: those write the real look accumulator, which is
   * recoil the player fights back down. A melee hit should PUNCH, not walk your
   * aim off the next zombie — so the whole camera share is the involuntary FOV
   * flinch, and it is a big one.
   */
  shot: {
    tracer: false,
    kick: { fov: 2.4 },
    rumble: { strong: 0.6, weak: 0.35, ms: 120 },
  },
} satisfies ViewDef
