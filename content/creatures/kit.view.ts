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
import { AnimAction, AnimFlags } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { CORPSE_LINGER, LIMB_LINGER, fadeAt } from './corpse'
import type { ZombieSpeedRow } from './speeds'

import attack1Url from './attack1.mp3?url'
import attack2Url from './attack2.mp3?url'
import attack3Url from './attack3.mp3?url'
import deathUrl from './death.mp3?url'
import hurtUrl from './hurt.mp3?url'
import { makeZombieGait } from './clip-gait.view'
import { bakedAction } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'
import { ZOMBIE_ACTION } from './zombie-brain'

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
  // empty check here is what keeps an untouched horde free. Empty can also
  // mean WE ARE A REPLICA (ADR 0040): script state never rides the state
  // lane, so in a match every client's copy of this zombie carries its spawn
  // defaults forever — health 100, gone 0, severed [] — and both branches
  // above are dead code there. The derived path reads only what a replica
  // actually has: the DEAD anim flag and the joints the detach ops dropped.
  const severed = st.doll?.severed
  if (severed === undefined || severed.length === 0) return replicaFade(ent, st)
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

/** What the replica path reads off an entity instance — all replicated:
 *  `animFlags` rides the state lane, `joints` is maintained by detach OPS
 *  (which reach every replica, always), `def.joints` is the spawn-time doll
 *  table the missing-joint check is measured against. */
interface ReplicaEnt {
  animFlags?: number
  joints?: Map<string, unknown>
  def?: { joints?: Record<string, unknown> }
}

/** Wall-clock start of each replica corpse's dissolve (first frame the DEAD
 *  flag was seen), and of each derived severed limb's (first frame its joint
 *  was seen missing). Keyed on the ENTITY INSTANCE — one per entity per
 *  world for its whole life, so despawn garbage-collects the clock and two
 *  worlds (studio + game under HMR) can never share one. */
const deadSince = new WeakMap<object, number>()
const limbSince = new WeakMap<object, Map<string, number>>()

/** performance.now() in sim-tick units, so the clocks below can feed the
 *  same fadeAt curves the sim path uses. Render domain — wall clock is fine
 *  here, and the 60 is TICK_RATE's value without making a render file import
 *  a sim constant for a unit conversion. */
const nowTicks = (): number => performance.now() * 0.06

/**
 * THE REPLICA'S DISSOLVE (ADR 0040) — the derived twin of the two script-state
 * branches above, for the match client where that state is frozen at spawn
 * defaults. Reads only replicated facts: the DEAD anim flag (level, set by the
 * dying brain every corpse tick) and doll joints the detach ops removed. Each
 * runs a local wall clock from first observation through the SAME fadeAt
 * curves, so solo and match dissolve on the same slopes.
 *
 * Two stated approximations, both bounded by the curves' own linger windows:
 * the corpse clock starts at death OBSERVED rather than at rest (the sim's
 * rest gate needs part velocities a fade driver doesn't have), so a body that
 * tumbles for a while fades that much earlier than the hub's ledger — hidden
 * by CORPSE_LINGER (1.5 s) for any ordinary tumble, and the despawn op still
 * ends things at the hub's exact tick everywhere. And both clocks tick in
 * wall time, which under a long tab-hide runs ahead of the paused sim —
 * acceptable for a fade whose end state (invisible) is where it was heading
 * anyway.
 *
 * GUARDED to be unreachable on the holder: `dead` requires the flag WITH
 * health still at its spawn value (the brain zeroes health before ever
 * setting the flag, so that pair is the replica's frozen-state signature),
 * and this function is only called at all when `severed` is empty. Solo
 * keeps the exact script-clocked paths, bit for bit.
 */
const replicaFade = (ent: unknown, st: ZombieFadeState): number | Record<string, number> | null => {
  const e = ent as ReplicaEnt
  // Severed limbs, derived: a SEVER_PARTS joint the def declared that the
  // instance no longer has was detached by an op this replica applied.
  let limbs: Record<string, number> | null = null
  const defJoints = e.def?.joints
  if (defJoints !== undefined && e.joints !== undefined) {
    for (const key of Object.keys(SEVER_PARTS)) {
      if (defJoints[key] === undefined || e.joints.has(key)) continue
      let m = limbSince.get(e as object)
      if (m === undefined) {
        m = new Map()
        limbSince.set(e as object, m)
      }
      let t0 = m.get(key)
      if (t0 === undefined) {
        t0 = nowTicks()
        m.set(key, t0)
      }
      const t = nowTicks() - t0
      if (t <= LIMB_LINGER) continue
      const f = fadeAt(t, LIMB_LINGER)
      limbs ??= {}
      for (const name of SEVER_PARTS[key] ?? []) limbs[name] = f
    }
  }
  const dead = ((e.animFlags ?? 0) & AnimFlags.DEAD) !== 0 && st.health > 0
  if (!dead) return limbs
  let t0 = deadSince.get(e as object)
  if (t0 === undefined) {
    t0 = nowTicks()
    deadSince.set(e as object, t0)
  }
  const gone = nowTicks() - t0
  if (gone <= CORPSE_LINGER) return limbs
  const body = fadeAt(gone, CORPSE_LINGER)
  // Same floor rule as the holder path: a limb that finished its own faster
  // clock must never be RAISED back toward the body's later one.
  const out: Record<string, number> = {}
  if (limbs !== null) for (const [name, f] of Object.entries(limbs)) out[name] = Math.min(body, f)
  return { ...out, ...allOthers(body, out) }
}

