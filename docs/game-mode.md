# The game mode — what a run of *dead* is

*Proposal, 2026-08-18; amended 2026-08-19 and 2026-08-23. **The wave system
described in §1 is now built** (ADR 0036); the generator and the fuel clock are
not. A starting point to argue
with, not a spec. No number below is a measurement unless it names the doc
that took it.*

**Where this lands now.** There is a seam for it:
[ADR 0042](decisions/0042-a-game-mode-declares-its-world-and-its-hud.md) made a
game mode a declared thing in `content/modes/` — a mode owns the population
layer and declares which HUD it wants, and the world, the site and the HUD never
learn its name. LAST LIGHT is the next mode to land there, alongside the two
that exist (`survival`, the shipped game; `sandbox`, a fixed crowd with no
waves). That changes none of the design below, and it removes the "where would
this even go" question from §7's table: the generator, the fuel clock and the
mode's own UI hang off `content/modes/<mode>/` and the `ModeUi` declaration.
§10's three gates still come first, and none of them is code.

**The pitch.** One to six players hold a generator through an endless,
escalating siege. The generator's fuel is the run's clock, and the only way
to add time is to leave the base and go get more — through the horde. It ends
when the fuel does: the lights go out, and the wave that is on you finishes
you. You get a wave number, and the names of the people who were there.

**How to read this.** §1–5 are the proposal — argue with those. §6–7 are what
the repo does and does not already have. §8 is constraint, not opinion. §9 is
the agenda.

---

## 1. The loop

The platform is the firing position. **The generator sits at the foot of it**,
burning fuel continuously and faster whenever zombies reach it. Fuel to zero
is the end of the run.

| Director state | The mode calls it | What you are doing |
|---|---|---|
| Build-up | The tightening | Reload, reposition, decide who goes out |
| Peak | **The wave** | Hold the deck, cover the generator |
| Peak fade | The break | Pick up downs, finish stragglers |
| Relax | **The sortie window** | One or two leave for fuel. The rest hold. |

**A wave system now EXISTS, and this paragraph used to deny it.** It said "we
are not building a wave system" and described the Director as L4D's four-state
machine maintaining pressure by arrival rate — which is what it was when this
was written. It is now discrete rounds with a quota, a clear and a breather
([ADR 0036](decisions/0036-a-wave-is-a-quota-and-a-clear.md)), and the
pacing machine survives underneath deciding how FAST a wave's quota arrives.

So the mode's remaining question is smaller than it was: the wave index, the
escalation table and the clear condition are built. What is not built is the
GENERATOR and the fuel clock — the reason to leave the deck, which is the
whole of §§1-5 below and the part still worth arguing with.

## 2. The four calls

| Call | The case | What lost |
|---|---|---|
| You defend **an objective with HP**, not yourselves | A fail state that isn't "everyone died", and a thing to physically stand in front of | Last-team-standing (cheapest — but turtling wins); a breachable door (zombies must learn to attack structures); hold-a-zone (no object, loses the composition) |
| Death is **downed + revive** | The co-op glue: six players have to need each other. Nearly free — a down is the doll's ragdoll mode with a `deadTicks` timer a teammate cancels | Inline respawn as today (death stops mattering); respawn on wave clear; permadeath (long spectates in a 30-minute run) |
| **Siege plus forced sorties** | A static holdout leaves parkour, driving and the get-up completely unused — see §6 | Pure holdout; a mobile chain of holdouts (best map use, most content, hardest to pace) |
| **Endless escalation until wipe** | With no persistence a run must be complete in one sitting, and a wave number is a clean result | A fixed winnable arc; an objective chain plus extraction |

## 3. The two ideas worth defending

**Fuel is a uniform.**
[ADR 0011](decisions/0011-a-light-is-built-once-and-dimmed.md) says a light is
built once and dimmed, never added and removed. That was a pipeline-stall
decision, and it happens to be the mechanic: the generator's health *is* the
world's light level. Draining it is the cheapest operation the renderer knows,
and the fail state becomes something you watch arrive rather than read off a
bar.

