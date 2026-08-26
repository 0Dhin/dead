# The studio — what it is, and the redesign plan

*The studio (`/studio/`, `npm run dev` only, never in the build) is where poses
and clips get LOOKED AT — the other half of "measure what must not break, look
at everything else" ([weapon-hold.md](weapon-hold.md)). Two tools exist:
`/studio/anim/` scrubs any scenario through the real renderer, and
`/studio/clip/` plays the baked animation bank raw-vs-retargeted, side by
side. This doc is their doc. Right now it is mostly a PLAN — the redesign
below, phased for agents to build one commit at a time. When the phases are
done, the plan graduates and this becomes the record of how the studio works.*

---

## Follow-along ledger

One line per phase, ticked by the agent that lands it — this table is how a
human follows the work without reading diffs. No commit hashes: git holds
those, and a hash copied into a doc is a fact with two homes.

| Phase | What lands | Done |
|---|---|---|
| 0 | ADR 0055 + the theme: game tokens become the studio's stylesheet; landing page wears it; the drift-guard test exists | ✅ |
| 1 | The shared chrome (widgets + one keyboard map + `Player`), proven by rebuilding the anim editor on it | ✅ |
| 2 | The clip viewer joins the same chrome; the last legacy stylesheet dies | ✅ |
| 3 | The loop gets shorter: URL place-keeping, subject filters and stepping in both tools, the key editor's sweep pass | ✅ |
| 4 | Closeout: dead code swept, docs graduated, STATUS/PLAN updated, the human look pass | ☐ |

Build them **in order** — each phase stands on the one before. Every phase
ends green (`npm test` · `npm run typecheck` · `npm run check`), committed on
`dhin`, and *looked at* (`npm run dev` → `localhost:5173/studio/`).

---

## The problem

The studio grew tool by tool, and it shows in exactly the way this repo
teaches you to expect:

- **Three hand-rolled `<style>` blocks**, one per HTML file, copy-pasted and
  already drifted (`#row1`/`#row2` in one, `.row` in the other; tag styles
  bolted onto one copy). Nothing shares anything.
- **The transport UI is wired twice.** Play/pause/step/scrub/speed/loop, the
  keyboard shortcuts, the `.on` toggle idiom, the `$` helper, the
  `bits.join('<span class="sep">')` readout — all duplicated between
  `anim/main.ts` and `clip/main.ts`, with drift: the clip tool has ↑/↓ and a
  filter guard, the anim tool has Home/End, and neither has the other's.
- **The look belongs to no one.** Blue-grey web chrome, an amber accent
  (`#e8b563`), rounded corners — while the game one tab over is COLD LIGHT:
  achromatic ink on near-black, rank carried by rule weight and type size,
  square everything, and chroma reserved for exactly one meaning
  (`content/ui/tokens.view.ts`).

The 3D half is in good shape and is **not the subject**: `shared/scene.ts`
and `shared/transport.ts` are already the shared model layer, and the clip
tool's `bank`/`skeleton`/`doll-preview` are domain code. This plan is about
the chrome around them.

## The decision (→ ADR 0055, written in phase 0)

**The studio wears the game's ink.** Not "inspired by" — the studio's
stylesheet takes its every colour from `content/ui/tokens.view.ts`, the same
single source the HUD and menu paint from, and a test pins the conformance so
it cannot drift silently. When the game's look changes, the studio's follows.

The import direction is legal and already trodden: the studio is dev-only
site machinery and `clip/main.ts` imports from `content/clips` today. Content
never learns the studio exists.

**But it is a dialect, not a costume.** The game draws marks on angled glass
through a render target; the studio is DOM in a browser tab, and a dev tool
has needs a HUD does not. The dialect rules:

1. **The inks, verbatim.** `INK`/`INK_DIM`/`INK_FAINT` on `GROUND`, `RAIL`
   for the one recessed step, `TRACK` for every unfilled channel (the scrub
   track — same idiom, same value). Rank by `RULE` weight, space by the
   `SPACE` scale, `RADIUS` stays 0. Square corners are the fastest single
   change that stops this looking like a web page.
