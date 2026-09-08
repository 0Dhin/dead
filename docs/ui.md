# The UI — how to work with it

COLD LIGHT: bone-white marks on angled glass, drawn **in the scene** rather
than in the document, composited onto the end of the world's post chain.

This is the working guide — how to add things and what will bite you. For *why*
it is shaped this way, read
[ADR 0017](decisions/0017-the-ui-draws-itself-last.md) (the surface) and
[ADR 0018](decisions/0018-bindings-are-client-side-and-contextual.md) (input and
focus). Both carry addenda recording what was tried and reverted, which is
usually the faster read before proposing a change.

---

## The split: package vs content

Two homes, and there is one question that decides which:

> **Does the file name a colour, a panel, a tab, a readout, or a key?**
> Then it is content. If it only knows rectangles, textures, focus and events,
> it is the package.

| | |
|---|---|
| **`packages/ui`** (`@schizo/ui`) | The mechanism. `UiSurface`, `Panel`, `Rect`, `FocusGraph`, text/canvas primitives, pointer and directional-nav routing. Knows nothing about dead. |
| **`content/ui`** | dead's identity. Tokens, the combat HUD, the menu and its tabs, the settings schema, the default bindings. |

The package is a hypothesis being tested: copy this repo, delete `content/`, and
you should still have a working in-scene UI system with no opinion about how it
looks. Keep it that way — the moment `@schizo/ui` names a colour, it stops
being reusable and becomes a second definition of somebody's look.

```
content/ui/
├── kit.view.ts          the ONLY thing site/ imports
├── tokens.view.ts       the look: ink, type, rules, space, state
├── bindings.view.ts     dead's control scheme
├── surface.view.ts      the one UiSurface, lazily built
├── layout/              PURE ARITHMETIC — no canvas, no three
│   ├── scale.view.ts      how the UI sizes itself to a screen
│   ├── hud.view.ts        readout rects, the angle, the margins
│   └── menu.view.ts       menu chrome, focus graph, list windowing
├── paint/chrome.view.ts the design's vocabulary as canvas draws
├── hud/                 the combat readouts + the dev panel
├── menu/                the shell, its tabs, the character camera
└── settings/            the settings model, separate from its painting
```

Every file is `*.view.ts`. That is not decoration: `npm run check` classifies
content by **filename**, and anything not named `.view.ts` is treated as sim
code — where `three`, `@schizo/client` and `Math.random` are all banned.

---

## Recipes

### Add a readout to the HUD

1. **Rects** in `layout/hud.view.ts` — a pure function returning `Rect`s. No
   canvas here; this is the half that gets tested.
2. **A painter** in `hud/` — `paint…(ctx, w, h, data)` plus a `…Rev(data)` that
   folds everything visible into one number with `hash()`.
3. **A panel** in `hud/hud.view.ts`: `s.panel({ … })`, then paint it in `frame()`.
4. **A size** in `HUD_SIZE`, and a line in `site/test/ui-layout.test.ts`
   asserting it fits.

```ts
// layout/hud.view.ts
export function shieldLayout(w: number, h: number) {
  const [head, rest] = splitTop(rect(0, 0, w, h), TYPE.label + SPACE.s2, SPACE.s2)
  return { label: head, meter: rect(rest.x, rest.y, rest.w, 14) }
}

// hud/hud.view.ts — inside build()
this.shield = s.panel({
  cssW: HUD_SIZE.shield.w,
  cssH: HUD_SIZE.shield.h,
  anchor: 'bottom-left',
  yaw: YAW_LEFT,          // left panels take a POSITIVE yaw; right, negative
  pitch: PITCH_BOTTOM,
  bow: HUD_BOW,
  // `edgeReadout(sx, sy)` — local to hud.view.ts. It puts the panel a scaled
  // HUD_MARGIN in from the named corner, and scaling the margin WITH the panel
  // is the part that is easy to forget: a HUD that scales its panels but not
  // its margins drifts into the corner exactly as the screen gets bigger.
  responsive: edgeReadout(1, -1),
})

// …and inside frame()
this.shield.paint(shieldRev(d), (ctx, w, h) => paintShield(ctx, w, h, d))
```

### Add a menu tab

`menu/tabs.view.ts`. Every tab reduces to the same two lists — an optional
**rail** of categories and a list of **rows** — so the shell has one thing to
lay out, navigate and paint. A tab that wanted its own layout would need its
own focus graph, and a second focus graph is a second chance to strand a
control somewhere only a mouse can reach.

```ts
export function lootTab(items: () => readonly Item[]): TabModel {
  return {
    id: 'loot',
    label: 'Loot',
    rail: [],                 // empty rail ⇒ the tab uses the full width
    rows: (_rail) => items().map((i) => ({
      kind: 'info', label: i.name, value: String(i.qty),
    })),
  }
}
```

