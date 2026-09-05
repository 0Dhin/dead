import type { PoseClipCtx } from '@schizo/client/def'
import { addClipToRig, applyClipToRig, band, type Angles } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'

/**
 * THE PAWN WITH A GUN IN ITS HANDS — what an authored clip is allowed to do
 * there, which is much less than it can do anywhere else, and exactly one
 * thing.
 *
 * ── WHY THIS FILE IS SO NARROW ────────────────────────────────────────────
 *
 * `gait-clips.view.ts` stands ALL of its clips down under a weapon
 * (`free = 1 - c.wield`) and that is correct: a held weapon is seated in the
 * CHEST frame (ADR 0024), so an authored torso does not move a torso, it swings
 * the gun — measured at 0.086 m of eye-off-sight against an 0.08 budget.
 *
 * The trap is thinking the fix is to turn some of it back on. It is not, and
 * the reason is worth writing down: for any body in the LOD near band the foot
 * IK writes `thigh`/`shin`/`foot` outright, so what a clip can contribute to a
 * near pawn is the TORSO, the ARMS and the HEAD — and while a weapon is up, the
 * mount owns the torso, the wield IK owns both arms, and the aim owns the head.
 * There is no bone left to give.
 *
 * ── EXCEPT DURING A RELOAD, WHICH IS THE WHOLE POINT ──────────────────────
 *
 * A reload is the one window where those owners let go by themselves:
 *
 *  · the mount comes DOWN (`RigInst.mountBlend` targets `1 - reloadBlend`) —
 *    you do not un-blade to change a magazine, you bring the gun off the
 *    shoulder;
 *  · the support hand is RELEASED (`wieldArm`, same weight) — it has a
 *    magazine to fetch and cannot be welded to the magwell it is emptying;
 *  · the weapon cannot fire, so the aim owes the head nothing;
 *  · and the ballistics never cared what the pose was doing (`kit.fireShot` is
 *    aim-true — ADR 0014: "the drawn gun may diverge, the shot cannot").
 *
 * So the off arm and the head are free for the length of the swap, and this
 * file spends both. The LEAD arm is not taken from the clip at all: it stays
 * IK'd to the weapon, which the weapon's own reload pin moves. That split is
 * what lets ONE pistol-authored clip dress a rifle's reload too — an off hand
 * fetching a magazine from a belt is the same movement either way, and the hand
 * that holds the gun is the sim pin's on both.
 *
 * ── WHAT WAS MEASURED BEFORE IT WAS WIRED ─────────────────────────────────
 *
 * `pistolReload`, retargeted into rig space (the recipe's step 2 — every clip
 * that landed well was measured first):
 *
 *   p       armL (x,y,z)             foreArmL   head Δyaw   chest
 *   0.00    22.9, -47.7, -77.8        56.5°        0°       -6.7°
 *   0.25   -13.4,  57.9, -35.7        91.9°       -3°       -6.9°   ← the belt
 *   0.40    31.9,  ...                98.8°       +5°       -6.8°   ← back up
 *   0.55    25.6,  ...                93.7°      -14°       -6.6°   ← magwell
 *   0.60    14.3,  ...                75.9°      -22°       -6.6°   ← looks at it
 *   1.00    22.9, -47.7, -77.8        56.5°        0°       -6.7°
 *
 * Two facts decide everything below. The CHEST moves 0.2° across the whole
 * clip and the LEGS under 1°, which is why a reload can play over a walk
 * without touching the weapon seat or the stride. And the head turns 22° onto
 * the work, which is most of what makes the swap read as a thing the character
 * is DOING rather than a pose it is holding.
 */

const RELOAD = CLIPS.pistolReload!

/** Where the authored work ENDS — magazine seated, hand still on it. Past this
 *  the clip walks itself home to the rest pose it started from, which is a
 *  destination this rig does not want: the real one is wherever the support IK
 *  puts the hand on the weapon, and that is what the release below hands to. */
const P_WORK = 0.55
/**
 * …and where the hold drifts TOWARD while the weapon's own countdown runs out.
 *
 * Not a freeze at `P_WORK`, for two reasons. A frozen hand in the middle of a
 * movement is worse than no movement at all — and, measured on the drawn rig,
 * the clip's arm at p 0.55 leaves the off hand 0.35 m from the weapon, because
 * this is a PISTOL's magwell and ours is a rifle's. Drifting on toward 0.85
 * walks the arm back down its own homecoming arc (`armL` 25.6° → 22.0°, elbow
 * 94° → 80°), which is both a hand still working and a hand getting closer to
 * where the support IK is about to take it.
 *
 * The rate is set so a 90-tick reload reaches ~0.72 and the 120-tick empty one
 * ~0.79 — neither arrives, which is the point: the release owns the last of it.
 */
const P_HOLD_END = 0.85
const HOLD_RATE = 0.25 // clip-p per second while holding

