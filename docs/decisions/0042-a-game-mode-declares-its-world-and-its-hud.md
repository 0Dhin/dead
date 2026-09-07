# 0042 — A game mode declares its world and its HUD

**Status:** accepted, 2026-08-23. Branch `dhin`. `content/modes/` (`kit.ts`,
`survival.ts`, `sandbox.ts`, `kit.view.ts`), called by
`content/world/world.ts`, chosen in `site/main.ts`, offered by
`content/ui/settings/schema.view.ts`, pinned by `site/test/modes.test.ts`.

**Supersedes** the population half of `content/world/world.ts` — the
`{ horde }` option and the unconditional Director spawn — and restores, as a
mode, the static field removed in `ffcd6ea`.

## Context

`?horde=N` was documented as the live performance sweep: *"?horde=400 → 400
zombies total, curated pack included… this changes how MANY there are without
also changing how packed they are."* It had stopped doing that.

Two commits, each reasonable alone, composed into a dead toggle. ADR 0036 made
the Director wave-driven, and `target` — the thing `?horde` sets — became a
population *ceiling* rather than a quota: `content/creatures/director/entity.ts`
says so in as many words, *"the wave's quota decides how many SPAWN, this
decides whether any more may EXIST right now."* Then `ffcd6ea` deleted the
hand-placed field, correctly, because it ran underneath the Director and
*"inflated census counts and hid wave progress."*

What was left reads as broken from outside and is worse than broken inside. The
quotas in `content/creatures/waves.ts` are pure functions of the wave number,
so wave 1 delivers twelve bodies and the all-variant maximum is sixty-one,
reached around wave 16. `?horde=300` raises a limit nothing approaches. The
reported symptom was exactly that: *"it doesn't seem to change the amount of
zombies in the game."*

**The cost is not the toggle, it is three measurements that can no longer be
taken.** `docs/horde.md` gates a phase on *"the live `?horde=N` sweep at 800
holds 60 fps standing."* `content/world/quality.view.ts` orders the entire
graphics-preset table on costs *"measured on real hardware at `?horde=200`"* —
in a file whose stated premise is that every lever in it is a GPU lever. And
the deleted block carried the sweep whose headline was that **the sim is the
wall and the GPU is not**, described there as the opposite of what this repo
had assumed.

`site/test/horde-bench.test.ts` cannot stand in. It is node, there is no GPU in
it, and its own header says the browser measures ≈ 0.6× its numbers — a rule of
thumb, not a measurement. The bench prices the sim; nothing prices the frame.

Meanwhile `game-mode.md` had been proposing a second mode (LAST LIGHT, a
generator siege) since 2026-08-18 with no seam to land in, and the settings
menu had shipped a `gameplay` category marked *"No gameplay options yet."*

## Decision

**A game mode is a content category that owns the population layer and declares
the HUD it wants. Nothing downstream learns a mode's name.**

Three parts, and the third is the one that makes it a seam rather than a flag.

### 1. The world owns the ground; a mode owns who is on it

`content/world/world.ts` keeps ground, platform, buildings, guns, loot, truck
and trailer — every mode plays the same map, and a mode that re-placed the
warehouse would be a second world wearing a setting's clothes. It ends in one
call, `seedMode(s, mode, horde)`, and that is the only line that varies.

### 2. Exactly one population authority, never two

`survival` spawns the Director and no bodies. `sandbox` places a field and no
Director. The modes are mutually exclusive by construction, which is what
`ffcd6ea` was really asking for: the fix for two authorities topping up one
population is to switch one off, not to place bodies more carefully underneath
the other. `site/test/modes.test.ts` asserts it rather than a comment claiming
it, because a comment is what it was last time.

