import { pawnView } from '@schizo/body'
import { AnimAction } from '@schizo/engine'
import attack1Url from '../zombie/attack1.mp3?url' // portable-ok: variants share zombie sfx
import deathUrl from '../zombie/death.mp3?url' // portable-ok: variants share zombie sfx
import hurtUrl from '../zombie/hurt.mp3?url' // portable-ok: variants share zombie sfx

import superzombieUrl from './superzombie.vrm?url'

const base = pawnView()

const FLINCH_IDS = Array.from(
  { length: 24 },
  (_, i) => AnimAction.FLINCH_BASE + i,
)

export default {
  ...base,
  rig: {
    ...base.rig!,
    moves: [],
    signature: true,
    bones: {
      ...base.rig!.bones,
      eyeL: { ...base.rig!.bones.eyeL, color: 0xff2aff },
      eyeR: { ...base.rig!.bones.eyeR, color: 0xff2aff },
    },
  },
  avatar: {
    src: superzombieUrl,
  },
  audio: {
    attack: { src: attack1Url, refDistance: 8, volume: 0.8, onAction: 1 },
    death: { src: deathUrl, refDistance: 12, volume: 0.9, onAction: 2 },
    hurt: { src: hurtUrl, refDistance: 6, volume: 0.75, onAction: FLINCH_IDS },
  },
}
