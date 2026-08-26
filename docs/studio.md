# The studio — the dev tools, and how to work on them

The studio is where poses and clips get **looked at**. It is the other half of
the method [weapon-hold.md](weapon-hold.md) states: *measure what must not
break, look at everything else.* The measured half is a test suite; this is
the half that is your eyes.

```
npm run dev   →  localhost:5173/studio/
```

Dev only. It is never in the build — `site/dist` is `index.html` and the game,
and nothing in the game entry reaches `site/studio/`.

| Tool | What it answers |
|---|---|
| [`/studio/anim/`](../site/studio/anim/) | *What does this scenario actually look like?* Any scenario from `@schizo/stage` — the same harness the goldens drive — scrubbed tick by tick through the real renderer. Gait, climbs, get-ups, weapon holds, first person, emotes. |
| [`/studio/clip/`](../site/studio/clip/) | *What did the animator actually make, and did the retarget keep it?* The baked animation bank on its own skeleton, raw on the left and commanded-onto-the-doll on the right, side by side. |
| `model` | Not built. The card is on the landing page saying so. |

The look and the chrome are one system, decided in
[ADR 0055](decisions/0055-the-studio-wears-the-games-ink.md): **the studio
wears the game's ink.**

---

## Why the tools are two tools

Because their units of work are genuinely different, and pretending otherwise
would cost more than it saved.

The anim editor's unit is a **scenario**: a real offline sim, where seeking to
tick *t* is reset-and-replay of 0..*t*. That is what makes dragging the
timeline backwards show exactly the frame you saw on the way forward, and it is
why a scenario's `input` and `at` must be pure in `t`.

The clip viewer's unit is a **table sampled at a normalised time**. No sim, no
physics, no tick. Its whole value is that nothing is interpreted — which is
what makes it the reference the other lanes are judged against.

Bolting them together would have meant a transport that means two different
things behind a mode flag, and a stage that spawns a pawn nobody is looking at.
Keeping them apart also keeps the clip viewer at **zero risk to the goldens**:
`golden-parity` sweeps `SCENARIOS` by filter, so every scenario added anywhere
is swept in — and this tool adds none.

What they share is the chrome, not the model.

## The shape

```
site/studio/
├── index.html            the landing page — three cards, no script
├── shared/
│   ├── theme.css         ALL studio style. The tokens, pinned.
│   ├── dom.ts            $, el, fill — the DOM helpers, once
│   ├── chrome.ts         the widgets, the Player contract, the keyboard map
│   ├── url.ts            the address bar as the tool's state
│   ├── scene.ts          the staged content pack + the Orbit camera
│   └── transport.ts      the reset-and-replay scrub model, and GROUPS
├── anim/
│   ├── index.html        a mount point: <div id="app"> and a module script
│   ├── main.ts           scenario choice, the readout fields, first person
│   └── keys.ts           the get-up key editor
└── clip/
    ├── index.html        the same mount point
    ├── main.ts           clip choice, the two lanes, the readout
    ├── bank.ts           shipped clips + the optional survey table
    ├── skeleton.ts       the raw lane's skeleton
    ├── doll-preview.ts   the commanded lane's doll
    └── clip-bank.gen.ts  the survey bake (gitignored; CLIP_BAKE_SURVEY=1)
```

Every page is a mount point on purpose. Markup in the HTML would be a second
place a control is declared, and the drift between two such places is what
ADR 0055 exists to end.

## The three things to know before editing

### 1. The look is a pinned copy, and a test holds it

`shared/theme.css` restates every value from `content/ui/tokens.view.ts` as a
CSS custom property. CSS cannot import TypeScript, so it is a copy — and
`site/test/studio-theme.test.ts` is what makes that safe. It asserts:

- every colour literal in `theme.css` is a value the tokens export;
- every token colour appears in `theme.css` (so the copy cannot go stale);
- **no colour literal exists anywhere else under `site/studio/`**;
- no studio page carries a `<style>` block, and every page links the theme.

**So: never type a colour into a studio file.** Use a `theme.css` class or a
`var(--token)`. If the game's tokens move, the test goes red and names the
value to re-paste — the same idiom as the CONTENT stamp.

The dialect, in one line each (ADR 0055 has the reasoning):

- **The inks verbatim.** Rank by `RULE` weight, space by the `SPACE` scale,
  `RADIUS` stays 0.
- **Type carries meaning.** Grotesque is the voice; mono is for data — every
  numeral, every identifier, always.
- **Chroma means "something is wrong".** `--threat`, for warnings only.
  Selection and focus are ink tier plus weight, the game's own `STATE` table.
- **DOM stays DOM.** No in-scene UI, no framework, no build step, never
  shipped.

One trap worth its own line: **a glyph can smuggle colour in.** `⏮ ⏸ ⏭`
(U+23EE/23F8/23ED) carry `Emoji_Presentation=Yes`, so a browser draws them from
a colour font — bright orange, on an achromatic UI. Neither U+FE0E nor
`font-variant-emoji: text` moved Chrome off Noto Color Emoji. The transport
glyphs are built from Geometric Shapes and an ASCII bar instead, which have no
colour form at all.