**The platform's sealed-ness is the feature, not the obstacle.**
[ADR 0020](decisions/0020-high-ground-is-content-not-a-navigation-hole.md)
built the deck so nothing can climb it, with one pawn-only stoop. Put the
generator at the *foot* of it and the composition reads: **you are safe, the
thing is not.** Standing still and staying alive stops being the same as
winning, and the stoop is a chokepoint the world already has.

## 4. What escalates

Ranked by what it costs to build against what a player feels.

| Lever | Cost | Note |
|---|---|---|
| Population + arrival rate | free | The Director's own dials |
| Fuel burn rate | one number | The clock tightens |
| **Body distribution** ⭐ | free | [ADR 0007](decisions/0007-bodies-come-in-sizes.md) sizes capsule, mass, doll, get-up and skeleton off one `morph`, and `naturalness` makes a big body genuinely faster by Froude's √height. Wave 1 is canonical bodies; wave 12 is giants who outrun you. No new enemy type, no new asset, and identity morph is byte-exact so the goldens cannot move |
| Attack budget (`claimAttack`) | one number | ⚠ **The most dangerous dial.** [ADR 0012](decisions/0012-the-horde-is-not-a-sum-of-creatures.md) caps simultaneous windups so a crush *telegraphs* instead of walling. Raising it trades legibility for pressure |
| Cache distance | content | The near fuel runs out; the run gets longer |
| Special bodies (an L4D tier) | large | Explicitly **not** v1 — prove the five above insufficient first |

**Headcount scaling is unbuilt.** `target` and `band` are fixed at bootstrap
by the mode (`content/modes/`, ADR 0042); one player and six get the same
population.

## 5. The corpse pile

*Optional for v1, and the boldest idea here.*

The glossary says the horde's defining trait is that **you cannot kill them
for good, you can take them apart**. So let the bodies you make beat you:
corpses persist, pile up in your best firing lane, become cover, then terrain,
then a ramp to the deck.

Self-balancing — kill more, breach sooner — and it resolves the mode's one
structural tension without a special case: the platform stays *genuinely*
sealed, and physics breaches it anyway. Nothing has to learn to climb.

⚠ **Unmeasured, with a known failure mode.** Thirteen parts per corpse, and
STATUS already carries *"corpse limbs still move up to ~0.9 m in a tick once
bodies pile on each other"* as ADR 0033's solver pop surviving in the
multi-corpse case. A pile is that case at scale, deliberately.
**Cheap variant:** corpses fuse into a welded static mound after N seconds —
one entity, still a ramp, no solver.

## 6. What it uses that already exists

The argument that this is the right mode for *this* engine.

| System | Role in the mode |
|---|---|
| The Director | The wave machine, unchanged — policy only |
| The platform (ADR 0020) | The base; the stoop is the chokepoint |
| Flow field (ADR 0013) | A static goal is cheaper than chasing six players |
| The active doll + `deadTicks` | The down state, already built |
| Wound clutch, leg buckle, reaction identity | Landed (combat-feel Part 2) — measured headless, **unwatched** |
| Dismemberment (ADR 0015) | Attrition; the horde's only permanent progress |
| Parkour states + the warehouse course | The on-foot sortie |
| Truck, trailer, vehicle hit reactions | The vehicle sortie |
| Morph (ADR 0007) | The escalation table |
| Attack budget (ADR 0012) | Makes a crush readable instead of a wall |
| Lamps + ADR 0011 | The fuel gauge *is* the lighting |
| Interest management (ADR 0028) | A clustered team is cheap on the wire |

## 7. What it needs that does not exist

| Gap | Where | Altitude |
|---|---|---|
| The generator: def, fuel state, `onHit`, its light | new `content/generator/` | content |
| Wave index, escalation table, headcount scaling | `content/creatures/director/` | content |
| Zombies targeting the generator | `content/creatures/zombie/` + `kit.ts` | content |
| Fuel cans | `content/` — gear slots already exist | content |
| Wave counter, fuel gauge, downed markers, end screen | `content/ui/` | content |
| Zombie vocalisations — **the horde is silent** | audio beside the zombie folder | content |
| **Down + revive** | `packages/body/{pawn,behaviors}.ts` | **unknown — below** |
| Corpse persistence, if taken | `packages/body/doll.ts` | framework |