export interface ZombieSkin {
  /** The `.vrm` this variant wears. */
  avatarUrl: string
  /** Eye tint. BRIGHT, because bone colours are lit by the scene like any
   *  other surface and the moon's fill is 0.22 — a dull red eye is a black eye
   *  at night. At the top of the range the fill can reach they hold an ember in
   *  moonlight and FLARE when a headlight sweeps the face, which is the whole
   *  scare. */
  eyeColor: number
  /**
   * This variant's speed row (`../speeds.ts`) — the same object its entity
   * spreads into `makeZombie`. Shamble becomes the gait's walk anchor and lurch
   * its run anchor, so the chase reads as a full run instead of a fast shuffle.
   * The sim keeps owning HOW FAST; this only says what that speed should LOOK
   * like. Lunge lands past run, which buys the sprint punch on the windup.
   */
  speeds: Pick<ZombieSpeedRow, 'SHAMBLE_SPEED' | 'LURCH_SPEED'>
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
      // This variant's own speed row as the gait's speed→pose anchors: shamble
      // = walk, lurch = run. The chase reads as a full run through the same
      // machine; the sim still owns how fast it actually goes.
      gait: { walk: skin.speeds.SHAMBLE_SPEED, run: skin.speeds.LURCH_SPEED },
      // …and the SHAMBLE itself is authored: a baked clip picked by entity id,
      // blended over the generated gait and fading out as the chase builds
      // (`clip-gait.view.ts`). The generator stays underneath — this is an
      // overlay, not a replacement — which is what keeps the foot IK, the doll
      // blend, the flinch overlays and the swipe all working on a body whose
      // legs are being driven by a clip.
      //
      // BOUND TO THIS VARIANT'S SPEEDS, the same row `gait` above reads. A
      // phase-locked clip's playback rate is `speed / nativeSpeed`, so which
      // clips a body can honestly wear is a fact about how fast that body
      // moves: `zombieWalk2` is animated at 0.68 m/s and plays 1.6× fast on a
      // normal's 1.1 shamble, and correctly on the tank's 0.45. Picking by id
      // alone dressed half of every crowd in a clip that was wrong for it.
      poseClip: makeZombieGait(skin.speeds),
      // THE YELL — the pose for "that one has seen you".
      //
      // An overlay, not a stop: `bakedAction` blends at the lane's own eased
      // envelope, so the legs keep lurching underneath while the torso and arms
      // perform it. A zombie that froze for the length of a yell while it
      // should be charging would be worse than no yell at all.
      //
      // Cut to 1.2s from the clip's authored 3.71s for the same reason. It is
      // the biggest motion in the bank — measured, 39° of spine against the
      // walks' 50° total fold, 36° of arm — and the first second is where that
      // lives; the rest is a slow settle a charging body has no time for.
      //
      // Authority 0.7 so the gait still reads through the beat.
      actions: {
        [ZOMBIE_ACTION.YELL]: bakedAction(CLIPS.zombieYell!, { duration: 1.2, authority: 0.7 }),
      },
      bones: {
        ...base.rig!.bones,
        eyeL: { ...base.rig!.bones.eyeL, color: skin.eyeColor },
        eyeR: { ...base.rig!.bones.eyeR, color: skin.eyeColor },
      },
    },
    // The animlib bank as ATTACK ONE-SHOTS only: the mixer plays ZombieScratch
    // on the landed swipe and owns the pose for its ~1.2 s; walk/idle/rise/
    // death stay procedural (procgen gait, ragdoll). See AvatarSync.driveClips.
    // NO `attackClips`. The mixer path they fed cannot start — `driveClips` is
    // gated on a state only `driveClips` sets (PLAN §3) — so the bank was
    // fetched, retargeted and never played, and its `?url` import put 7 MB in
    // the deploy, 18% of the build. `content/animlib.glb` stays in the repo as
    // source art for the bake (ASSETS.md); it just stops shipping.
    avatar: { src: skin.avatarUrl },
    audio: {
      // Swipe landed — the brain fires it when the windup completes. Three
      // takes + a pitch wobble (ADR 0068): a horde of swipes stops sounding
      // like one file on a key.
      attack: { src: attack1Url, alts: [attack2Url, attack3Url], rateJitter: 0.07, refDistance: 8, volume: 0.8, onAction: ZOMBIE_ACTION.SWIPE },
      // Death — triggerAnim(2) on the 0-crossing, the same edge that reports
      // the kill to the wave ledger.
      death: { src: deathUrl, refDistance: 12, volume: 0.9, onAction: ZOMBIE_ACTION.DEATH },
      // Hurt — the flinch block plays one hurt sound; the jitter is what
      // keeps a mag-dump from ringing the same sample seven times (ADR 0068).
      hurt: { src: hurtUrl, rateJitter: 0.09, refDistance: 6, volume: 0.75, onAction: FLINCH_IDS },
    },
  }
}
