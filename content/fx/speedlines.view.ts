import { AnimFlags } from '@schizo/engine'
import type { SpeedLinesSpec, StrokeInk } from '@schizo/client/def'

/**
 * SPEED LINES — the ink, and one humanoid's worth of it (ADR 0115).
 *
 * A shared content module (no `entity.ts`), the `flame.view.ts` arrangement:
 * any folder may import it, and it is `.view.ts` because a colour and a taper
 * are render domain. The MECHANISM is the framework's
 * (`packages/client/src/render/speedlines.ts`); everything that decides what
 * the marks look like is here.
 *
 * ── WHY THE INK IS ACHROMATIC, AND WHY THAT IS NOT A COMPROMISE ──
 *
 * `content/ui/tokens.view.ts` states dead's rule and the reason for it:
 * `post.view.ts` runs a `selectiveSaturation` that drains the world and
 * deliberately SPARES red, so the only saturated thing on screen is the thing
 * trying to kill you. Every UI mark is achromatic to protect that one signal.
 * A speed line is a mark laid over the same frame at the same moments a fight
 * is happening — a hued one would be competing with the single channel the
 * renderer works hardest to keep meaningful. So: bone-white ink, night rim,
 * the same two values the interface is drawn in. `speedlines.test.ts` fails if
 * that stops being true.
 *
 * ── WHY TWO VALUES ──
 *
 * A single-value line is at the mercy of what is behind it: white ink vanishes
 * against a noon sky and black ink vanishes in a night alley, and dead has a
 * day/night cycle so it will meet both inside one session. A cel inker's
 * answer — a bright core inside a darker rim — always keeps one half in
 * contrast. It costs one extra colour and it is the difference between marks
 * that read everywhere and marks that read on the backdrop they were tuned on.
 */

/**
 * THE INK. `INK`/`GROUND` from `content/ui/tokens.view.ts`, as numbers.
 *
 * Not imported from there, and the duplication is deliberate: those are CSS
 * strings for a canvas-painted interface, these are hex for a three material,
 * and a shared constant that had to be parsed at one end or stringified at the
 * other would be a conversion pretending to be a coupling. The TEST is the
 * coupling — it asserts these are the token values, so a change to the design
 * language fails here rather than drifting.
 *
 * `alpha` is low. Additive it is not, but ink still ACCUMULATES where strokes
 * overlap, and at a sprint's density four marks crossing at 0.8 would be a
 * white patch. Under 0.6 a cluster reads as a cluster.
 *
 * `steps: 3` is the cel. See {@link StrokeInk.steps} — it is the single number
 * that decides whether this reads as animation or as a shader.
 */
export const CEL_INK: StrokeInk = {
  color: 0xf2f6f8,
  rim: 0x080c11,
  core: 0.52,
  alpha: 0.55,
  steps: 3,
  erase: 0.75,
}

/**
 * The background weight — the wake's, and anything else that must sit BEHIND
 * the character rather than on it.
 *
 * Fainter and, counter-intuitively, with a WIDER core: a thin stroke has few
 * pixels to spend, and spending half of them on a rim leaves a grey line
 * rather than a white one with an edge. The rim's job at this width is to keep
 * the mark off a pale sky, not to draw a visible outline.
 */
export const CEL_INK_FAINT: StrokeInk = { ...CEL_INK, alpha: 0.34, core: 0.7 }

/**
 * A humanoid's strokes, at `scale` × the canonical 1.8 m body.
 *
 * Every length below is a proportion of that body dressed as a metre, which is
 * the render layer's standing rule (`packages/client/src/render/CLAUDE.md`):
 * a mark sized for a 1.8 m pawn is a mark that swallows a child and disappears
 * on a giant. The mechanism does not scale by morph — a spec is per DEF and a
 * morph is per ENTITY — so a def that ships a different size passes it here.
 *
 * ── THE NUMBERS, AND WHY THEY ARE WHERE THEY ARE ──
 *
 * The gates are set against the pawn's own tuning (`packages/body/src/tuning.ts`:
 * `RUN_SPEED` 7, `SPRINT_SPEED` 11), not picked by eye, so a walk draws nothing
 * and a sprint draws. That is the whole discipline of this file: a stylisation
 * that fires during ordinary movement is not a stylisation, it is a filter.
 */