**The one question that decides the shape of the project:** can a down state
be expressed as content — tuning plus an existing `AnimState` — or does
`packages/body` have to grow one? The pawn's script lives in `packages/body`;
`content/pawn/` only assembles the def and its tuning. If it is content, the
whole mode lands in the safe zone, which is a real proof of the kit's central
hypothesis (PLAN §2: copy-portability and the altitude rule *"are all
hypotheses until something else is built on them"*). Answer it before writing
code.

**Nothing here should need a new `Buttons` bit** — revive is **E**. If a
mechanic seems to need one, that is the A4 smell; redesign it onto interact.

⚠ **A downed body may not read.** STATUS's *Open, measured*: a settled body's
muscles are ~inert (a commanded fold moves a settled shin 9 mm), and the
settled writhe is gated on it. Expect "dead" rather than "dying" until it is
solved.

## 8. Fixed constraints — not up for debate

- **No persistence, and there cannot be.** A match is one Durable Object with
  `persist: null`; a match is one run
  ([ADR 0029](decisions/0029-a-match-is-a-durable-object.md)). Accounts and
  cloud saves are explicitly not planned. All progression is within-run.
- **A deploy ends every live match.** A three-hour run is not a feature, it is
  a run a deploy will kill. Aim the escalation table at the L4D campaign band
  (~20–40 min) — a target, not a prediction.
- **The score is social.** `site/config.ts` on why six: *"a co-op survival run
  where everybody can be named out loud."* No leaderboard without accounts.
  An end screen naming the wave and what each player did needs no storage.
- **The sim is the wall, not the GPU** (~0.02 ms per zombie —
  `site/test/horde-bench.test.ts` is where that is measured). A siege sits
  permanently in the `crush` regime.
- **The sortie window is the expensive moment on the wire.** Six players on
  one deck share almost one interest set; six on separate runs are six
  ([ADR 0028](decisions/0028-interest-is-a-filter-on-the-state-lane.md)). The
  phase structure is also the bandwidth curve, by construction.

## 9. Open — the agenda

- **Solo.** Six players make revive the glue; one player makes it nothing.
  Self-revive on a long timer? A limited number per run? Crawl to the
  generator and pay fuel for it?
- **Friendly fire.** Ballistics are aim-true and the crosshair is the truth
  ([ADR 0014](decisions/0014-the-drawn-gun-rides-the-drawn-hand.md)), so a
  bullet goes through a teammate on a small deck. On, off or reduced changes
  how six people stand.
- **One resource or two?** Fuel-as-clock is clean. Adding repair (for damage
  taken) gives the sortie two reasons and gives a wave a consequence that
  outlives it.
- **Do zombies path to the generator, or to players?** Probably both — flow
  field to the objective, existing smell-range aggro to whoever strays. If it
  works, pulling a wave off the generator by being interesting is a real
  tactic.
- **Corpse pile: physical, or welded mound?** (§5)
- **Does the base ever move?** Relocating is the L4D shape, and the biggest
  content ask in this document.
- **The name.** LAST LIGHT is a placeholder.

## 10. Before any code

Three gates, and none of them is code.

1. **Watch the Director pace.** The mode's pacing *is* the Director's, and
   nobody has ever seen it on a screen (PLAN §0, [horde.md](horde.md) part 6).
   Whether the relax valley arrives — and arrives legibly enough that a player
   *chooses* to run in it — is the assumption the whole loop rests on.
2. **Give the horde a voice.** In a siege, directional groans are the warning
   system: they are how you know which side is breaking. Content-only, and it
   gates whether the mode *reads*, not whether it runs.
3. **Price the crush at wave sizes.** `HORDE_SCENE=crush` and
   `site/test/horde-net-bench.test.ts` are the instruments. Nobody has
   measured the shape this mode makes — clustered team, static goal, corpse
   field. Read [performance.md](performance.md) first: three obvious ways to
   measure this all lie.
