# The studio — the dev tools, and how to work on them

The studio is where poses and clips get **looked at**. It is the other half of
the method [weapon-hold.md](weapon-hold.md) states: *measure what must not
break, look at everything else.* The measured half is a test suite; this is
the half that is your eyes.

```
npm run dev   →  localhost:5173/studio/
```

Dev only, and never in the build: nothing in the game entry reaches
`site/studio/`, so vite emits no studio page. Verified by `npm run build` —
`site/dist` contains no `studio/`.

| Tool | What it answers |
|---|---|
| [`/studio/anim/`](../site/studio/anim/) | *What does this scenario actually look like?* Any scenario from `@schizo/stage` — the same harness the goldens drive — scrubbed tick by tick through the real renderer. Gait, climbs, get-ups, weapon holds, first person, emotes. |
| [`/studio/clip/`](../site/studio/clip/) | *What did the animator actually make, and did the retarget keep it?* The baked animation bank on its own skeleton, raw on the left and commanded-onto-the-doll on the right, side by side. |
| [`/studio/model/`](../site/studio/model/) | *What IS this thing, and do its representations agree?* One def, alone, at rest — the drawn prims against the colliders the sim can hit, with counts, bounds, mass and a facts API. |
| [`/studio/world/`](../site/studio/world/) | *Where does everything go, and does the map still work?* The shipped map, editable — move things, place things, change their spawn params — over six overlays that all existed and could never be drawn together: the nav raster, the colliders, the closed shells, a mode's seed rings. Writes back to `content/world/layout.ts`. **The only way the map is edited** — the game ships no build mode ([ADR 0076](decisions/0076-the-studio-is-the-level-editor.md)). |

The look and the chrome are one system, decided in
[ADR 0055](decisions/0055-the-studio-wears-the-games-ink.md): **the studio
wears the game's ink.**

---


## The pose editor (anim → Pose)

Drag the thing, read the numbers back. `keys.ts` did this for get-up clips with
sliders; this does it for the parts of a pose that are not a clip at all.

**This tab is the axe's.** It writes the live pin only while the pawn holds a
weapon that declares `WieldSpec.swingFlag`. Other scenarios leave the streamed
pin alone — switch to `axe swing` to edit.

**Every handle is drawn**, always, in the faintest tier — the one under the
cursor steps up and the selected one takes the scene's single chroma. The first
version drew only the selection and the hover, which is a chicken and egg: a
handle is a point in space with nothing at it, so you cannot hover what you
cannot see and the tool reads as broken rather than subtle.

**Click a handle to select it, then drag it.** **Turn** latches rotate
instead of move (Shift still works for a one-shot), **shift+wheel rolls**,
and **ctrl** is fine mode at a fifth of the gain. Pulling the lead arm
(`armR` / `foreArmR` / `handR`) moves the pin — the IK follows — which is
how you extend a swing. Turn rotates that bone on top of the solve. Clicking
empty space clears the selection; dragging empty space orbits.

The timeline does not steal the pointer into a text selection: a drag that
starts on a beat label scrubs, a click jumps. `user-select: none` on the
studio chrome is the rest of that.

There is no modifier and no mode, and that is the second attempt: the first
held ALT, which was already the camera's, so every pose edit spun the view at
the same time. It works because `Orbit` binds its pointer handlers in the
BUBBLE phase, so the editor binds in CAPTURE and claims the event only when the
cursor is actually over a handle. Miss, and it reaches the camera untouched.

Three targets, and they are three genuinely different problems:

| target | what it edits | lands in |
|---|---|---|
| weapon | the sim pin — moves the grip, and the arm follows it | the weapon's own constants (`entity.ts`) |
| elbow | `WieldSpec.leadSwivel` — the pole vector the two-bone solve swings around | the def |
| lead arm | pull = the pin (IK follows); Turn = `POSE_TRIM` after IK | overlay / `melee-clips.view.ts` |
| bone | `POSE_TRIM` — an additive offset over the borrowed clip | `content/pawn/melee-clips.view.ts` |
| arc opening / wind / hit / mid / end | overlay at t=0, `windPull`, overlay keys, `SWING_YAW` — on the quick cut; the overhead and the riposte are clip segments (`melee.ts`) with blend, stop and wrist knobs on the board | `AXE_TUNE` + `STRIKE_*` |
| constant board | the named knobs that own the motion | `content/weapons/axe/tune.ts`, pasted as values |

### The arc, and dragging where a stroke ends

While a stroke is the pose on screen the studio draws the head's whole path: the
full swing in the faintest tier and the LIVE window over it in the brightest,
because those are different facts — the first is where the axe travels and the
second is where it cuts. The handle at the end of that line is the finish.

Dragging it sideways TURNS the finish about the arm root — that writes
`AXE_TUNE.swingYaw`, the constant, not a parallel delta. Wind-up, hitFrom
and mid-stroke handles write `windPull` or an overlay key at that tick
([ADR 0075](decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)).
The arc is still a baked clip and a clip cannot be edited by pulling on it.
What can be edited is the rigid turn and the small additive dress on top.
A grip drag is clamped to the **palm** at `ARM_TO_WRIST` (the pin origin sits
down the haft). The readout shows reach, off-haft and wrist, in threat ink
when they fail. Overlay identity at t=0 is only implied when no key is there
— a drag on the one-tap beat (t=0 of the swing) keys the opening.

The constant board (same sweep-the-name gesture as the get-up Keys tab) is
the half that lets you author the MOTION rather than a still. The copy block
emits the folded value:

```
  SWING_YAW          0.320 -> 0.410   content/weapons/axe/tune.ts
  AXE_TUNE.overlayQuick = [
    { t: 13, dp: [0.020, 0, 0], dr: [0, 0, 0] },
  ]
```

It rides `SWING_YAW`'s own ramp, so the opening stays where the raise put it
and only the finish moves. The overhead and the riposte have no such
handles: they are segments of clips (`MELEE_HEAVY`, `MELEE_RIPOSTE` in
`melee.ts`), and the board shows their blend, hit-stop and — for the riposte
— the wrist turn ([ADR 0090](decisions/0090-the-arm-goes-where-the-actor-s-went.md)).
The charge board's one row is which frame of the wind-up clip the hold
rises to.

Two things to know before you trust what you see.