`rows` is a **function of the selected rail index and sub-tab**, called every
frame — it reads live state rather than caching a snapshot, and the `rev`
decides whether any of it gets rasterised. Four row kinds: `info` and `note` are read-only,
`control` and `action` are focusable (`isFocusable`), and the shell builds its
focus graph from that predicate alone. A fifth kind would need a fifth answer
to "what does Left/Right do to it".
Then add it to `menuTabs()` in `hud/hud.view.ts`. Empty tabs use
`emptyTab(id, label, note)` — **build them and mark them, never hide them**: a
tab that appears the day its first feature lands moves every tab beside it.
The converse is also true, which is why MAP was cut rather than left empty: a
tab with nothing behind it and no plan to fill it is a permanent apology.

**The one exception is a tab that is switched OFF rather than unbuilt.**
Multiplayer is hidden, not marked, while `MULTIPLAYER = false`
([ADR 0053](decisions/0053-multiplayer-is-parked-not-deleted.md)): the rule
above is about features that have not landed, and this one landed and was
parked. `menuTabs()` still builds it behind the flag, and
`site/test/multiplayer-off.test.ts` asserts its absence in both directions —
an exception to a house rule earns a test that says so out loud.

**The strip holds about four.** Tabs shrink to fit rather than overflowing, so
a fifth does not *break* anything — it just gets narrower than its own word, and
labels are drawn unclipped, so it bleeds into its neighbour on a small window.
`ui-layout.test.ts` trips below 48 px at the smallest supported size. A fifth
tab is allowed; it just has to arrive with a plan for the strip (abbreviated
labels, or a scrolling row), not as a one-line push.

A settings group can also carry `actions` — a plain row that DOES something
(`Centre sticks`). Not a fifth `Control` kind: the four kinds each answer "what
does Left/Right do to me", and an action's answer is "nothing", which is a
different question rather than a fifth answer. The menu shell already focuses
and runs `action` rows; a group's `actions` is what lets a settings category
emit one. Give it a `hint()` if the result is otherwise invisible — a row that
looks identical before and after you press it is indistinguishable from a dead
button.

### Add a setting

`settings/schema.view.ts` for the control, `settings/store.view.ts` for the key
and default. Three rules the file enforces:

- **Name the key once**, in `KEY`. A magic string duplicated between a reader
  and a writer is the classic way a setting stops persisting.
- **Every key gets a default and a reader.** `ui-settings.test.ts` asserts the
  three lists match — a key with no default reads `undefined` on a fresh
  profile, and a default with no reader is a value nothing can apply.
- **A Controls setting belongs to a DEVICE page.** Mouse things on Keyboard &
  Mouse, stick/rumble/aim-assist things on Gamepad. A setting that genuinely
  applies to both (Invert Y) is declared ONCE and put in both pages' groups —
  sharing the object is what stops the two pages drifting into two settings,
  and it is why the unique-id rule is per page rather than global.
- **Graphics settings are NOT declared here.** They come from the
  `SettingSpec[]` the world's environment declares (ADR 0016), which is the same
  list the dev panel reads its tier from. Two sources would disagree.
  Seven are declared today — the last two, **Camera motion** and **Field of
  view**, are the camera's own rows from `content/world/camera.view.ts` (ADR
  0114, [camera.md](camera.md)); the graphics preset stays FIRST because the
  stats panel names the tier by the first row: the quality **Graphics** preset, **Resolution**
  and **Grass** (both deliberately orthogonal to the preset ladder — see
  `quality.view.ts`), **Bodies** (avatars vs the prim rig), and **Frame
  Rate** (ADR 0043). Bodies is the
  pattern worth copying for anything a RENDER SYSTEM owns rather than the
  environment: its `onSelect` is empty, because `AvatarSync` polls
  `AVATARS_SETTING_KEY` every frame the way `render/audio.ts` polls its
  volumes, so writing the key IS the action. The key is exported from
  `@schizo/client` and imported by content, which is one definition — the audio
  volumes name their strings twice and a rename would break them silently.
  Frame Rate is the same shape one step further: its OPTION LABELS come from the
  kit too (`FPS_CAP_LABELS`, paired index-for-index with the `FPS_CAPS` the loop
  resolves), because an interval names no colour, panel, tab, readout or key —
  it is a property of the app loop, and what content owns is the row.
- **Gameplay settings are a different animal.** A setting the SIM reads is a
  desync (`content/world/quality.view.ts`, rule 1), so anything that changes
  the world is chosen before the world exists and the row reloads — see the
  game-mode picker and
  [ADR 0042](decisions/0042-a-game-mode-declares-its-world-and-its-hud.md).
  Bodies does not reload precisely because it is render-only.

### Give a category SUB-TABS

A third navigation level, inside one rail category
([ADR 0022](decisions/0022-controls-are-split-by-device.md)) — Controls holds a
page per device. Declare `pages` instead of `groups` and the strip draws itself:

```ts
{
  id: 'controls',
  label: 'Controls',
  pages: [
    { label: 'Keyboard & Mouse', groups: [...] },
    { label: 'Gamepad', groups: [...] },
  ],
}
```

Three things worth knowing before reaching for it:

- **Only when there are two or more.** A strip with one segment is furniture —
  a single-page category uses `groups` and gets no strip at all. `groups` and
  `pages` are both optional so neither is ever written as an empty array it
  does not mean.
