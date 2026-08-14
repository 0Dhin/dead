> **Inherited record — schizo ADR 0001.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0001`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0001 — Sim/view def split: ops-vs-draw is the rule

**Status:** accepted (2026-07-18)

fy kept render-only fields (rig, paletteHints, lamps, spin, wheelPose) on
the one EntityDef. schizo splits defs so the server/hash domain never
sees render data and view files can import three/assets freely. The
classification rule, after the review caught two traps: **data a client
reads to SUBMIT OPS is sim data; data read only to DRAW is view data.**
Consequences: `hitch`/`hitchBall` STAY sim (they drive the auto-hitch joint
op); `colorSlots` stays sim (the engine's spawn-time resolveColor reads it);
nested render hints (SeatDef.posture, SlotDef.bone*) stay sim rather than
forcing parallel per-seat overlay structures. ViewDefs are registered
client-side, keyed by the sim def's registry name; the join happens by name
(palette = SimDef bounds × ViewDef hints). Enforcement is `schizo check`'s
import-graph rule, not filenames alone — a sim file reaching a view-exempt
helper would otherwise smuggle banned math into the tick.
