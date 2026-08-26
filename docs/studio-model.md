# Why the model bench exists

*The argument for the studio's third tool, kept because the reasoning outlives
the decision. **How to use it is [studio.md](studio.md)** — that doc owns the
API, the URL parameters, the traps and the recipes, and this one does not
repeat them.*

---

## The thesis

> `/studio/anim/` answers *what does this motion look like?*
> `/studio/clip/` answers *what did the animator make, and did the retarget keep it?*
> `/studio/model/` answers **what IS this thing, and do its representations agree?**

Every drawable thing here exists in up to four representations, and each pair
can silently disagree:

| | Declared in | What it is |
|---|---|---|
| **Collider** | `entity.ts` → `parts[].geometry` | what the sim can hit |
| **Prims** | the same parts, drawn | what you see with no skin |
| **Rig** | `view.ts` → `rig.bones` | render-only bones, procedurally posed |
| **Skin** | `view.ts` → `avatar` / `model` | a VRM or GLB over all of it |

**Bugs live in the gaps between them**, and before this nothing showed two of
them at once for a thing at rest.

## Why this was the right hole

Four things the repo already said, which is why it was not a hypothesis.

**The rifle is 19 hand-authored prims against one collider box.** Its own
comments claim *"every piece seated into its neighbor"* and *"no float gap"* —
claims nothing could check. They now verify, and so does the deagle's.

**ADR 0024's geometry was authored off headless numbers and was wrong.**
[weapon-hold.md](weapon-hold.md): *"Every invariant passed. Then the studio was
pointed at it for the first time and the pose was still wrong."* The anim tool
closed that for a gun being HELD; nobody could still orbit the gun itself.

**`PhysDebug` already existed and already stated this tool's thesis** — a
collider wireframe *"so 'is the VRM/clip mesh off the body?' is answerable by
eye instead of guessed"* — wired to the game's `?physdebug` and to nothing in
the studio, and skipping ghosted bodies — so the standing doll's 13 parts had
never been drawn anywhere in the repo. The bench turns both on.

**A `WieldSpec` is a dozen vectors and quaternions, none of them drawn.**
`muzzle`, `grip` + `gripRot`, `support` + `supportRot`, the mount, the
viewmodel. `gripRot` is the sharpest: a quaternion describing how a palm
conforms to a weapon, unreadable as four floats.

## The two ideas that shaped what got built

**An agent cannot look, and should not pretend to** — headless GPU is
SwiftShader and lies. So the answer was never "screenshot it and squint"; it was
a bench in the browser for eyes, plus headless emitters for everything else.

That second half was not invented here. `site/test/blueprint.test.ts` already
did it for the truck, and its header says why: *"a dev tool, and the one that
made the F-150 reproportioning possible when the browser was unavailable"*.
Vector, deterministic, diffable as text, no GPU — **a picture that is not
pixels**. And a house idiom rather than a one-off: `CLIP_BAKE_*`,
`HORDE_BENCH`, `NET_BENCH` are all vitests that are really CLIs.

**"Correct is not the same as good" argues for measuring BETTER things**, not
for abandoning measurement — hence `checks.ts`. The loop it serves is the point:
**the bench is where an invariant is discovered, `site/test/` is where it gets
pinned.**

## What it deliberately is not

- **Not a modelling tool.** It inspects, compares, and hands you numbers to
  paste. Prims are authored in TypeScript and stay that way.
- **Not a second renderer.** Same rig and pools the game uses — a preview path
  that could drift from what ships is what the studio exists to avoid.
- **Not an animation tool.** Motion belongs in anim; the subject here is a
  thing at rest.
- **Not a place for new sim behaviour.** It reads defs.

## What is still owed

In [studio.md](studio.md), with everything else the studio owes — one list, so
there is nothing to keep in step.