- **It needs no navigation rules.** `FocusGraph` derives neighbours
  geometrically, so Up reaches the tabs and Down reaches the rows because that
  is where they are. `withSubtabs` takes the band off the top of the content
  column; `menuFocus` takes the segments and puts them in a `subtabs` group,
  which only decides where running off the end wraps to.
- **The strip opens on the DEVICE in the player's hands** when a page label
  says `keyboard`/`mouse` or `gamepad`/`controller`. A category whose pages are
  not devices matches nothing and opens on its first, which is correct.

### Add or rebind an action

`content/ui/bindings.view.ts`, spreading `STOCK_ACTIONS`/`STOCK_BINDINGS`
rather than copying them — a duplicated table is a second definition of the
common verbs, free to drift from the one the kit tests.

```ts
export const DEAD_SCHEME: ControlScheme = {
  actions: [
    ...STOCK_ACTIONS,
    // A UI action: NO bit, so it has no path into InputFrame at all.
    { id: 'inspect', label: 'Inspect', contexts: ['gameplay'], mode: 'tap' },
  ],
  defaults: {
    ...STOCK_BINDINGS,
    inspect: [{ device: 'key', code: 'KeyN' }, { device: 'pad', code: 3 }],
  },
}
```

`ActionSpec` is `{ id, label, contexts, mode }` plus a PAYLOAD and three
optionals. `glyph` is a per-device prompt symbol; `fixed` hides it from the
rebinding screen (dev verbs, and the menu navigation a player could otherwise
unbind and strand themselves behind). `mode` is `hold | tap | repeat |
longPress` — **or one of each per device** (`{ kbm, pad }`), because a keyboard
has spare keys and a pad has none: interact is a tap on `E` and the HOLD of `X`,
since reload has to have the tap of `X` and a keyboard should not pay for that.

**Two verbs may share one input as an ESCALATING PAIR** — one on the tap, one
on the hold — and `pair` is how they say so: both halves name each other, and
exactly one must be the `longPress`. Declare it or `conflicts()` will report the
overlap, which is the point. The rule used to be inferred from the modes alone
and that made it blind: `dropItem` was moved onto `B`, which the (since
retired — [ADR 0076](decisions/0076-the-studio-is-the-level-editor.md)) build mode
already owned, and nothing said a word because one of the two happened to be a
hold. Two shipped pairs today, one idiom: `R` reloads and holds to drop, `X`
reloads and holds to interact.

Two things the pair cannot be talked out of, both from `bits()` sending a LEVEL
rather than an event:

- **The tap half fires on the way to the hold.** Holding `X` to board a truck
  starts a reload first. It has to be harmless in that direction, which is why
  the tap is always the recoverable verb — and why throw and drop can never be
  a pair, whichever way round you put them.
- **A hold is part of the glyph, not the label.** `map.glyph()` prints
  `R hold`, so the rebinding screen's uniqueness rule stays honest without
  knowing anything about pairs.

**The payload says how the action reaches `InputFrame`** ([ADR 0021](decisions/0021-a-mode-owns-its-inputs.md)),
and there are exactly three because the frame has exactly three shapes:

| Payload | Reaches | Use it for |
|---|---|---|
| `bit: Buttons.X` | `buttons` | a verb — fire, jump, interact |
| `axis: { index, sign }` | `move[index]` | a direction with a magnitude — walk, steer, throttle |
| `scalar: { field, value }` | `reach` / `slot` | a value a flag cannot carry — which item |

An `axis` action reads its input's TRAVEL where the device has one: a trigger
gives 0.35, a key gives 1. A verb never does — a half-pulled trigger is not a
trigger pull, and that threshold is why RT can fire a gun and drive a truck.

**The `bit` is the altitude line.** An action with one reaches the sim; one
without *cannot*, by construction — that is the enforcement behind "opening
the menu must not make you jump", and it is why rebinding is provably outside
the determinism domain. So:

- **Binding an existing verb** — content, no stamp. `Buttons` already has it.
- **A genuinely new sim verb** — a new bit in `packages/engine/src/entity/input.ts`,
  which is framework altitude and *does* move the CONTENT stamp. Read
  [CLAUDE.md](../CLAUDE.md)'s altitude rule before you go there, and check the
  verb isn't already one of the existing bits under a different name.

**Give it a pad binding, or a controller player cannot do it.** `ui-controller.test.ts`
fails on any non-`fixed` sim verb that no pad input reaches — the failure it
exists to prevent is a verb that simply never happens for those players, with
nothing on screen to say so.

### Add a MODE (a boat, a turret, a ladder)

A mode is a context, and the whole point of [ADR 0021](decisions/0021-a-mode-owns-its-inputs.md)
is that this is now a table entry rather than a code path.

1. **Name it and make it exclusive** — `EXCLUSIVE` in
   `packages/client/src/input/actions.ts`. Exclusive is what lets the mode
   REUSE inputs: `conflicts()` reports two verbs sharing an input in a shared
   context, so a mode that merely added verbs could never put the throttle on
   the trigger that fires your gun.
