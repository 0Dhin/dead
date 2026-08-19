/**
 * THE ZOMBIE VIEW, once — the render half every zombie shares.
 *
 * A CATEGORY RENDER MODULE, the counterpart to `kit.ts`, `waves.ts` and
 * `corpse.ts` beside it. It exists for two reasons that arrived together:
 *
 * · FOUR COPIES OF ONE FILE. `zombie/view.ts` and the three variants were the
 *   same 36 lines with a different `.vrm` and a different eye colour — the
 *   24-entry FLINCH_IDS table four times, the rig override the avatar path
 *   depends on four times, three audio entries with their refDistance and
 *   volume numbers four times. Only the normal zombie ever got the dissolve
 *   wiring, so a variant corpse would simply have vanished.
 *
 * · NINE `portable-ok` ESCAPES. The variants reached `../zombie/attack1.mp3`
 *   and friends — every use of that escape hatch in the repo, against a rule
 *   (P5) that says expect to almost never need it. `cp -r` a variant folder
 *   into another site and it failed on an unresolved sibling path, which is
 *   precisely the guarantee P1 exists to give. The three shared clips now live
 *   beside this file, at the category level, so nothing reaches sideways.
 *
 * The `.view.ts` suffix is load-bearing: it puts this file in the RENDER domain
 * (`packages/engine/src/check/main.ts`), which is what lets it import assets at
 * all. `corpse.ts` next door is sim domain and owns the clock; this owns the
 * curve that draws it.
 */

import { SEVER_PARTS, pawnView } from '@schizo/body'
import { AnimAction } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { CORPSE_LINGER, LIMB_LINGER, fadeAt } from './corpse'

import attack1Url from './attack1.mp3?url'
import deathUrl from './death.mp3?url'
import hurtUrl from './hurt.mp3?url'

/** The flinch block (ids 8..31) — one hurt sound answers any of them. */
const FLINCH_IDS = Array.from({ length: 24 }, (_, i) => AnimAction.FLINCH_BASE + i)

/** Only what the fade driver reads. Replicated state, so this is a CONTRACT
 *  with the entity rather than a private view of it — both brains write these
 *  four fields and this file is the reason they must keep doing so. */
interface ZombieFadeState {
  health: number
  gone: number
  limbGone?: Record<string, number>
  doll?: { severed: string[] }
}

/**
 * THE DISSOLVE — which of this body's bones are going, and how far along.
 *
 * The sim half (`corpse.ts` `retire`) owns the CLOCK and nothing else: it
 * counts ticks a corpse or a severed limb has spent at rest, and never moves or
 * hides anything. This is the other half, and it is render code reading
 * REPLICATED counters — every client already has them, so the fade costs
 * nothing on the wire and cannot disagree between replicas.
 *
 * A limb runs its OWN clock, ahead of the body it came off: shoot an arm off a
 * zombie that then walks away and the arm dissolves while the zombie is still
 * hunting you. That is the case a whole-entity fade could not express, and the
 * reason this returns per-bone numbers rather than one.
 *
 * Returning `null` — the answer for every zombie that is alive and intact,
 * which is nearly all of them at any moment — is the cheap path: the renderer
 * writes nothing at all.
 */
export const zombieFade: NonNullable<ViewDef['fade']> = (ent) => {
  const st = (ent as { state?: ZombieFadeState }).state
  if (st === undefined) return null

  // The whole corpse, once it is one. `gone` only leaves 0 after the body has
  // come to rest, so a ragdoll still tumbling is drawn solid.
  if (st.health === 0 && st.gone > CORPSE_LINGER) {
    const body = fadeAt(st.gone, CORPSE_LINGER)
    const severed = st.doll?.severed
    if (severed === undefined || severed.length === 0) return body
    // A limb that already finished its own, faster clock must not be RAISED
    // back to the body's value — the corpse fade starts later and would snap a
    // dissolved arm back to nearly solid. Whole-body number, floored per bone
    // by whatever that bone had already reached.
    const out: Record<string, number> = {}
    for (const joint of severed) {
      const f = fadeAt(st.limbGone?.[joint] ?? 0, LIMB_LINGER)
      for (const name of SEVER_PARTS[joint] ?? []) out[name] = Math.min(body, f)
    }
    return { ...out, ...allOthers(body, out) }
  }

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

/** Every bone the severed map did NOT name, at the body's own fade. The map
 *  form is exhaustive — a bone it omits is drawn solid — so a corpse with one
 *  arm off has to say something about the other twelve. */
const allOthers = (body: number, named: Record<string, number>): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const name of BONE_NAMES) if (named[name] === undefined) out[name] = body
  return out
}

const BONE_NAMES: readonly string[] = Object.keys(pawnView().rig!.bones)

export interface ZombieSkin {
  /** The `.vrm` this variant wears. */
  avatarUrl: string
  /** Eye tint. BRIGHT, because bone colours are lit by the scene like any
   *  other surface and the moon's fill is 0.22 — a dull red eye is a black eye
   *  at night. At the top of the range the fill can reach they hold an ember in
   *  moonlight and FLARE when a headlight sweeps the face, which is the whole
   *  scare. */
  eyeColor: number
}

/**
 * The shared zombie view. Every zombie in the kit is this plus a skin.
 *
 * Not `satisfies ViewDef` on the way out, because callers spread it and add
 * their own keys; each variant's `view.ts` carries the annotation instead, so
 * the type is still checked exactly once per def.
 */
export function zombieView(skin: ZombieSkin): ViewDef {
  const base = pawnView()
  return {
    ...base,
    fade: zombieFade,
    // No traversal modules (ADR 0005 — moves are content's line to delete):
    // the sim never enters hang/vault/wallrun, so the bundle carries none.
    rig: {
      ...base.rig!,
      moves: [],
      // Every one of them walks differently (docs/horde-procgen.md A5). A crowd
      // of generated bodies otherwise marches in PERFECT unison — every rig
      // starts its gait phase at 0 — which is the strongest "these are copies"
      // tell a horde has. Phase, stride and a slight personal limp, all from the
      // entity id: no authoring, no state, nothing on the wire. Opt-in per def
      // precisely so the goldens' pawn keeps its authored walk.
      signature: true,
      bones: {
        ...base.rig!.bones,
        eyeL: { ...base.rig!.bones.eyeL, color: skin.eyeColor },
        eyeR: { ...base.rig!.bones.eyeR, color: skin.eyeColor },
      },
    },
    avatar: { src: skin.avatarUrl },
    audio: {
      // Swipe landed — the brain fires triggerAnim(1) when the windup completes.
      attack: { src: attack1Url, refDistance: 8, volume: 0.8, onAction: 1 },
      // Death — triggerAnim(2) on the 0-crossing, the same edge that reports
      // the kill to the wave ledger.
      death: { src: deathUrl, refDistance: 12, volume: 0.9, onAction: 2 },
      // Hurt — the flinch block plays one hurt sound.
      hurt: { src: hurtUrl, refDistance: 6, volume: 0.75, onAction: FLINCH_IDS },
    },
  }
}
