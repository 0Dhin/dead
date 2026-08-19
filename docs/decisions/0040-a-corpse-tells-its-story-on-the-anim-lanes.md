# 0040 — A corpse tells its story on the anim lanes

**Status:** accepted · 2026-08-19 · the last free `AnimFlags` bit is spent
here (the next modifier costs a wire-format change)

## Context

The corpse dissolve (`content/creatures/kit.view.ts` `zombieFade`) reads
`health`, `gone`, `limbGone` and `doll.severed` — all script state, which
never rides the state lane by design. In SOLO the fade driver and the script
share one world and the dissolve works exactly as authored. In a MATCH every
client's copy of a hub-driven zombie holds its spawn defaults forever
(verified: hub `{health: 0, gone: 237}` four seconds after a kill, both
clients `{health: 100, gone: 0}`), so both fade branches were dead code on
every replica: corpses stayed solid until the despawn op popped them out of
existence, severed limbs never faded at all, and two players standing over
the same body watched different things.

This is not a netcode bug — it is a view reading state that S4's discipline
says was never going to be there. The fix has to be a derive, not a stream.

## Decision

**The dying brain levels `AnimFlags.DEAD`** (the eighth and last bit) every
corpse tick — `RAGDOLL` alone cannot tell a corpse from a knockdown that is
about to get up, and a level survives late joins and interest re-entry where
a one-shot action would be missed. **The view derives everything else it
needs from facts every replica already has:**

- the corpse clock: a wall-clock started the first frame DEAD is observed,
  run through the SAME `fadeAt` curves as the sim path;
- severed limbs: a `SEVER_PARTS` joint the def declared that the instance no
  longer has was removed by a detach OP — which reaches every replica,
  always — each with its own first-observation clock.

The derived path is **provably unreachable on the holder**: it requires the
DEAD flag *with* `health` still at its spawn value (the brain zeroes health
before ever setting the flag — that pair is the replica's frozen-state
signature), and it is only consulted when `doll.severed` is empty. Solo
keeps the exact script-clocked branches, bit for bit; the goldens never see
a difference.

Two stated approximations, both bounded by the curves' own linger windows:
the replica clock starts at death observed rather than at rest (the sim's
rest gate needs part velocities a fade driver doesn't have), so a
long-tumbling body fades that much earlier than the hub's ledger — hidden by
the 5 s `CORPSE_LINGER` for ordinary tumbles, and the despawn op still ends
things at the hub's exact tick everywhere. And the clock ticks in wall time,
which under a long tab-hide runs ahead of the paused sim — acceptable for a
fade whose end state is where it was heading anyway.

## Alternatives rejected

- **Stream script state (or just `health`).** A new stream for a render
  fade, against S4, paid on every entity every snapshot for a value that
  changes twice per life.
- **Key on tone/RAGDOLL heuristics.** A flattened-but-alive body is
  RAGDOLL at zero tone too; it gets up. The one bit is the honest signal.
- **A DEATH one-shot on the action lane.** Late joiners and interest
  re-entrants miss one-shots by design; the corpse must read as dead for
  minutes.

## Enforced by

`site/test/corpse-remote.test.ts` — kill through the real lane, read DEAD
off the watching replica (whose own script state is asserted frozen — the
bug's signature), and drive `zombieFade` against that replica across a
mocked wall clock: solid through the linger, dissolving after it, every
bone covered.
