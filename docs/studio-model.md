# The model tool — what it is for, and what to build

*BUILT — `/studio/model/` plus a headless emitter. See [studio.md](studio.md)
for how it works and what it learned. What is left is listed there under "what
is still owed": the geometry write-back, the drawn rig in the headless
blueprint, and `hideParts` coverage for a GLB model skin.*

*The original framing follows. The studio's landing page has
carried a `model` card reading "not built yet — skeletons, prim bones, skin
welds" since the studio existed; this is the argument for what that card should
actually become, and why it is worth more than that line suggests.*

**Read [studio.md](studio.md) first** for how the two existing tools work and
what the shared chrome gives a third one for free.

---

## The one-line thesis

> `/studio/anim/` answers **"what does this motion look like?"**
> `/studio/clip/` answers **"what did the animator make, and did the retarget keep it?"**
> `/studio/model/` should answer **"what IS this thing, and do its representations agree?"**

Every drawable thing in this repo exists in up to four representations, and
each pair of them can silently disagree:

| | Where it is declared | What it is |
|---|---|---|
| **Collider** | `entity.ts` → `parts[].geometry` | what the sim can hit |
| **Prims** | the same parts, drawn | what you see when there is no skin |
| **Rig** | `view.ts` → `rig.bones` | render-only prim bones, procedurally posed |
| **Skin** | `view.ts` → `avatar` (VRM) or `model` (GLB) | what is draped over all of the above |

**Bugs live in the gaps between them, and no tool shows two at once.** That is
the hole. The anim tool shows a thing *moving*; the clip tool shows *animation
data*. Neither will show you a thing *at rest, next to what it is supposed to
be*.

## The evidence that this is the right hole

Not a hypothesis — the repo already says so in four places.

**The rifle is nineteen hand-authored prims and one box.** `content/weapons/rifle/view.ts`
declares exactly 19 bones — `barrel bore sightF receiver port bolt knob sightR
mag magPlate guard trigger forend wrist comb butt buttPlate torch torchLens` —
each a `pivot: [x, y, z]` in metres with a `geom`, an optional `rot` quaternion
and a `parent`. (The deagle has 19 too.) Its own comments make claims that are
purely visual and entirely unverified: *"every piece seated into its neighbor"*,
*"no float gap"*, *"the bolt handle out the right side, knob down-back"*.
Meanwhile `entity.ts` gives it a **single collider box** of 0.075 × 0.14 × 0.95
— a deliberate mismatch (*"a collision proxy for a thrown gun"*) that is
documented in prose and invisible everywhere else.

**ADR 0024's geometry was authored off headless numbers, and was wrong.**
[weapon-hold.md](weapon-hold.md) opens on exactly this: *"Every invariant
passed. Then the studio was pointed at it for the first time and the pose was
still wrong."* The anim tool closed that for the gun **being held**. Nobody can
still look at the gun **by itself** — orbit it, see where `grip` and `forend`
actually sit, check the muzzle is where the tracer spawns.

**`PhysDebug` already exists and the studio does not use it.**
`packages/client/src/render/phys-debug.ts` is a cyan collider wireframe whose
own header states this tool's thesis: *"so 'is the VRM/clip mesh off the body?'
is answerable by eye instead of guessed."* It is wired to `?physdebug` in the
game and to nothing in the studio. Its header also lists what it does not do —
*"no ghosted bodies, no joints — merge or add when a real session needs them"*
— and a model tool is that session.

**The skin weld is three hand-tuned scalars with no bench.** A VRM binds
through `boneMap`, `faceYaw`, `hipFit` and `scale`
(`packages/client/src/render/avatar.ts`). `hipFit` in particular is a raw
offset that slides a skin's pelvis against the prim body. Four VRM creatures
and two pawn bodies ship with those numbers baked in, and the only way to judge
one today is to run a scenario and squint.

## What it is for, concretely

Four subjects, in the order they would earn their keep.

### 1. Weapons and held items — the highest value, and it is not close

Guns are the most geometry-dense authored content in the repo and the least
inspectable. A weapon declares prim bones, a collider, and a whole `WieldSpec`
of points and orientations in body frame — `muzzle`, `grip` + `gripRot`,
`support` + `supportRot`, `supportRest`, a rest-carry pose, a `mount` (seat,
blade, cheek weld, swivels) and a first-person `viewmodel` transform. Every one
of those is a `V3` or a `Q4` typed into a file, and **not one of them is drawn
anywhere**. It also declares action bones (`bolt`, `knob`, `mag`) that
[weapon-hold.md](weapon-hold.md) records as still owed — they drive audio and
nothing else.

