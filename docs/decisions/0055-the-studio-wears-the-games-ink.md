# 0055 — The studio wears the game's ink

**Status:** accepted, 2026-08-26
**Supersedes:** nothing. **Related:** [0017](0017-the-ui-draws-itself-last.md)
(COLD LIGHT, and why the tokens exist), [0004](0004-no-learned-motion-in-the-sim.md)
(why the clip tool has a raw lane at all).

## Context

`site/studio/` is the dev-only window the animation work is judged through —
`/studio/anim/` scrubs any scenario in the real renderer, `/studio/clip/`
plays the baked bank raw-against-retargeted. It is half of the loop
[docs/weapon-hold.md](../weapon-hold.md) states as the method: *measure what
must not break, look at everything else.*

It grew one tool at a time, and by 2026-08-26 it had three problems that are
all the same problem.

**Three hand-rolled stylesheets.** Every HTML file carried its own inline
`<style>` block, copy-pasted from the one before and already drifted — the
anim editor laid its toolbar out as `#row1`/`#row2`, the clip viewer as
`.row`, and the tag styles existed on one copy only. Nothing shared anything,
so nothing could be fixed once.

**The transport was wired twice.** Play, pause, step, scrub, speed, loop, the
`.on` toggle idiom, the `$` helper, the `bits.join('<span class="sep">')`
readout — all of it duplicated between `anim/main.ts` and `clip/main.ts`. The
drift had already reached the keyboard: the clip tool bound ↑/↓ and guarded
against typing in its filter, the anim tool bound Home/End, and neither had
the other's. Two tools that scrub things, disagreeing about what the keys do.

**The look belonged to no one.** Blue-grey web chrome, an amber accent
(`#e8b563`), rounded corners — while the game one tab over is COLD LIGHT
(ADR 0017): achromatic ink on a blue-black night, rank carried by the weight
of a rule, square everything, and chroma reserved for exactly one meaning.
The studio was not a quieter version of the game's language. It was a
different language, invented by nobody, maintained by no one.

The 3D half was never the problem: `shared/scene.ts` (the staged content pack
and the orbit camera) and `shared/transport.ts` (the reset-and-replay scrub
model) were already the shared layer, and the clip tool's bank, skeleton and
doll preview are domain code. The chrome around them was the debt.

## Decision

**The studio wears the game's ink.** Its stylesheet takes every colour, type
size, weight and space step from `content/ui/tokens.view.ts` — the same single
source the HUD and the menu paint from — and a test pins the conformance so it
cannot drift silently. When the game's look changes, the studio's follows or
the suite goes red.

The import direction is legal and already trodden: the studio is dev-only site
machinery, and `clip/main.ts` imports `content/clips` today. Content never
learns the studio exists.

**It is a dialect, not a costume.** The game draws marks on angled glass
through a render target; the studio is DOM in a browser tab, and a dev tool
has needs a HUD does not. Four rules decide what transfers.

1. **The inks, verbatim.** `INK`/`INK_DIM`/`INK_FAINT` on `GROUND`, `RAIL` for
   the one recessed step, `TRACK` for every unfilled channel — a scrub track is
   the same idiom as the menu's slider track and takes the same value. Rank by
   `RULE` weight, space by the `SPACE` scale, `RADIUS` stays 0. Square corners
   are the single fastest change that stops a tool looking like a web page.

2. **Type carries the same meaning it does in the game.** The grotesque is the
   voice — tool names, button labels, instrument captions. Mono is for data:
   every numeral, every identifier, anything that sits in a column. The sizes
   transfer directly (11px tracked caps / 13 mono / 16 / 22) because they were
   chosen to survive WORSE conditions than DOM.

3. **Chroma means "something is wrong", and nothing else.** The game reserves
   red for threat because the world's grade spares red for the thing trying to
   kill you. The studio's translation of that rule is `THREAT` for warnings
   only — the joints a clip drives past the doll's cone, a failed state. The
   amber accent dies. Selection, focus, beats, shipped-vs-survey: all of it
   becomes ink tier plus weight, exactly the game's own `STATE` table.

4. **DOM stays DOM.** No in-scene UI for the studio — `@schizo/ui` exists
   because the game needs its interface composited into the world's post
   chain, and a tool wants the opposite: inspectable, selectable, instantly
   iterable elements. No framework, no build step, and it is never shipped
   (nothing in the game entry reaches it, so vite emits no studio page).