2. **Declare its actions** with `contexts: ['boat']`. Reuse `Buttons` bits
   freely — the engine carries them opaquely, so a bit means whatever the
   possessed thing says it means, and a mode costs no engine surface unless it
   needs a genuinely new payload.
3. **List the survivors.** Anything that must keep working in every mode
   (`menu`, `devPanel`, `cameraFraming`) names the new context too. Forgetting
   this is how you ship a mode nobody can open the menu from.
4. **Push and pop it** where the mode is entered. `createApp` derives
   `vehicle` from possession rather than tracking a flag beside it — a seat can
   be left by an op nobody local originated, and a flag maintained beside the
   truth eventually disagrees with it.

The edge suppression is already handled: pushing a context would otherwise
turn every still-held key into a fresh press (`ContextStack.rev`).

### Add an ITEM

Items are slots, and a slot already has its verb — so a new wieldable or
wearable usually needs **no input work at all**. Give the def `wieldable` (goes
in the hands) or `attach` (goes on a body slot) and it inherits the whole
vocabulary: `interact` takes it, a digit swaps it with whatever is in your
hands, `holster` stows it, `dropItem` sets it down, `throwItem` throws it, and
the crosshair says which of those E will do.

What you may need:

- **A new slot** — `PLAYER_SLOTS` in `packages/body/src/state.ts`. Its KEY
  ORDER is what the digits mean, so inserting one renumbers the row.
- **A prompt word** — `INTERACT_VERB` in `content/ui/hud/hud.view.ts`, if the
  thing wants a verb other than Equip / Wear / Enter / Use.
- **To GRANT the wearer something** — a capability, not an input. The pawn
  machinery exposes the ones it has as `'always' | 'granted'` options
  (`PawnEntityOptions.fly`, `.grab`), and a `'granted'` pawn reads
  `PlayerState.canFly` / `canGrab` every tick. The rule that answers them
  belongs in the world's own pawn (`content/pawn/entity.ts`), set BEFORE
  `base.onTick` runs — content may know a def name, `packages/body` may not.
  `content/gear/jetpack/` is the worked example and has no script at all
  ([ADR 0076](decisions/0076-the-studio-is-the-level-editor.md)).
- **To react to being put away** — read `WielderCtx.stow` in your `onUse`
  ([ADR 0023](decisions/0023-one-path-into-the-hands.md)). It is a
  NOTIFICATION: settle your own state and RETURN, without firing, aiming or
  pinning. A flashlight goes out here.

**Never move an item between hand and slot by hand.** `beginStow` and
`takeIntoHands` (`packages/body/src/shared.ts`) are the only two paths, and
they exist because there used to be four and three: the pick-up path assigned
`st.weapon` and stopped, and since a wielded item is pinned to the hand every
tick rather than worn, the gun you were already holding just fell on the
floor.

### The title screen (ADR 0119)

`content/ui/title/` — two panels on the same surface, built by the HUD in
`controls()` when the site set `hud.titleOpts` before boot, and dropped the
frame after Play. `layout.view.ts` is the arithmetic (`titleFrame` places the
mark top-left and the list bottom-right, as a STACK, clearing the shot's
bars — `TITLE_LETTERBOX` lives here because the bars are what the layout has
to clear); `title.view.ts` is the screen: root → the Play list → the loading
beat → the leave.

What it reuses, which is most of it: `MenuShell.openOn(tab)` for Settings
and Account (the shell's own tabs, not copies), `MODE_IDS`/`MODE_LABEL`/
`MODE_BLURB` for the Play list (a third mode is a row), the `row` chrome for
focus and selection, and `NavRepeat`/`FocusGraph` for the stick. The HUD
treats it exactly as it treats an open shell — the `menu` context, neutral
input, readouts hidden — with one ordering rule: while the shell it opened is
up, the shell reads the input and the title waits.

Two things to know before touching it:

- **The two panels may not overlap.** `site/test/title.test.ts` sweeps every
  window size on both margins. The mark gives up height, then both give up
  width; neither may cross the other or the bars.
- **`shown` hides it under the shell.** Same reason — the shell's corners
  reach the title's, and two panels on one pixel is a hard edge. The corner
  menu button goes the other way: hidden ON the title, back the moment the
  shell opens over it, because there it is the only way out on a phone.
- **`dispose()` when it leaves.** `UiSurface.remove` frees the panel; hiding
  it would keep two of the largest canvases in the app resident forever.

### How a rebind actually lands

Worth knowing before touching `MenuShell`'s capture, because two of the three
rules here were bugs first.

- **`Bindings.rebind()`, never `set()`.** `rebind` replaces only the bindings
  of the captured input's own device class and keeps the other. `set()` replaces
  the list wholesale, which is how rebinding Jump on the keyboard silently
  deleted its `A` button — invisible, because a row showed the glyph for the
  device you were holding, which is the device you had just rebound.
- **A capture must arm before it captures.** `A` confirms the rebind row and is
  still held on the frame capture starts, so `PadCapture` waits for the pad to
  be at rest first. Without it the screen binds `A` to everything, every time,
  and reads as broken rather than as an edge-detection bug.
- **The pad's only cancel is the timeout** (`CAPTURE_TIMEOUT`, 5 s, shown
  counting down). Escape cancels and a controller has none; reserving a pad
  button for cancel would mean one button that can never be bound, on the device
  with the fewest.

