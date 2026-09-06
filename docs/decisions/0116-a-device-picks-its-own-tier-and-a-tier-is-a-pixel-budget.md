# 0116 — A device picks its own tier, and a tier is a pixel budget

**Status:** accepted, 2026-09-06
**Supersedes nothing. Amends:** [0016](0016-graphics-presets-are-content.md) (the
preset ladder is content), [0043](0043-the-frame-rate-is-a-players-choice.md)
(a render-only knob that is not a rung on that ladder).

## The problem, in two halves

**The game knew nothing about the machine it was running on.** No adapter
info, no core count, no memory, no `powerPreference` — the renderer was
constructed with none of it, so on a laptop with two GPUs the browser was free
to hand us the integrated one. Every machine booted the same preset: MEDIUM,
because that is where the look was tuned. A phone got a tier written for a
desktop, and a discrete GPU got a tier deliberately holding back the two
effects that exist to be shown off.

**And a preset did not mean the same thing on two machines**, because it was
stated as a cap on the device pixel ratio. A ratio is a statement about one
CSS pixel; cost is a statement about fragments; the two come apart violently:

| tier | machine | what it drew |
|---|---|---|
| HIGH `pixelRatio: 2` | 1080p desktop, DPR 1 | 2.07 MP — the cap bought nothing at all over MEDIUM |
| HIGH `pixelRatio: 2` | 5K display at DPR 2 | 14.7 MP of depth of field, full-res GTAO and a froxel tap |
| LOW `pixelRatio: 1` | iPhone, 393×852 at DPR 3 | **0.33 MP on a 3 MP panel** |

The last row is the one that mattered. LOW is the tier a phone should boot
into, and on a phone it rendered a third of a megapixel — and, inheriting
`grass: 0` and `water: 0` from OFF, it also dropped the meadow and the water's
shading. So the tier a phone was meant to run was simultaneously blurry and
missing the two things this world's landscape *is*. It ran fast and did not
look like the game, which is the exact failure a low preset exists to avoid.

## The decision

### 1. Classify the device once, at the door

`packages/client/src/device.ts`: a **pure classifier** over a struct of
signals, plus a **browser probe** that gathers them. The split is what makes
it testable — every interesting machine (a software adapter, WebGPU
compatibility mode, a browser that strips `adapter.info`, a 4 GB laptop) is a
struct literal in `device.test.ts` rather than a device nobody owns.

The output is a `class` (phone / tablet / laptop / desktop) and a `gpu` tier
(0 software, 1 integrated and mid mobile, 2 flagship mobile and Apple silicon,
3 discrete), plus the `reasons` that produced them, in order, in words.

Three things it deliberately is:

- **A table, not a ladder of `if`s.** Real devices will report strings nobody
  guessed. A `KNOWN_GPUS` row is the unit of that learning — one row, one test
  case, one line in a commit — and every boot logs the adapter it saw, so a
  tester's console paste is the whole bug report.
- **Matched against one joined haystack** of `vendor architecture device
  description`, because which field carries the useful string differs by
  browser: Chrome on Windows puts the model in `description` and leaves
  `architecture` empty; Chrome on Android does the reverse.
- **Total, and never throwing.** The caller is a boot path over an API surface
  where every field is optional in practice.

The adapter is requested twice on purpose: three does not keep the one
`renderer.init()` used, so `adapter.info` is unreachable afterwards.
`powerPreference: 'high-performance'` goes to both — and the classifier reads
what it actually *got*, because the browser is free to ignore the request and
usually does on battery.

### 2. Detection is a FALLBACK. It never writes.

Every boot reader hands `autoDefaults(view.device)` to `readSettingIndex` as
its fallback, so the precedence falls out for free:

**URL parameter → stored pick → detected default → shipped default.**

Nothing is persisted by detection. Two consequences, and both are the point.
A player's own choice outranks any future classifier **forever** — nobody's
settings are silently rewritten by an upgrade. And a *better* classifier
reaches every machine that never chose, automatically, with no migration,
because the guess is re-made on each boot from the rules that shipped.

