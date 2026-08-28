import type { ViewDef } from '@schizo/client/def'
import { ACTION_FIRE, ACTION_RELOAD } from './entity'
import meshUrl from './CombatPistol.glb?url'
import shootUrl from './SFXshoot.mp3?url'
import reloadUrl from './SFXreload.mp3?url'
import hitUrl from './SFXHit.mp3?url'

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
    fire: { src: shootUrl, rateJitter: 0.05, refDistance: 16, volume: 0.85, onAction: ACTION_FIRE },
    reload: { src: reloadUrl, refDistance: 5, volume: 0.8, onAction: ACTION_RELOAD },
  },
  // A service pistol's shot (ViewDef.shot): between the .50AE and the carbine
  // on every axis — which is its whole identity. Feel-tune live.
  shot: {
    flash: { size: 1.15 },
    light: { intensity: 4.5, range: 6 },
    kick: { pitch: 0.016, yaw: 0.003, fov: 1.2 },
    rumble: { strong: 0.3, weak: 0.6, ms: 70 },
    casing: {},
    hole: { size: 1 },
    // SFXHit.mp3 sat committed and unwired since the gun landed (ASSETS.md's
    // "no hit-audio lane" note) — the confirm lane is that lane. It doubles
    // as the kill sound until a distinct one exists.
    confirm: { src: hitUrl, volume: 0.5, killVolume: 0.75 },
  },
} satisfies ViewDef