/**
 * Seconds to play the fetch over, against the clip's own 0.92 s for the same
 * stretch.
 *
 * A shade slower than authored, deliberately: these reloads run 1.1–2.0 s
 * depending on the weapon and whether it ran dry, and the pawn cannot be told
 * which — the length is the gun's script state and script state never streams
 * (ADR 0031 is why the WEIGHT reaches us at all). So the fetch plays at a
 * fixed, honest pace and the HOLD absorbs whatever the weapon's own countdown
 * has left. Shape from the clip, timing from the game — the same trade the
 * landing makes, for the same reason.
 */
const WORK_S = 1.05

/**
 * How much of the arm the clip takes.
 *
 * Full, and this is the one place in the pawn's whole clip policy that is: the
 * arm has no other owner for the length of the reload, so anything short of 1
 * would be blending an authored movement against a procedural idle swing for no
 * reason. Everywhere else the generated pose underneath is carrying something —
 * the momentum lean, the turn bank, the signature limp — and here it is not.
 */
const ARM_AUTHORITY = 1
/**
 * The head is ADDITIVE and at less than full, which are two different
 * decisions.
 *
 * Additive because the clip's absolute head carries the authored pistol idle's
 * 16° of standing yaw, and slamming that on means the character stops looking
 * where the player is aiming for a second and a half. What is worth having is
 * the DELTA — the turn onto the magazine and back.
 *
 * And at 0.7 because the look is still the player's: a glance down at the work
 * that keeps most of the target in view reads as a shooter reloading, where the
 * full 22° reads as a shooter who has forgotten the fight.
 */
const HEAD_AUTHORITY = 0.7

/**
 * The reload, over whatever the body is otherwise doing.
 *
 * `c.reloadT` is the envelope (the REACTION pattern — docs/animation.md) and
 * `c.reload` is the authority. They are separate on purpose: the weight is what
 * the framework eased off the weapon's replicated flag, and it is also the only
 * thing that can tell us the swap has ENDED, since the clock keeps running
 * either way.
 */
/**
 * THE DRAW, and the stow (ADR 0113). The weapon sweeps from where it lay to
 * the carry over a few ticks (`DRAW_TICKS`) and the arm follows it; the body
 * did nothing. A person drawing turns a little toward the holster and looks
 * at what they are picking up, then squares away. The rig's own `wield` ease
 * is the clock: it climbs 0 → 1 over ~0.3 s on the draw and falls back on the
 * stow, and `sin(π·wield)` is a beat at exactly those two moments and zero
 * everywhere else — no state, nothing to reset. Radians at the peak. The
 * holster is on the right hip, so the turn and the glance are to the right
 * and down (−y turns right, −x on the head tips it down).
 */
const DRAW_TURN = 0.14
const DRAW_GLANCE_DOWN = 0.28
const DRAW_GLANCE_SIDE = 0.24
const DRAW_LEAN = 0.05

export function applyDrawBeat(t: Angles, c: PoseClipCtx): void {
  if (c.wield <= 0.001 || c.wield >= 0.999) return
  const b = Math.sin(Math.PI * c.wield)
  const add = (bone: string, x: number, y = 0): void => {
    const e = t[bone] ?? (t[bone] = {})
    if (x !== 0) e.x = (e.x ?? 0) + x
    if (y !== 0) e.y = (e.y ?? 0) + y
  }
  add('belly', -DRAW_LEAN * b, -DRAW_TURN * 0.4 * b)
  add('chest', -DRAW_LEAN * 0.5 * b, -DRAW_TURN * 0.6 * b)
  add('head', -DRAW_GLANCE_DOWN * b, -DRAW_GLANCE_SIDE * b)
}

export function applyReloadClip(t: Angles, c: PoseClipCtx): void {
  const w = c.reload
  if (w <= 0.01) return
  // The RELEASE: the flag has dropped and the weight is on its way out, so the
  // clip plays its own tail while the support IK fades back in underneath and
  // takes the hand to the actual weapon. Gated past the fetch so the ramp IN
  // (which also has `reload < 1`) cannot be mistaken for it.
  const releasing = c.reloadT > WORK_S ? 1 - w : 0
  // Where the hold has drifted to. Computed even while releasing, because the
  // tail has to leave from WHEREVER the hold got to — starting it at `P_WORK`
  // instead snapped the arm back a third of the clip on the frame the flag
  // dropped, which is the one frame a player is watching the gun come up.
  const pHold = Math.min(P_HOLD_END, P_WORK + Math.max(0, c.reloadT - WORK_S) * HOLD_RATE)
  const p =
    releasing > 0.001 ? pHold + (1 - pHold) * band(releasing, 0, 1)
    : c.reloadT < WORK_S ? (c.reloadT / WORK_S) * P_WORK
    : pHold
  // ARMS ONLY, absolutely. The clip's arm poses are body-relative destinations
  // — a belt is in the same place whatever stance you asked from — so this is
  // the one group that wants the clip's own values rather than a delta.
  // `spineW: 0` rather than `spineScale: 0`: the scale would blend the live
  // chest toward ZERO and take the aim blade with it (see ClipToRigOpts).
  applyClipToRig(t, RELOAD, p, w * ARM_AUTHORITY, { legW: 0, spineW: 0, headW: 0 })
  addClipToRig(t, RELOAD, p, w * HEAD_AUTHORITY, { legW: 0, spineW: 0, armW: 0 })
}