**The weapon edit is a render-side lie.** The arc IS the hitbox: the sim samples
the same clip the renderer poses from, so a dragged axe is drawn somewhere the
sim does not think it is and the damage sweep still runs down the old path.
Good for judging a pose, useless for judging a hit — which is why the emitted
block is headed `[SIM — re-stamp CONTENT]`.

**Spine/off-arm bones need ticks; the weapon, elbow and lead-arm pull do not.**
Those last three are read every DRAW, so they move under a paused transport.
Other bone trims are read by the per-TICK pose lane and then eased toward, so
they ask the transport for a tick as they go. That is right for the carry —
a pose the body settles into — and wrong for dressing one frame of a swing,
where the tick you step to is no longer the frame you were posing.

Nothing here writes a file. The round trip is the one this repo already uses
everywhere: tune live, copy the block, paste it back.

### One edit per POSE, and a block that carries them all

A session is normally several poses: fix the carry, hold a charge, run a
swing and fix a tick of it. So edits are keyed by **slot** — the editor holds
one per slot, applies only the slot on screen, and copies all of them at once.
Nothing you did to the carry follows you into the swing.

The slots are `carry`, `charge`, `guard`, `strike`, and they come from `meleeSlot` in
`content/weapons/melee.ts` — the same function the body's own pose lane uses
to pick which `POSE_TRIM` table to apply, so the two cannot disagree about
which pose is on screen. The panel shows the current slot and which others are
already carrying edits.

The list is deliberately that coarse. It is exactly the granularity of the
constants that own each pose: a finer split (per tick, per charge step) would
emit numbers with nowhere to go, and a coarser one would emit numbers that are
right for half the poses they cover.

### Reading a block back — for whoever receives one

A pasted block looks like this, and every line is an instruction:

```
AXE POSE EDIT   [SIM — re-stamp CONTENT]

── CARRY  (sampled CARRY (tick 545))
  axe turned   [0.0, 12.0, 0.0] deg about the GRIP  (the hand does not move)

── CHARGE  (sampled CHARGE 0.74 held (tick 812))
  POSE_TRIM.charge = {
    chest: { x: 0.0500, y: 0.0000, z: -0.0200 },
  }

── STRIKE  (sampled STRIKE t=13 charged 1.00 (tick 838))
  grip moved   [0.060, 0.000, 0.000] m      (the ARM must follow)
```

**Each `──` section is a separate pose with its own owners.** Treat them as
separate edits that happen to have travelled together; nothing about one
constrains another.

**The `sampled` note is how an envelope gets divided back out.** The slot says
WHICH constants own the edit; the sample point says which point inside the pose
the numbers describe. `CHARGE` names the constants, `CHARGE 0.74 held` is what
lets the eased weight be divided out of the delta — the difference between a
number you can fold in and one you can only stare at.

For the axe, slot → owners:

| slot | the edit belongs to |
|---|---|
| `CARRY` | `restLocal` / `CARRY_ROLL_TRIM`, and the lag constants |
| `GUARD` | `AXE_TUNE.guardPalm` / `guardPitch` / `guardCross` / `guardRoll` |
| `CHARGE` | `CHARGE_LIFT` / `CHARGE_ROLL` / `CHARGE_KNEE` / `CHARGE_UPRIGHT` / `CHARGE_COCK` / `CHARGE_REACH*` |
| `STRIKE` | opener: `Strike` fields, `SWING_YAW` / `SWING_ACROSS` / `leadPitch`. From the block: `blendIn` / `blendOut` only — the clip is the attack. |

A `POSE_TRIM.<slot>` line is already keyed and pastes literally into
`content/pawn/melee-clips.view.ts`.

**`grip moved` and `axe turned` are deliberately separate.** A grip move is a
position the arm has to reach, so it costs reach and can pull the hand off the
haft; a turn about the grip is free, because rolling a haft about its own axis
cannot move the head. If a block has only a turn, the fix is almost always a
roll constant and almost never a translation.

**Constants in the `── CONSTANTS` section paste as values.** The board already
divided the envelope; `SWING_YAW  0.320 -> 0.410` is the number that lives
in `AXE_TUNE`. Overlay tables paste as tables. `grip moved` / `axe turned` on
a hold are still snapshot deltas — do not paste those into a constant, they
have nowhere to go but the next pose session's eye.

**Do not paste a leftover snapshot delta into an envelope.** If a block still
has a `grip moved` under `── STRIKE`, that is an overlay the session did not
commit; prefer the `overlayQuick` table if one is present. The overhead and
the riposte have no overlay — they are clip segments.

**Then do the normal thing.** A weapon edit is sim-domain, so `npm run check`
will ask for a new CONTENT stamp — that is what the `[SIM — re-stamp CONTENT]`
header is warning about, and it is also the reminder that what you were looking
at was render-only: the studio drew the dragged pose but the damage sweep did
not move. Re-run all three gates, and look at it again afterwards, because the
number you folded in is not the number you dragged.

`POSE_TRIM` and `leadSwivel` are the two exceptions to all of the above: both
are literal, both paste where the block says, and neither needs a stamp
(`POSE_TRIM` is view-side, `leadSwivel` is a def field the rig reads).

Where the beats are: the `axe swing` scenario parks in each of these in turn —
the carry, the block from rest, one tap, an attack from the block, two charge lengths,
then the carry under a walk, a run and a crouch. Jump to a beat, and the slot
in the panel is the slot you are editing.

### What would actually make swings cleaner (and what would not)

The clip is the motion. Pose dresses it: constants, a small overlay, a blend
off a still. A tool that lets you freely keyframe the axe will re-author the
chop we just threw away. The way to a *natural* swing is to see the joins and
to refuse poses the arm cannot hold — not to add another clip.

What the Pose tab already shows: the head's whole path (faint) and the live
window (bright), handles at opening / wind-up / hit / mid / finish, reach /
off-haft / wrist in threat ink when they fail, `[` / `]` to loop a strike
without replaying 1200 ticks.

What would actually help, in the order it would pay:

1. **Ghost the joins, not just the path.** A faint axe at t=0 (the carry it
   must open on) and at `ticks` (the rest it returns to — carry, or the block
   if RMB is held). Mid-stroke overlay that does not meet those stills is the
   motion that reads as a flail. The opening handle is the first half of this;
   a ghost of the *return* still is the other.
2. **Onion-skin a few ticks ahead and behind**, same faint tier as the full
   arc. The path is a line of the HEAD; the read is the haft's angle changing.
   Three ghost axes along the live window would show whether the edge leads
   or the poll is being dragged.
