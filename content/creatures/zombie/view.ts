/**
 * The normal zombie's looks: the shared zombie view (`../kit.view`) plus its
 * own skin. Everything that used to be here — the flinch table, the rig
 * override, the three audio entries, the dissolve driver — is shared with the
 * three variants now; what is left is the two facts that differ.
 */
import type { ViewDef } from '@schizo/client/def'
import { zombieView } from '../kit.view'
import { ZOMBIE_SPEEDS } from '../speeds'
import normalzombieUrl from './normalzombie.vrm?url'

export default zombieView({
  avatarUrl: normalzombieUrl,
  eyeColor: 0xff2a2a,
  speeds: ZOMBIE_SPEEDS.zombie,
}) satisfies ViewDef
