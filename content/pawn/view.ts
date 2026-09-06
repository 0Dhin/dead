import { ACTION_BLOCKED, ANIM_LIGHT, pawnView } from '@schizo/body'
import type { ViewDef } from '@schizo/client/def'
import { STOCK_MOVES } from '@schizo/client/moves'
import { AnimAction, FLINCH_OCTANTS, FLINCH_ZONES } from '@schizo/engine'
import hurtUrl from './hurt.wav?url'
import equipUrl from './equip.mp3?url'
import avatarUrl from './body.vrm?url'
import { ACTION_EQUIP } from './entity'
import { bakedAction } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'
import { pawnPoseClip } from './pose-clips.view'
import { humanoidStrokes } from '../fx/speedlines.view'

/**
 * This world's pawn: the stock prim-bone biped, wearing the bundled VRM.
 *
 * **The VRM is ON, and the reason it used to be off is now a setting.** It was
 * off because the prim character is what the game is built against — the rig,
 * the doll, dismemberment and the get-up all pose PRIM BONES, and an avatar
 * draped over them hides the thing being worked on. That argument was right
 * and it was an argument for a SWITCH, not for a default: the player should
 * see the character, and whoever is debugging the rig should be one toggle
 * from the bones. Settings → Graphics → Bodies (or `?avatars=off`) does that
 * now, for the pawn and the horde together, and it takes effect on the next
 * frame rather than at the next reload.
 *
 * What that costs, stated plainly: with an avatar bound, a severed limb cannot
 * travel — the retarget is rotation-only, so the bone rotates but stays on the
 * shoulder, and `replacedEntities` suppresses the prim that would have shown
 * the piece. This is why every zombie in the kit ships with `LIMB_DETACH` off.
 * The pawn declares no detach behaviour of its own, so nothing regresses here;
 * ADR 0015's machinery is watched in prim mode.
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

/** The bundled VRM this pawn wears (see the export below). Named separately so
 *  the site's `?avatar` toggle falls back to THIS character rather than hunting
 *  for a file in `public/` that a fresh clone does not have. */
export const PAWN_AVATAR = { src: avatarUrl }

const base = pawnView()

export default {
  ...base,
  // What this pawn can traverse (ADR 0005). Declared HERE, in content,
  // because it is the line a game deletes: drop it and hang, vault and
  // wallrun leave the bundle, not just the behaviour.
  // The landing rides a baked clip over the procedural absorb — content
  // altitude, so the goldens (which pin `pawnView()`'s own pipeline) never see
  // it, exactly like the zombie's walk. `pose-clips.view.ts` has the argument.
  rig: {
    ...base.rig!,
    moves: STOCK_MOVES,
    poseClip: pawnPoseClip,
    // THE BLOCK'S BEAT (ADR 0089): a guarded hit plays the sword set's own
    // block take — the arm catching it — instead of the body-folding flinch.
    // Upper body only, under authority, so the stance reads through it.
    actions: { [ACTION_BLOCKED]: bakedAction(CLIPS.swordBlock!, { duration: 0.35, authority: 0.6, legW: 0 }) },
  },
  // The VRM, draped over the prim bones — which still pose either way; an
  // avatar only changes what DRAWS. Turning bodies to prims is a render
  // setting (Settings → Graphics → Bodies), not an edit here: this line says
  // the pawn HAS a skin, and the switch says whether skins are drawn.
  // `?avatar=/other.vrm&scale=&faceYaw=` still overrides the file per tab.
  avatar: PAWN_AVATAR,
  // THE DRAWN MARKS (ADR 0115) — the hands' arcs, the air a sprint pushes,
  // and the punctuation on a push-off, a landing, a skid, a cut and a wall.
  // The numbers live in `content/fx/speedlines.view.ts` beside the ink,
  // because they are one statement about a look rather than a property of
  // this file's character; any other humanoid takes the same call.
  //
  // The pawn is the ONLY def in the kit that carries this, and that is the
  // design: these marks say "this is you, and you are moving". Hanging them
  // on the horde would make the same sentence about forty bodies at once and
  // it would stop meaning anything.
  speedLines: humanoidStrokes(),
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
      when: { flag: ANIM_LIGHT },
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