**The stylesheet is a pinned COPY, and a test is what makes that safe.** CSS
cannot import TypeScript, so `site/studio/shared/theme.css` restates the token
values as `:root` custom properties. `site/test/studio-theme.test.ts` holds
the copy honest in both directions — every colour in `theme.css` is a token
value, and every token is carried by the CSS property NAMED for it (pairing,
not mere presence: a list of values alone cannot tell an inverted palette from
a correct one). It also forbids a colour literal anywhere else under
`site/studio/`, forbids a page-local `<style>` block, and requires every page
to link the theme. Same idiom as the CONTENT stamp — a copy that cannot drift
quietly, with the checker naming the value to re-paste.

**The 3D lane is derived, not copied.** Anything drawn in the scene rather
than in the chrome takes its colours from `site/studio/shared/palette.ts`,
which IMPORTS the tokens — TypeScript can reach them where CSS cannot, so
there is nothing to keep in step. That file exists because the rule above
missed an entire domain on its first pass: the test matched CSS spellings, and
three.js takes `0xRRGGBB`, so the skeleton and the doll went on wearing the
amber this ADR had just declared dead, and the over-limit tint went on being a
different red from `THREAT` — the exact defect the same commit removed from
the readout caption beside it. The preview is achromatic now, which is what
lets the one fault colour be the only chroma in the frame.

**One `Player` interface is what the chrome binds.** The two tools scrub
genuinely different things — the anim editor advances a sim tick through
reset-and-replay, the clip viewer advances a normalised time through a table
with no sim under it at all — and that difference stays. But play, pause,
step, seek, speed, loop and subject-stepping is one contract, so
`shared/chrome.ts` binds the contract and each tool implements it. The
keyboard map is bound once against it, which is what stops the two tools ever
again disagreeing about what the space bar does.

## Alternatives rejected

**Inject the tokens at runtime** — import `tokens.view.ts` from a module and
write CSS custom properties onto `document.documentElement` at boot. It is the
only option with no copy in it at all, and it was rejected because it makes the
page style AFTER script: an unstyled flash on every load, a tool that renders
wrong if the module throws, and CSS that cannot be read as CSS. The pinned copy
costs one paste, and the test is what turns that paste from a drift risk into a
mechanical chore with an error message attached.

**A CSS build step** (PostCSS, or generating `theme.css` from the tokens at
build time) would remove the copy honestly, and was rejected on altitude: the
studio has no build of its own, vite serves it as-is, and adding a pipeline to
a dev tool to save a paste that a test already guards is machinery that has to
be maintained forever to solve a problem for ten seconds a year.

**Build the studio on `@schizo/ui`** — the game's own in-scene surface. It
would be one mechanism instead of two, and it is wrong for the same reason the
package exists: that surface is built to composite into a rendered world, and
a dev tool that lives inside the thing it is inspecting cannot be inspected.
Text you cannot select, values you cannot paste, nothing DevTools can reach.

**Leave the studio alone and just deduplicate the TypeScript.** This was the
tempting half-measure — the DRY debt is real and the look is "only" cosmetic.
Rejected because the look is not cosmetic here: the studio is the instrument
the poses are judged with, and an instrument whose chrome fights the thing on
screen is a worse instrument. The amber accent competed with exactly the
signal the game's whole palette is arranged to protect.

## Consequences

- **A restyle of the game propagates to the tools, or the suite goes red.**
  That is the point, and it is also the cost: changing `tokens.view.ts` now
  means re-pasting into `theme.css`. The test names the value.
- **The tools can share a keyboard map, and therefore must.** A shortcut added
  to one appears in both. This is a feature that reads as a constraint the
  first time a tool wants a key the other should not have — and the answer
  then is a tool-local binding on top of the shared map, not a second map.
- **The amber accent is gone from the repo entirely** — including the 3D
  preview, which survived the first pass because the checker only understood
  CSS colour syntax. Nothing in the studio carries chroma except a fault.
- **A third tool is now cheap.** The model editor card had said "not built
  yet" since the studio existed; after this it was a shell, a `Player` and a
  scene, with the chrome free — and it duly got built on exactly that.
- **The studio's style cannot be edited in the file being looked at.** A
  one-off tweak inside `anim/index.html` now fails a test. Correct, and
  occasionally annoying — the tweak belongs in `theme.css` or it belongs
  nowhere.

The phased plan this was executed from, and the record of what the studio is
now, live in [docs/studio.md](../studio.md).