2. **Type carries the same meaning.** The grotesque stack is the voice
   (labels, names, tool titles); mono is for data (every numeral, every
   identifier, everything that sits in a column). The game's sizes transfer
   directly — `label` 11px tracked caps, `value` 13px mono, `name` 16,
   `title` 22 — because they were chosen for legibility under WORSE
   conditions than DOM.
3. **Chroma means "something is wrong", and nothing else.** The game reserves
   red for threat; the studio's translation is `THREAT` for warnings only —
   the over-limit joints readout (already red today), a stale/failed state.
   The amber accent dies. Selection, focus, beats, shipped-vs-survey — all of
   it becomes ink tier + weight, exactly the game's `STATE` table
   (`selected`/`focused`/`available`/`inactive`).
4. **DOM stays DOM.** No in-scene UI for the studio (that surface exists for
   a game reason; a tool wants inspectable, selectable, instantly-iterable
   elements), no framework (vanilla TS factories, matching how the studio is
   already built), no build step, no shipping (`site/dist` stays
   `index.html` only).

## The shape after

```
site/studio/
├── index.html            landing shell (links theme.css, minimal markup)
├── shared/
│   ├── scene.ts          UNCHANGED — the staged pack + Orbit
│   ├── transport.ts      UNCHANGED — reset-and-replay scrub model
│   ├── theme.css         ALL studio style. :root tokens copied from
│   │                     content/ui/tokens.view.ts + every widget rule,
│   │                     written only against those vars
│   ├── dom.ts            $ and el() — the two helpers, once
│   └── chrome.ts         the widget factories + Player + one keyboard map
├── anim/
│   ├── index.html        thin shell: head + <div id=app> + module script
│   ├── main.ts           builds its chrome from shared/, keeps its readout
│   │                     fields, fp/onStep logic, globalThis.studio
│   └── keys.ts           the key editor, on theme.css classes
└── clip/
    ├── index.html        thin shell
    ├── main.ts           same chrome, its own pose loop
    └── bank.ts / skeleton.ts / doll-preview.ts / clip-bank.gen.ts  UNCHANGED
```

Two ideas carry the DRY weight:

**`theme.css` is a pinned copy, not a second definition.** CSS cannot import
TypeScript, so the token values are *copied* into `:root` custom properties —
and `site/test/studio-theme.test.ts` asserts every colour literal in the file
equals a `tokens.view.ts` export, and that **no colour literal exists anywhere
else under `site/studio/`**. The same shape as the CONTENT stamp: a copy that
cannot drift silently, and the test tells you exactly which value to re-paste
when the game moves.

**`Player` is the one interface the chrome binds.** The two tools scrub
different things (a sim tick via reset-and-replay; a clip frame via a local
loop) and that difference is real and stays — but play/pause/step/seek/
speed/loop/subject-stepping is one contract:

```ts
export interface Player {
  playing: boolean
  toggle(): void
  pause(): void
  step(d: 1 | -1): void
  seek(pos: number): void      // absolute, in the tool's own unit
  readonly pos: number
  readonly length: number      // ticks or frames — the timeline doesn't care
  speed: number
  loop: boolean
  subject(d: 1 | -1): void     // ↑/↓ — next scenario, or next clip
}
```

`chrome.ts` exposes factories, each returning an element plus a tiny API —
roughly: `toolbar(...)`, `button(label, opts)` (toggle-capable, replaces the
`.on` idiom), `pick(title)` (a grouped `<select>`, subsuming
`fillScenarioSelect` and the clip list fill), `filterField()`,
`timeline({beats?, onSeek})` (the custom scrub: `TRACK` channel, ink
playhead, clickable beat ticks with labels), `transportCluster(player)`
(⏮ ◀ ▶ ▶| ⏭ + speed + loop, wired), `readout()` (label-over-value
instruments — label tier caps over mono values, `warn` renders in `THREAT`),
`hintRow(...)`, and `bindKeys(player)` — the ONE keyboard map
(space/←/→/Home/End/↑/↓, with the typing-in-an-input guard), so the two
tools can never disagree about what space does again.