The tool should put a weapon alone on a turntable with those **sockets marked
and oriented**, its **collider shown against its prims**, and its **muzzle ray
drawn**. `gripRot` is the sharpest example of the gap: it is a quaternion
describing how a palm conforms to the weapon, and there is no way to see
whether it points the way the comment says.

**The reload pose was authored blind and still is.** STATUS records it
plainly: *"NOT SEEN, and this one is a pose I authored blind… the numbers are
first guesses off the carry poses."* There is no `rifle reload` scenario among
the 25, so the anim tool cannot show it either — and the tool must not add one,
because the goldens sweep `SCENARIOS` by filter. A bench that poses a weapon's
own bones on a scrub is the way to reach it without touching that list.

`content/weapons/combat-pistol/` deserves its own line: it is the **only** GLB
`ModelSkin` in the repo — a mesh draped over prim parts — and it has zero
tooling. This repo's own history (tapestry, the two-consumer lesson) says a
path with one consumer is the one that rots.

### 2. The body — what the card promised

The counts are the argument. A pawn is **14 sim parts** (a capsule plus 13
doll parts), **27 drawn bones**, and **14 doll tracks** relating the two — the
render skeleton has a two-piece spine where the sim has one `torso`, plus eyes,
shoulder caps and four-piece hands that exist nowhere physically. Those are
three different skeletons, and `packages/body/test/anatomy.test.ts` exists
precisely because *"nothing in the type system relates them."*

**And the doll is invisible in every tool the repo has.** `PhysDebug` skips it
outright — `if (rec.ghosted) continue`, and every doll part is ghosted — so the
13 parts the ragdoll is actually made of have never been drawn anywhere. That
is not a gap in the studio; it is a gap in the whole repo.

Three more things worth seeing together that currently cannot be:

- **prims vs collider** — the drawn body against what the sim will actually hit
- **prims vs skin** — where the VRM's mesh leaves the box it is riding, which
  is `hipFit`'s whole job
- **size scaling** — [ADR 0007](decisions/0007-bodies-come-in-sizes.md) says
  bodies come in sizes and different things scale by different factors. A
  side-by-side of the same body at several sizes would make that legible in one
  frame, and would catch anything that scales by the wrong factor.

It should also show the **joint cones**, because the clip viewer already
reports *"N past the cone"* and cannot show you what the cone IS.

### 3. Creatures

Four zombie VRMs plus the prim creatures. Same questions as the body, and one
more that matters for the horde: these are what get drawn hundreds of times, so
their **prim count and bounds** are a performance fact worth reading directly.

### 4. Props, vehicles and world pieces

The long tail — crate, ball, drum, plank, truck, trailer, and the buildings
(`carpark`, `office`, `warehouse`, `workshop`, `platform`). Lower value per
thing, but this is where a **catalogue** view pays: every registered def on one
page at true relative scale is the fastest possible answer to "is this thing
the right size", and nothing answers it today.

---

## The half that serves an agent — and it already has prior art

This repo has answered a version of this question before, and the answer is on
disk. **`site/test/blueprint.test.ts` is a dev tool wearing a test's clothes.**
It emits an orthographic SVG of the truck — side, front and rear, to scale —
drawn from its real spawned bodies. Its own header says why it exists:

> *"Not a test: a dev tool, and the one that made the F-150 reproportioning
> possible when the browser was unavailable (a minimised Chrome window pauses
> rAF, so the game cannot render)."*

That is the shape to copy. It is **vector, deterministic, diffable as text and
GPU-free** — which is precisely the axis the repo's own rule objects to when it
says *headless GPU is SwiftShader and lies*. It is a picture that is not pixels.
And it is a house idiom rather than a one-off: `CLIP_BAKE_*`, `HORDE_BENCH=1`,
`NET_BENCH` and `POSE_PROBE` are all vitests that are really CLIs, opt-in on an
env var so `npm test` skips them.

**So the model tool should be two things**, and the second is the one that
serves an agent:

