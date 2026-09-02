import { smoothstep } from '@schizo/engine'
import type { PoseClipCtx } from '@schizo/client/def'
import { addClipToRig, applyClipToRig, band, type Angles } from '../clips/rig.view'
import {
  MELEE_CLIPS,
  MELEE_COCKED,
  MELEE_DOWN,
  MELEE_HEAVY,
  MELEE_RIPOSTE,
  MeleeFlags,
  chargeOf,
  meleeSlot,
  type MeleeSlot,
} from '../weapons/melee'

/**
 * THE PAWN SWINGING SOMETHING — the other half of ADR 0074, and the mirror
 * image of `gun-clips.view.ts`.
 *
 * That file is narrow because a reload is the one window where the weapon's
 * owners LET GO of the body: the mount comes down, the support hand is
 * released, and the off arm and head are free for the length of the swap.
 *
 * **A swing is the window where they TAKE it**, and so this file is wide. A
 * melee weapon's arc is its hitbox, and what makes an arc read as dangerous is
 * not the arm — it is the torso turning into it, the legs planting under it and
 * the free arm counterbalancing. All three are available here, because none of
 * them has another owner while a swing runs.
 *
 * ── WHAT THE CLIP DOES NOT GET, AND WHY ───────────────────────────────────
 *
 * The LEAD ARM. It stays IK'd to the weapon, which the weapon's own pin is
 * moving — ADR 0014's relationship, untouched. Handing the clip the lead arm
 * would put two owners on one limb, and the one that lost would be the one
 * holding the thing that does the damage.
 *
 * It costs nothing, because the pin walks the SAME CLIP this file poses from
 * (`weapons/melee.ts`'s `clipArc` FKs the weapon hand off these very keys). The
 * arm reaches the weapon; the weapon is where the clip's hand is; so the arm
 * ends up where the clip's arm was. Two paths, one source, no drift to tune.
 *
 * ── THE LEGS ARE BANDED, AND THAT IS A MEASUREMENT ────────────────────────
 *
 * Measured across the set: the light attacks move their legs 115–124° and the
 * chop moves its own 29°. So the chop can play over a stride and the lights
 * cannot — at full authority a light swing stops a running body's legs dead
 * mid-stride. `LEG_*` below is that difference, not a preference.
 */

/**
 * How much of the body a swing takes, by group.
 *
 * The torso is most of the point of this file — a swing whose chest does not
 * move reads as a person waving — and nothing else wants it while a melee
 * weapon is up, since the mount that would normally own it belongs to seated
 * weapons and an axe seats against nothing.
 *
 * Not FULL, though, and the reason is a coupling worth knowing about: the
 * weapon's pin is stated in the wielder's yaw frame, and the arm that has to
 * reach it hangs off this chest. Every degree of turn here carries the shoulder
 * away from a target the pin cannot see move. At 1.0 the chest swung 47° and
 * the drawn hand ended up 0.17 m off the haft at the peak of the arc; at 0.7 it
 * turns 28°, which still reads as a body committing, and the hand stays within
 * 0.10. `melee.REACH_MAX` is the other half of the same trade.
 */
const SPINE_AUTHORITY = 0.7
/** The off arm, likewise full: it has no other job, and a counterbalancing arm
 *  is most of what sells the weight of the thing in the other hand. */
const ARM_AUTHORITY = 1
/**
 * The legs, at a walk. Under 1 because the foot IK writes thigh/shin/foot
 * outright for any body in the near LOD band, so a clip's legs are competing
 * with a plant that is holding a foot on actual ground — and losing that
 * argument is a foot sliding through the floor.
 */
const LEG_STANDING = 0.85
/** …and while the body is genuinely moving, where the stride owns them. The
 *  light attacks are the ones this saves: 115° of authored leg against a run is
 *  a body that stops to swing. */
const LEG_MOVING = 0.25
/**
 * The head is ADDITIVE and partial, for `gun-clips.view.ts`'s reason exactly:
 * the clip's ABSOLUTE head carries its own authored gaze, and slamming that on
 * means the character stops looking where the player is aiming in the middle of
 * a fight. The DELTA — the turn onto the target and back — is what is worth
 * having.
 */
