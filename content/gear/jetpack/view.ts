import type { ViewDef } from '@schizo/client/def'

/**
 * The pack's render half. It draws from its own sim prim like any other
 * prop — what this file adds is the STUDIO's opt-in.
 *
 * `paletteHints` used to mean "the in-game place tool may spawn this". That
 * tool is gone (ADR 0076) and the hint outlived it: the studio's world tool
 * reads the same derivation to mark which defs carry an authored ghost
 * footprint, so a pack you can drop onto the map from the editor says so
 * here. The footprint and rest height derive from the prim; nothing to
 * override.
 */
export default { paletteHints: {} } satisfies ViewDef