Conflicts are **reported, not refused** — `conflicts()` runs after the bind and
the clashing verbs are named under the row. Refusing would leave the player
looking at a row that ignored them.

---

## What will bite you

**A WINDOWED LIST'S EDGE TEST IS ABOUT FOCUSABLE ROWS, NOT VISIBLE ONES — and
getting that wrong is invisible on a mouse.** A pad navigates BY FOCUS, so it
can only scroll a list from the edge of the window; the wheel moves the offset
directly and never consults focus at all. So an edge test written as *"scroll
when focus is on the LAST VISIBLE row"* fails silently the moment that row is a
group HEADING, which cannot hold focus — and it fails only for controller
players. Reported as *"on Controls → Gamepad we cannot scroll past Aim
assist"*, which is the eleventh row and a heading.

`revealNext` (layout/menu.view.ts) takes the predicate and scrolls to REVEAL
the next focusable row rather than stepping one at a time, so a run of headings
costs one press. **The general shape is worth more than the fix: any rule about
"the edge of a list" has to mean the edge a CURSOR can reach, and any UI where
one device moves the cursor and another moves the content will hide the
difference from whichever device you tested with.**

**A SCROLLBAR'S GUTTER IS RESERVED WHETHER OR NOT A BAR IS DRAWN.** Taking the
width only when a list outgrows its window re-flows every row the moment it
does — and that is the one thing the layout promises never happens. The bar is
the slider's idiom turned on its side (a `TRACK` channel, a full-ink thumb
sized to the fraction visible), because a proportional bar is a mark this
language already contains and an arrow is not.

**Nothing reflows, and nothing may be unreachable.** A panel that grew to fit
its content would move a control the player reads by position. So over-long
values *clip* (`drawClipped`) and long lists *window* (`clampOffset` + the
scroll-at-the-edge path in the shell). Clipping without windowing is the trap:
it silently ate eleven of sixteen keybind rows and they were reachable by no
input at all.

**THE UI GETS FIRST REFUSAL ON EVERY POINTER EVENT, and the wheel took TWO
goes to get right.** A screen drawn on the canvas (ADR 0017) competes with the
world for clicks, moves and wheel turns. `input.onPointer` handed over clicks
from the start; `Hud.wheel` was added later, after the wheel spent a release
zooming the game camera behind an open menu.

**And it still did nothing**, for a second reason that hides behind the first:
the input layer's `wheel` listener opened with `if (!this.locked) return`, and
**opening the menu is precisely what releases the lock.** The hook was wired,
correct, and unreachable. A thirty-row Keybinds list had a scrollbar, a
page-on-click, and no wheel.

The rule, stated so it covers the next one: **anything the UI needs must not be
gated on pointer lock, because a modal screen is operated with the pointer
free.** The `keydown` handler already carries that comment — it was fixed when
the in-scene menu landed and the wheel was missed. What DOES stay lock-gated is
everything below the hook: `createApp`'s chain checks `locked` itself, so an
unclaimed wheel cannot zoom a camera nobody is looking through.

**AN IN-SCENE UI ROUTES CLICKS BY POSITION, so a positionless binding for the
same verb is a SECOND PATH.** The kit ships `confirm: [Enter, mouse 0, pad A]`,
which is right for a DOM HUD — there a click is the DOM's own event on the
DOM's own button. Here a click goes through `input.onPointer` →
`MenuShell.pointer`, which finds the control under the cursor; leaving mouse 0
on `confirm` as well meant one click did the thing TWICE, once by position and
once on whatever was focused at the next `pump`. On a toggle that is off and
straight back on inside two frames, which reads as the setting refusing to
change. `ui-controller.test.ts` asserts no menu verb carries a mouse binding.

**A FINGER IS NOT A CLICK, and on a phone it was the only thing there was.**
The routing above rides the DOM's `click` — and the compatibility mouse events a
tap synthesizes are primary-touch-only (docs/controllers.md), which is the same
defect that once made firing work only while standing still. One layer up it
meant the menu button was a control a phone could not press: the menu had no
door on that side at all. `InputController` now offers each touch to the UI
before it becomes a thumb on a stick (`TouchUi`), and a claimed finger reports
all four moments — press, drag, release, and the tap, which arrives as the same
`onPointer` a click does. Three consequences worth knowing:

- **A claimed finger drives nothing else.** No stick, no look, no tap-to-fire.
  That is what stops a thumb dragging a settings list from also walking the
  player behind it.
- **The menu is MODAL to touch.** While it is open every finger belongs to it,
  including one that lands on the band of world past the panel's edge — the
  alternative is a thumb turning a camera the player cannot see.
