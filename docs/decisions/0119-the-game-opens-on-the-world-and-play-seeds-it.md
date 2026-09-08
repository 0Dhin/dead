# 0119 — The game opens on the world, and Play seeds it

**Status:** accepted, 2026-09-06. Branch `dhin`.
**Where:** `content/ui/title/` (the screen and its layout), `content/world/world.ts`
(`bootstrapGround` / `seedPopulation`), `content/world/camera.view.ts` (the
`title` shot and `GameShotBook.title`), `site/boot.ts` (`titleWanted`),
`site/main.ts` (the wiring), and two seams in the kit: `SchizoApp.seed`
(`packages/client/src/api.ts`, `net/authority.ts`, `createApp.ts`) and
`OwnedSpec.shift` (`render/shots.ts`).
**Pinned by:** `site/test/title.test.ts` (the geometry at every size, the
skip rule, ground + population = boot), `site/test/camera-book.test.ts` (the
ownership table and the swoop), `site/test/ui-tokens.test.ts` (the display
tier).

## Context

The game had no front door. `index.html` drew a wordmark and a sweep line,
the tap that dismissed it was the tap that started play, and the first thing
a player saw was the shoulder camera over a body that was already in a
survival world with a Director counting down. Everything a player might want
before that — which game, their account, a setting — was a menu opened
mid-fight or a URL parameter.

The ask was a title screen: a beautiful view, a short list in a corner
(Play, Settings, Account), the modes under Play, the account showing who you
are once you are signed in, all of it in the interface the game already has.
And a question about loading: one loader before the title and another after
Play, "so that the characters preload before the game starts"?

## Decision

### 1. The title is the real world, under a camera-owned shot

Not a second scene, not a rendered still. The app boots the map it always
boots — the deck, the guns, the buildings, the scatter, the water, the hero
standing on the platform — and a new shot in the book, `title`, owns the
camera: a slow orbit a little in front of the body, pushing in over a minute,
with the death shot's bars and its focus on the subject, and the body held
left of centre so the list has the right.

That is the second camera-owned shot in a book whose rule is that the look
has one owner ([ADR 0114](0114-the-camera-is-a-stack-of-shots-and-the-look-has-one-owner.md)),
and it is allowed for the death shot's reason: nothing can be aimed. The HUD
pushes the `menu` context and feeds the sim neutral frames while the title
is up, exactly as it does behind the menu shell, so the body stands and
there is no gun the camera could take off the player.

Leaving it is the swoop. `GameShotBook.title` is cleared the frame the title
has faded, the book names `foot` for a standing body, and the brain's
takeover slides the camera from the orbit into the shoulder — the longest
`blend` in the book, on purpose. Nothing new was built for that transition;
it is what the shot stack does. The camera-book test holds it to the same
18 cm/frame as every other change.

`OwnedSpec.shift` is the one addition to the shot vocabulary: a lateral
offset of the look target in the camera's own frame, so an orbit can keep a
subject off-centre at every angle. An orbit about the focus cannot state
that composition, and a title — or any portrait — wants it.

### 2. The world boots empty, and Play seeds it in place

`bootstrap` is now two halves: `bootstrapGround` places everything that is
the same in every mode, `seedPopulation` places whichever mode owns the
population, and `bootstrap` is still the two in order — a hub, a `?mode=`
link and every test see the world they always saw (`title.test.ts` holds
the late-seeded spawn list equal to the booted one, per mode).

Under a title the site boots the ground alone. On Play, the pick is written
to the same key the Settings row writes, the HUD policy is set for the mode,
and the population is submitted through **`SchizoApp.seed`** — a new seam
that hands a bootstrap-shaped function the SAME sequencer the boot used, so
the ops land at the next tick boundary with the neutral owner every
bootstrap spawn has. A replay records them as ops at a later tick; nothing
downstream can tell a title-seeded world from a booted one.