Keep the factories at this altitude: small functions returning DOM. If a
widget wants state management, it is trying to become a framework — stop.

---

## Rules for every phase (the agent contract)

- **Branch `dhin`. One commit per phase**, message in house style:
  `studio: <what happened> — <phase/ADR ref>`. Tick your ledger row and fill
  the commit hash *in the same commit*.
- **The guard will ask.** Everything under `site/studio/` and `site/test/` is
  outside the safe zone, so each write prompts a human — that is the system
  working, not an obstacle. For the stretch, the human may run
  `npm run guard:off` first and `npm run guard:on` after; never route around
  it yourself.
- **Green means all three**: `npm test`, `npm run typecheck`,
  `npm run check`. This work touches **no sim code**, so if `check` asks for
  a new CONTENT stamp, you edited something you should not have — stop and
  look. Same if `golden-pose`/`golden-scenarios` flip: the studio adds no
  scenarios and changes no behavior.
- **Phases 1–2 are restructure-and-restyle with ZERO feature loss.** The
  parity checklist in the phase brief is the contract; walk it item by item
  in the running tool before committing.
- **Do not touch**: `shared/scene.ts` / `shared/transport.ts` internals
  (consume them), `clip/bank.ts` / `skeleton.ts` / `doll-preview.ts` /
  `clip-bank.gen.ts`, anything under `packages/`, anything under `content/`
  except the one sanctioned export in phase 0.
- **End with eyes.** `npm run dev` → `/studio/`, both tools, real browser.
  Say plainly in the commit body what you looked at — and what you didn't.

---

## Phase 0 — the ground

**Goal: the look exists as one file, the landing page wears it, and the test
that keeps it honest is in place.**

1. **Export the font stacks.** `content/ui/tokens.view.ts` keeps `FONT_UI`
   and `FONT_MONO` private; export them (safe-zone edit, two keywords). Run
   `site/test/ui-tokens.test.ts` to confirm nothing pins the export surface.
2. **Write the ADR** — `docs/decisions/0055-the-studio-wears-the-games-ink.md`.
   Context: three drifted style blocks, a look belonging to no one, and a
   tokens file one import away. Decision: the dialect rules above (inks
   verbatim; type roles transfer; chroma = wrong; DOM, no framework; pinned
   CSS copy + conformance test rather than runtime injection — chosen so the
   pages style before script and stay plain CSS, accepting a paste step the
   test enforces). Consequences: game restyles propagate via a failing test;
   the amber accent is gone; the studio can never silently invent a look.
3. **Build `site/studio/shared/theme.css`.** `:root` block: every colour from
   `tokens.view.ts` (`--ink`, `--ink-dim`, `--ink-faint`, `--ground`,
   `--rail`, `--threat`, `--track`, the three `--rule-*` colours), the font
   stacks, the type scale (`--type-label: 11px` … `--type-title: 22px`), the
   space scale, weights, tracking. Below it, the base rules — `body`, links,
   `button`, `select`, `input`, `kbd`, `.toolbar`, `.readout`, `.timeline`,
   `.tag`, states — written ONLY against the vars. Square corners
   throughout. States follow the game's table: selected = ink+strong,
   focused/hover = ink+medium, available = dim, disabled = faint.
4. **Write `site/studio/shared/dom.ts`**: the `$` helper and a small `el()`
   builder, exported once.
5. **Re-skin the landing page** (`site/studio/index.html`): delete its inline
   style block, `<link rel="stylesheet" href="./shared/theme.css">`, keep the
   three cards (anim / clip / model-soon) as the first consumer of the
   language — tool names at `name` size in ink, descriptions dim, the `soon`
   card faint, hover by ink/weight not colour.
