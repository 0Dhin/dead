import type { ViewDef } from '@schizo/client/def'

/**
 * The Director is bodyless — no model, no rig, no parts. World ambience
 * used to hang off this view as a single positional loop at the origin;
 * that loop hard-cut at the buffer end. The layered soundscape now lives
 * on the environment hook (`content/world/soundscape.view.ts`), which can
 * crossfade and read the wave clock. This file stays so the manifest has
 * a view to register.
 */
export default {} satisfies ViewDef
