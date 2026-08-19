import type { ViewDef } from '@schizo/client/def'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import meshUrl from './CombatPistol.glb?url'
import shootUrl from './SFXshoot.mp3?url'
import reloadUrl from './SFXreload.mp3?url'

/**
 * Combat pistol looks: the authored skinned mesh rides the hidden sim box
 * (ViewDef.model — first weapon on that seam). Fit (scale/offset/rot) is
 * tuned live after first look; identity until then. Clips live on the GLB
 * (EmoteShoot / EmoteReload) play on ACTION_FIRE / ACTION_RELOAD.
 */
export default {
  model: {
    src: meshUrl,
    hideParts: 'all',
    // Gun_GripR sits on the sim grip socket; Gun_Muzzle aims body −Z.
    align: { grip: 'Gun_GripR', muzzle: 'Gun_Muzzle' },
    clips: [
      { name: 'EmoteShoot', onAction: ACTION_FIRE },
      { name: 'EmoteReload', onAction: ACTION_RELOAD },
    ],
  },
  audio: {
    fire: { src: shootUrl, refDistance: 16, volume: 0.85, onAction: ACTION_FIRE },
    reload: { src: reloadUrl, refDistance: 5, volume: 0.8, onAction: ACTION_RELOAD },
  },
} satisfies ViewDef
