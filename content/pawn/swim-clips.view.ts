import type { PoseClipCtx } from '@schizo/client/def'
import { applyClipToRig, band, blendWeights, type Angles } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'

/**
 * THE PAWN'S SWIM (ADR 0105) — the bank's tread and crawl, over the sim's
 * surface spring.
 *
 * Two loops, crossfaded on horizontal SPEED: `swimIdleLoop` is a body keeping
 * its head up with a slow bicycle of the legs and the arms sculling wide;
 * `swimFwdLoop` is a front crawl — the reach over the shoulder, the pull, a
 * flutter kick behind. Both ride the WALL CLOCK: a stroke has no ground to
 * lock to, so unlike a walk it plays at its authored rate and the body simply
 * covers less or more water per stroke. That is also true of a real swimmer,
 * who does not speed the stroke up much to go faster.
 *
 * ── What the clips are NOT asked for ──
 *
 * The lean. A swim clip is authored on a horizontal body, and that
 * horizontal-ness lives in its ROOT channel — the hips' own rotation — which
 * the table keeps apart from the pose on purpose (`Clip.root`, ADR 0004): the
 * sim owns where a body is and which way it faces. The rig's swim move pitches
 * the whole skeleton toward prone as the body picks up speed
 * (`rig/states/swim.ts`); these clips carry everything ABOVE that lean — the
 * spine's curl, the limbs, the head — at near-full authority over the driver's
 * base pose, which is the airborne shape a body has when the probe finds no
 * ground under it.
 *
 * Measured before writing (the studio's clip tool would show the same): the
 * tread's root pitches 1° — an upright body — with the legs bicycling (hip
 * 1–15°, knee −3° to −48°) and the arms out and bent (shoulder 58–76° wide,
 * elbow 54°); the crawl's root pitches 85–89° with a slight arch of the
 * back (spine +7° to +18°), a flutter kick (knee −7° to −108°), the arm
 * swinging from −24° to −144° over the shoulder, and the head up ~50°. The
 * lean is the rig's; everything else is here.
 */

/** How much of the body the clips take; the rest is the driver's air pose,
 *  which reads through as a little procedural life. */
const SWIM_AUTHORITY = 0.96
/** m/s: the tread up to here, the crawl fully in from there. Under the sim's
 *  swim pace (2.6) so a pawn under way is crawling, and a paddler treads. */
const SWIM_STILL = 0.35
const SWIM_MOVING = 1.5
/** Clip seconds per real second. 1 for the tread; the crawl a little brisk,
 *  because the bank's 1.33 s stroke is a lazy one and the sim's swimmer is
 *  faster than that reads. */
const TREAD_RATE = 1
const CRAWL_RATE = 1.15

const TREAD = CLIPS.swimIdleLoop!
const CRAWL = CLIPS.swimFwdLoop!

const want: number[] = [0, 0]
const lerps: number[] = [0, 0]

export function applySwimClips(t: Angles, c: PoseClipCtx): void {
  const crawl = band(c.speed, SWIM_STILL, SWIM_MOVING)
  want[0] = SWIM_AUTHORITY * (1 - crawl)
  want[1] = SWIM_AUTHORITY * crawl
  blendWeights(want, lerps)
  const tread = (c.idleT * TREAD_RATE) / TREAD.duration
  const stroke = (c.idleT * CRAWL_RATE) / CRAWL.duration
  applyClipToRig(t, TREAD, tread - Math.floor(tread), lerps[0]!)
  applyClipToRig(t, CRAWL, stroke - Math.floor(stroke), lerps[1]!)
}