If detection wrote the key instead, a guess would become indistinguishable
from a decision the moment it landed, and there would be no way back.
`?gfx=auto` is that way back, and so is **Restore default settings** on the
graphics page — which changed meaning here rather than gaining a sibling row.
It used to write each spec's `initial`; it now `clearSetting`s and applies,
so it says "go back to what this machine wants" and keeps meaning it. Writing
would freeze today's guess into storage and outrank every future classifier
with a value a button put there.

The rows' `initial` had to move with it. `initial` is documented as "the index
chosen when nothing is remembered yet", and on a phone that is now LOW — a row
still reading `medium` while the game ran LOW would be showing a pick nobody
made, which is the same class of bug `readSettingIndex` already exists for.

### 3. A tier states a pixel budget as well as a ratio cap

`Quality.maxPixels` — what the tier costs, in megapixels of drawing buffer, on
every panel. `bufferScale` takes the smallest of the device ratio, the tier's
ratio cap and the budget, then applies the Resolution row and the governor.

The two fields answer different questions and both are needed. `maxPixels` is
the **cost** bound, and it is what makes a preset comparable between two
machines at all. `pixelRatio` is the **legibility** bound: the UI shares this
buffer, so a ratio below 1 is where type stops being type, and
`content/ui/layout/scale.view.ts` reads the same ceiling.

The budgets were chosen so that the cases the ratio cap already handled well
**do not move**: 1080p and 1440p at MEDIUM still render native, 4K at HIGH
still renders native. Only the cases it handled badly change.

| tier | maxPixels | why |
|---|---|---|
| off | 1.0 | the escape hatch, and now cheaper on a big desktop panel and sharper on a phone than the old flat cap |
| low | 1.7 | an iPhone gets ~1.34 MP instead of 0.33 (the RATIO binds there, not the budget), and a 1080p desktop gets *less* than before — LOW is what you reach for when you are already losing, so it must not cost a HiDPI laptop 85% more fill along with the meadow and grade it newly turns on |
| medium | 4.2 | 1080p and 1440p unchanged; a 4K panel stops drawing 8.3 MP of the full filmic stack at the DEFAULT tier |
| high | 9.0 | above 4K, so the tier this preset was written for never sees the budget bind |

Computed against every plausible display, old rule versus new (megapixels of
drawing buffer, resolution row at 100%):

| machine | LOW old→new | MEDIUM old→new | HIGH old→new |
|---|---|---|---|
| 1920×1080 @1 | 2.07 → 1.70 | 2.07 → 2.07 | 2.07 → 2.07 |
| 2560×1440 @1 | 3.69 → 1.70 | 3.69 → 3.69 | 3.69 → 3.69 |
| 3840×2160 @1 | 8.29 → 1.70 | 8.29 → **4.20** | 8.29 → 8.29 |
| MacBook Air 1440×900 @2 | 1.30 → 1.70 | 2.92 → **4.20** | 5.18 → 5.18 |
| 5K iMac 2560×1440 @2 | 3.69 → 1.70 | 8.29 → **4.20** | 14.75 → **9.00** |
| iPhone 15 393×852 @3 | **0.33 → 1.34** | 0.75 → 1.34 | 1.34 → 1.34 |
| Pixel 8 412×915 @2.6 | **0.38 → 1.51** | 0.85 → 1.51 | 1.51 → 1.51 |
| iPad Pro 834×1194 @2 | 1.00 → 1.70 | 2.24 → 3.98 | 3.98 → 3.98 |

**One case costs more and it is stated rather than hidden**: a HiDPI laptop at
MEDIUM and 100% draws 26–44% more than it did. That is not avoidable — the old
rule was a ratio cap and this one is a cost cap, so no single budget
reproduces both a 1× and a 2× panel's old behaviour, and the alternative was
softening every 1440p desktop by 21% forever. Two things cover it, and neither
existed before: `autoDefaults` boots a strong HiDPI laptop at **85%** (3.03 MP,
within 4% of what it drew), so a machine that never chose is unaffected; and
the resolution governor repairs a machine that did choose 100% and cannot hold
it — precisely the situation whose only previous answer was the menu.

Because the budget is a function of the window's shape, the buffer is
recomputed on resize, on `orientationchange`, and on `visualViewport` resize —
a phone rotating and a mobile browser's URL bar collapsing both change the
answer, and neither used to.

### 4. LOW is retuned as the tier a phone boots into