- **A press is a press however long it is held.** The shot's 400 ms tap window
  exists so a slow look drag is not a trigger pull; a menu has no such
  confusion, so the UI's own tap test is TRAVEL only.
- **A press cancels an open rebind capture.** The keyboard's capture ends on a
  key and the pad's on a timeout, and a finger has neither — a tapped rebind row
  was a trap with no way out. A mouse never reaches that line, because its
  `mousedown` finishes the capture before the click arrives.

The menu takes the gestures a phone has taught everyone to expect: a drag on a
list scrolls it directly (measured against where the finger landed, so the
content stays under the thumb instead of drifting over a long drag), a drag
across a slider scrubs it, and a scrollbar thumb drags as it does for a mouse.
Which of the two a movement IS gets decided once, past a 10-design-px slop, by
whether it is more across than down — deciding on the first pixel makes a slider
impossible to scroll past, and never deciding makes it impossible to set.

**A focus id is parsed, never sliced.** Ids are `kind:index` (`parseFocus` /
`focusIdOf`) because the hand-counted version shipped a real bug: **`'tab:'`
and `'row:'` are both four characters**, so a branch that ruled out `rail:` and
went to `slice(4)` read a focused TAB as a row index — confirm on a tab fired
whatever settings row sat there. Magic offsets over a set of prefixes that are
not all the same length is a trap that type-checks perfectly.

**Selecting a category must ENTER it.** The rail's selection follows its
focus, so confirm on a category that only re-selected it was a button that
visibly did nothing — and the way in (press RIGHT) is not something anybody
guesses. Confirm now moves focus to the first row that can take it, deferred to
the layout pass because the new category's rows do not exist until `frame`
recomputes them, and the first row is usually a section heading that cannot be
focused at all.

**`reseat(null)` DOES NOT MEAN "leave it unfocused".** It answers `first()`,
and `first()` is "top-most, then left-most", which in this layout is always a
TAB. So clearing focus on a tab switch handed the outline to HOME — and on a
mouse you saw it flash there and jump away as the next `mousemove` re-focused
whatever was under the cursor. **Only a mouse showed it, because only a mouse
has a hover to correct it**, which is the general shape worth remembering: a
wrong state that another input path immediately overwrites is visible on
exactly one device. Null focus has to survive the layout, and `entryFocus`
(the page body, not the tab bar) is what a fresh navigation press starts from.

**Focus and hover are ONE state.** The pointer moves focus (`MenuShell.hover`)
rather than maintaining a second highlight of its own. Two states would have to
agree about where the player is looking, and they would not — and the version
with no hover at all made every row a blind click, which is invisible to
whoever is testing with a pad in their hands.

**A destructive row goes at the TOP of the page it affects, in its OWN group.**
Two rules pull opposite ways here and both survive: `settingsTab` draws a
group's actions after its controls, because an action among value rows invites
being pressed while scanning — and a reset nobody can find is not much of a
reset. Its own group satisfies the first and lets group ORDER satisfy the
second. It also arms on the first press and fires on the second, because it is
one press from a d-pad wandering down a list and there is no undo.

**Every control kind needs a POINTER answer, not just a focus answer.**
Toggles, choices and rebinds all did something on `activate`; sliders returned,
so six settings were arrow-keys-only and clicking one highlighted the row and
changed nothing. A slider now takes the click POSITION along its track
(`sliderTrack`, shared with the paint so the grab cannot drift off the ink).
The general rule: when a control kind is added, ask what a mouse does to it and
what a stick does to it, and answer both.

**Panels must not overlap.** The pass writes straight alpha with `NoBlending`,
so two overlapping quads would have the later one *overwrite* rather than blend.
`ui-layout.test.ts` asserts it rather than trusting it.

**`HudState.stats` is null on most frames.** It refreshes at 4 Hz and the app
expects the HUD to carry the last value. Gating a panel's *visibility* on it
makes the panel visible one frame in fifteen — which on screen is never.

**The frame-cost rows split the CPU half three ways** — `sim` (`auth.step`),
`rig` and `avatars` — with `cpu` as their sum, against `gpu` from the WebGPU
timestamp query. Read `sim 10.0 ×2` as *ten milliseconds, twice this frame*:
the `×N` is the fixed-step accumulator catching up, so it is a CONSEQUENCE of a
slow frame and never its cause. Capping it would buy slow motion, not speed.

**A suspended frame is NEUTRAL, never silence.** The hub holds a client's last
input frame, so a modal screen that merely stops sending while W is held walks
the pawn forever. Invisible in solo.

**A tilted panel does not stay inside its own footprint.** Yawing brings the
near half `(w/2)·sin(a)` closer, and projected size goes as `1/z`, so that half
magnifies outward. At 16° a 44 px margin rendered as about 14. The margin pays
for the tilt.

**Three ways to make a panel look dim, none of which is the ink.**
`NoColorSpace` on the texture, `NoBlending` on the material, `toneMapped:
false`. Each is a boundary between display-referred and linear, and crossing
any of them wrongly halves your mid-tones. All three are commented at their
own call sites.

