/** The superzombie's looks: the shared zombie view plus its own skin. */
import type { ViewDef } from '@schizo/client/def'
import { zombieView } from '../kit.view'
import avatarUrl from './superzombie.vrm?url'

export default zombieView({ avatarUrl, eyeColor: 0xc46aff }) satisfies ViewDef
