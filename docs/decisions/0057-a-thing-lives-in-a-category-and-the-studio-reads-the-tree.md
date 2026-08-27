# 0057 — A thing lives in a category, and the studio reads the tree

**Status:** accepted, 2026-08-26 (branch `dhin`)
**Extends** schizo ADR 0018 / RULES P1–P3 (an entity folder is a copy-portable
unit; shared code lives beside the folders).

## The problem

`content/` had two shapes for the same thing. Twelve entity folders sat inside
a category — `weapons/rifle/`, `creatures/zombie/`, `vehicles/truck/` — and
seven sat at the root. Six of those seven were the same kind of thing:
buildings.

That is not untidiness. **P3 says shared code lives in a category `kit.ts`
beside the folders, and there was no category, so there was nowhere to put
it.** The buildings could not import each other (P1), so what they shared got
re-typed:

- the fixed-prim factory, in **six** files;
- **nine** colour literals across five files — the safety yellow `0xd7b23a` in
  all five, and it is the colour that means *you can grab this*.

Two of them even carried the same name for different values (`STEEL` was
`0x64707c` in three files and `0x5c6670` in two), which is what drift looks
like before anybody notices.

Separately, the studio had grown its own copy of the same fact. The model bench
grouped its subject list with a regex over def names —
`/rifle|deagle|pistol/ ? 'Weapons' : …` — a hand-kept restatement of the
directory layout that dropped anything new into `Props` in silence. The world
tool grouped by something else again.

## The decision

**1. `content/scenery/`.** The six buildings move in and get a `kit.ts` holding
the two things they were copying: `prim()` and the tones more than one uses.
A building's own wall, cladding and roof stay in its own file — those are what
tell the warehouse from the office, and a shared "wall grey" would make them
one building in four sizes.

Pure motion, and provable: every part of all six defs was fingerprinted before
and after — name, geometry, position, rotation, colour, friction — and the two
dumps are **byte-identical**. 736 tests green with no test edited.

**2. `pawn/` stays at the root, and that is not the exception it looks like.**
It is the PLAYER, not one of a kind, and `pawn/view.ts` already makes the point
that copying that one folder brings the character with it. So the rule is: an
entity folder sits in a category, unless it is a deliberate root singular —
and there is exactly one. `site/test/registered.test.ts` pins the count at one,
so a second appearing is a prompt to give it a category rather than a thing
nobody notices.

**3. The studio reads the tree.** `site/studio/shared/catalog.ts` globs
`content/**/entity.ts` and derives the category from the path. A folder name is
not a def name (`creatures/superzombie/` registers as `zombie-super`), so the
category comes from the PATH, the name from the MANIFEST, and the two are
joined by **identity** — comparing each module's default export against the
manifest's values. No name matching, and renaming a folder keeps working.

Both tools that list defs now group them from that one source. A root-level
entity folder becomes its own group, which is how `pawn` appears without a
special case.

**4. A test on the recipe's step 2.** `docs/RECIPES.md` is four steps; three
had enforcers and registration had none. Write `content/foo/entity.ts`, forget
the manifest line, and all three gates stayed green while the def simply did
not exist — the checker walks the folder for determinism and folds it into the
CONTENT stamp, so it was scanned but never registered. Verified by planting an
unregistered folder: the test names it.

## What this deliberately does not do

**It does not collapse `steel` and `steelDark`.** They are two names for one
role and it reads as drift, but merging them changes the visible colour of
three buildings — a change that wants eyes (RULES C2/C3), not a refactor's side
effect. Both are in `TONE`, the oddity is commented where it sits, and PLAN
carries it.

**It does not touch `exitsign`'s own prim factory.** Five files make solid
fixed prims and share one; exitsign makes SENSORS, which is a different kind of
part, and keeping them apart is the distinction rather than a missed
de-duplication. (Its `friction: 0.8` is inert on a sensor and was left alone —
asserting inertness with no test covering it is not a cleanup, it is a guess.)

## Consequences

- `content/` has one shape: category → folder → `entity.ts`, plus `pawn/`,
  plus the single-file `props.ts`, plus `world/` and `modes/` and `ui/` and
  `clips/`, which are categories of a different kind and always were.
- The next shared building part has an obvious home, which is the thing that
  was actually missing.
- Adding a thing in a category the studio has never seen needs no studio edit —
  the group appears.
- `docs/architecture.md`'s five building rows became one `content/scenery/`
  row. The map stays complete; it got shorter.