Not a fifth preset: the ladder is monotone and pinned, and a flagship phone
should still be able to pick MEDIUM. LOW keeps OFF's statement about the
expensive stack — no bloom, no ambient occlusion, no volumetrics, no depth of
field, no froxels — and adds back the whole cheap half of the look:

- **Grade, local contrast and grain.** The best bargain in the table by a wide
  margin: all three compose into the *same* full-screen node, with no
  intermediate target, that LOW was already running to draw the vignette. The
  tier gets most of dead's colour identity for close to no new fill.
- **The near meadow** (`grass: 0.35`) and **water that reads as water**
  (`water: 0.5`, the cheap material).
- **The damage fringe**, because it is feedback rather than tone.

Everything it gains, it gains at a **smaller** pixel budget than the tiers
above it, and that is deliberate rather than incidental: LOW is what somebody
reaches for when they are already losing. Its budget was argued down from 2.4
to **1.7 MP** for exactly that reason — 2.4 would have handed a HiDPI laptop
85% more fill along with the meadow, the water and the grade, which is the
wrong direction for a low preset however defensible the budget is in the
abstract. At 1.7 the phone win is untouched (a DPR-3 phone is bound by the
RATIO, not the budget), the laptop rise halves, and a 1080p desktop draws
*less* at LOW than it did. The escape hatch for a machine that still cannot
cope is OFF, which got dramatically cheaper on every desktop panel.

### 5. A device may cap a player's own pick

`capForDevice` is applied to whatever tier is in force. It exists for the case
auto defaults cannot cover: somebody on a compatibility-mode phone opens the
menu and picks HIGH. They should get HIGH's *look* — the grade, the meadow,
the water — and not a lost device.

The compatibility-mode line is the load-bearing one, and the reason it is
not a throughput cap. **Compat is not a slow mode, it is a small one**: fewer
storage textures per stage, tighter colour-attachment budgets. An MSAA-4
half-float MRT for the ambient-occlusion normals does not run slowly there, it
fails to allocate. So compat drops AO, MSAA, the froxel and depth of field,
and a phone or a 4 GB machine caps the shadow map at 2048 and the froxel at 0.
It only ever caps down, so the ladder stays monotone under it.

### 6. One sim-side number, chosen before the world exists

A handheld that has never touched the Gameplay row seeds 50 bodies rather than
100. The sim is the wall on a phone and no graphics preset can move it: Rapier
is 64–70% of a moving-horde tick, it runs on the same thread as the render,
and a phone core is roughly half a desktop one.

This is legal for exactly the reason `?mode` and `?horde` are (ADR 0042): it
is chosen in `site/main.ts` **before the world exists**, and refused outright
in a match, where the hub seeds and every client must agree. It never reaches
a `Quality` field, and `quality.test.ts`'s key-set assertion is what keeps
that true.

## What this does not do

- **It is not a runtime feedback loop, and must never become one.** What a
  machine can hold changes with heat, with what is on screen, and with what
  else the player has open. The answer to all three is the resolution governor
  ([ADR 0117](0117-resolution-is-a-governor-and-it-only-ever-repairs.md)), not
  a better guess at boot. A classifier one tier wrong is corrected from below
  within seconds; a classifier consulted every frame is a second, worse
  governor.
- **It does not read user-agent strings**, except as the last fallback for an
  iPhone, which reports no adapter info and is uniformly capable enough that
  the UA's own claim beats a shrug.
- **It has been on no phone.** Every rule here is measured against structs,
  not devices. The table rows use strings taken from what Chrome is documented
  to report; the first real handheld will correct some of them, and that
  correction is one row and one test case.

## Consequences

- `View` gains `device`, `dynamicScale` and `onResize`. The environment hook
  already receives a `View`, so content reads the profile through a seam that
  already existed.
- `SchizoAppOptions.budgets` is a function of the profile, not a pair of
  numbers: the kit must not learn what a phone is and the framework must not
  import content. The hero-avatar and crowd ceilings come through it, and the
  crowd's per-frame bone-palette upload is sized from the same number — on a
  desktop that is ~0.9 MB every frame, and a phone has neither the bus for it
  nor 256 zombies worth looking at.
- The dev panel names the device and the drawing buffer. A mis-classified
  device otherwise has no symptom but a preset somebody did not expect, and a
  bug report has to be able to contain that line.
