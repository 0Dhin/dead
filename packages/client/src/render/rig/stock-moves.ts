import { AnimState } from '@schizo/engine'
import { hangArms, hangTargets, updateHang } from './states/hang'
import { updateVault, vaultArms, vaultTargets } from './states/vault'
import { updateWallrun, wallrunArm, wallrunRootTilt, wallrunTargets } from './states/wallrun'
import type { MoveModule } from './moves'
import { Keep, Suppress } from './moves'

/**
 * The STOCK traversal set — hang/mantle, vault, wallrun.
 *
 * Split from `moves.ts` so that `rig.ts` can import the registry machinery
 * without importing these. Nothing in the driver's graph reaches this file;
 * only a view that DECLARES `moves` does. A game that ships
 * `{...pawnView(), moves: []}` therefore leaves hang, vault and wallrun out
 * of its bundle entirely rather than merely switching them off.
 *
 * The adapters are deliberately thin. Each state module keeps the signature it
 * already had, and the glue lives here — so this change moved no pose maths at
 * all, which is what let the goldens stay byte-identical through it.
 */
export const HANG_MOVE: MoveModule = {
  name: 'hang',
  states: [AnimState.HANG, AnimState.MANTLE],
  suppresses: Suppress.BODY | Suppress.ARMS,
  // A hanging head stays on the player's look, and a hanging body's LEGS stay
  // gravity's — the sim drops their tone while `st.hang` is live and takes it
  // back the tick a mantle starts, so this one flag covers both states.
  keeps: Keep.AIM | Keep.DOLL,
  update: (inst, ent, dt, ctx) =>
    updateHang(inst, dt, ent.animState === AnimState.HANG, ent.animState === AnimState.MANTLE, ctx),
  targets: (t, inst, ent) => hangTargets(t, inst, ent.animState === AnimState.MANTLE),
  arms: hangArms,
}

export const VAULT_MOVE: MoveModule = {
  name: 'vault',
  states: [AnimState.VAULT],
  suppresses: Suppress.BODY | Suppress.ARMS,
  keeps: 0,
  update: (inst, _ent, dt, _ctx, active) => updateVault(inst, active, dt),
  targets: (t, inst) => vaultTargets(t, inst.vaultT),
  arms: vaultArms,
}

export const WALLRUN_MOVE: MoveModule = {
  name: 'wallrun',
  states: [AnimState.WALLRUN],
  // NOT Suppress.BODY: the wallrun shapes the body onto the face OVER a real
  // run, so the overlays and the gait both keep running underneath it.
  suppresses: Suppress.HOVER,
  keeps: Keep.BOB,
  overGait: true,
  update: (inst, ent, dt) => updateWallrun(inst, ent, dt),
  targets: (t, inst) => wallrunTargets(t, inst),
  rootTilt: wallrunRootTilt,
  freeArm: (ctx, world, inst, rec, freeL, freeR, vx, vz, swayX, bobY, dt) => {
    if (inst.wallrun.blend <= 0.02) return
    wallrunArm(ctx, world, inst, rec, inst.wallrun.left ? freeL : freeR, vx, vz, swayX, bobY, dt)
  },
}

/** The stock traversal set. A game that wants none of it declares `[]`. */
export const STOCK_MOVES: readonly MoveModule[] = [HANG_MOVE, VAULT_MOVE, WALLRUN_MOVE]
