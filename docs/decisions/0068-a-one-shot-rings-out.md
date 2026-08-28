# 0068 — A one-shot rings out

**Status:** accepted, 2026-08-27
**Where:** `AudioEmitter.alts`/`rateJitter` (`client/def.ts`), the one-shot
node pool + `nextAlt` (`client/render/audio.ts`), and the first customers:
the zombie kit's three swipe takes + hurt jitter
(`content/creatures/kit.view.ts` — `attack2/3.mp3` moved beside the kit,
where shared assets live), and a small fire jitter on all three guns.
**Pinned by:** `site/test/audio.test.ts` (`nextAlt` never repeats, covers all
other takes, degrades to one). The decision core `emitterFrame` is untouched.

## The problem

The one-shot lane played ONE buffer through ONE node: `if (isPlaying) stop();
play()`. Two consequences, both exactly what real gun recordings would run
into the day they arrive:

- **Rapid fire cut its own tail.** A rifle report is ~0.4 s of crack + ring;
  at a 6-tick cadence each shot beheaded the last, so sustained fire sounded
  like a shorter, thinner file than the one on disk.
- **Every fire was the same file at the same pitch.** A horde of swipes — or
  seven flinches in a mag-dump — rang one sample like a key on a keyboard.
  The zombie's `attack2/3.mp3` sat committed with nothing able to play them.

## The decision

Three small mechanisms on the plumbing, none on the wire and none in the
decision core:

1. **A per-emitter node pool** (cap 3, lazily grown, all on the one detached
   holder — ADR 0052's accounting holds): a fire takes a free node, so the
   previous report rings out under the new one. Loops keep exactly one node —
   a loop restarting on a second node would be two loops.
2. **`alts`** — one-shots pick each fire's buffer from `[src, ...alts]` via
   `nextAlt`: uniform over the OTHER takes, so the same file never plays
   twice in a row, and one take degrades to the old behavior.
3. **`rateJitter`** — ±fraction of playback rate per fire (0.06 ≈ a
   semitone). The cheapest variation there is; it helps even a single
   placeholder file. Render-side randomness — nothing is streamed, nothing
   is hashed.

## Consequences

- Real recordings drop in as `src` + a couple of `alts` and immediately
  sound like a production lane, which was the point.
- Up to 2 extra WebAudio nodes per one-shot emitter exist ONLY once that
  emitter has overlapped — an idle horde allocates nothing new, and the cull
  still stops every node.
- Pitch jitter on a LOOP is deliberately unsupported (`drive` owns rate).