3. **Park-and-loop the current strike.** `[` / `]` exist; a one-click "loop
   this window" that sets them to the running swing's `0..ticks` (plus a
   little blendOut) is the difference between judging a blow and scrubbing a
   1200-tick scenario to find it.
4. **Keep the board honest per strike.** The opener's `windPull` / `leadPitch`
   / `SWING_ACROSS` must not appear while the down clip is on screen — those
   knobs do not dress it, and sweeping them would mutate the *other* attack.
   (This one is done.)
5. **Do not add a second overlay or a chop board.** The attack from the block
   is the clip plus `blendIn`. A tool that invites you to pose it as a second
   weapon is how we got the circular outward flail.

What will not get you there: dragging the baked clip itself (it cannot be
edited by pulling on it), a free spline, or posing the lead arm as if it
were not IK'd to the pin. Those fight the hitbox.

## The clip viewer's two lanes, and what they must agree on

The raw lane and the commanded lane exist to be COMPARED — "does the retarget
match what the animator made" is a comparison, not two separate readings. Two
things used to make that comparison invalid, and both are worth knowing because
both were correct arithmetic behind a useless picture.

**The two skeletons disagree about forward.** The source faces **+Z** (its toes
rest at positive z); the body faces **−Z** (`muscle.ts`). `SOURCE_TO_BODY` is
the one 180° yaw that reconciles them, and `retargetToDoll` applies it to every
bone — inside the arithmetic, where a viewer cannot see it. The preview never
did, so the two lanes stood back to back. `clip/main.ts` now turns the raw
lane's root by that same quaternion: no data changes, the conversion just
happens where it can be seen.

**A `Pose` has no root, by construction.** `retargetToDoll` gives `pelvis`
`joint: null` and reads `hips`, a bone the clip never animates, so root motion
cannot leak into a pose ([ADR 0004](decisions/0004-no-learned-motion-in-the-sim.md)
satisfied by construction rather than by a rule someone follows). Correct for
the game — and it meant the `root` toggle leaned the raw lane while the doll
stood up straight, so the one mode where a reader most wants to trust the
comparison was the one where it was invalid. The viewer now drives the doll's
pelvis directly with the same delta, carried into the body frame the same way a
bone is. The retarget is untouched; this is the PREVIEW being honest about what
root looks like.

## Driving it from a script

Everything below is how an AGENT uses the studio. Two rules first, because
they decide whether an answer is worth anything:

- **A number from the studio is trustworthy. A screenshot is evidence, not a
  verdict.** `performance.md`: *"Screenshot capture forces a real frame, so
  automation can verify what the GPU DRAWS without being able to say what it
  COSTS."* And headless GPU is SwiftShader and lies — so drive a REAL browser,
  and never let a picture stand in for the eyes-and-feel gates (RULES C2/C3).
- **Say what you did not look at.** That is the house rule, not a courtesy.

### Every tool is a URL, and every URL is the whole state

| Tool | Parameters |
|---|---|
| `/studio/anim/` | `scenario` `t` `filter` `speed` `loop` `follow` `avatars` `yaw` `pitch` `dist` `fp` `tx` `ty` `tz` (a parked target) `gamecam` (the play camera's brain over the game's shot book — ADR 0114, [camera.md](camera.md)) |
| `/studio/clip/` | `clip` `f` `filter` `speed` `loop` `root` `rest` `yaw` `pitch` `dist` |
| `/studio/model/` | `def` `view` `filter` `prims` `collider` `sockets` `cones` `sizes` `skin` |
| `/studio/world/` | `sel` `filter` `flow` `col` `shells` `seed` `plan` `snap` `pop` `horde` `look` `mood` `tod` `yaw` `pitch` `dist` `tx` `ty` `tz` |

Each tool reads exactly what it writes, so a URL copied out of the address bar
reopens the same state. `?scenario=rifle%20hold&t=300` names a frame precisely
enough to put in an ADR.

### Every tool exposes `globalThis.studio`, tagged with which one

```js
studio.tool                       // 'anim' | 'clip' | 'model' | 'world'
```

| Tool | What hangs off it |
|---|---|
| anim | `transport` — and `transport.stage` is the whole `Stage` (`world`, `rig`, `pools`, `stepTo`, `draw`). Plus `orbit`, `view` |
| clip | `bank`, `skel`, `doll`, `orbit`, `view` |
| model | `facts()`, `checks()`, `bench`, `load(def)`, `orbit`, `view` |
| world | `layout`, `selected`, `select(i)`, `move(pos, yaw?)`, `changes()`, `source()`, `save()`, `stage`, `orbit`, `view` |

⚠ **`studio.move` is the whole gesture; `studio.stage.commit` is not.** The
stage method moves the world and nothing else — the selection outline, the
shell overlay and the change list all stay where they were. Reach for `move`.

The model tool's two are the ones worth reaching for first:

```js
studio.facts()    // parts, bones, bounds, mass, divergence, wield sockets — composed
studio.checks()   // gaps, symmetry, unhidden, and `posed`, which says what they mean
```

`facts()` exists so nobody has to walk a bone's `parent` chain and compose
quaternions by hand. That is the process that produced ADR 0024's wrong mount
off numbers that all looked correct.

### With no browser at all

```
MODEL_BLUEPRINT=rifle MODEL_OUT=/tmp/rifle.svg MODEL_FACTS=1 \
  npx vitest run -c site/vitest.config.ts test/model-blueprint.test.ts
```

An orthographic SVG (side/front/top, to scale, ghosts dashed) plus JSON, from
node, no GPU. It draws COLLIDERS — the drawn rig needs a GPU context, so a
weapon's nineteen prims are browser-only. What this gives is bulk, proportion
and placement.

### Which tool answers which question

| The question | Where |
|---|---|
| Where does this go, and what does moving it break? | world |
| Does this motion read right? | anim, and then your eyes |
| Is this pose what the animator made? | clip — raw beside retargeted |
| Where is this socket / how big is this / do the colliders match the model? | model, `facts()` |
| Is anything floating, asymmetric, or drawn over? | model, `checks()` |
| What shape is this thing, with no browser? | the blueprint emitter |

### What it draws, and what it used to leave out

The anim tool builds its stage with `models: true` and, on the toggle,
`avatars`. Both are opt-in on `StageOpts` and the DEFAULT is load-bearing: the
goldens drive the same `buildStage`, and a caller that passes nothing must get
the object graph it always had.