const HEAD_AUTHORITY = 0.55

/** Where the swing's authority ramps in and out, in the eased window weight.
 *  Short: the strike lands 0.2 s in, so a slow ramp would arrive late. */
const IN_LO = 0.02
const IN_HI = 0.35

/**
 * How long a swing's body pose plays over, in seconds — the game's timing,
 * matched to the weapon's own tick counts (`axe/entity.ts`'s `STRIKE_*`). The
 * PACE stays here while the SHAPE comes from the kit's segments: a second melee
 * weapon would swing the same segments at its own speed, and this is the half
 * that is its own.
 *
 * The SHAPE is not copied, and that matters more since an attack became a SLICE
 * of a clip rather than the whole thing — two copies of a span is two numbers
 * to keep in step, and a span is exactly the kind of number that drifts.
 *
 * The RECOVERY is deliberately absent. The pin plays it (it is the weapon's own
 * arc), but for the BODY it is the same shape the attack left it in, walking
 * home — and `applyClipToRig` blending out as the window weight falls does that
 * already, from wherever the body actually got to rather than from wherever a
 * second clip assumed it was.
 */
/** Matched to `STRIKE_QUICK.ticks` (18 → 0.30 s). The SHAPE is the kit's
 *  `MELEE_DOWN` — the chop the pin walks (ADR 0093). */
const QUICK_SECONDS = 0.3
/** Matched to `STRIKE_HEAVY.ticks` (12 → 0.20 s): the same chop from its
 *  ready frame, the actor's gather and then the stroke (ADR 0093). */
const HEAVY_SECONDS = 0.2
/** Matched to `STRIKE_RIPOSTE.ticks` (12 → 0.20 s): the hook's punch, whose
 *  torso twist is the whole reason a clip dresses this and not the guard. */
const RIPOSTE_SECONDS = 0.2
/**
 * …and the WIND-UP inside those, matched to `STRIKE_*.hold` (ADR 0092):
 * `STRIKE_QUICK.hold` 12 → 0.2 s, `STRIKE_HEAVY.hold` 3 → 0.05 s, the
 * riposte none.
 *
 * The pin stands on the stroke's opening frame while it is being raised, and
 * the body has to stand on the same frame or the invariant this file exists
 * for — the torso is never dressing a frame the blade is not on — is gone.
 * Walking the segment across the whole window instead would put the chest
 * two thirds of the way through the cut while the axe was still coming up.
 */
const QUICK_HOLD = 0.2
const HEAVY_HOLD = 0.05

/**
 * The swing, over whatever the body is otherwise doing.
 *
 * `c.swingT` is the envelope and `c.swing` is the authority, separate for the
 * reason the reload's pair is: the weight is what the framework eased off the
 * weapon's replicated flag, and it is the only thing that can say the swing has
 * ENDED, since the clock keeps running either way.
 */
/**
 * THE POSE TRIM — hand-authored per-bone offsets laid over the borrowed clips.
 *
 * The melee lanes dress the body from clips written for a SWORD, and a clip
 * that is 90% right is the normal case rather than a failure: the spine timing
 * is what we borrowed it for, and the last few degrees on a shoulder or a head
 * are ours to author. Until now there was nowhere to put those degrees except
 * inside the bake, which is shared, or a bespoke `roll()` call per bone, which
 * is what `applyCarryStance` already grew.
 *
 * It is EMPTY by default and the loop below does nothing, so this costs a
 * shipped frame one `for…in` over no keys. It is filled by pasting values the
 * studio's pose editor emits — the same round trip `keys.ts` uses for get-up
 * clips and `npm run check` uses for the CONTENT stamp: tune live, copy the
 * block, paste it here.
 *
 * Radians, YXZ, ADDED to whatever the lanes already wrote — an offset, not a
 * target, so it rides the clip rather than replacing it and stays correct as
 * the window's weight blends in and out.
 */
