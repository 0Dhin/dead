import { pawnView } from '@schizo/body'
import { AnimAction } from '@schizo/engine'
import attack1Url from './attack1.mp3?url'
import deathUrl from './death.mp3?url'
import hurtUrl from './hurt.mp3?url'

// VRM zombie skins — native pipeline, no adapter needed.
import normalzombieUrl from './normalzombie.vrm?url'

const base = pawnView()

const FLINCH_IDS = Array.from(
  { length: 24 },
  (_, i) => AnimAction.FLINCH_BASE + i,
)

export default {
  ...base,
  // No traversal modules (ADR 0005 — moves are content's line to delete):
  // the sim never enters hang/vault/wallrun, so the bundle carries none.
  rig: {
    ...base.rig!,
    moves: [],
    signature: true,
    bones: {
      ...base.rig!.bones,
      eyeL: { ...base.rig!.bones.eyeL, color: 0xff2a2a },
      eyeR: { ...base.rig!.bones.eyeR, color: 0xff2a2a },
    },
  },
  avatar: {
    src: normalzombieUrl,
  },
  audio: {
    attack: { src: attack1Url, refDistance: 8, volume: 0.8, onAction: 1 },
    death: { src: deathUrl, refDistance: 12, volume: 0.9, onAction: 2 },
    hurt: { src: hurtUrl, refDistance: 6, volume: 0.75, onAction: FLINCH_IDS },
  },
}
