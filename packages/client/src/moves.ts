/**
 * `@schizo/client/moves` — the move-author's API.
 *
 * A move is a `MoveModule` on a character's `RigDef.moves` (ADR 0005), and the
 * intent is for the stock ones to become CONTENT — `content/moves/*.view.ts`,
 * droppable per game. Content may only import `@schizo/*` and its own folder,
 * so everything needed to WRITE a move has to be reachable from one public
 * subpath. This is that subpath, and it is usable today: a game can author its
 * own move in content against this API right now.
 *
 * The stock three have NOT moved yet. Moving them needs the frozen golden
 * fixture to declare its moves too, and that fixture deliberately does not
 * track live content — resolving that is its own change, not a rename.
 *
 * Deliberately narrow. It is the pose TOOLKIT (`PoseCtx` scratch, two-bone IK,
 * bone-angle blending), the per-instance state a module owns, and the shared
 * feel constants — not the driver, not the pools, not the renderer. A move
 * that needs something outside this list is either doing the driver's job or
 * wants a new capability bit, and both are worth noticing.
 *
 * Why `.view.ts` in content: the determinism domain is decided by FILENAME
 * (`check/main.ts`), and a move is render code that legitimately wants
 * `Math.sin`. Naming it anything else puts it in the sim domain, where it
 * would be banned from the trigonometry it is made of.
 */
export type { MoveModule, MoveFrame } from './render/rig/moves'
export { Suppress, Keep, moveFrame, NO_MOVES } from './render/rig/moves'
export { HANG_MOVE, STOCK_MOVES, VAULT_MOVE, WALLRUN_MOVE } from './render/rig/stock-moves'
export type { PoseCtx } from './render/rig/ctx'
export type { RigInst } from './render/rig/types'
export type { Euler3, PoseTable } from './render/rig/tuning'
export { applyPose } from './render/rig/tuning'
/**
 * The feel constants a move may legitimately need from OUTSIDE itself — and
 * this list is deliberately short, because a move's own numbers belong at the
 * top of the move's own file. That is where the stock three keep theirs now
 * (`WALLRUN_*` in `states/wallrun.ts`, `HANG_POSE`/`CLIMB_RISE`/
 * `CLIMB_HAND_RELEASE` in `states/hang.ts`, `VAULT_LAND_SEV` in
 * `states/vault.ts`), so copying a move carries its feel with it, which is
 * most of what copy-portable is supposed to mean. `moves.test.ts` keeps this
 * list from growing move-private numbers back.
 *
 * What survives is of two kinds. `CLIMB_HANG` and `VAULT_DUR` are sim↔render
 * SHARED numbers, mirrored in `@schizo/body`'s tuning and pinned equal by
 * `pawn-coupling.test.ts` — the sim's scripted body curve and the rig's pose
 * have to agree about how long a vault takes, and a shared number gets exactly
 * one definition. The rest are the DRIVER's, borrowed: a move that plants a
 * hand on a wall wants the driver's own idea of what counts as a wall
 * (`TOUCH_WALL_NY`) and of an open palm (`HAND_OPEN`), and one that hands the
 * run a landing wants the absorb clock the run is already reading
 * (`LAND_COMPRESS`/`LAND_RECOVER`).
 */
export {
  CLIMB_HANG, HAND_OPEN, LAND_COMPRESS, LAND_RECOVER, TOUCH_WALL_NY, VAULT_DUR,
} from './render/rig/tuning'
export { blendAngle, solveTwoBone } from './render/rig/ik'