export const POSE_TRIM: Record<MeleeSlot, Record<string, Trim>> = {
  carry: {},
  charge: {},
  guard: {},
  strike: {},
}
interface Trim {
  x?: number
  y?: number
  z?: number
}

/**
 * Lay the CURRENT slot's trim over whatever the melee lanes just wrote.
 *
 * Keyed by slot and not global, because the lanes are: a shoulder that wants
 * three degrees while the axe hangs does not want them while the same body is
 * braced behind a guard, and one table for both would be an edit that fixed
 * one pose by breaking another. `meleeSlot` is the kit's own answer to which
 * pose this is, shared with the studio's editor so the two cannot disagree.
 */
/** Bones the wield IK owns. Trimmed in `afterIk`, not in `apply` — a
 *  pre-IK write is overwritten the moment a weapon is in the hand. */
export const LEAD_BONES = new Set(['armR', 'foreArmR', 'handR'])

const addTrim = (a: { x?: number; y?: number; z?: number }, d: Trim): void => {
  if (d.x) a.x = (a.x ?? 0) + d.x
  if (d.y) a.y = (a.y ?? 0) + d.y
  if (d.z) a.z = (a.z ?? 0) + d.z
}

export function applyPoseTrim(t: Angles, c: PoseClipCtx): void {
  // POSE_TRIM is melee, keyed by meleeSlot. Skip unless the holder is
  // wearing a swung weapon — meleeSlot on a gun's flags is meaningless.
  if (c.melee <= 0.01) return
  const trim = POSE_TRIM[meleeSlot(c.stance, c.swing > 0.01)]
  for (const bone in trim) {
    if (LEAD_BONES.has(bone)) continue
    addTrim((t[bone] ??= {}), trim[bone]!)
  }
}

/** Additive on the IK result. Empty by default, so a body with no lead
 *  trim is byte-identical to before this pass existed. */
export function applyLeadTrim(t: Angles, c: PoseClipCtx): void {
  if (c.melee <= 0.01) return
  const trim = POSE_TRIM[meleeSlot(c.stance, c.swing > 0.01)]
  for (const bone of LEAD_BONES) {
    const d = trim[bone]
    if (d) addTrim((t[bone] ??= {}), d)
  }
}

/**
 * How far into a wind-up the body has gathered, 0…1 — see `applySwingClip`.
 * One definition, because the swing lane and the carry lane are two halves of
 * one handover and a gather they computed separately is a gather that drifts.
 */
const swingGather = (swingT: number, hold: number): number =>
  hold > 0 ? smoothstep(Math.min(1, swingT / hold)) : 1

/** …and which wind-up the running swing has, off the same flags the segment
 *  is chosen from, so the two cannot disagree about which strike is on. */
const holdOf = (c: PoseClipCtx): number =>
  (c.stance & MeleeFlags.RIPOSTE) !== 0 ? 0
  : chargeOf(c.stance) > 0 ? HEAVY_HOLD
  : QUICK_HOLD