`models` was missing until 2026-08-26, and the cost was concrete: a
`ViewDef.model` weapon drew as its raw collider box, because `hideParts: 'all'`
is applied by `ModelSync` when the GLB lands and there was no sync to land it.
`combat-pistol` therefore appeared as a flat black slab, which is why nobody had
ever judged its hold ([ADR 0059](decisions/0059-the-sight-line-is-the-contact-point.md)).

The general shape is worth keeping in mind when something has never been looked
at: **it is usually a thing the tool cannot show.** The other example from the
same week is a scenario beat labelled "fire → dry → reload" that held a
semi-auto's trigger down and fired one round of seven.

## What the studio cannot answer

Silhouette readability, whether a proportion looks right, whether a weld looks
natural in motion, line of action, weight. `weapon-hold.md` names these and the
repo has never proposed a metric for them. The tool's job is to get a human to
the right frame in one click — the named camera angles are for exactly that.

## Why anim and clip are two tools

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

### Adding a scenario, and the one flag that makes it safe

`golden-parity`'s filter is `s.group !== 'Knockdown' && !s.studioOnly`, so a
scenario added for the EYE must set `studioOnly: true` or it joins the goldens
and re-baselines them. Every `Creatures` scenario sets it.

`zombie variants` (added 2026-08-26) is the worked example, and it exists
because of a gap worth naming: every Creatures scenario before it staged
`zombie` and only `zombie`, so the tank, the tiny and the super had **never
been watched move**. `clip-gait.view.ts` states the consequence in its own
tempo table — each variant plays the shared walk clip at `itsSpeed /
nativeSpeed`, 0.41× for the tank and 2.20× for the tiny — and warns that a clip
far from its authored tempo *"reads as a different, worse animation"*. Those
multipliers were computed, never looked at.

Staging a variant needs its shipped height (`StageProp.height`), because size
is a spawn param and a tank at adult height has the wrong stride with it. A
package cannot import content, so the heights are literals in the scenario and
`site/test/scenario-variants.test.ts` pins them equal to `WAVE_VARIANTS` from
the level that can see both.

**What it showed, first time it ran** (chest pitch off vertical, `t = 200…800`):
`zombie` 48.7–54.8° and `zombie-super` 47.4–55.4° — stable, and the two whose
speed is near the clip's native 1.09 m/s. `zombie-tiny` a flat 23.5–24.8°,
barely leaning at any speed. `zombie-tank` **33.0–96.8°**, a 64° swing that
puts it past horizontal mid-walk. Its authored shamble anchor is 0.45 m/s,
which is exactly `IDLE_IN` — the bottom of the idle→locomotion band, and that
band is still stated in absolute m/s. The same file records that the walk→run
crossover was moved off m/s onto a per-variant fraction for exactly this
reason; idle→locomotion never followed.

## The shape