This is not the hot-swap [ADR 0042](0042-a-game-mode-declares-its-world-and-its-hud.md)
refused. That record's argument was against switching a LIVE population
authority under a running world — two authorities over one population, the
bug the mode seam exists to prevent. Seeding an EMPTY world once is the same
"exactly one mode seeds" invariant with the moment moved: nobody has seeded
before Play, exactly one seeds on it, and a later switch still reloads
(Settings → Gameplay → Mode is unchanged, and a `?mode=` link boots the mode
directly). `modes.test.ts`'s one-authority contract holds on both paths.

Why not seed at boot and hide it? Because a Director counts down to a wave
the player has not asked for, and a sandbox's field walks toward a body that
cannot move. The title has to be a world worth looking at, and a world with
nobody in it is that world.

`seed` is solo-only by construction and says so: in a match the hub owns the
world, and a client shortcut would fork the two. A site that wants a hub to
seed late needs a wire lane, which is [ADR 0042](0042-a-game-mode-declares-its-world-and-its-hud.md)'s
recorded follow-up, not this.

### 3. Two loaders, and the second is short because the first is idle time

The honest answer to the loading question is yes, two — and the reason the
second is not a second wait:

- **The document's boot screen** covers the fetch, the world build, the
  pipeline compiles and the hero's first skin: it is inline in `index.html`
  because it has to cover the seconds before any script runs. **It no longer
  waits for a tap.** "Click to start" carried
  three riders and the title takes all three: the phone's fullscreen rides
  the tap on Play (`enterDisplayNow`, called synchronously inside that
  gesture, plus the listeners `installMobileDisplay` already arms), the
  AudioContext leaves `suspended` on the first click or key the title
  receives (`createApp` listens for both), and "loading" is told from
  "broken" by a title appearing rather than by a word inviting one more
  press. Two press-starts in a row is one too many, and the second was the
  one with nothing behind it. The hint, its two device spellings and the
  breathing animation are gone with it.
- **The Play beat** is in-scene — a "Preparing <mode>" line and the boot's
  sweep, redrawn on the list's panel — and covers the skins being warmed.
  Held a minimum of 0.9 s so it can be read; then the population is seeded,
  the title fades, the camera swoops, the readouts arrive.

**What the cover waits for is FRAMES, not ticks.** Counting sim ticks was the
first attempt and it measured the wrong thing: while the shaders compile a
frame costs hundreds of milliseconds, the sim steps at most twice per frame,
so a machine that cannot draw cannot tick either and the wall-clock cap did
all the work. It waits for six frames in a row inside 34 ms — "this is
running now" — and for `SchizoApp.wearing(playerId)`, because an avatar binds
a beat after the prim rig draws and a character changing shape is the one
thing a title screen cannot afford. Twelve-second cap, generous on purpose:
this is a loading cover, not a gate on a gesture, and neither condition may
hang the boot.

**And the pawn stands rather than falls.** `spawnPos` was a flat `y 5`, which
had to clear the 3.0 m deck by the capsule half of the TALLEST body (1.75 at
`MORPH_RANGE`'s ceiling, ADR 0007) — so the canonical body dropped the 1.1 m
difference on every boot. Behind the old tap-to-start nobody saw it; on a
title screen it is the whole picture, and on a cold frame it falls in slow
motion. `deckStandY` (`site/boot.ts`, pinned by `title.test.ts`) asks the body
for its own half height instead. The HUB still drops from 5 and deliberately
so: it assigns identity and cannot know a client's morph, so a fixed height
that clears the tallest body is the only safe answer there.

**The population is seeded at the END of that beat, not the start**, and the
order matters more than it looks. Seeded first — the obvious spelling, and
what shipped for an afternoon — the Director began its wave and its zombies
walked in while the player was still reading "Preparing" and holding an input
the HUD was feeding NEUTRAL. Watched on a slow frame: four bodies were on the
map before the title had gone. Seeded last, the world stays empty for as long
as the warm-up takes — the whole of the beat on a first visit, and none of it
once the templates are cached. Measured on the production build with a warm
cache: the first bodies appear about a second before control, inside the
beat's minimum hold and its fade. That is the honest claim; "on the tick the
title leaves" would not be one.

What makes the beat short is that **the title warms the skins while the
player reads**. `defaultLoader` is the app's own VRM template cache (the
hero tier, the crowd tier and `createApp` share it), and it gained a
`warm(src)` that fills the cache without cloning a scene; the site calls it
for every `avatar.src` in the manifest a second after the title shows. The
hero is already worn — it is on screen — and the four zombie skins are
cached before anyone has finished reading three words, so `onPlay` awaits a
cache. That is also where a future "change my character" load belongs: the
Account tab is where the choice is made, and the beat is where a new skin
arrives if the idle time did not get to it.