6. **Write `site/test/studio-theme.test.ts`** (three asserts, grep-shaped
   like `ui-tokens.test.ts`):
   - every colour literal (`#…`/`rgba(…)`) in `theme.css` equals a value
     exported by `content/ui/tokens.view.ts`;
   - no colour literal appears in any other file under `site/studio/` —
     seeded with an explicit legacy allowlist
     `LEGACY = ['anim/index.html', 'clip/index.html']` that phases 1–2
     shrink and phase 3 asserts empty;
   - no `<style>` block in any studio HTML file outside that same allowlist.

**Accept when:** landing page is fully in the language (screenshot it); anim
and clip tools still work untouched; new test green; all three gates green;
ledger row 0 ticked.

## Phase 1 — the chrome, proven on the anim editor

**Goal: the widgets exist once, and the anim editor is rebuilt on them with
nothing lost.**

1. **Write `site/studio/shared/chrome.ts`**: the `Player` interface and the
   factories listed above. The timeline is the one real widget: a `TRACK`
   channel (26px stays a good height), a 2px ink playhead, played-portion
   fill in faint ink, beat ticks as clickable rule-weight marks whose labels
   surface on hover (`title` today's way is fine; a small ink label is
   better), pointer-capture drag to seek. Seek storms are already coalesced
   by `Transport` — do not debounce in the widget.
2. **Thin the shell**: `anim/index.html` becomes head + `#app` + module
   script; its style block dies; remove `'anim/index.html'` from `LEGACY`.
3. **Rebuild `anim/main.ts` on the chrome.** Wrap `Transport` in a `Player`
   (`seek` pauses-and-seeks as today; `subject` steps the scenario list).
   The readout becomes `readout()` instruments — same fields, now
   label-over-value: `t`, `state`, `flags`, `up`, `y`, ragdoll
   phase/clip/mirror/`gp`, `stagger`, `tone`. Keep intact and prove by eye:
   the fp/onStep pawn-hide logic, avatars-reload-reseek, follow, the frame
   loop, `globalThis.studio`.
4. **Re-dress `keys.ts`** on theme classes (a mono table: `p` in ink strong,
   fields as label-tier captions over inputs, `RULE.row` separators, copy-TS
   as a standard button). Behavior untouched — its sweep pass is phase 3.

**Parity checklist (walk it live):** scenario picker grouped as before ·
⏮ ◀ ▶ ▶| ⏭ · speed 1/½/¼/⅒ · loop · keys panel toggles and edits live ·
follow toggles · avatars reloads into the same tick · beats jump on click
and name themselves · scrub drags smoothly · readout shows every field above
· space/←/→/Home/End · ↑/↓ now steps scenarios · home link · console rig
still `studio.{transport,orbit,view}` · fp still works from the console.

**Accept when:** the checklist passes in the browser, the tool reads as COLD
LIGHT (no amber, no radius, ink states), gates green, ledger row 1 ticked.

## Phase 2 — the clip viewer joins

**Goal: the second consumer proves the chrome is general; the last legacy
stylesheet dies.**

1. Thin `clip/index.html` to a shell; remove it from `LEGACY` (now empty —
   delete the allowlist mechanism so the test holds the whole tree).
2. Rebuild `clip/main.ts` on the chrome: a `Player` over its frame loop
   (`seek` = set frame; `subject` = step the *filtered* clip list, as
   today). Where the chrome lacks something the clip tool needs, generalise
   the factory rather than forking it — `tag()` for shipped/survey (now ink
   tiers: shipped = ✓ + ink; survey = faint — not green/amber),
   `filterField()` wired to the pick, the readout's `warn` carrying the
   past-the-cone joints in `THREAT`.
3. The two tools should now share every pixel of chrome and differ only in
   their toolbar contents and readout fields. Read both `main.ts` files side
   by side and delete anything duplicated that `chrome.ts` should own —
   this is the moment the DRY debt is actually paid.