export function humanoidStrokes(scale = 1): SpeedLinesSpec {
  return {
    ink: CEL_INK,
    /**
     * THE CEL STEP. 12 Hz — the rate hand-drawn action is shot on ("on twos"
     * at 24 fps), and it is not a coincidence that it lands there: it is fast
     * enough that a mark is on screen while the motion it describes is still
     * happening, and slow enough that consecutive marks read as separate
     * drawings rather than as a swept surface. Raise it to 24 and the effect
     * silently becomes a ribbon renderer.
     */
    rate: 12,

    /**
     * SILENCE DOWN THE SIGHTS. Aiming is the one thing a player does with this
     * body that is a READ rather than a move — the screen is being parsed, the
     * crosshair is being placed, and marks flying off both hands are noise on
     * exactly the frame precision is being asked for. It is also the moment
     * the body is moving slowest, so almost nothing is lost.
     */
    quiet: AnimFlags.AIM,

    limbs: {
      /**
       * TWO BONES, and the restraint is the decision.
       *
       * Hands and feet were the obvious four and they are three too many. On a
       * sprint the feet are the fastest things on the body, so they draw
       * hardest, and what that reads as is a bicycle: two wheels of ink under
       * a person. The hands are where the GESTURE is — a swing, a reach, a
       * throw, an axe — and they are at the top of the silhouette where the
       * eye already is. Four marks a step also simply doubles the ink, and the
       * effect's whole problem is knowing when to stop.
       */
      bones: ['handL', 'handR'],
      /**
       * MEASURED, not guessed, and the first guess (4 / 10) was wrong in both
       * halves — it would have drawn almost nothing during a sprint and
       * reserved the whole upper range for a swing nobody makes most of the
       * time. `speedline-gates.test.ts` runs the real scenarios through the
       * real rig and pins these; the numbers it found, in m/s at the drawn
       * hand, in the body's own frame:
       *
       * | scenario | p50 | p90 | max  |
       * |----------|-----|-----|------|
       * | walk     | 1.0 | 1.4 |  3.3 |
       * | run      | 1.7 | 2.1 |  2.1 |
       * | sprint   | 3.5 | 4.8 |  6.0 |
       * | axe swing| 0.1 | 4.6 | 10.0 |
       * | pivot    | 3.4 | 5.0 | 12.5 |
       *
       * The surprise in that table is that a RUN's hands are slower than a
       * WALK's peak — the run's arm carriage is tighter — so there is a clean
       * gap to sit in at 3.4: above every walk and run sample bar one, and
       * right at a sprint's median, which is what makes the marks PULSE with
       * the stride instead of hanging there.
       */
      gate: 3.4,
      /**
       * A sprint's peak, not a strike's.
       *
       * Full at 10 (the axe number) looked right on paper and lands a sprint
       * at a sixth of its weight — invisible. At 7 a sprint swings from
       * nothing to about four fifths across each arm cycle and a deliberate
       * strike pegs it. The strike still reads BIGGER, because at 10 m/s the
       * hand covers twice the arc in the same `span` and the mark is twice as
       * long: the difference is carried by LENGTH, which is how ink carries
       * it, rather than by weight.
       */
      full: 7,
      /**
       * A ninth of a second of the hand's past. Roughly one cel step, so
       * consecutive marks abut rather than overlap. Past about 0.18 s a swing
       * closes on itself and the mark reads as a hoop of rope; under 0.07 it
       * is a dash with no direction in it.
       */
      span: 0.11,
      /**
       * Just under half the travel kept.
       *
       * Swept at 1 and 0 on paper before picking it, and both ends are wrong
       * in ways worth recording. At 1 a sprint's marks are the hand's raw world
       * path — four near-parallel horizontal streaks a stride, identical every
       * stride, with the arm swing completely buried under the body's 11 m/s.
       * At 0 the arc is perfect and pinned to the character, and it reads as a
       * logo. 0.42 is where the mark still points where the body is going and
       * still bends the way the arm bent.
       */
      travel: 0.42,
      /** A hand's width off the hand. The air the limb displaced; without it
       *  the mark welds to the fist. */
      gap: 0.1 * scale,
      /** ~5 cm across at the fat point on a canonical body — bold enough to be
       *  a brush mark rather than a scratch, thin enough that two crossing
       *  hands do not fill the chest. */
      width: 0.025 * scale,
      /** Two cel steps. Three is a smear you can stop and read, which is one
       *  more than a smear should let you do. */
      life: 0.17,
      /** Hairline at both ends, fat in the middle: a brush laid down and
       *  lifted, which is what a limb's arc IS — it accelerates in and
       *  decelerates out. */
      taper: 'brush',
    },

    wake: {
      /** Above `RUN_SPEED` (7) so a run is clean and a sprint is not. The
       *  scenarios put a run at exactly 6.9 and a flat-out sprint at 10.9, so
       *  this has a clean metre of margin on the side that matters. */
      gate: 8,
      /**
       * Past `SPRINT_SPEED` (11) but not far past.
       *
       * 14 was the first guess and it left a flat-out sprint — the headline
       * case, the thing the player does most — at under half weight. 13 puts
       * it at about two thirds and still leaves the top of the range for what
       * is genuinely faster than running: `hard land` reaches 15.8 m/s on the
       * way down, and a jetpack goes further.
       */
      full: 13,
      /** Four. A wake of twenty lines is weather. */
      count: 4,
      /** Clear of the capsule (~0.3 m) by more than its own radius, so a mark
       *  is never drawn through the silhouette — inside the body it reads as a
       *  scar rather than as air. */
      spread: 0.8 * scale,
      length: 1.5 * scale,
      /**
       * Background weight — but a REAL line, which the first cut was not.
       *
       * 0.008 was chosen as "a sixth of a limb mark" and read on paper. The
       * live buffer at a sprint six metres from the lens then held strokes
       * 1.1–4.6 mm across, a quarter of a pixel to one pixel, because the gain
       * was multiplying the width as well as everything else. On screen that
       * is not a hairline, it is grey speckle that crawls with the camera.
       *
       * Two fixes, and this is only the smaller half: the mechanism now floors
       * a stroke's drawn width at `MIN_PX` and floors what the gain may take
       * off its weight at all. This raise is what makes the mark a deliberate
       * hairline at close range rather than something the floor is rescuing.
       * Still a third of a limb mark: the family is BACKGROUND, and the moment
       * it competes with the body's own marks the composition is noise.
       */
      width: 0.011 * scale,
      life: 0.15,
      /** Doubles the wake on a hard launch and leaves the cruise alone — the
       *  correction that keeps a sprint from becoming wallpaper. */
      surge: 1.1,
      /** Hairline tail into a blunt head: a thing that went THAT way. */
      taper: 'comet',
      ink: CEL_INK_FAINT,
    },

    /**
     * THE PUNCTUATION. Five moments, and the shape of each says what happened.
     *
     * All five are EDGES the rig already found, so none of them is a second
     * opinion about an instant the pose is also reacting to — the burst and
     * the landing absorb fire on the same frame, which is what makes them read
     * as one event rather than as two effects that happen to agree.
     */
    bursts: {
      /**
       * ── ONE RULE ACROSS ALL FIVE: `inner` CLEARS THE BODY ──
       *
       * The first cut put the landing's spray at 0.4 m from the hull centre
       * and half of it was invisible: a crouched landing is a metre tall and
       * the marks were being laid INSIDE it, where the depth test — correctly
       * — hides them. On screen ten rays read as two.
       *
       * So every `inner` here is set to clear the silhouette rather than to
       * look right as a number, which is also what the device wants: a manga
       * focus spray has a HOLE in the middle, and the character sits in it.
       *
       * The landing keeps one honest asymmetry nobody should try to fix: it
       * sprays radially in the screen plane from a centre half a metre off the
       * ground, so the floor eats the downward half. What is left fans up and
       * out from the impact, which is the read an impact should have anyway.
       */
      /** THE PUSH-OFF. Mostly along the travel: a jump has a direction and the
       *  spray should say which way the body went, not merely that it left. */
      takeoff: {
        count: 7,
        inner: 0.7 * scale,
        length: 0.7 * scale,
        width: 0.013 * scale,
        life: 0.13,
        along: 0.55,
        taper: 'wedge',
        ink: CEL_INK_FAINT,
      },
      /** THE ARRIVAL. Nearly pure radial — an impact goes outward in every
       *  direction, and a landing that sprayed forward would read as the body
       *  still travelling. Scaled by `landSev`, so stepping off a kerb is
       *  silent and a two-storey drop is not. */
      land: {
        count: 10,
        inner: 0.8 * scale,
        length: 0.85 * scale,
        width: 0.016 * scale,
        life: 0.16,
        along: 0.1,
        taper: 'wedge',
      },
      /** PULLING UP FROM A SPRINT (ADR 0108). Along the travel and long: what
       *  the eye should read is the air CARRYING ON past a body that stopped. */
      skid: {
        count: 6,
        inner: 0.7 * scale,
        length: 1.1 * scale,
        width: 0.011 * scale,
        life: 0.18,
        along: 0.85,
        taper: 'comet',
        ink: CEL_INK_FAINT,
      },
      /** CUTTING HARD AT SPEED (ADR 0108). Between the two: a cut has a
       *  direction but the whole body swings through it. */
      pivot: {
        count: 7,
        inner: 0.7 * scale,
        length: 0.8 * scale,
        width: 0.013 * scale,
        life: 0.14,
        along: 0.35,
        taper: 'brush',
        ink: CEL_INK_FAINT,
      },
      /** LEAVING A WALL (ADR 0109) — a kick off one, or peeling off the top of
       *  a climb. The heaviest of the five, because it is the rarest and the
       *  most deliberate thing the player will do all match. */
      wall: {
        count: 9,
        inner: 0.75 * scale,
        length: 0.9 * scale,
        width: 0.017 * scale,
        life: 0.15,
        along: 0.45,
        taper: 'wedge',
      },
    },

    /**
     * Past this the body's own marks are single pixels of flicker, which is
     * worse than nothing — the eye finds them and cannot resolve them. 45 m
     * is a little past where the rig's own far LOD stops posing bones well
     * enough for an arc to be worth tracing.
     */
    range: 45,
  }
}
