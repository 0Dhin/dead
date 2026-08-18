import { SEVER_PARTS, pawnView } from '@schizo/body'
import { AnimAction } from '@schizo/engine'
import attack1Url from './attack1.mp3?url'
import deathUrl from './death.mp3?url'
import hurtUrl from './hurt.mp3?url'
import type { ViewDef } from '@schizo/client/def'
import { CORPSE_LINGER, FADE_TICKS, LIMB_LINGER } from './entity'

/**
 * The zombie wears the stock prim-bone biped — same rig, same procedural
 * walk/flinch/ragdoll — recolored entirely by the def's colorSlots (the rot
 * palette lives in entity.ts beside the rest of the body). No avatar: a prim
 * person gone wrong reads better than a draped character here.
 */
const base = pawnView()

const FLINCH_IDS = Array.from(
  { length: 24 },
  (_, i) => AnimAction.FLINCH_BASE + i,
)

/**
 * THE DISSOLVE — which of this body's bones are going, and how far along.
 *
 * The sim half (entity.ts `retire`) owns the CLOCK and nothing else: it counts
 * ticks a corpse or a severed limb has spent at rest, and never moves or hides
 * anything. This is the other half, and it is render code reading replicated
 * counters — every client already has them, so the fade costs nothing on the
 * wire and cannot disagree between replicas.
 *
 * A limb runs its OWN clock, ahead of the body it came off: shoot an arm off a
 * zombie that then walks away, and the arm dissolves while the zombie is still
 * hunting you. That is the case a whole-entity fade could not express, and the
 * reason this is a function returning per-bone numbers rather than a spec.
 *
 * Returning `null` — the answer for every zombie that is alive and intact,
 * which is nearly all of them at any moment — is the cheap path: the renderer
 * writes nothing at all.
 */
const fadeAt = (t: number, linger: number): number => {
  if (t <= linger) return 1
  const f = 1 - (t - linger) / FADE_TICKS
  return f < 0 ? 0 : f
}

const fade: NonNullable<ViewDef['fade']> = (ent) => {
  const st = (ent as { state?: ZombieFadeState }).state
  if (st === undefined) return null

  // The whole corpse, once it is one. `gone` only leaves 0 after the body has
  // come to rest, so a ragdoll still tumbling is drawn solid.
  if (st.health === 0 && st.gone > CORPSE_LINGER) return fadeAt(st.gone, CORPSE_LINGER)

  // …otherwise only what has come OFF it. `severed` is usually empty, and an
  // empty check here is what keeps an untouched horde free.
  const severed = st.doll?.severed
  if (severed === undefined || severed.length === 0) return null
  let out: Record<string, number> | null = null
  for (const joint of severed) {
    const t = st.limbGone?.[joint] ?? 0
    if (t <= LIMB_LINGER) continue
    const f = fadeAt(t, LIMB_LINGER)
    out ??= {}
    // SEVER_PARTS is the same table the sim cut the joint with, so the bones
    // that fade are exactly the parts that left — no second list to drift.
    for (const name of SEVER_PARTS[joint] ?? []) out[name] = f
  }
  return out
}

/** Only what the driver above reads. Replicated state, so this is a contract
 *  with entity.ts rather than a private view of it. */
interface ZombieFadeState {
  health: number
  gone: number
  limbGone?: Record<string, number>
  doll?: { severed: string[] }
}

export default {
  ...base,
  fade,
  // No traversal modules (ADR 0005 — moves are content's line to delete):
  // the sim never enters hang/vault/wallrun, so the bundle carries none.
  rig: {
    ...base.rig!,
    moves: [],
    // Every one of them walks differently (docs/horde-procgen.md A5). A crowd
    // of generated bodies otherwise marches in PERFECT unison — every rig
    // starts its gait phase at 0 — which is the strongest "these are copies"
    // tell a horde has, and the bodies are already generated, so their gaits
    // can be too. Phase, stride length and a slight personal limp, all from
    // the entity id: no authoring, no state, nothing on the wire. Opt-in per
    // def precisely so the goldens' pawn keeps its authored walk.
    signature: true,
    // The eyes go red — the one bone-table override; everything else the
    // rot palette (entity.ts colorSlots) already recolors.
    //
    // BRIGHTER since the world went dark. Bone colours are lit by the scene
    // like any other surface (there is no emissive channel per bone), so at
    // night a 0xb01818 eye was simply a black eye: the moon's fill is 0.22
    // and 0.69 red × 0.22 is nothing. 0xff2a2a puts them at the top of the
    // range the fill can reach, so they hold a dull ember in moonlight and
    // FLARE when a headlight sweeps across the face — which is the read we
    // want, since the beam finding eyes in the dark is the whole scare.
    bones: {
      ...base.rig!.bones,
      eyeL: { ...base.rig!.bones.eyeL, color: 0xff2a2a },
      eyeR: { ...base.rig!.bones.eyeR, color: 0xff2a2a },
    },
  },
  audio: {
    // Swipe landed — entity.ts fires triggerAnim(1) when the windup completes
    attack: { src: attack1Url, refDistance: 8, volume: 0.8, onAction: 1 },
    // Death — entity.ts fires triggerAnim(2) on the 0-crossing
    death: { src: deathUrl, refDistance: 12, volume: 0.9, onAction: 2 },
    // Hurt — flinch block (ids 8..31) plays one hurt sound
    hurt: { src: hurtUrl, refDistance: 6, volume: 0.75, onAction: FLINCH_IDS },
  },
} satisfies ViewDef