**The device half of all this — reading a pad, diagnosing one that will not
work, calibration and haptics — is [controllers.md](controllers.md).** Start
there rather than here when a controller is the problem.

**Pointer lock is not what decides whether input reaches the sim.** `engaged` is
(`locked || pad in hand`), and gating on `locked` alone is what made the game
unplayable on a controller while every piece of gamepad code was correct — there
is no way to request lock from a pad. Gate sim-facing behaviour on `engaged`;
keep `locked` for the genuinely mouse-shaped things (raw look deltas, the
wheel). ADR 0018's addendum has the three transitions and why it is a
latch rather than a read of the active device.

**A CONTROL BUILT FROM A THUNK MUST BE STATELESS.** The settings tree is
rebuilt every time the shell asks a tab for its rows — several times a second —
so anything a control holds in a closure is gone by the next frame. The
graphics preset held its index that way: the pick APPLIED (the world really
rebuilt its post chain) and the row snapped straight back to the boot value, so
the picture changed and the menu said it had not. Read and write the store; do
not remember. Module scope is the exception and is what the reset arming uses,
for exactly this reason.

**Applying a setting and PERSISTING it are two jobs.** The same control called
`spec.onSelect` and never `writeSetting`, so a graphics pick survived until
reload and the dev sidebar disagreed with the menu about which preset was live.
The kit's `DomHud.setSettings` does both, and it is the reference.

**`SettingSpec.initial` is the SHIPPED DEFAULT, not what this session booted
at.** dead's world had it as `indexOf(boot)`, which is the same number in every
ordinary case — `bootQuality` reads the same key — so it never looked wrong,
and it left "restore defaults" with nothing to restore to. Restoration flows
through `readSettingIndex(key, n, initial)`; `initial` is the fallback, not the
current value.

**A settings reader is not a settings consumer.** Four controls shipped with a
key, a default, a reader, a row in the menu and no code anywhere that applied
them; every test passed, and moving the sensitivity slider did nothing.
`ui-settings.test.ts` now scans for a call site, because that bug is only
visible from outside the store.

**A deadzone assumes the stick rests at (0,0), and worn sticks do not.** The
rest position is captured on connect (below `AUTO_CENTRE_LIMIT`, so a stick
held at connect is not adopted as centre) and subtracted before the deadzone.
`Centre sticks` in Controls is the deliberate version, with no limit, because
the stick too far gone to auto-centre is the one that most needs it. The half
that is easy to miss: the centring has to apply to the **touched** test as well
as to `stick()` — that flag drives the active-device switch and the engagement
latch, so an off-centre stick otherwise reports "a human is holding this" every
frame forever and steals the game from a keyboard player.

**Rebinding cannot desync**, so do not treat the input layer as sim-adjacent.
Only `InputFrame` crosses the wire and the engine carries `Buttons` bits
opaquely; a binding decides which physical input sets which bit and nothing
else. `npm run check` refusing to demand a new CONTENT stamp is the proof.

---

## Sizing, and why it works the way it does

`layout/scale.view.ts` owns one policy that both surfaces read.

Layout is computed in **design pixels**; a panel's *footprint* is then
magnified to fill the viewport. So a row is the same shape on every screen and
the type scale never needs re-tuning per device.

- **Scale is driven by HEIGHT.** Readability is bounded by how many rows fit and
  how tall the type is. Width only decides how much air sits between a label and
  its value.
- **The floor is 1.** Below the reference height the UI does not shrink — it
  shows fewer rows at full size. An 11 px tracked micro-cap at 0.47 scale is
  five physical pixels, which is not small type, it is no type.
- **`PanelOpts.scale` magnifies the footprint and leaves the coordinate space
  alone.** Scaling `cssW`/`cssH` instead gives the layout more *room* at the
  same type size, so a readout gets emptier rather than bigger.
- **The menu is the frame less the corner mark's margin** (`menuFrame`, inside
  the safe area — [ADR 0122](decisions/0122-the-glass-gets-a-material-and-the-menu-takes-the-frame.md)).
  That is what makes the mark the header's leading square: the panel's `(0, 0)`
  is the button's corner, `menuMarkSlot()` is the button's size from there, and
  the HUD hides its button while the shell paints the same icon in the same box.
  The corner mark's box (`menuButtonBox`) lives in `scale.view.ts` for that
  reason; `layout/hud.view.ts` re-exports it.

### Two shapes, one layout

`menuChrome(w, h, tabCount, opts)` returns `mode: 'wide' | 'stacked'`.

- **Wide** — a rail down the left, content beside it — from a large desktop down
  to **mobile landscape** and a tablet's portrait.
- **Stacked**, under `STACK_BELOW_W` (600 design px — a portrait phone): the mark
  and wordmark, the tabs in their own band, the categories as a horizontal strip
  (the sub-tab idiom), then full-width rows, the Home well as a band across the
  top. Same lists, same focus graph (it is geometric), same painter. Pass
  `tabChars`/`catChars` so the strips size their cells to their words — a
  portrait strip cannot hold five equal cells wide enough for `SETTINGS`, and the
  four shipped tabs fit only because a short label gives its slack to a long one.