export function applySwingClip(t: Angles, c: PoseClipCtx): void {
  const w = c.swing
  if (w <= 0.01) return
  // Clamped rather than wrapped: past its end the swing holds its last frame
  // while the window eases out, which is a body finishing a movement. Wrapping
  // would restart the arc under a weight on its way down — the swing playing
  // twice, faintly, on every attack.
  //
  // Which body: every strike's is the SAME segment its pin walks (ADR 0090),
  // so the torso is never dressing a frame the blade is not on — the riposte
  // gets the hook's punch, the heavy (its charge in the flags) the chop from
  // its ready frame, the quick the chop from where the stroke begins (ADR
  // 0093). The chop is two-handed, so the off arm reaches for a haft it is
  // not holding — seen and left, for now: a hand swinging with the stroke
  // reads as balance, and the one-handed clips have no swing to lend it.
  const riposte = (c.stance & MeleeFlags.RIPOSTE) !== 0
  const heavy = !riposte && chargeOf(c.stance) > 0
  const seg = riposte ? MELEE_RIPOSTE : heavy ? MELEE_HEAVY : MELEE_DOWN
  const secs = riposte ? RIPOSTE_SECONDS : heavy ? HEAVY_SECONDS : QUICK_SECONDS
  const hold = riposte ? 0 : heavy ? HEAVY_HOLD : QUICK_HOLD
  const p = seg.from + seg.span * Math.min(1, Math.max(0, (c.swingT - hold) / (secs - hold)))
  // Ramp the authority in over the first sliver of the window so the handover
  // from whatever the body was doing is a blend rather than a cut, then let the
  // weight itself carry the ramp out.
  //
  // …and, through a WIND-UP, over the wind-up itself instead (ADR 0092). The
  // framework's own swing weight eases at 26/s, so it is full inside three
  // ticks — which is right for a strike that starts on tick 0 and wrong for
  // one that spends sixteen ticks being raised: the torso would slam into the
  // pose at the top of the arc while the axe was still down at the hip. The
  // gather is the body coming up WITH the arm, and it costs the strike
  // nothing, because it is 1 by the first live tick either way.
  const a = w * band(w, IN_LO, IN_HI) * swingGather(c.swingT, hold)
  // The legs yield to a real stride; standing, they are the clip's.
  const legW = (c.speed > 1.2 ? LEG_MOVING : LEG_STANDING)
  applyClipToRig(t, seg.clip, p, a, {
    // ARMS: the off arm only. The lead arm is the weapon's, via the IK — see
    // the header. `applyClipToRig` has no per-side weight, so this takes BOTH
    // and the wield pass overwrites the lead one afterwards, which is the same
    // order the reload already relies on.
    armW: ARM_AUTHORITY,
    legW,
    spineW: SPINE_AUTHORITY,
    headW: 0,
  })
  addClipToRig(t, seg.clip, p, a * HEAD_AUTHORITY, { legW: 0, spineW: 0, armW: 0 })
}

/**
 * THE CARRY STANCE — the other 99% of the time, and the half the shipped axe
 * had nothing at all for.
 *
 * `applySwingClip` above is a WINDOW: it runs for four tenths of a second and
 * then the body goes back to whatever it was doing, which for a pawn holding an
 * axe was *standing normally with an axe attached*. The pin put the weapon in
 * the hand and the IK dragged one arm down to it; nothing else in the body knew
 * there was a weapon at all.
 *
 * ── WHAT THE CLIP GIVES, AND WHAT IT CANNOT ───────────────────────────────
 *
 * `SwordIdle` is the set's own carry: both hands down and out, legs 6°, spine
 * 1°. Almost all of its value is the OFF ARM — set down and away from the body
 * instead of swinging with the idle — because the lead arm belongs to the wield
 * IK and the legs belong to the stride.
 *
 * What it cannot give is WEIGHT. A 1.4 kg head on the end of a 0.78 m haft in
 * ONE hand pulls that shoulder down and rolls the body off it, and a clip whose
 * spine moves one degree has no opinion about that. So the lean is authored on
 * top, small and scaled by the same weight, and it is the difference between an
 * arm that happens to be down and a body carrying something.
 */
const STANCE_ARM = 1
/** …and at a run, where the arm swing is doing real work. A carried weapon
 *  should not stop a sprinting body's arms dead, which is the same argument
 *  `LEG_MOVING` makes one group over. */
const STANCE_ARM_MOVING = 0.35
/** The spine is nearly free: `SwordIdle` moves it 1°, so this is close to a
 *  no-op and exists so a re-baked clip with a real torso would be worn. */
const STANCE_SPINE = 0.6
/** The authored half. Radians of chest roll toward the carrying side, plus a
 *  share of it in the belly so the lean comes from the waist rather than
 *  hinging at the ribs. Small — this is a hanging tool, not a wound. */
const STANCE_LEAN = 0.055
const STANCE_LEAN_BELLY = 0.6
/**
 * …and the head comes back level, which is the half that decides whether this
 * reads as CARRYING something or as being injured.
 *
 * The head is a child of the chest, so a torso that rolls takes it along:
 * measured at 7° of chest roll, the head rolled 7.7° with it and the whole pose
 * read as a hunch. A person carrying a weight in one hand levels their head
 * against the lean without thinking about it — this is that, and it is why the
 * lean can be worth having at all.
 */