### 2. `Player` is the contract the chrome binds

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
  subject?(d: 1 | -1): void    // ↑/↓ — next scenario, or next clip
}
```

`pos` and `length` are in the tool's own unit. The timeline only computes
`pos / length`, so it does not need to know which, and a widget that asked
would be a widget with an opinion about its consumer.

The keyboard is bound **once**, against this interface, by `bindKeys(player)` —
space, ←, →, ↑, ↓, Home, End, with the guard that stops a focused filter field
eating the space bar. That is what stops the two tools drifting apart again;
before it, one had ↑/↓ and the other had Home/End and neither had both.

### 3. Everything else is a factory

`chrome.ts` is small functions returning DOM, plus a few methods where a widget
genuinely owns state a caller cannot see:

| | |
|---|---|
| `toolbar(...)` · `sep()` · `spacer()` · `homeLink()` | assembly |
| `button(label, onClick, opts)` | plain or latching (`toggle: true`) |
| `pick(title, onChange)` | a grouped `<select>`; `set()` returns the selection and **does not** fire `onChange` |
| `filterField(placeholder, onInput)` | narrows a list |
| `timeline(onSeek)` | the scrub bar, its playhead, its beats |
| `transport(player, opts)` | the transport cluster + speed + loop, wired |
| `readout()` | label-over-value instruments; `warn: true` renders in threat |
| `hint(text, ...keys)` · `tag(label, on)` | legends and one-word states |
| `chrome(...rows)` | mounts the bar into `#app` |

**If one of these starts wanting a lifecycle, a diff or a store, it is trying
to become a framework — stop.** That is the altitude ADR 0055 fixes.

Two details that look arbitrary and are not. `pick.set()` deliberately does not
fire its `onChange`: filling a list is not a human choosing from it, and a
`set` that fired made the anim editor load its first scenario twice at boot —
two `Transport.load` calls in flight, both disposing the same wasm world, which
is the double-free `transport.ts` documents. And the timeline is divs rather
than `<input type=range>`, because a range input cannot carry beat marks inside
its own track; the old tool drew a second layer over one and the two disagreed
about the ends, a range thumb being inset by half its width where the beat
layer was not.

## Recipes

### Add a readout field

Both tools build a `Field[]` every frame and hand it to `readout().draw()`.
Add an entry. Set `warn: true` only when the value means something is *wrong* —
it renders in the one chroma the palette protects.

```ts
out.push({ label: 'stagger', value: String(d.stagger) })
out.push({ label: `${over.length} past the cone`, value: over.join(' '), warn: true })
```

`draw` skips the DOM write when nothing visible changed, so a field that is
expensive to compute is the caller's problem, not the widget's.

### Add a toggle

```ts
const btn = button('follow', (on) => { orbit.follow = on }, {
  title: 'Keep the camera on the pawn',
  toggle: true,
  on: orbit.follow,   // the initial state, usually read from the URL
})
```

Then put `btn.node` in the toolbar, and add the key to the tool's `write({...})`
call so a reload remembers it.

### Remember something across a reload

`shared/url.ts`. Read at boot, write every frame:

```ts
const boot = readUrl()
let showRest = bool(boot, 'rest', false)
// …in the frame loop:
write({ clip: current.name, f: Math.round(frame), rest: showRest })
```

**This is why the tools keep your place**, and it is the single biggest thing
that shortens the loop: edit `getup.ts`, save, and vite's reload lands you on
the same tick of the same scenario with your change on screen. It also makes a
pose a link — `?scenario=rifle%20hold&t=300` names a frame precisely enough to
put in an ADR.

`write` coalesces to one `replaceState` per 500 ms with a trailing flush.
That is not tidiness — Chrome silently drops `replaceState` past roughly a
hundred calls in a rolling window, and a frame-rate writer froze the URL at a
stale tick with no error. Do not remove the throttle; do not add a second
writer that bypasses it.

### Add a third tool

The favour phases 0–3 did for the model editor:

1. `site/studio/newtool/index.html` — copy `anim/index.html`; it is eight lines.
2. `newtool/main.ts` — `bootView()`, an `Orbit`, a `Player` over whatever it
   scrubs, then `chrome(toolbar(...), toolbar(bar.node), read.node)` and
   `bindKeys(player)`.
3. A card on `site/studio/index.html`.

The theme, the widgets, the keyboard and the URL are free. Do not add a
stylesheet.

## Standing gates

- **`npm run typecheck` covers the studio** (since ADR 0055 — it did not
  before, and nothing under `site/studio/` had ever been typechecked).
- **The studio touches no sim code.** If `npm run check` asks for a new CONTENT
  stamp, or `golden-pose`/`golden-scenarios` flip, something was edited that
  should not have been. Stop and look.
- **`site/studio/` is outside the content safe zone**, so writes there ask a
  human (`.claude/hooks/content-guard.mjs`). For a planned stretch,
  `npm run guard:off` / `npm run guard:on`.

## What is still owed

- **The model editor.** The third card still says "not built".
- **`SWEEP_PX = 260`** — how far a drag on a key-editor field name travels to
  cross the field's whole range — is a guess that has never been held by a real
  hand. So is the 500 ms URL window, as a *feel* rather than as a measurement.
- **The clip viewer's framing is tight.** The two lanes sit 1.24 m apart with
  the camera at 2.1 m, which crops both at the default orbit on a wide window.
  Predates ADR 0055 and was left alone by it.
- **No tool remembers the camera.** The URL keeps what you were looking *at*
  but not where you were looking *from*, and a weapon pose is judged from four
  specific angles (weapon-hold.md). Orbit yaw/pitch/dist in the query string is
  the obvious next entry.
- **First person is console-only.** `studio.orbit.fp = true` is how you get
  there; it has no button, so the one view that showed the rifle crossing the
  near plane is the one view you have to know a magic word to reach.