1. **`/studio/model/`** — the bench, in a browser, for eyes.
2. **Headless emitters** — blueprint-shaped, for an agent, for a test, or for a
   human whose GPU is busy.

### A. A blueprint for a CHARACTER and a WEAPON

`blueprint.test.ts` draws the truck from **physics bodies** (`rec.geom`,
`rec.rb.translation()`). Nothing draws `rig.boneWorldOf()` + `BoneDef.geom` —
which is the **drawn** model, and the one the 19 rifle prims live in. An
orthographic SVG of a weapon or a character, from the four canonical angles, is
a small amount of code on an already-proven path, and it is the single most
useful artefact an agent could hand a human.

### B. A facts emitter

The composed truth as JSON: every part and bone with its world transform at
rest, bounds, sockets, mass. Today an agent that wants the rifle's muzzle
position must read `view.ts`, walk a `parent` chain and compose quaternions **in
its head** — which is exactly the process that produced a wrong mount off
correct-looking numbers.

Note what already exists to model this on: **`packages/body/test/anatomy.test.ts`
is the one model-shaped suite in the repo.** It asserts that the humanoid's four
independent encodings agree — `BODY` anthropometry, `dollParts`/`dollJoints`,
the drawn `rig.bones`, and the `rig.doll` offsets between them — to 1–2 mm, and
its header names the problem exactly: *nothing in the type system relates them*.
**There is no weapon equivalent.** That suite is both the template and the
evidence that this class of check pays.

### C. The checks nobody has written

*"Correct is not the same as good"* is an argument for measuring **better
things**, not for abandoning measurement. Each of these has specific evidence in
the repo that it matters, and none is checked today:

| Check | The evidence it matters | Status |
|---|---|---|
| **Measure a VRM's bind pose live** instead of pasting it | `site/test/seat-fit.test.ts` hardcodes `AVATAR_CROWN = 1.036` with a prose recipe, because *"the VRM cannot load headless"* — while `clip-bake.test.ts` already parses GLB accessors from `readFileSync`, and a VRM **is** a GLB | a constant with a comment |
| **Socket separation** as a first-class number | weapon-hold.md diagnoses the pistol viewmodel knot at 4.5 cm vs the rifle's 16 cm, and concludes *"a MODELLING problem before it is a pose problem"* | that threshold is in no test |
| **Prim self-intersection / gaps** | *"The head floats. The neck box does not fill the gap between head and chest at aim angles. A rig-shape problem, not a pose one."* That is an OBB separation test | nothing checks it |
| **Contact as surface-to-surface** | `gapSupport` measures socket point → hand pivot, not box → box; the doc's rule is *"a two-centimetre gap reads as floating"* | measured, but not the right distance |
| **Twinning** — asserting the elbows **differ** | *"the single loudest tell of procedural work"*; the tests bound each elbow independently and never compare them | prose only |
| **Stale prim counts in the views' own headers** | both weapon views say "~17-prim" and "~16-prim"; both are 19. A count nobody can see is a count that rots | prose, already wrong |
| **`hideParts` coverage for GLB model skins** | `anatomy.test.ts` does exactly this for doll parts; the failure mode (*"a bare box inside the character"*) is identical for a weapon | no weapon equivalent |
| **Silhouette as projected area** | the acceptance test's first question; the ingredients (bone matrices + half-extents + a camera) are the same arithmetic `first-person.test.ts` and `blueprint.test.ts` already do | never attempted |

The payoff is the loop, not the list: **the tool is where you discover the
invariant, `site/test/` is where it gets pinned.**

### D. Named camera presets — and exactly how far a screenshot is trusted

`weapon-hold.md` prescribes four angles — front, front-3/4 on the weapon side,
profile, rear-3/4. Make them addressable and an agent driving a real Chrome
produces exactly those four, every time.

The licence for this is narrow and worth quoting, because the repo is careful
about it. `docs/performance.md`: *"**Screenshot capture forces a real frame, so
automation can verify what the GPU DRAWS without being able to say what it
COSTS.**"* So: a screenshot is trusted for *did it draw, and roughly what shape*
— and is **not** a substitute for the C2/C3 eyes-and-feel gates. The presets
make looking reproducible; they do not make looking optional.

Related, and already owed: **no studio tool remembers the camera.** The URL
keeps what you were looking at but not where you were looking from. That entry
is in PLAN.md already and this tool is the reason to do it.

### E. URL state and a write-back path

