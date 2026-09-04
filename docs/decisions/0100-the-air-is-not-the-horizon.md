# 0100 — The air is not the horizon, and weather does not care what time it is

**Status:** accepted, 2026-09-03 (branch `dhin`). Content only:
`content/world/mood.view.ts` (two new `Look` fields, the ash variant rewritten,
the low-sun dials retuned), `sky.view.ts` (the sun recomposed from the
framework's parts), `dust.view.ts` (a fall), `environment.view.ts` (the
wiring). No framework edit — `composeSky` already builds the dome from
exported parts, and `environment.view.ts` already chose which uniform to hand
the fog. No CONTENT re-stamp: all view domain. `mood.test.ts` pins the
weather and colour contracts. Extends
[ADR 0094](0094-the-land-rises-out-of-the-mist.md).

## Context

Four complaints, and reading the table's own numbers turned each into
something more specific.

1. **Ashfall wanted more fog.** It had the least. The `ashen` variant patches
   fourteen fields and **never touched `mistDensity`**; it scaled
   `mistAerial` by 1.3 and inherited the rest from whatever hour it was. At
   noon that is the day's own 0.0055 / 0.0024, and `fogFarFor` puts the sight
   line at **361 m — against 150 m on a clear night.** The clearest weather in
   the game was the one named after falling ash.

2. **Ashfall's dome was flat.** Zenith, sky and horizon all dragged toward one
   `ASH`, measuring **0.99× from top to bottom** at midnight where a clear
   night is 3.2×. `sky.view.ts`'s own header says what that looks like — "a
   featureless gradient overhead reads as a ceiling, not a sky" — so the mood
   had rebuilt precisely the failure that file exists to fix.

3. **Nothing fell, in any mood.** Nintendo describe Breath of the Wild's air
   as three deliberate layers: far by particles, mid by fog on the Y axis,
   near by particles you can be obstructed by. This world had two — the mist
   IS their height fog, `dust.view.ts` IS their near field — and the near
   field drifts sideways at 0.1 m/s with a slight *upward* bias. `ashen`'s own
   comment said the doubled dust was "what is falling". Nothing was.

4. **The sun washed out.** `sunNode` is three additive lobes — a flat ×3 disc,
   a `cos³⁵⁰` glow, a `cos⁶` wash still half-bright 27° off — all multiplied
   by one `sunColor`, through `NeutralToneMapping`, which compresses from 0.8
   and desaturates as it goes. No structure inside the disc, no hue across the
   corona, and nothing changing with elevation.

And one thing nobody asked about: **fog colour is welded to the horizon.**
`resolveSky` sets `fogColor = horizon`, so a hot sunset over cool valleys —
the most characteristic image in landscape painting — was unauthorable.

## Decision

### Weather owns its own air

`ashen` now SETS `mistDensity`, `mistHeight` and `mistAerial` rather than
scaling the hour's. Every other field it touches stays a transform, which is
what makes a variant worth having (retune dawn and ashfall's dawn follows);
the air is the exception, because an ashstorm is as thick at noon as at
midnight and scaling meant it was not. And the dome inverts: `ASH_HIGH`
overhead, `ASH_LOW` at the deck, because an overcast is brightest where you
see the most of it.

### The air may disagree with the sky

`Look.fogTint` / `fogMix`, shaped exactly like the `fillTint` / `fillMix` pair
already in the file and for the same reason — a tint plus how far to pull
toward it, so 0 keeps the coupling exactly as it was and a look with no
opinion states nothing. `environment.view.ts` drives a content-owned uniform
and hands the mist THAT instead of `env.sky.uniforms.horizon`; the froxel
volume takes the same colour, or the two halves of the fog disagree.

**And the day finally uses the shade colour it already had.** All nine stops
carried `fillMix: 0`, so golden hour — the single most famous warm-light,
cool-shade image there is — had warm light and warm-derived shadows. Seven
looks now state one.

### Something falls

One `Look.fall`, in m/s, and one uniform in the mote field: the fold that
already wraps the drift wraps a downward one exactly as well. Flake size is
DERIVED from it rather than authored, which is a claim rather than a shortcut
— a mote you can watch fall is one you can resolve, and one you can resolve is
bigger than dust.

### A sun with a core and a corona

Recomposed in `content/world/sky.view.ts`, which already builds the dome from
`skyGradientNode` / `cloudsNode`, so this needed no framework edit. Four
changes: **limb darkening**, so the disc keeps a gradient after the tone map
takes its top off; **three colours instead of one** — the disc is `sunColor`,
the ring is half way to the HORIZON and the wash IS the horizon, which needs
no new mood field because the hue a corona should ramp toward is the one the
sky already is at the sun's altitude; a **tighter wash** (`cos¹⁸`, a ~10° half
angle); and **air mass**, so a low sun is extinguished while its scattered
halves are multiplied up — which is the real behaviour and the painterly one
at once.

## Consequences

**What the washout actually was, and it was not the sun.** With the corona
built and the frame still hot, setting `godRays` to zero produced a clean,
readable golden hour immediately. At `froxel > 0` that dial scales the
volume's KEY scattering, and `goldenhour` carried 1.75 against a shipped-night
anchor of 0.25 — so the froxel was pouring the sun into every fragment facing
it. The low-sun looks are now 0.22–0.3 with `fogAnisotropy` down from 0.62 to
0.4, and the sun's own corona does the job the shafts had been doing.

Over open ground a god-ray pass has nothing to cast shafts FROM, so all it can
add is a radial wash. The number that reads as shafts among trees is much
lower than the number that used to be needed to read as glow.

**Measured, from the table:** ashfall's sight line is now 150 m at every hour
(from 361 at noon), its dome runs about 2.1× from zenith to horizon (from
0.99), and neon — which had the thinnest air in the file at 375 m — closes to
about 210 m, because a mood whose whole idea is saturated light against
darkness needs something for that light to hang in.

### What was found by LOOKING

- **The sun was not the washout.** Three of the four sun changes are still
  right and the fourth (`DISC_PEAK`) had to go from 3.4 to 6.5 before the disc
  could be seen at all — over a hot horizon it was tone-mapping to within a
  few percent of the glow around it. The limb term is what keeps that from
  being a white blob.
- **`mistGlow` at 0.5 replaces half the fog with the key's own colour** every
  time you look toward the sun. Its own comment names this — "the one to pull
  down when a hot horizon starts eating silhouettes" — and golden hour and
  dusk were the two moods most exposed to it.

### Not done, with reasons

- **A far particle layer.** BotW's third layer is particles at distance; ours
  is `mistAerial`. The mote field's own header records that a bigger box
  bought "visible confetti drifting across the frame" rather than thicker air,
  so the near field got the fall and the far one is named rather than built.
- **`fall` is one number, not two.** Driving rain is fast AND thin, which
  needs speed and size apart. Splitting it is the moment that mood arrives.
- **The remaining warmth toward a low sun.** It reads as golden hour now
  rather than as a blowout, but where exactly it should sit is feel, and feel
  wants a hand rather than a screenshot.

**And none of it has been PLAYED.** Every judgement here is a still from
`/studio/world/`, and only `ashfall` and `goldenhour` were looked at closely.