```
site/studio/
├── index.html            the landing page — three cards, no script
├── shared/
│   ├── theme.css         ALL studio style. The tokens, pinned.
│   ├── palette.ts        3D colour: PREVIEW (tokens, imported), STAGE + BENCH (rooms)
│   ├── dom.ts            $, el, fill — the DOM helpers, once
│   ├── chrome.ts         the widgets, the Player contract, the keyboard map
│   ├── shell.ts          WHERE they go: the sidebar, its sections, the deck
│   ├── url.ts            the address bar as the tool's state
│   ├── scene.ts          the staged pack, the studio ENVIRONMENT, Orbit
│   └── transport.ts      the reset-and-replay scrub model, and GROUPS
├── anim/
│   ├── index.html        a mount point: <div id="app"> and a module script
│   ├── main.ts           scenario choice, the readout fields, first person
│   ├── keys.ts           the get-up key editor
│   ├── pose.ts           drag the axe / bones; honest handles; overlay keys
│   └── board.ts          the constant board — sweep named knobs, copy values
├── world/
│   ├── index.html        a mount point
│   ├── main.ts           the shell, the inspector, the change list, the look
│   ├── stage.ts          the REAL bootstrap in a real world; commit = despawn+respawn
│   ├── select.ts         raycast pick (the SIM's ray, not three's), the outline
│   ├── gizmo.ts          translate + yaw, in ink rather than in colour
│   ├── layers.ts         shells and seed rings; flow/colliders are the framework's
│   └── emit.ts           a placement as one LINE, and what changed
├── model/
│   ├── index.html        a mount point
│   ├── main.ts           subject choice, the layers, the camera angles
│   ├── bench.ts          ONE def in its own world — no scenario, no pawn
│   ├── inspect.ts        the facts API: composed transforms, as data
│   ├── checks.ts         the eye-tests as arithmetic
│   └── overlay.ts        sockets, the muzzle ray, joint cones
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

## What to know before editing

### The look is a pinned copy, and a test holds it

`shared/theme.css` restates every value from `content/ui/tokens.view.ts` as a
CSS custom property. CSS cannot import TypeScript, so it is a copy — and
`site/test/studio-theme.test.ts` is what makes that safe. It asserts:

- every colour literal in `theme.css` is a value the tokens export;
- every token is carried by the CSS property NAMED for it — the pairing, not
  just the presence, because swapping two definitions leaves every literal in
  the file while the studio renders inverted;
- **no colour literal exists anywhere else under `site/studio/`** — in CSS
  spelling *or* three.js `0xRRGGBB`, which is the one that got away first time;
- no studio page carries a `<style>` block, and every page links the theme.

The scans strip comments first: these rules are about what the code does, and
prose about a rule is not a breach of it. (It failed twice on its own
documentation before that.)

**So: never type a colour into a studio file.** For chrome use a `theme.css`
class or a `var(--token)`; for anything drawn in the 3D scene use
`shared/palette.ts`, which imports the tokens directly and so needs no pinning
at all. If the game's tokens move, the test goes red and names the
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

One trap worth its own line: **a glyph can smuggle colour in.** Several media
characters default to an EMOJI presentation and are drawn from a colour font.
The transport glyphs are built from Geometric Shapes instead — see `GLYPH` in
`chrome.ts` for what was tried first and why it failed.

### The scene is a viewport, and the character is not part of it

The tools used to boot `defaultEnvironment` — the kit's stock daylight, with a
blue sky, clouds, a warm sun and a 512 m grid helper. That was never the game's
environment either (the world builds its look from a mood table,
[ADR 0054](decisions/0054-a-mood-is-a-table-the-clock-reads.md)), so the studio
was showing a third thing, chosen by nobody, that fought the subject: a green
floor and a ruled grid under a blocky character whose SILHOUETTE is the thing
being judged.

`studioEnvironment()` in `shared/scene.ts` replaces it with a room:

- **A neutral sweep instead of a sky** — achromatic and cool, so the
  character's own colour is the only colour in frame.
- **Three-point lighting.** A key to model the form, a cool fill to keep the
  shadow side readable, and a RIM from behind. The rim is the one a stock
  environment never has and the one that matters most here: silhouette is what
  [weapon-hold.md](weapon-hold.md)'s acceptance test opens on, and a silhouette
  needs an edge.
- **A floor that fades**, with a tight shadow box (±14 m against the world's
  ±45) so the contact shadow has a readable edge. Contact is the fourth thing
  that acceptance test asks about.

**The line this does not cross: the CHARACTER is untouched.** Its skin, its
materials, its weapon and its animation are exactly what the game draws,
because that is the whole promise of staging shipped content. What changes is
the room.

Two things worth knowing before tuning it:

- **The fog closes the room deliberately**, because the scenarios' 512 m floor
  slab cannot be hidden and a room has to end somewhere. The reasoning, and
  the evidence that it is geometry rather than the sky, is on `STUDIO_SKY` in
  `shared/scene.ts`.
- **A directional light's shadow camera is a box along its own distance.** Park
  the light further out than its `far` and it casts nothing at all — which is
  what happened first time, and why the character stood on the floor with no
  shadow under it.

### The anim tool draws between ticks, and why that is not optional

The sim runs at 60 Hz; a panel does not. `Stage.stepOne` renders at **alpha 1**
— exactly the tick, never a blend — because that is what a golden needs to be
byte-exact, and that is right. A real-time viewer needs the opposite, and the
studio used to have only the first: it drew whatever the last whole tick left
behind.

Measured on a 120 Hz panel: **59 of 120 drawn frames advanced zero sim ticks**
and redrew an identical pose. That is a staircase, and it scales with how fast
the body crosses the screen — invisible on an idle, obvious on a wallrun, which
is why it looks like an animation problem and is not one.

`Stage.draw(alpha, dt)` is the fix: the studio steps whole ticks as before, then
draws ONCE per rendered frame at the fraction of a tick the wall clock has
actually reached — the same thing the game's own loop does. `stepOne` still
calls `draw(1, DT)`, so nothing a golden sees has moved.

Three things to keep true if you touch this:

- **`dt` is 0 for the per-frame draw.** Every tick already contributed its own
  `DT` inside `stepOne`; passing it again would double-advance the rig's
  smoothing. Zero re-samples the pose and advances no time, and the rate
  estimators inside the rig are guarded on `dt > 0` so it is safe.
- **Never draw while `transport.busy`.** A seek or a load disposes the wasm
  world and boots a new one across an await, so for that window `stage.world`
  is a freed handle that still looks like an object. The first cut of this
  drew straight into one and took the tab down inside `castRayAndGetNormal`.
- **Alpha is 1 while paused**, deliberately. A paused studio is being used to
  inspect an exact tick, and a blend between two of them is a pose the sim
  never produced — so ◀ / ▶| always land on the real thing.

The clip viewer needs none of this: its `frame` counter is already fractional
and `clipBone` lerps, so it was smooth all along.

### The model bench boots its own world, and holds still by not stepping

`/studio/model/` does not use `@schizo/stage`. A scenario is a pawn, a ground
and a scripted timeline — the right harness for watching motion and the wrong
one for looking at a thing, since a rifle staged through it has to be spawned,
claimed and equipped before you can see it, and then it is in a fist.

So `bench.ts` boots a `SimWorld` with exactly one entity in it. Same world,
same `RigRenderer`, same `PrimPools` the game draws through — and **no
`SCENARIOS` entry**, which is what keeps it at zero risk to the goldens.

**A character needs a FLOOR and time to settle, and the first cut had neither.**
A `biped` rig poses itself from state that starts at zero — gait phase, foot
plants, the doll blend — and its foot IK probes downward for ground. Spawned
into an empty world it is in free fall on the frame it is born, so the rig
poses it AIRBORNE: limbs thrown out, nothing planted. The bench spawns the
fixtures' floor for a self-posing rig and settles it before stopping time. A
`static` rig gets neither — a weapon settled for half a second is a weapon
lying on its side, and with no slab at y = 0 the floor is free to move (below).

The generalisable half: **prims expose pose errors that a skinned mesh
hides.** A continuous VRM bound through correction quaternions absorbs a bad
rotation; thirteen separate boxes turn every one into a seam. Judge on the
prim lane.

**Four traps, all of them once mistaken for a broken model.** Each is
explained where it bites, in `model/bench.ts`:

- **A stopped sim does not stop the RIG.** A `biped` rig keeps its own clock
  and integrates a gait phase out of whatever `dt` it is handed — so a render
  loop passing a fixed tick over a frozen world walks the subject on the spot.
  Measured: 55° → 43° → 35° of thigh swing across three seconds with
  `world.tick` sitting at 31. Every "the arms are twisted" report was a body
  caught mid-stride. `draw(dt = 0)` is the contract; only the settle loop
  passes `DT`, on the steps it actually takes.
- **Settling stops when the DOLL PARKS, not when a counter runs out.** ADR
  0009 hibernates a doll once no pawn is near, which on a bench is immediately:
  the parts sleep IN PLACE and the capsule walks on without them. Measured on
  the zombie — parks at tick 14, then separates at 1.56 cm/tick, so the old
  fixed 30 ticks left a character standing 24.8 cm outside its own colliders.
  Nothing past the park improves the pose. The readout says `doll: parked` when
  it happens, because the ghosts are then stale by design.
- **It holds still because time does not advance, not because it is frozen.**
  Freezing makes a body FIXED, and `PrimPools.frame` skips fixed bodies — so
  the zero-scale write that implements hiding never lands.
- **Two renderers hide parts, on different clocks.** A rig applies `hideParts`
  when it registers; a model skin applies its own only once the GLB lands. The
  prims toggle restores to a live baseline AND asks `ModelSync.hidesBody`,
  because with `?prims=0` in the URL there is no frame in which the baseline
  could have seen the skin's hides — and unhiding blind drew the combat
  pistol's collision box through its mesh.

**The studio and the game share an origin, so they share `localStorage`.** That
is a trap with teeth: `gfx.avatars` is the Settings menu's Avatars/Prims choice,
`avatarsEnabled()` polls it every frame, and switching the GAME to prims — a
reasonable thing to do while studying prim models — silently turned the `skin`
button into a no-op in another tab, with the button still lit. Both studio tools
now set `AvatarSync.forceAvatars`: a quality preference may veto the game, it
may not veto a direct instruction from a dev tool. Off by default, so every
shipped path still answers to the player's choice
(`site/test/avatar.test.ts` pins both halves). Any OTHER setting under
`schizo.setting.*` reaches the studio the same way — that one is fixed, the
shape is not.

**Colliders are not the drawn shape, and the bench measures both.** The rifle
hides one 0.075 × 0.14 × 0.95 box under nineteen prims that reach past it in
every direction — its magazine hangs 8.4 cm below the box's floor, so a lift
computed from colliders sank 10.4 cm of it through the floor. `drawnBounds`
measures what is on screen (rig bones through `boneWorldOf`, a GLB through its
scene graph, visible colliders where the parts ARE the model); framing and the
size readout take that unioned with the colliders, and the floor is placed from
it once every skin has landed. `?sizes` and the `size m` field therefore report
the thing rather than its hitbox.

**A creature is spawned at the height it SHIPS at.** Size is a spawn param, not
part of a def: `waves.ts` hands `zombie-tank` a `morph.height` of 1.28,
`zombie-tiny` 0.58, `zombie-super` 1.18. Spawned bare they were all adult-sized
and all 80 kg, which is a tank that is not a tank. `shippedHeight` reads
`WAVE_VARIANTS` so it cannot drift.

`PhysDebug` gained a `showGhosted` flag for this tool. It is off by default —
the game's `?physdebug` asks "what can I hit", where a doll ghost is by
definition not — and on here, because the standing doll's 13 parts are all
ghosted and with them skipped there was **no tool anywhere in the repo that
could draw what the ragdoll is made of.**

### The checks, and what they mean depends on the rig

`model/checks.ts` turns three prose claims into arithmetic:

- **Gaps** — OBB separation between every parent–child prim pair, by SAT.
  `content/weapons/rifle/view.ts` claims *"every piece seated into its
  neighbor"* and *"no float gap"*; that now verifies, and so does the deagle's.
- **Symmetry** — left/right pairs that are not mirror images across x.
- **Unhidden** — a tangible part still drawn beside the model meant to replace
  it. `anatomy.test.ts` pins this for the doll (*"a bare box inside the
  character"*); nothing pinned it for a weapon, whose failure is a collision
  box swallowing nineteen prims.

**What they MEAN depends on `Checks.posed`.** On a `static` rig the drawn shape
IS the geometry, so a gap is a fault and an asymmetry is a typo. On a `biped`
neither is: limbs are authored to overlap their parents at the joints precisely
so no gap opens when they rotate (the pawn's drawn pelvis and thigh
overlap by 5.3 cm at rest), and the rest pose is an idle with sway and a gait phase in
it. Both are still reported — a reader may want the number — but only warn on a
static rig.

One trap worth not relearning: **`boneWorldOf` gives the PIVOT, not the
geometry centre** — the prim is drawn at the bone's own `offset` through that
matrix. Measuring pivot-to-pivot invents gaps that are not there.

### The shell: a sidebar on the left, a deck for the scrubber

`shared/shell.ts` decides WHERE a control goes; `chrome.ts` decides what it
looks like. The two were one thing until the bar got too long to read.

Every tool used to call `chrome(...rows)` and get a bar across the bottom:
three stacked toolbars, flat, ungrouped, gaining a row each time a tool gained
a control. The model bench had two rows of toggles before you reached its
readout, and nothing in any row said which controls belonged together.

**One rule decides every placement**, so no control is an argument:

> The deck is for what needs the WIDTH OF THE SCREEN. Everything else is in
> the sidebar.

In practice the deck holds exactly one thing — the scrubber — because a
timeline is the only control here whose usefulness scales with how wide it is.
Transport glyphs, speed, loop, every toggle and every readout are sidebar. The
model bench has no timeline, so it has no deck, and its viewport runs to the
bottom of the window.

```ts
shell({
  tool: 'clip',
  head: [row(clipPick.node, badge.node), filter.node],   // never collapses
  sections: [
    { id: 'playback', title: 'Playback', body: [cluster.node] },
    { id: 'display', title: 'Display', body: [rootBtn.node, restBtn.node] },
    { id: 'facts', title: 'Facts', body: [read.node] },
  ],
  deck: [bar.node],
  keys: KEY_HINT,
})
```

A tool declares its CONTENT and never its layout. Sections are data, so
open/shut, persistence, the chevron and the keyboard all come for free —
which is the difference between four tools that look alike and four that
are alike.

**Tabs are used by one tool, deliberately.** Accordions cover clip and model
completely, and a second navigation model in a panel that does not need one is
what makes a sidebar feel heavy. The one genuine case is anim's key editor: not
a section you scroll past but a different MODE of work, and already a modal
drawer before this. It also sets `wide: true`, which widens the panel to 420px
while that tab is up — a grid of ~500 tunables at 268px would have made the
editor worse than the drawer it replaced. The trigger for a second tab, so it
stays a decision rather than a habit: a tool needs tabs when its sections stop
being a list you read down and become two sets you switch between.

**Four rules the sidebar's look follows**, all of them the tokens applied to a
268px column rather than new taste:

- **Furniture is dim; DATA keeps the top ink tier.** Five section headers at
  full ink is five things competing with the numbers, and the numbers are what
  the tool is for. Headers are `--ink-dim`, going `--ink` under the pointer.
- **One thing is at title size** — the subject. A panel with no focal point
  reads as a list of equal things.
- **An instrument puts its label and value on ONE LINE WHEN THEY FIT.**
  `space-between` plus `wrap` gives both layouts from one rule, chosen per
  instrument by whether it fits: `PARTS  14` reads as a spec-sheet row, and
  `FURTHEST FROM A COLLIDER` drops its value to the next line and becomes the
  stacked HUD idiom again. No measuring, no variants.
- **A shut section still answers its question.** `Camera · three-quarter`,
  `Checks · 2` — and a fault count is painted THREAT, which is the one use
  that token is reserved for. Without that, collapsing Checks would hide a
  fault, and an accordion that can hide a fault is worse than no accordion.

Two smaller things that are load-bearing:

- **`\` folds the sidebar to a rail.** This is a viewport tool, and a panel
  that cannot get out of the way is worse than the bar it replaced.
- **A focused BUTTON owns space and enter.** Before the sidebar nothing worth
  focusing was anything but a select or an input, so `bindKeys` could take
  space for play/pause unconditionally. Every accordion header is a button now,
  and space on one played the scenario instead of opening the section
  (measured, then fixed). Arrows still belong to the transport.
- **Everything in the panel must be able to SHRINK.** `.field.subject select`
  carries an 18ch min-width that is right in a bar with the screen to spend;
  unshrunk in a 268px panel it pushed the clip viewer's tag outside the
  sidebar's own border. `min-width: 0` on the flex item is the part that is
  easy to forget.

### `Player` is the contract the chrome binds

```ts
export interface Player {
  readonly playing: boolean   // the chrome asks; it never sets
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
eating the space bar. That is what stops the tools drifting apart again;
before it, one had ↑/↓ and the other had Home/End and neither had both.

### Everything else is a factory

`chrome.ts` is small functions returning DOM, plus a few methods where a widget
genuinely owns state a caller cannot see:

| | |
|---|---|
| `toolbar(...)` · `spacer()` | a row of controls; used inside the deck |
| `crumb(here)` | `STUDIO ▸ ANIM` — where you are, and the way back |
| `button(label, onClick, opts)` | plain or latching (`toggle: true`); a `glyph` button takes its accessible name from its `title` |
| `pick(title, onChange, opts)` | a grouped `<select>`; `opts.subject` makes it the big one. `set()` returns the selection and **does not** fire `onChange`; `step()` walks the list as shown |
| `filterField(placeholder, onInput)` | narrows a list |
| `timeline(onSeek)` | the scrub bar, its playhead, its beats — a `role="slider"` |
| `transport(player)` | the transport cluster + speed + loop, wired |
| `readout()` | label-over-value instruments; `warn: true` renders in threat |
| `hint(...keys)` · `tag(label, on)` | the keyboard legend, and a one-word state |

**If one of these starts wanting a general diff over arbitrary trees, a
lifecycle or a store, it is trying to become a framework — stop.** That is the
altitude ADR 0055 fixes. (Three widgets do memoise their own single painted
value — the readout, the timeline and the transport all skip a DOM write when
nothing visible changed. That is a widget knowing what it last drew, which is
not the same thing and is worth having at 60 Hz.)

Three details that look arbitrary and are not.

`pick.set()` deliberately does not fire its `onChange`: filling a list is not a
human choosing from it, and a `set` that fired made the anim editor load its
first scenario twice at boot. `Transport.load` serialises for the same reason —
the chrome mounts and binds keys before the first load resolves, so a ↓ pressed
during boot used to put two stage builds in flight, which either double-frees
one wasm world or leaves two stages drawn over each other with only one tracked.

The timeline is divs rather than `<input type=range>`, because a range input
cannot carry beat marks inside its own track; the old tool drew a second layer
over one and the two disagreed about the ends, a range thumb being inset by half
its width where the beat layer was not.

**Scrubbing coalesces to one seek per animation frame, and a seek that is
ahead of the playhead steps forward** rather than throwing the world away
([ADR 0075](decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)).
The playhead tracks the cursor immediately; the world catches up on rAF.
Backward seeks and constant-edit re-seeks still reset-and-replay, because
the pin has to be rebuilt. `[` / `]` mark a loop range so a strike can loop
without replaying the whole scenario. Shift-drag is fine (8 px per tick);
Shift+←/→ jumps beats. The loop-wrap race (`advance` stepping while a seek
is in flight) is refused on `busy`.

## Recipes

### Add a readout field

Every tool builds a `Field[]` each frame and hands it to `readout().draw()`.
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

Then put `btn.node` in a `shell()` section, and add the key to the tool's
`write({...})` call so a reload remembers it.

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

`write` coalesces to one `replaceState` per 500 ms with a trailing flush,
because Chrome silently throttles a frame-rate writer and the URL freezes with
no error (`MIN_MS` in `shared/url.ts` has the measurement). Do not remove the
throttle or add a second writer that bypasses it.

### Add a fifth tool

What the four existing ones leave free:

1. `site/studio/newtool/index.html` — copy `anim/index.html`; it is a head, a
   `<div id="app">` and a script tag.
2. `newtool/main.ts` — `bootView()`, an `Orbit`, a `Player` over whatever it
   scrubs, then `shell({ tool, head, sections, deck })` and `bindKeys(player)`.
3. A card on `site/studio/index.html`.

A tool with no timeline implements `Player` anyway — the model bench and the
world tool both do. The keyboard is bound ONCE against that interface, so
declining it means ↑/↓ silently doing nothing in one tool while doing something
in every other. Give them whatever "next subject" means to you (the world tool
steps the selection and frames it).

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

## The world tool, and the three things about it that are not like the others

[ADR 0056](decisions/0056-the-map-is-a-table-the-studio-edits.md) has the
reasoning; these are the parts that will surprise a reader of the other tools.

**It wears the GAME's environment, not `studioEnvironment()`.** The neutral
sweep exists so a character's silhouette can be judged; this tool's subject is
the world, and a map judged under a rig nobody ships is judged wrong.
`?look=studio` falls back. Two consequences, both measured: it opens at **Noon**
(the live cycle changes the light under you, and a night plan view is close to
a black rectangle), and the **plan view takes the weather off** (fog is 562 m at
noon and 150 m at night — correct for a player at eye height, and the reason a
whole-map view came out as grey ghosts). A mist tier's `scene.fogNode` is
lifted with it and put back on leaving; without that, `gfx=3` made the plan
view a white sheet.

**It writes.** `POST /__studio/layout`, a vite plugin marked `apply: 'serve'`,
replacing whole LINES so the author's constants, comments and untouched entries
stay byte-identical — verified as a three-line diff for a move, an add and a
delete in one save. Which line is decided by ORIGIN (the file line an entry came
from), not by position: diffing by position makes a deletion re-describe
everything after it, which reported seventeen changes for one removal and would
have rewritten seventeen lines to express it. It then shells out to the real
`npm run check` and reports what that printed, because a layout edit is a sim
edit and moves the CONTENT stamp.

**ctrl+Z undoes, ctrl+S saves**, and the `unsaved` tag is derived from the
change list rather than kept as a flag — so undoing back to the original map
says `saved` again. The rows that differ from the file carry a `•`.

**Editing is despawn-and-respawn, and the side effect is the point.** No `move`
op is invented. `FlowField.raster` is keyed on `entitiesRev`, so the nav grid
re-derives the instant you let go of a drag — *did I just seal that doorway
with the 1 m cells?* answers itself, with no button. A drag therefore shows a
GHOST and commits on release; respawning per pointer event would re-raster the
world sixty times a second.

### The ground (ADR 0094)

The world tool edits TWO files since 2026-09-02. The map is `layout.ts`, as
before; the ground is `content/world/terrain.ts`, a recipe, and the
**Terrain** section is its editor. Three things about it:

- **The terrain's own map line is not draggable.** `{ def: 'terrain' }` hands
  the recipe over and stays put; clicking the ground clears the selection
  rather than selecting it. The recipe is what moves.
- **Every edit re-spawns the ground.** `stage.reparam` despawns and respawns
  the terrain with the working recipe and leaves the map entry untouched, so
  a ground edit never shows as a map change. The terrain view rebinds to the
  new body, the grass swaps its height texture, and the flow raster
  re-derives — ~190 ms, on `change` rather than per keystroke.
- **Stamps ride the gizmo.** Select one in the list (it outlines on the
  ground it makes, its skirt a tier fainter) and drag; the numbers in the
  panel are the same edit typed. `X` removes it, `ctrl+Z` puts it back.
- **A pool is a stamp too** ([ADR 0105](decisions/0105-the-water-is-a-level-not-a-mesh.md)).
  `+ pool` digs a basin at the view centre a body-height under the ground
  and fills it; `h` is the surface, `depth` the bowl, `wobble` how far the
  shore wanders from the circle (the outline traces the warped edge, not the
  disc — bisection on the same distance field the ground is dug from). The
  inspector lists
  each pool's SPILL — its surface over the ground past its skirt — and warns
  above zero, which is the one number the water test refuses. The surface
  draws in the world look; the neutral room draws the ground only.

Under `?look=studio` the room draws its own terrain view (no grass) so the
map is not floating over the catch net. `studio.terrain.change(recipe)` is
the console gesture.

## What is still owed

- **The scatter has no editor.** `content/world/scatter.ts` is a recipe like
  the terrain's and is edited by hand; the trees and rocks it places show in
  the tool as population, not as things.
- **No grass in the neutral room**, and no far tier anywhere.

- **The studio runs no particle emitters at all**, which makes the tool built
  for judging looks blind to every FX in the game — the jetpack's plumes, the
  muzzle flash, the burnout smoke, the blood. It is the reason ADR 0080's two
  worst bugs (square particles, a ramp entirely above the bloom threshold) had
  to be found by playing the game and reading sprite colours back through
  `scene.traverse`. PLAN's top FX item, and the largest gap in this document.
- **The model bench's write-back.** `content/world/layout.ts` proved the idiom
  (a placement is one line; the tool replaces lines by index), but the model
  bench's subject is geometry inside a `view.ts`, which has no such contract.
  Nudging a pivot still means editing the file.
- **The warehouse's no-spawn box misses 1.70 m of the plaza-facing end.**
  Measured by the world tool's own shell overlay and pinned as a
  non-growing overhang by `site/test/layout.test.ts`. Not fixed here: widening
  it moves where the horde arrives, which wants eyes (C2). PLAN carries it.
- **The headless blueprint draws COLLIDERS, not the drawn rig.** `RigRenderer`
  needs three and a GPU context, so a weapon's nineteen prims are browser-only.
  What node gives is bulk, proportion and placement — which is what the truck
  blueprint was for.
- **`hideParts` coverage for a GLB `ModelSkin`** is unchecked. `checks.ts` does
  the prim case; the combat-pistol's mesh is a different path.
- **The combat pistol's fit was never tuned, and now the numbers exist.** Its
  own `view.ts` says *"tuned live after first look; identity until then"* — the
  first look happened here. Measured: the GLB is 0.196 m long against a
  0.31 m collider, and the sim's `muzzle` socket sits 10 cm from the model's
  own `Gun_Muzzle` node (7 cm past the end of the barrel). The grip lands
  exactly, so the hold is right; the hitbox and the shot origin are not. Fixing
  it is a content decision, and it moves the CONTENT stamp.
- **Nothing checks a SOCKET against the mesh it belongs to.** The gap above was
  found by hand in the console. `checks.ts` could compute it for any def with
  both a `wieldable` and a `model.align`, which is the general form of the
  pistol's problem.
- **The checks have not graduated into tests.** The bench is where an invariant
  is discovered and `site/test/` is where it gets pinned — the rifle's clean gap
  result is a test nobody has written.
- **`AVATAR_CROWN`** (`site/test/seat-fit.test.ts`) is a hardcoded 1.036 with a
  written recipe for re-deriving it, justified by *"the VRM cannot load
  headless"* — which `clip-bake.test.ts` shows is no longer true.
- **The transport glyph cell width** (`2rem`) and the `--tl-*` timeline block
  are the studio's own numbers rather than token-derived ones, because the
  tokens have no opinion about control geometry. Same for the line-heights
  throughout `theme.css`: `tokens.view.ts` carries size, weight and tracking
  but no leading, since canvas has none to carry.
- **`sweep`'s default 260 px** — how far a drag on a field name travels to
  cross the field's whole range (`chrome.ts`) — is a guess that has never been
  held by a real hand. So is the 500 ms URL window, as a *feel* rather than as
  a measurement.
- **Anim and clip still do not remember the camera.** The world tool does —
  `?yaw&pitch&dist&tx&ty&tz`, because a 150 m map is unusable without it — and
  the model bench remembers a preset (`?view=`). The pattern now exists twice;
  what anim wants is the third copy, which is what a weapon pose judged from
  four specific angles (weapon-hold.md) actually needs.
- **First person is console-only.** `studio.orbit.fp = true` is how you get
  there; it has no button, so the one view that showed the rifle crossing the
  near plane is the one view you have to know a magic word to reach.

`studio.render(dt)` draws ONE frame of the anim tool for a stated dt. It exists
because a hidden tab gets no animation frames at all — Chrome throttles them to
zero — and a script reading the game camera (`gamecam=1`) needs the brain's
eases to settle: `for (let i = 0; i < 180; i++) studio.render(1 / 60)` is three
seconds of camera whether the window is on screen or not. With
`studio.transport.playing = true` it also advances the scenario.
