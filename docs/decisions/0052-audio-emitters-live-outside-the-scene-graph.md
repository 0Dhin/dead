# 0052 — Audio emitters live outside the scene graph

**Status: ACCEPTED** (2026-08-25). `packages/client/src/render/audio.ts`;
the cull decision is pinned in `site/test/audio.test.ts`.

## The problem

At horde-300 every zombie carries three one-shot emitters (attack, death,
hurt). `AudioSync` gave each a holder `Group` + `PositionalAudio` in the
scene — 924 sounds + 924 holders, **~1,850 of the scene's 6,610 nodes**
(2026-08-25 sampling profile). three's `updateMatrixWorld` walk visits every
child unconditionally — visible or not, silent or not — so every frame
recomposed ~1,850 matrices for sounds that were almost all idle, and
`_projectObject` visited them again. The render pass measured 19.5 % of
wall; a fifth of the whole frame was partly this.

## The decision

**A `PositionalAudio` needs exactly one thing from three: a current
`matrixWorld` for its panner. It does not need scene membership for that.**

1. **Holders never join the scene.** Each is a detached root; `emitterTick`
   composes it by hand (`holder.updateMatrixWorld(true)` on a parentless
   object produces the same matrices and the same panner write the scene
   walk did). The sound child's local transform never changes, so it binds
   with `matrixAutoUpdate = false`.
2. **Only a PLAYING sound pays.** The matrix + panner pass runs only while
   `sound.isPlaying` — a silent emitter's panner position cannot matter. It
   runs AFTER the one-shot fire handling, so a fresh shot's first audio
   frame already carries its position. At an idle horde-300 this leaves
   ~900 emitters costing nothing.
3. **An audibility cull on top** (`cullDecision`, exported and pinned):
   beyond 15× refDistance the panner rolloff has a sound under 1/15 gain —
   inaudible under any horde mix — so loops stop and the tick skips; back
   inside 12× they resume. Hysteresis so a pacing body cannot flap.
   Ambience (refDistance ≥ 40) and bodyless emitters are never culled.
   `emitterFrame`'s edge bookkeeping still runs while culled, or a stale
   action seq would mis-fire a one-shot on re-entry.

`AudioSync` no longer takes a scene at all — the constructor change is the
contract: nothing this system owns is three's to walk.

## Measured

Same sitting, `?mode=sandbox&horde=300&crowdskin`, 30 s sampling profiles:
scene 6,610 → 4,782 nodes; the render bucket 21.6 → ~17 % of wall; the
audio tick itself 1.2 % (was inside the scene walk before, unattributable).
Paired with ADR 0046's K_j landing the same day: **48–51 → 65–68 fps**.

## What was verified, and how

Headless: the cull hysteresis (both states hold inside the band). Live, on
hardware: a forced one-shot's panner tracks its body to centimetres while
detached (`panner.positionX.value` vs body position, rAF-counted waits —
`document.hidden` makes `.value` probes lie, see the live-reading
procedure). Verified by ear the same day: the horde soundscape was
listened to after the change and passed — as expected, since the panner
writes are identical by construction.