**Parity checklist:** filter narrows the list and ↑/↓ respects it · grouped
clip list with ✓/frames/duration · shipped/survey tag · play/pause/step ·
speed · loop · root toggle · rest toggle (both lanes) · scrub · readout
(frame, t, bones, root, lanes, limits-with-warning, bank count) ·
space/←/→/↑/↓/Home with the filter-typing guard · `globalThis.clipStudio`.

**Accept when:** checklist passes live, both tools are visibly ONE family,
`studio-theme.test.ts` holds with no allowlist, gates green, row 2 ticked.

## Phase 3 — the loop gets shorter

**Goal: the UX work — everything here shortens the tune-look-tune loop the
studio exists for.**

1. **URL place-keeping, both tools.** `?scenario=…&t=…` / `?clip=…&f=…` plus
   the cheap toggles (anim: `follow`, `avatars`, `speed`, `loop`; clip:
   `root`, `rest`, `speed`, `loop`, `filter`), written with
   `history.replaceState` on change, read at boot. The payoff is the whole
   point: a vite reload after editing `getup.ts` lands you at the SAME tick
   of the SAME scenario — today it boots to `SCENARIOS[0]` and the loop the
   key editor exists for pays a re-navigation every save. Also makes a pose
   shareable as a URL. Keep it in one small `shared/url.ts` with
   `read()`/`write(partial)` and no opinions about which keys exist.
2. **The anim tool gets the filter field** the clip tool already has, on the
   scenario list — parity in the other direction.
3. **Beat labels earn their place**: beats render their `label` text (label
   tier, dim) when the bar has room, not only on hover — the beats are the
   scenario's table of contents and today they are six identical ▲.
4. **The key editor's sweep pass.** Each numeric field becomes a
   drag-to-sweep scalar (pointer-capture horizontal drag scrubs the value
   through its `FIELDS` range; click still types) — "sweep it; do not reason
   about it" is the documented method and today it costs a keystroke per
   step. Re-seek on change stays as-is; copy-TS stays the write-back.

**Accept when:** reload lands where you were in both tools (demonstrate:
edit a getup key, save, land at the same tick with the change visible);
filters/beats/sweep verified live; gates green; row 3 ticked.

## Phase 4 — closeout

**Goal: the record matches the code, and a human has looked.**

1. Sweep the tree: no dead helpers left in either `main.ts`, no unused CSS,
   `dom.ts`/`chrome.ts` exports all consumed.
2. **Graduate this doc**: rewrite it as the studio's record — what the
   studio is, the tool inventory, the chrome contract (`Player`, the
   factories, the theme test), how to add a third tool (the model editor
   card is still waiting) — and shrink the plan to a line pointing at the
   ADR. Keep the docs/README.md row pointing here.
3. STATUS.md gains the *replaced* present ("the studio: two tools, one
   chrome, the game's ink — ADR 0055"); PLAN.md's studio line gets its ✓.
4. **The human look pass** — the acceptance test is eyes, same as the poses:
   both tools plus the landing page, on real hardware, judged against the
   game's own menu one tab over. List what was looked at in the commit body;
   anything that reads wrong becomes a line back in PLAN.md, not a silent
   fix-later.

**Accept when:** docs/STATUS/PLAN all say the same true thing, the tree is
clean, rows 0–4 ticked with commits.

---

## Explicitly not in this plan

- **The model editor.** The third card stays "soon"; this plan makes it
  cheap to build later (shell + chrome + a scene), which is the favour it
  needed.
- **In-scene studio UI, frameworks, a build step, shipping the studio.** See
  the dialect rules — each is a "no" with a reason, recorded in ADR 0055.
- **New scenarios, sim changes, golden re-baselines.** The studio looks; it
  does not touch what it looks at.
- **A settings/persistence system.** The URL is the state. If a preference
  ever outgrows it, that is the day to decide, not today.