`horde` survives and each mode reads it honestly — the Director's ceiling in
survival (unchanged, so `site/test/horde.test.ts`'s contract holds), the literal
count placed in sandbox. One number, two meanings, both documented at the point
of use. That is not a wart: a ceiling and a population genuinely are different
questions, and pretending otherwise is what produced the dead toggle.

### 3. Declared, not named — ADR 0005 one altitude up

[ADR 0005](0005-moves-are-declared-not-named.md) found the rig driver naming its
own states thirty-seven times, and a dozen of those were scattered exclusion
predicates nobody could enumerate. The cure was a module that declares what it
switches off, with the driver composing.

The same shape here. A mode declares what it seeds (`GameMode.seed`) and what
HUD it wants (`ModeUi`); `bootstrap` and the HUD compose. Adding LAST LIGHT is a
file and a registry line — never an `if` in the world, the site or
`hud.view.ts`. `site/manifest.client.ts`'s `waveReadoutEnabled` boolean became a
`HudPolicy` object for the same reason: the next readout a mode wants to drop
should be a field, not a branch naming a mode.

### Placement, and why it is a new category

`content/modes/`, beside the folders. This follows
[0036](0036-a-wave-is-a-quota-and-a-clear.md)'s argument for `waves.ts`
verbatim, one level up: a round is a fact about the match, a mode is a fact
about the **run**, and it is cross-category — it reaches creatures, ui and world
at once. P3 puts shared content machinery beside the folders; P1 makes the wrong
place fail. `kit.ts` is the sim half, `kit.view.ts` the render half and the
category door, and the ids are defined once in `kit.ts` and imported by the view
— the `content/creatures/speeds.ts` rule, because two lists agree right up until
somebody adds a mode to one of them.

A mode that later needs to *tick* becomes `content/modes/<mode>/entity.ts` and
is then a copy-portable unit nothing may import into.

### Who chooses, and when

**Once, at boot.** *(Superseded in part by
[ADR 0119](0119-the-game-opens-on-the-world-and-play-seeds-it.md): the title
screen picks the mode and seeds it into a world that has none yet, so the
first pick costs no reload and the Settings → Gameplay page it describes below
no longer exists. The reasoning is unchanged and is why the title is where the
pick moved TO — a live world's population authority still may not be swapped
under a player standing in it.)* Settings → Gameplay wrote the choice
and called `location.assign`. This is [0029](0029-a-match-is-a-durable-object.md)'s
reasoning applied unchanged: which Authority owns the world is decided before
`createApp` builds anything, and hot-swapping would be *"a second way to enter a
match — the one that runs rarely and breaks quietly. A reload takes a second and
uses the path every player already takes."* Switching a live world's population
authority mid-run is the same trap.

`?mode=` overrides and is written through to storage so a link and the menu
cannot disagree, mirroring `bootQuality()`'s handling of `?gfx=`. `MODE_PARAM`
lives in content and is imported by the site, the direction `MATCH_PARAM`
already travels (P2).

**A mode may not be a `settings` key that the sim reads.**
`content/world/quality.view.ts` states the rule this obeys: *"A preset is
RENDER-ONLY. Not one field below may reach a number the sim reads. Two clients
on different presets running different sim numbers is a desync."* A mode changes
the population, so it is a world seed, chosen before the world exists — never a
live toggle.

## Consequences

- The live sweep works again: `?mode=sandbox&horde=800` places eight hundred
  bodies, and the field's radius grows as √n so packing moves far less than the
  count does. It does not hold packing FIXED, and the restored comment said it
  did: the inner radius is pinned at 29.5 m, so the ring thins as it grows —
  measured 0.084 bodies/m² at 100 against 0.018 at 800. A sweep is "this many
  bodies in THIS arrangement", not a clean per-body cost. `docs/horde.md` and
  `quality.view.ts` name the new form; `site/test/modes.test.ts` pins the
  200-body field's outer edge absolutely, because a ratio test cannot see
  `DENSITY_REF` move (it divides both radii and cancels).
- Sandbox needs no UI code to lose the round card. With no Director in the
  world `hudExtra` already reads `wave === null` and nulls it, which also drops
  the buff line the notice strip builds from the same data. The `ModeUi`
  declaration makes that intended rather than incidental — and means the next
  mode does not have to discover it.
- Everything else degrades the way it already promised to:
  `content/world/environment.view.ts` notes that *"a world with no Director
  simply has no tension — the look degrades to its resting values rather than to
  an error"*, and `soundscape.view.ts` defaults its wave stinger.
- No tab is hidden. `docs/ui.md` says build empty tabs and mark them, never hide
  them, and the tab array is frozen at `MenuShell` construction in any case.
- The goldens do not move; nothing here touches pose.

## The debt — a match cannot choose

`?mode` is refused in a match and warns, exactly as `?horde` does, because the
hub seeds the world there and the client never runs `bootstrap` at all.
Honouring it client-side would mean one mode in the tab and another in the
world.

Plumbing a mode to the hub is real work and deliberately not smuggled in here:
the join link's parameter would have to survive `site/worker.ts` into the
Durable Object, `HubConfig.bootstrap` takes one argument today, and
`site/hub-config.ts` is single-sourced for both entry points on purpose. It is
also not obviously wanted — LAST LIGHT is a co-op mode and sandbox is an
instrument, so "every match is survival" may be the right answer for longer than
it looks. Revisit when a second *co-op* mode exists, not before.

Note also that the CONTENT stamp cannot help here: it hashes source text, not
chosen arguments, so a hub and client on different modes would stamp identically
and the door would welcome them. That is another reason the hub must remain the
only chooser in a match.

## Enforced by

`site/test/modes.test.ts` — one authority per mode, sandbox places its exact
count and no Director, every placed body carries `band` (without it a body takes
the 95 m default retirement radius and despawns itself, so a "fixed" field
silently shrinks as the player walks away), the field grows with the count, the
warehouse footprint stays clear of the generated spiral, and `horde` still
reaches the Director as its ceiling.