### 4. A URL that names a world skips the title

`site/boot.ts`: the title shows for a plain solo URL and for links that only
say how to draw (`?gfx`, `?fps`, `?avatar`, `?morph`, `?mood`). Any
parameter that names WHICH world goes straight in — `?mode`, `?horde`,
`?match`, `?net`, `?solver`, and `?play` for its own sake — and a match
never shows it. The probe golden depends on this: `scripts/probe.mjs` loads
`?mode=sandbox&horde=0` and counts what a frame submits, and a title over
that frame is two panels in the count.

### 5. The Gameplay settings page is gone

It held the mode picker and, under a mode that declared one, the horde size —
and both RELOADED, because which population owns a world is decided once
before `createApp` builds anything ([ADR 0042](0042-a-game-mode-declares-its-world-and-its-hud.md)).
The title makes the same decision at the only moment it is free, so the page
was a second way to make it: the slower one, and the one that threw the
session away to do it. Removed, along with everything only it read
(`MODE_OPTIONS`, `MODE_HORDE`, `HORDE_OPTIONS`, the `reloadWith` helper, the
in-match branch, and most of `content/modes/kit.view.ts`'s barrel).

**The horde size went with it and is `?horde=` only.** That is a real loss of
a player-facing control, and it is recorded rather than glossed: if it comes
back it belongs on the title's Play list beside the mode that spends it,
where it costs no reload either (PLAN §2.5). `MODE_HORDE` — ADR 0042's
declaration that a mode says whether the number means anything to it — was
DELETED rather than kept for a future reader: it had exactly one, and a
declaration nothing consults is a claim nothing checks. What it recorded is
not lost, because it was never the only record — `content/modes/kit.ts`
documents the same distinction where the number is spent (`HORDE_DEFAULT`,
and each mode's own `seed`: a count in sandbox, a ceiling in survival).

### 6. The screen is the HUD's, in the HUD's language

`content/ui/title/` is two panels on the one surface: the wordmark top-left
on the same toed-in, bowed glass as the corner button that lives there in
play, and the list bottom-right on the magazine's angle. Settings and
Account are not new screens — they are the menu shell's own tabs, opened on
the row's tab through `MenuShell.openOn`, so the wallet login, the name and
the gold are the tab that already draws them. The Play list composes from
`MODE_IDS`, `MODE_LABEL` and a new `MODE_BLURB` per mode, so a third mode is
a row and not a case. The list is laid from the bottom up so a shorter one
hugs its corner; the mark takes whatever height is left above it, floored,
so on a landscape phone the two give way to each other rather than crossing
— which the surface cannot draw ([ADR 0017](0017-the-ui-draws-itself-last.md)'s
`NoBlending`), and which `title.test.ts` holds at every size on both margins.

Two tokens joined the scale for it: `TYPE.display` (the mark, and nothing
else — the one place the tracked-caps ceiling does not apply, because a mark
is not asked to read as a label) and `WEIGHT.light`, the boot screen's 300,
with `TRACKING_DISPLAY` its `.38em`, so the word the document draws before
any script runs and the word the scene draws after are the same word.

## Consequences

- **Boot order is unchanged for every existing path.** A `?mode=` sweep,
  the probe, a match, and every test boot the world they did; the stamp
  moved once, for the split in `world.ts`.
- **Changing mode after the title means reloading the tab.** The Play list is
  the only picker now; `?mode=` still works. That is the deliberate trade for
  removing the page, and it is only felt by somebody who wants a different
  mode mid-session — who is reloading either way.
- **Play is the gesture now, and two things ride it, both synchronously
  inside the click.** A desktop takes the pointer (`requestPointerLock`, made
  by the title because the title consumed the click); a handheld asks for
  fullscreen (`enterDisplayNow`). The second is not redundant with
  `installMobileDisplay`'s armed listeners: those retire after 30 s, and a
  title is a screen people READ. A pad or keyboard pick has no pointer to
  take and starts play unlocked, as the game always did.
- **The corner menu button is hidden on the title and comes straight back
  when the shell opens over it.** Hiding it under a title outright trapped a
  touch player inside Settings: Escape and Backspace close the shell for a
  keyboard, and a thumb has neither.
- **The title gives its panels back** (`UiSurface.remove`, the counterpart
  `panel()` never had). They are the two largest canvases in the app and
  never draw again; hiding them would leave both textures resident and both
  re-placed on every resize — and removal has to be the surface's, because a
  disposed panel still in its list is resurrected by the next `place`.
- **The title's pawn can't die.** `pick` answers `title` above `death`, and
  the pair `title → death` is skipped in the lurch sweep with that argument;
  nothing threatens a body on the deck of an empty world for the 1.4 s the
  Play beat and fade take, and if that stops being true the sweep is the
  test to re-open.
- **Not seen on a phone.** The layout is asserted at a landscape phone's
  size and a portrait one's; the picture on either is owed eyes (C3). The
  desktop look was taken on a real GPU before this landed — see STATUS.

## Addendum — the title wears no bars

**§1's bars are gone** (`TITLE_LETTERBOX` 0.07, borrowed from the death shot).
The report: *"the black bars are just not working for us… we want to get rid
of them but still keep a high quality scene."*

The borrowing is where the mistake was, and it is visible in hindsight.
**A mask is a duration device.** The death shot wears one for four seconds:
it arrives, it says *this is being shown to you rather than played by you*,
and it is over before the eye asks about the two black rectangles. A title is
a screen you sit in front of — reading a list, changing a setting, coming back
from the menu — and across that span the same mask stops reading as a camera
and starts reading as furniture, two strips of nothing on a game that is
otherwise showing you its best view. The two shots have the same *look* and
opposite *dwell*, and only one of them can afford a mask.

**What replaces it for the takeover: what was already doing most of the work.**
§1 says "nothing new was built for that transition", and that is exactly why
this costs so little. The swoop out of the title still opens the lens from
`HFOV_AIM − 2` to play's `HFOV_FOOT`, still hands a slow orbit to the shoulder
camera over the longest `blend` in the book, still racks focus off the subject
(`focus: 'subject'` → none), and still cross-fades the title's panels against
the HUD's arrival on one shared curve. The bars were the loudest of those five
and the only one that was not also a camera doing something.

**The layout moved with them, and had to.** The panels were inset by
`bar + margin / 2` — a mark drawn on the mask is a mark drawn on nothing — so
the mask was carrying most of the vertical inset and zeroing it alone would
have left the wordmark half a margin from the top edge. The inset is a whole
`TITLE_MARGIN` on all four sides now: on a full-bleed frame the marks sit a
frame margin in, which is what that token means everywhere else in the design.
`TitleFrame.bar` is gone with it.

One consequence worth naming because a test had to change: a landscape phone's
wordmark is **bigger**. At 844×390 the mask ate 2 × 7 % of 390 px and the new
arithmetic gives only one extra margin back, so `mark.h` clears its 84 px floor
on a thumb where it used to sit on it.

**The device is not deleted.** `ShotSpec.letterbox`, its ease
(`LETTERBOX_EASE`, "bars slide, they do not cut") and the post node all stay,
and `death` still wears 0.11. `title.test.ts` pins both halves — the title at
0, the death shot above 0 — so this reads as the title declining a device
rather than as the device being removed.

**Seen after**, on the production build at 1568×735, golden hour: the title
full-bleed with the lake and the ridge running edge to edge, the wordmark and
the list a margin in, the Play list unfolding, and the swoop into the shoulder
camera. **Not judged: the FEEL of that swoop without the bars** — it is 1.4 s
of motion and a still cannot answer it (RULES C2/C3). If it lands flat, the
lever is the focus rack: the title already declares `focus: 'subject'`, and
carrying a genuinely shallow frame there and racking it crisp on Play is the
film device a mask was standing in for.