Everything addressable (`?def=…&view=…&show=…`) so a finding is a link. And the
key editor's *tune live, copy TS* idiom applied to geometry, which is the same
house pattern as the CONTENT stamp.

### And the honest half

Some things stay eyes-only, and the tool's job is to make them **cheap to
reach** rather than to pretend: whether a silhouette reads, whether a proportion
looks right, whether a weld looks natural in motion, and the whole *line of
action* and *weight* half of the acceptance test, for which the repo has never
proposed a metric. One more caution the repo states about its own numbers:
*"Sweep it; do not reason about it"* — a single reading is not the trustworthy
shape; a curve across a parameter is.

---

## What to build, in what order

Sized so each phase is useful alone and can be stopped after. The shared chrome,
theme, keyboard, URL layer and scene are free — `studio.md`'s "add a third tool"
recipe is an `index.html` mount point, a `main.ts` and a card.

Two constraints that bound every phase: **the studio must not add a `SCENARIOS`
entry** (`golden-parity` sweeps by filter, so a new scenario is swept into the
goldens), and **never type a colour into a studio file** — chrome uses
`theme.css`, 3D uses `shared/palette.ts`.

### Phase 1 — the bench ✅ BUILT

One def on a turntable and the facts about it. Any of the 19 registered defs;
toggleable layers for prims, collider (`PhysDebug`, lifted out of the game's
`?physdebug` — **and taught to draw ghosted bodies**, which is the one change
it needs to show a doll at all), bone markers and bounds; a readout carrying part count, bounds,
mass and the largest collider-to-drawn divergence; `studio.inspect()` on the
console. **Stop here and weapons are inspectable for the first time.**

### Phase 2 — the comparisons ✅ BUILT

What makes it a bench rather than a viewer — the clip viewer's side-by-side
idiom applied to geometry. Prim against skin with the divergence measured; the
same body at several sizes (ADR 0007); joint cones drawn, so the clip viewer's
*"N past the cone"* becomes something you can see.

### Phase 3 — the weapon bench ✅ BUILT

The `WieldSpec` made visible: sockets as oriented frames, the mount's seat and
blade, the muzzle ray, the viewmodel against a camera frustum, and the
`bolt`/`knob`/`mag` bones on a scrub — so their motion has somewhere to be
judged the day it exists.

### The headless track ✅ BUILT

Independent of the page, and cheaper: the blueprint emitter for characters and
weapons, the facts JSON, and the checks from §C as they are discovered. It rides
the existing opt-in-vitest idiom, needs no browser, and is what makes the studio
useful to an agent rather than only to a person.

---

## What it is not

- **Not a modelling tool.** Nothing here authors geometry from scratch. It
  inspects, compares and hands you numbers to paste. Prims are authored in
  TypeScript and stay that way.
- **Not a second renderer.** It draws through the same `RigRenderer` and
  `PrimPools` the game uses, exactly as the other two tools do. A preview path
  that could drift from what ships is the thing the studio exists to avoid.
- **Not an animation tool.** If a question needs motion, it belongs in
  `/studio/anim/`. The model tool's subject is a thing at rest.
- **Not a place for new sim behaviour.** It reads defs; it does not change what
  the world does.

## Open questions for you

1. **Weapons first, or the body?** My recommendation is **weapons** — the
   evidence is strongest, the value highest, and `anatomy.test.ts` already
   covers a good deal of the body's geometry while nothing at all covers a
   weapon's. That means relabelling the card.

2. **Does the headless track go first?** It is cheaper than the page, it rides
   a proven idiom, and it is what an agent can use. The page is what you asked
   for, so I have listed it first — but I would happily flip them, or run the
   blueprint emitter first as a one-day spike.

3. **How far to take the checks in §C** — surface them in the tool only, or land
   them as tests in `site/test/` as they are found? I would do the former first
   and let the tests follow the findings, so we pin what turns out to matter
   rather than what sounded good.

4. **Is `AVATAR_CROWN` worth fixing on the way past?** It is a hardcoded 1.036
   with a written recipe for re-deriving it, justified by *"the VRM cannot load
   headless"* — which `clip-bake.test.ts` shows is no longer true. Small, real,
   and squarely in this tool's subject.

5. **Whose camera presets?** Is weapon-hold.md's four-angle set the canonical
   list to build in, or should each subject declare its own?
