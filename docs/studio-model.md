# The model tool — what it is for, and what to build

*A PLAN, for review. Nothing here is built. The studio's landing page has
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

`content/weapons/combat-pistol/` deserves its own line: it is the **only** GLB
`ModelSkin` in the repo — a mesh draped over prim parts — and it has zero
tooling. This repo's own history (tapestry, the two-consumer lesson) says a
path with one consumer is the one that rots.

### 2. The body — what the card promised

The pawn's prim parts, the joints between them, their cones, and the VRM welded
over the top. The body is **13 parts** — `pelvis torso head` plus left/right
`arm foreArm thigh shin foot` — small enough that every one of them can be
labelled on screen at once and still be readable.

Three things worth seeing together that currently cannot be:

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

## Making it useful to an AI agent, not only to eyes

This is the part worth designing deliberately, because it changes what gets
built. An agent cannot look — and this repo is explicit that it should not
pretend to: **headless GPU is SwiftShader and lies** (CLAUDE.md). So the answer
is not "screenshot it and squint". It is five specific affordances.

### A. A facts API — the single highest-value item in this document

```js
studio.inspect('rifle')
// → { parts, bones, bbox, sockets, mass, mismatch: {...}, symmetry: {...} }
```

One call returning the **composed** truth about a def: every part and bone with
its world transform at rest, the overall bounding box, socket positions, total
mass, and the derived comparisons below.

Why this matters more than any picture: today an agent that wants to know where
the rifle's muzzle is has to read `view.ts`, find `bore`'s pivot, walk its
`parent` chain, compose the quaternions **in its head**, and hope. That is
precisely the process that produced a wrong mount off correct-looking numbers.
A tool that composes it and hands back the answer removes a whole class of
confident-and-wrong.

### B. Computable versions of the eye-checks nobody has written

[weapon-hold.md](weapon-hold.md) argues *"correct is not the same as good, and
our tests only ever measured correct."* That is true and it is not an argument
against measuring — it is an argument for measuring **better things**. Several
of its own acceptance criteria are computable and simply have never been
computed:

| Check | What it catches | Status today |
|---|---|---|
| **Float gaps / interpenetration** between neighbouring prims at rest | the rifle's *"seated into its neighbor"* claims | nothing checks this |
| **Left/right symmetry** where symmetry is intended | a mistyped `-0.031` | nothing checks this |
| **Twinning** — matched elbow height and angle | *"the single loudest tell of procedural work"* | prose only |
| **Collider ↔ drawn divergence** — max distance from skin to its collider | shots missing what looks hittable | nothing checks this |
| **Socket reachability** — can the arm actually reach the socket | the 40° blade problem | measured per-weapon, ad hoc |

Each of these is a number the tool can surface **and** a test somebody could
then write. That is the real payoff: the tool is where you discover the
invariant, `site/test/` is where it gets pinned.

### C. Named camera presets, so "look at it" becomes reproducible

`weapon-hold.md` prescribes an acceptance test of **four angles — front,
front-3/4 on the weapon side, profile, rear-3/4**. If those are addressable
(`?def=rifle&view=profile`), then an agent driving a real Chrome can produce
exactly those four images, every time, and hand them to a human or to a
vision-capable model. That converts an unrepeatable "go and look" into an
artifact you can attach to an ADR and diff against next month.

The presets must be *named after the judgement*, not after angles — the point
is that the tool knows what the four canonical views of a held weapon are.

### D. Everything addressable by URL

The existing tools already do this and it has been the single most useful
property of the studio for an agent all session. `?def=…&view=…&show=collider,prim,skin&size=…`
means a finding can be linked, re-opened, and compared without describing how
to get there.

### E. A write-back path

The key editor's *tune live, copy TS* idiom (and `npm run check`'s CONTENT
stamp before it) is the house pattern. A model tool that lets you nudge a
pivot and copy the block back into `view.ts` closes the same loop for geometry
that the key editor closed for get-up poses.

### And the honest half

Some things stay eyes-only and the tool should make them **cheap to reach**
rather than pretend to answer them: whether a silhouette reads, whether a
proportion looks right, whether a weld looks natural in motion. The tool's job
there is to get a human to the right frame in one click — which is what the
camera presets are for.

---

## What to build, in what order

Sized so each phase is useful on its own and can be stopped after. The shared
chrome, theme, keyboard, URL layer and scene are free — `studio.md`'s
"add a third tool" recipe is three files.

### Phase 1 — the bench

One def on a turntable, and the facts about it.

- `?def=…` picks any registered def. There are **19** today — `carpark
  combat-pistol deagle director exitsign office pawn platform powerup rifle
  trailer truck warehouse wisp workshop zombie zombie-super zombie-tank
  zombie-tiny` — plus the four single-file props (`crate ball drum plank`).
  Grouped the way the other tools group their pickers.
- **Layers you can toggle**: `prim` (what draws), `collider` (`PhysDebug`,
  lifted out of the game's `?physdebug`), `bones` (rig pivots as labelled
  markers), `bbox`.
- The readout carries the numbers: part count, bounds, mass, and the biggest
  **collider ↔ drawn divergence** it can find.
- `studio.inspect(def)` on the console, returning the composed transforms.

Stop here and weapons are already inspectable for the first time.

### Phase 2 — the comparisons

The thing that makes it a *bench* rather than a viewer: two things side by
side, the clip viewer's idiom applied to geometry.

- **prim vs skin** — a VRM or GLB against the parts it rides, with the
  divergence measured rather than eyeballed.
- **size vs size** — the same body at several sizes (ADR 0007), which is the
  cheapest way to catch something scaling by the wrong factor.
- **joint cones** drawn, so *"N past the cone"* in the clip viewer becomes a
  thing you can see.

### Phase 3 — the weapon bench

Everything specific to a held thing: the `WieldSpec` sockets drawn as oriented
frames rather than points (`grip`/`gripRot`, `support`/`supportRot`), the
mount's seat and blade drawn, the muzzle ray, the viewmodel
transform previewed against a camera frustum, and the `bolt`/`knob`/`mag`
bones driven by a scrub so their motion — currently unbuilt — has somewhere to
be judged the day it exists.

### Phase 4 — the agent surface

The camera presets, the checks from §B surfaced in the readout, and the
copy-back. Deliberately last: it wants the first three phases' facts to exist
before it is worth naming them.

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

Worth settling before anyone builds:

1. **Scope of the first cut** — do we start with weapons (highest value, most
   evidence) or the body (what the card promised)? My recommendation is
   **weapons first**, and to relabel the card accordingly.
2. **Does the facts API justify existing outside the browser?** A version of
   `inspect()` that runs in node would be usable from a test and from an agent
   with no browser at all. That is a bigger, better thing — and a bigger build.
3. **How far to take the checks in §B** — surface them in the tool only, or
   land them as tests in `site/test/` as they are discovered? (I would do the
   former first and let the latter follow the findings.)
4. **Camera presets** — is `weapon-hold.md`'s four-angle set the right
   canonical list to build in, or should each subject declare its own?
