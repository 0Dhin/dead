# 0117 — Resolution is a governor, and it only ever repairs

**Status:** accepted, 2026-09-06
**Sibling of:** the CPU load governor (`render/governor.ts`, built for the
2026-08-25 press capture).
**Depends on:** [0116](0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md)
(a tier states a pixel budget, and content owns the drawing buffer).

## The problem

The load governor sheds CPU work — pose sample rate, skinned-avatar count —
when the render thread is provably over budget. **Nothing degraded when the
GPU was.** That left the whole lower half of the device range with exactly one
answer to a slow frame: open the menu and turn something down.

That is the wrong answer twice over. A player mid-fight will not do it. And a
phone that was holding 60 comfortably five minutes ago and is now thermally
throttled has not changed any setting — there is nothing for them to have got
wrong, and the game has no way to notice.

ADR 0116 makes the boot guess better. It cannot make it right: what a machine
can hold is not a property of the machine.

## The decision

A second pure function beside `governorStep`, in the same shape and with the
same temperament — a decision over counters, testable headlessly, slow-twitch,
with a hysteresis band wide enough that it cannot flap. It publishes a factor
on `view.dynamicScale`; the world's own `applyResolution` multiplies it in.

**The drawing buffer keeps exactly one owner (content) and gains a third
input**: the tier's pixel budget, the player's Resolution row, and this. The
framework publishes a number and never calls `setPixelRatio` itself.

### It only ever repairs

The scale is clamped to 1 at the top. It can never make the picture *sharper*
than the tier and the player asked for, which is what stops it being a second,
competing owner of the buffer: the tier states the intent, the row states the
taste, and this gives some of it back to hold the frame rate. A player who
never drops below budget never sees it do anything.

### It steps, it does not slide

`setPixelRatio` reallocates every target sized from the drawing buffer — the
ambient-occlusion buffer, eleven bloom mips, six depth-of-field targets. A
continuously-varying scale would do that every frame. So the ladder is
discrete (1, 0.9, 0.8, 0.7, 0.6, 0.5) and a step is rate-limited to 1.5 s.
A badly over-budget machine reaches the bottom rung in about seven seconds,
which is slower than a cliff and faster than a player's patience.

Engaging takes 24 sustained over-budget frames — longer than the CPU
governor's 20, because **a resolution change is visible and a shed is not.** A
single hitch must never move the picture. Releasing takes 240 comfortable
frames: recovery is cheap to delay and expensive to flap.

### It works without `gpuMs`, and that is the whole point

`timestamp-query` is a desktop luxury. Most phones do not have it, and a phone
is the machine this exists for. So there are two overload signals:

- **With a GPU time**, use it.
- **Without one**, a frame that misses its budget while the CPU half is
  *comfortably* inside it (under 70%) can only be late for one reason.

The second is an inference, not a measurement, and the 70% is what keeps it
cautious: if the CPU is anywhere near budget the lateness has an explanation
that shedding pixels will not fix, and dropping resolution then would make the
picture worse for nothing. The right move there is to do nothing and leave it
to the CPU governor.

### Two things it refuses to read

- **A capped loop.** A frame-rate cap makes the loop refuse callbacks it could
  have drawn (ADR 0043), so its interval is a statement about the cap and not
  about the machine. Only a real GPU measurement survives a cap.
- **An unfocused window.** Every number is noise there — the reason the dev
  panel shouts about it. The rung is *held* rather than reset, so a player who
  alt-tabs away from a struggling frame does not return to a fresh collapse.

### A buffer change somebody else made is not evidence

Pipelines compile on the frames after a preset change and they are enormous; a
window drag or the Resolution row invalidates the cost history just as
completely. Without a settling window the governor reads a menu click as a
machine that cannot cope and drops a rung on the spot.

It is detected from the **pixel ratio** rather than polled from content's
setting key, which is the better instrument as well as the one that needs no
seam: it catches the tier, the row, a rotate and a resize with one test, and
the framework never has to learn what a graphics preset is called. Comparing
the governor's own rung is what distinguishes its own step from everyone
else's.

## Consequences

- `HudStats` gains `dynamicScale`, and the dev panel prints `dyn 0.80×` beside
  `gpuMs`. This is not decoration: **a `gpuMs` taken while the governor is
  repairing is a reading of what the frame was allowed to cost, not of what it
  costs.** A sweep that did not notice would conclude the machine got faster.
  It is named beside the number for the same reason the frame cap is named
  beside fps.
- The environment polls `view.dynamicScale` once per frame — one float
  compare, and it changes at most once per 1.5 s.
- `resolution-governor.test.ts` pins the properties rather than the
  arithmetic: a hitch does not move the picture, a boundary load settles
  instead of flapping, a capped or unfocused loop cannot fool it, and no
  sequence of comfortable frames can push the scale above 1.

## What is not verified

Everything here is pinned against synthetic counters. **It has never engaged
on a real phone**, which is the machine it was written for, and the specific
thing to watch is whether the step is *visible* — a resolution change on a
1.3 MP buffer is a bigger fraction of the picture than the same step on a
desktop. If it reads as a pop rather than as a softening, the fix is a shorter
ladder with smaller rungs, not a faster governor.
