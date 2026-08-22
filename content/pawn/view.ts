import { pawnView } from '@schizo/body'
import type { ViewDef } from '@schizo/client/def'
import { STOCK_MOVES } from '@schizo/client/moves'
import { AnimAction, FLINCH_OCTANTS, FLINCH_ZONES } from '@schizo/engine'
import hurtUrl from './hurt.wav?url'
import equipUrl from './equip.mp3?url'
import avatarUrl from './body.vrm?url'
import { ACTION_EQUIP } from './entity'

/**
 * This world's pawn: the stock prim-bone biped.
 *
 * **The VRM is off by default.** It is still here, still bundled, and still one
 * line from being back — `avatar: PAWN_AVATAR` in the export below, or `?avatar`
 * on any tab. It is off because the prim character is what this game is being
 * built against right now: the rig, the doll, dismemberment and the get-up all
 * pose PRIM BONES, and an avatar draped over them hides the thing being worked
 * on. (It also breaks dismemberment outright — the retarget is rotation-only,
 * so a severed arm's bone rotates but stays on the shoulder. See STATUS.)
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

/** The bundled VRM, ready to drape but not draped. Exported so the site's
 *  `?avatar` toggle shows THIS character rather than hunting for a file in
 *  `public/` that a fresh clone does not have. */
export const PAWN_AVATAR = { src: avatarUrl }

const base = pawnView()

export default {
  ...base,
  // What this pawn can traverse (ADR 0005). Declared HERE, in content,
  // because it is the line a game deletes: drop it and hang, vault and
  // wallrun leave the bundle, not just the behaviour.
  rig: { ...base.rig!, moves: STOCK_MOVES },
  // No `avatar` — see the header. Add `avatar: PAWN_AVATAR` to drape the VRM
  // back over the prim bones (they still pose either way; the avatar only
  // changes what DRAWS). `scale`/`faceYaw` are the same knobs
  // `?avatar&scale=&faceYaw=` exposes — tune with the URL, then bake them here.
  audio: {
    hurt: { src: hurtUrl, refDistance: 5, volume: 0.75, onAction: FLINCH_IDS },
    equip: { src: equipUrl, refDistance: 4, volume: 0.7, onAction: ACTION_EQUIP },
  },
  // Head lamp (F / pad B). Bit 8 on the pawn — not a gun torch, so it works
  // empty-handed. Mounted on the HEAD part with lookPitch 1: the capsule this
  // used to ride never pitches, so a chest beam ignored looking up and down
  // entirely. The cone opened and the throw shortened to pay for it — a lamp
  // that turns with the eyes needs floor-at-the-feet more than corridor reach.
  lamps: [
    {
      parts: ['head'],
      color: 0xfff3d6,
      when: { flag: 1 << 8 },
      beam: {
              angle: 0.6,
              distance: 22,
              intensity: 10,
              decay: 0.5,
              penumbra: 0.55,
              dir: [0, -0.18, -1],
              offset: [0, 0.12, -0.16],
              lookPitch: 1,
              tint: 0xfff3d6,
              shadow: false,
              shadowNear: 0.08,
              mapSize: 512,
            },
    },
  ],
} satisfies ViewDef
