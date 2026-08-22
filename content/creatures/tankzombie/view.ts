/** The tankzombie's looks: the shared zombie view plus its own skin. */
import type { ViewDef } from '@schizo/client/def'
import { zombieView } from '../kit.view'
import { ZOMBIE_SPEEDS } from '../speeds'
import avatarUrl from './tankzombie.vrm?url'

export default zombieView({
  avatarUrl,
  eyeColor: 0xff8c2a,
  speeds: ZOMBIE_SPEEDS['zombie-tank'],
}) satisfies ViewDef