- **A choice row too narrow for its strip** (`choiceFits`, under `CHOICE_MIN_CELL`)
  draws the selected value with a segmented position track under it
  (`choiceDots`) and steps on tap — `setChoiceAt` declines, `activate` steps.
- **Touch:** every strip 44 px (`withSubtabs(…, touch)`), and no prompt strip
  unless a pad is connected (`footer: !touch || device === 'pad'`). The prompt
  strip itself is one painter, `promptStrip` in `paint/chrome.view.ts`, for the
  shell and the title both.

`site/test/ui-layout.test.ts` sweeps both shapes at every size on both pointers.

### No panel has a body

**Nothing is painted behind a mark**, and this is a gate rather than a habit
(`ui-tokens.test.ts` reads the four panel views and fails on a `glass:` key).

`@schizo/ui` still *knows* how: a panel may declare `glass: GlassSpec` and get
a body, a rim and a sweep. None does. ADR 0122 gave every panel one, it worked
exactly as designed, and it was reverted the same day — a body inside a rim is
a window, and the menu read as a sheet pasted on the picture rather than as an
interface on the world (that ADR's addendum has the whole argument). The seam
stays because the framework knowing the trick is not the same as this game
asking for it; the test is what keeps "unused" true.

So the curve is carried by the bow and by the type riding it, as it always
was — **do not reach for a stronger bow** to compensate; ADR 0017's addenda
record three times that did not work, and ADR 0122 is the fourth. An open menu
DIMS the world behind it (`MENU_DIM`) instead of covering it.

The one exception is `CONTOUR`, and it is argued: the centre marks paint their
own ground because the muzzle flash blooms at screen centre on exactly the
frame the reticle is read (ADR 0071, below). A mark whose bad backdrop is
GUARANTEED is what that token is for — which makes it, and not a body, the
remedy if the corner mark's quiet bars ever need help against a bright sky.

## The look, and the one rule that is a gate

`tokens.view.ts` is the single source of truth. Bone-white, and **no hue
anywhere in the chrome** — because `content/world/post.view.ts` drains the world
and deliberately spares red, so the only saturated thing on screen is the thing
trying to kill you. An accent would compete with the one signal the renderer
works hardest to protect.

`site/test/ui-tokens.test.ts` fails if a chrome token gains chroma, or leans a
different way from the rest. The rule is a gate, not a comment.

Hierarchy is therefore carried by four levers, none of them colour: a wide type
scale (11/13/16/22/40), three weights, three rule ranks, and spacing. A pleasant
side effect: it is colourblind-safe by construction.

Two reticle-specific rulings ride on this (ADR 0071). The centre marks — dot,
brackets, hitmarker, the hit tick — are the ONE place a mark paints its own
ground: a `CONTOUR` under-stroke, because the muzzle flash blooms at screen
centre on exactly the frame the reticle is read, and the contour must stay
GROUND's tone (the tokens test holds that line). And the in-world target
brackets wear `BRACKETS` from the same file, passed through
`SchizoAppOptions.cursorBrackets` — the last place a state wore a hue after
COLD LIGHT retired the DOM crosshair's four colours.

**Before reaching for a fifth lever**, read ADR 0017's addenda. Three separate
attempts to make the surface more dramatic — a stronger bow, depth parallax, a
wider lens — all landed worse, for one shared reason: the only cue this surface
has for being *curved* is the distortion of its own content, and past a
threshold that reads as a rendering fault rather than as a point of view.
Anything further starts with giving the surface a **material** (a rim highlight
keyed to the normal is the cheapest honest version), not with more geometry.

---

## Testing

| Suite | Pins |
|---|---|
| `packages/ui/test/focus.test.ts` | No dead ends; every node reaches every other |
| `packages/ui/test/rect.test.ts` | Splits lose no space; nothing goes negative |
| `packages/client/test/actions.test.ts` | Every key still sets the bit it always did; a rebind keeps the other device |
| `packages/client/test/engagement.test.ts` | A pad alone can play; changing device hands over cleanly |
| `packages/client/test/capture.test.ts` | A capture never eats the button that opened it |
| `site/test/ui-controller.test.ts` | Every verb, and the whole menu, reachable on a pad |
| `site/test/ui-layout.test.ts` | Fits, no overlap, navigable — at ten window sizes |
| `site/test/ui-tokens.test.ts` | No chroma in chrome; the type scale can carry rank |
| `site/test/ui-settings.test.ts` | Schema round-trips; no orphan keys |

The layout and focus suites are the valuable ones, because they check things
**looking cannot**: an unreachable control is invisible to a mouse user, and a
panel that clips at one window size looks perfect at another.

**And they are not a substitute for eyes.** Every visual change in this UI's
history that mattered was found on screen: the damage wash flooding the frame,
the drift carrying readouts off the edge, the fringe putting colour into an
achromatic design, the post graph being built before the HUD existed. Run it,
press `` ` ``, open the menu, and look.