const STANCE_HEAD_LEVEL = 1

/** Add to one bone's roll, on top of whatever posed it. */
const roll = (t: Angles, bone: string, dz: number): void => {
  const cur = t[bone] ?? (t[bone] = {})
  cur.z = (cur.z ?? 0) + dz
}

export function applyCarryStance(t: Angles, c: PoseClipCtx): void {
  // The swing takes the body outright, so the stance yields to it completely
  // rather than blending underneath — two owners on one shoulder reads as neither.
  //
  // By the SAME gather it takes it with (ADR 0092), and this half is not
  // optional: yielding on the raw weight while the swing clip is still
  // gathering leaves the torso posed by neither of them for a dozen ticks —
  // a body that drops its stance a fifth of a second before it swings.
  const w = c.melee * (1 - c.swing * swingGather(c.swingT, holdOf(c)))
  if (w <= 0.01) return
  const clip = MELEE_CLIPS.idle
  applyClipToRig(t, clip, (c.idleT / clip.duration) % 1, w, {
    armW: c.speed > 1.2 ? STANCE_ARM_MOVING : STANCE_ARM,
    legW: 0,
    spineW: STANCE_SPINE,
    headW: 0,
  })
  // THE COCKED STANCE (ADR 0090): as the hold charges, the body goes to the
  // actor's own wind-up frame — the same one the pin holds the axe on, so
  // the drawn hand is where the clip's hand was — laid over the carry. It
  // fades in over the LAST half of the charge: the frame coils the chest,
  // which carries the drawn shoulder up to 0.16 m from the nominal one the
  // pin is stated against, and a fist still crossing the chest on its way
  // up then asks the arm for a fold it does not have (measured 0.24 m of
  // hand off the haft at mid-raise with the coil half in). Coiling once the
  // fist has arrived costs nothing: a tap never shows it either way.
  const charge = chargeOf(c.stance)
  if (charge > 0) {
    applyClipToRig(t, MELEE_COCKED.clip, MELEE_COCKED.from, w * band(charge, 0.45, 0.95), {
      armW: ARM_AUTHORITY,
      legW: 0,
      spineW: SPINE_AUTHORITY,
      headW: 0,
    })
  }
  const lean = STANCE_LEAN * w
  roll(t, 'chest', lean)
  roll(t, 'belly', lean * STANCE_LEAN_BELLY)
  roll(t, 'head', -(lean + lean * STANCE_LEAN_BELLY) * STANCE_HEAD_LEVEL)
}

/**
 * THE BLOCK — the body behind a raised axe.
 *
 * `Defend` was measured and set aside as "barely moving the weapon hand".
 * Both true, and both about the WEAPON hand, which this clip has no
 * business with — the pin holds the axe up and the wield IK follows it.
 *
 * What `Defend` actually carries is the rest of the body: it raises the
 * OFF arm while the weapon hand stays low, over legs that move 8° and a
 * spine that moves 2°. A free arm coming up to cover is the whole read.
 *
 * It rides the same weight as the carry stance and simply outranks it.
 */
const GUARD_ARM = 1
const GUARD_SPINE = 0.7
/** The block squares up — less lean than the carry, because the weight is
 *  no longer hanging off one arm, it is held up in front. */
const GUARD_LEAN = 0.35

export function applyGuardStance(t: Angles, c: PoseClipCtx): void {
  const w = c.melee * (1 - c.swing)
  if (w <= 0.01) return
  const clip = MELEE_CLIPS.guard
  applyClipToRig(t, clip, (c.idleT / clip.duration) % 1, w, {
    armW: GUARD_ARM,
    legW: 0,
    spineW: GUARD_SPINE,
    headW: 0,
  })
  const lean = STANCE_LEAN * GUARD_LEAN * w
  roll(t, 'chest', lean)
  roll(t, 'belly', lean * STANCE_LEAN_BELLY)
  roll(t, 'head', -(lean + lean * STANCE_LEAN_BELLY) * STANCE_HEAD_LEVEL)
}
