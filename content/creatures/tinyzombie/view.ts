/** The tinyzombie's looks: the shared zombie view plus its own skin. */
import type { ViewDef } from '@schizo/client/def'
import { zombieView } from '../kit.view'
import avatarUrl from './tinyzombie.vrm?url'

export default zombieView({ avatarUrl, eyeColor: 0x2aff2a }) satisfies ViewDef
