import { pawnView } from '@schizo/body'
import { STOCK_MOVES } from '@schizo/client/moves'
import { AnimAction, FLINCH_OCTANTS, FLINCH_ZONES } from '@schizo/engine'
import hurtUrl from './hurt.wav?url'
import avatarUrl from './body.vrm?url'

/**
 * This world's pawn: the stock prim-bone biped, wearing a VRM avatar.
 *
 * The avatar retargets the SAME procedural animation the prim rig computes —
 * walk, vault, flinch, ragdoll and the get-up all come along, because they are
 * poses on a skeleton rather than clips on a mesh. It also fits to the pawn's
 * OWN body height (ADR 0007), so it sizes with a morph instead of standing
 * canonical inside a scaled capsule.
 *
 * It lives in this folder rather than `site/public/` because it belongs to the
 * pawn: copying `content/pawn/` into another game brings the character with
 * it, which is what folder-per-thing is for. `?avatar=` still overrides it
 * per-tab for trying a different one without editing content.
 */

// Hurt grunt: the whole 24-id flinch block plays the one
// sound — direction/zone drive the RIG, the ear just needs "that hurt".
// Synthesized placeholder (prim people make prim sounds).
const FLINCH_IDS = Array.from(
  { length: FLINCH_ZONES * FLINCH_OCTANTS },
  (_, i) => AnimAction.FLINCH_BASE + i,
)

const base = pawnView()

export default {
  ...base,
  // What this pawn can traverse (ADR 0005). Declared HERE, in content,
  // because it is the line a game deletes: drop it and hang, vault and
  // wallrun leave the bundle, not just the behaviour.
  rig: { ...base.rig!, moves: STOCK_MOVES },
  // The prim bones still pose and still drive everything; the avatar is draped
  // over the result and the prims stop drawing. `scale`/`faceYaw` are the same
  // knobs `?avatar&scale=&faceYaw=` exposes — tune with the URL, then bake the
  // numbers here.
  avatar: { src: avatarUrl },
  audio: {
    hurt: { src: hurtUrl, refDistance: 5, volume: 0.75, onAction: FLINCH_IDS },
  },
}
