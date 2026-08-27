# 0064 — A dropped frame is not a dead loop

**Status: ACCEPTED** (2026-08-27). `packages/client/src/frame-guard.ts`, wired
at the single call site in `createApp.ts` (`guardFrame(frameBody,
requestAnimationFrame)`). Pinned by `packages/client/test/frame-guard.test.ts`.

## The gap

The frame loop ended like this:

```ts
function frame(now: number): void {
  …every read, pose, overlay and HUD write the client does…
  requestAnimationFrame(frame)   // ← the last statement, nothing catching
}
requestAnimationFrame(frame)
```

**One throw, anywhere above that line, ended the game.** Not a hitch and not a
degraded mode: the reschedule was skipped, no further frame was ever asked for,
and the loop was gone for the rest of the session. There was a second copy of
the same hazard in the frame cap's early return.

What that looks like to a player is the worst shape a bug can take:

| | |
|---|---|
| the picture | frozen on the last good frame |
| the tab | responsive — scrolls, clicks, devtools open fine |
| the sim | stopped dead, mid-anything |
| the reason | one console line, unprompted, easily already scrolled away |
| what it is called | **"the game freezes"** |

Every fault reaching the frame path — a typo in a content view, a transient
null on one interpolation, a genuine engine bug — arrived wearing that same
costume and carrying no evidence. Two very different problems (a bad frame, and
a GPU or compositor stall) produce a picture the player cannot tell apart, and
the shape of the report is identical, so the first hour of every investigation
goes on deciding which one it even is.

That is not a hypothetical. It is why this ADR exists: a freeze was reported,
and nothing about the symptom narrowed it, because the loop had been designed
so that a recoverable fault and a fatal one look the same.

## The decision

**The reschedule is unconditional. A frame that throws is a dropped frame.**

`guardFrame(body, schedule, report?)` wraps the frame body and hands back the
callback the loop actually runs. `schedule(frame)` sits after the `try/catch`,
outside it, so it happens whatever the body did.

Two properties, and the second matters as much as the first:

* **The loop continues.** A recoverable fault costs one frame and the next gets
  a fresh try. A permanent one costs every frame — and still leaves a running
  game to read the console beside, which is the whole point.
* **The fault is loud, and it is loud ONCE.** A throw on the frame path repeats
  at 60 Hz; three thousand identical console lines are as unreadable as none.
  The first of each distinct fault is printed with its stack, keyed on message
  *and* top stack frame, so two call sites failing the same way stay two
  entries. `faults()` and `seen()` keep the tally for a readout.

## What this is not

**It does not swallow exceptions.** Nothing is silently discarded: the first of
each is printed in full, and the counters stay live. The change is in what a
broken frame *costs* — visible and survivable, rather than invisible and
terminal.

It is deliberately not a `try` around individual subsystems. One guard at the
loop's edge is the whole contract ("the loop always asks for another frame")
and it cannot be partially applied or forgotten by the next system added to the
frame. Per-subsystem recovery, where some system genuinely wants to degrade
rather than drop a frame, belongs in that system.

## Consequences

* A frame fault now hitches instead of ending the session, so **"the game
  freezes" stops being ambiguous**: if the picture stops and the console is
  empty, the frame loop is fine and the stall is below it (GPU, device loss,
  compositor). That one bit of information was previously unavailable, and it
  is most of the diagnosis.
* The frame cap's early return no longer reschedules by hand — it just returns,
  and the guard does it. One reschedule, one place.
* Cost is a `try/catch` around a callback that already does thousands of times
  more work than the guard, and an `Array.includes` over a list that is empty in
  every healthy session.
