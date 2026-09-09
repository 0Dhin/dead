import type { Node, UniformNode } from 'three/webgpu'
import { exp, float, mix, mx_fractal_noise_float, mx_noise_float, select, smoothstep, vec3 } from 'three/tsl'
import { asFloat, asVec3 } from './tsl.view'

/**
 * THE MIST — one definition of the fog's curve and its colour, read by the
 * post chain (`post.view.ts`, every tier's `scene.fogNode`) and by the froxel
 * volume (`froxel.view.ts`, the in-range air at HIGH). ADR 0123.
 *
 * ── The curve ──
 *
 * The air is an exponential height layer: extinction per metre
 *
 *     σ(y) = ρ · H · exp(−(y − floor) / (H · MIST_SHAPE))
 *
 * thickest at the floor, thinning by e every `H · MIST_SHAPE` metres and
 * NEVER reaching zero. The
 * first curve clipped it — `max(H − y, 0)`, nothing above 3.5 m — and from
 * any raised vantage that printed the valley as a flat sheet with a razor
 * top at exactly `H` (seen live 2026-09-08 from the north rim at golden
 * hour, dusk and noon; `?gfx=low` proved it was this term and not the
 * volume). A scale height has no top to print.
 *
 * The optical depth is INTEGRATED ALONG THE RAY, camera to fragment, in
 * closed form (`mistTau`): a wall above the mist reads the low fog its
 * sight-line crosses, and the rim looking down reads fog that follows the
 * field's own relief — hollows thicker than knolls — which is what gives the
 * layer a surface instead of a lid.
 *
 * Then, deliberately unphysical: T = exp(−τ²), the optical depth SQUARED,
 * and a second squared term for the distance haze. Beer-Lambert would fog
 * the near field to hold the far one (T(40) = 0.09 needs T(10) = 0.55); the
 * square keeps the plaza clear and closes like a curtain, which is the
 * gameplay guarantee — feet gone by 40 m, the horde ring at 92 m arriving
 * out of nothing — and every mood's numbers were authored against it.
 * `post.test.ts` pins the guarantee; the shape between the pins is free.
 *
 * ── The colour ──
 *
 * Two media, two colours. The DISTANCE HAZE fades toward the sky's own
 * horizon band, exactly, so the far rim meets the sky with no seam. The
 * GROUND MIST takes the look's air colour (`fogColor`, the horizon leaned
 * toward `Look.fogTint`) and darkens toward `deepColor` in the hollows — a
 * valley's fog is lit by the dome, not by the band at its edge — and glows
 * toward the luminary with a real phase function whose width is the look's
 * own `fogAnisotropy`. A fragment's fog colour is the two mixed by their
 * shares of the optical depth: near and low it is the mist, far and high it
 * is the haze. This is what stops a bright bowl from reading as one
 * self-luminous plate.
 */

// ---------------------------------------------------------------------------
// The shipped night's air — the resting values, pinned by `post.test.ts`
// ---------------------------------------------------------------------------

/** ρ: with `MIST_HEIGHT`, the ground extinction ρ·H = 0.0385/m — the same
 *  number the clipped curve had at y = 0, so the guarantee did not move. */
export const MIST_DENSITY = 0.011
/**
 * H: the layer's height, metres — the number the moods author, and the one
 * the clipped curve used as its lid.
 */
export const MIST_HEIGHT = 3.5
/**
 * …and the fraction of it that is the SCALE height, which is what a body's
 * legibility turned out to hang on.
 *
 * The clipped curve fell LINEARLY to nothing at H: at head height (1.7 m) it
 * was 0.514 of the ground density. A plain `exp(-y/H)` is fatter through the
 * same band — 0.615 — and that difference is not academic. A zombie at 30-50 m
 * is read by its head and shoulders against the sky, and fattening the air
 * there took a tenth off every silhouette in the band the horde is spotted
 * in: reported as "we only see two zombies", and the measurement agreed (head
 * fog at 40 m: 0.51 shipped, 0.64 after the first cut).
 *
 * 0.73 is `1.7 / (H · ln(1/0.514))` — the exponential that passes through the
 * clipped curve's own value at head height. The ground density is untouched
 * (the profile is anchored at y = 0), the two pinned distances do not move,
 * and the top still has no lid: a quarter of the ground density survives at H
 * where the old curve was exactly zero.
 */
export const MIST_SHAPE = 0.73
/** The distance haze that survives above the layer. */
export const MIST_AERIAL = 0.0075
/** Where the layer is measured from — the plaza's y. A field at −3 m sits
 *  deeper in it, a rim at +26 above it. A world with a different base sets
 *  this once; the moods never touch it. */
export const MIST_FLOOR = 0

/** Banks: ~28 m features, stretched flat (fog lies in layers), slid on the
 *  accumulated wind and churned on time. */
export const MIST_BANK_SCALE = 0.035
export const MIST_BANK_Y = 0.5
export const MIST_DRIFT = 0.35
export const MIST_CHURN = 0.05
/** Erosion: a finer octave (~11 m) that EATS density where it is positive,
 *  so sheets have ragged edges instead of brightness waves. One-sided, so
 *  the mean it removes is put back (`MIST_EROSION_MEAN` ≈ E[max(n, 0)]). */
export const MIST_EROSION_SCALE = 0.09
export const MIST_EROSION = 1.2
export const MIST_EROSION_MEAN = 0.1
/** A trough may thin the air, never open a corridor to the horde. */
export const MIST_BANK_FLOOR = 0.12
/**
 * HOW MUCH THICKER THAN THE FLOOR THE LAYER MAY GET BELOW IT (ADR 0127).
 *
 * The layer thins upward for ever and used to thicken downward for ever too,
 * which is not a thing air does: `σ = ρH·e^(−(y−floor)/h)` with the floor at
 * the plaza and `h` about 1.9 m on a clear day means a hollow four metres
 * down carries NINE times the plaza's extinction, and the transmittance is
 * `e^(−τ²)`, so nine times the τ is not nine times the fog — it is all of it.
 *
 * THE POOLS ARE WHERE THIS WAS FOUND, because the pools are the lowest ground
 * in the world by construction (water collects in hollows) and they are the
 * one surface with nothing on it to hide behind. Measured at noon, a player
 * standing on the mere's own bank: 95 % fog at TWENTY METRES of water,
 * against 4 % at the same distance on the plaza. Every colour decision about
 * the water was being made about a surface the air had already erased, and
 * `poolSpill` says the pools cannot be raised — the mere has 0.8 m of bank
 * over it, the tarn and the shallows have none.
 *
 * At 2 that same twenty metres is 28 % fog, and every guarantee the mist
 * exists for survives it. They are quoted at the PLAZA (y = 0), where no cap
 * applies at all — `mistFactor` at the five pinned distances does not move by
 * a digit — and the horde's cloak out on the field is measured, not assumed:
 * a body at 92 m stays at 100 % fog at every hour, at 60 m 94–100 %, and the
 * ONE number that moves is a body's feet at 40 m at noon, 97 % → 73 %. Legs
 * you can half see at forty metres on the clearest hour of the day is a
 * better picture than a body dissolving at the ankle, and it is the whole
 * bill.
 *
 * It bites hardest where `mistHeight` is smallest, which is the clear hours:
 * the cap sits `ln(2)·MIST_SHAPE` = 0.51 of H below the floor, so 1.3 m down
 * at noon and 3.5 m down under `blackout`. That is the right way round — the
 * thick-aired moods barely reach it (`blackout` over the mere: τ 5.96 → 5.57,
 * fog 100 % either way), so a soup stays a soup.
 *
 * Implemented as the LOWER bound on the same exponent `MIST_EXP_CLAMP`
 * bounds above, which is why the closed-form integral needs no new branch:
 * `mistTau` already saturates the two HEIGHTS and takes Δ from the saturated
 * pair, so a ray with both ends below the cap falls through the level branch
 * to `ρH·d·MIST_THICKEST` — exactly the constant-σ answer.
 */
export const MIST_THICKEST = 2

/** Bank amplitude at rest — the moods' `mistBanks`: ±55 % on the density. */
export const MIST_BANKS = 0.55

/** The hollow's shading: how far the ground mist leans toward `deepColor`
 *  a scale height below the floor. */
export const MIST_DEEP = {
  /** `deepColor` = the air colour pulled this far toward the dome's shade
   *  colour (horizon a quarter to zenith)… */
  mix: 0.35,
  /** …and dimmed by this. Both derived in `environment.view.ts`. */
  dim: 0.7,
} as const

/** Henyey-Greenstein anisotropy at rest — the moods' `fogAnisotropy`. 0.45 is
 *  a clear forward lobe without the near-delta spike past ~0.8 that strobes
 *  when the camera swings across the sun. */
export const MIST_ANISOTROPY = 0.45
/** How hard the ground mist burns toward the luminary at rest. */
export const MIST_GLOW = 0.5

/**
 * WHERE THE CURVE SATURATES — the two numbers that keep it FINITE.
 *
 * `exp` of a world coordinate has no upper bound, so a fragment far enough
 * below the floor took `τ` to `+Inf` and the colour mix `τ²/(τ² + aerial²)`
 * to Inf/Inf = NaN — one pixel, which the bloom then spread over the whole
 * frame. ADR 0125 has the measurement.
 *
 * Both saturate far outside anything the picture can show, so neither is a
 * look knob and neither may be read as one:
 *
 *  · `MIST_EXP_CLAMP` is in SCALE HEIGHTS (h = H·MIST_SHAPE ≈ 2.6 m), so ±16
 *    is ±41 m of relief either side of the floor — past the deepest basin and
 *    past the rim proper (`terrain.ts` puts it at +26, +35 with its ridge);
 *    only the far land's climb goes beyond, where the layer is already 1e−7
 *    of the ground density (or 1e7 times it, below) — "none" and "all".
 *  · `MIST_TAU_MAX` is optical depth. Fog is total by τ ≈ 6; 1e4 is a
 *    transmittance of e^−1e8 and a layer share of 0.999998 even at the far
 *    plane. It is there so the SQUARE stays finite whatever a mood does to
 *    ρ and H.
 */
export const MIST_EXP_CLAMP = 16
export const MIST_TAU_MAX = 1e4
/** …and the scale height itself, floored, so `height = 0` from a mood is a
 *  clear sky rather than a division by zero. */
export const MIST_H_MIN = 1e-3
/** Below this |Δ| in scale heights the ray is LEVEL and `k` is `ec` outright:
 *  the integral's `(ec − ef)/Δ` is 0/0 there. One constant because the JS twin
 *  and the TSL twin have to change branch at the same place — they used to
 *  disagree (1e−4 against 1e−3), which was invisible while both sides of the
 *  branch agreed to O(Δ) and would not have stayed invisible. */
export const MIST_LEVEL_EPS = 1e-3

// ---------------------------------------------------------------------------
// The curve in plain JS — what the tests pin
// ---------------------------------------------------------------------------

/**
 * The height term's exponent, saturated at both ends. ABOVE the floor the
 * bound is the tripwire {@link MIST_EXP_CLAMP} — far outside the picture,
 * there to keep `exp` finite; BELOW it the bound is {@link MIST_THICKEST}, a
 * look decision, in scale heights. The TSL twin clamps in the same place, or
 * these numbers would stop describing what the GPU draws.
 */
const DEEP_LIMIT = Math.log(MIST_THICKEST)
const clampExp = (x: number): number => Math.min(MIST_EXP_CLAMP, Math.max(-DEEP_LIMIT, x))

/** The scale height, floored — {@link MIST_H_MIN}. */
const scaleHeight = (height: number): number => Math.max(height * MIST_SHAPE, MIST_H_MIN)

/** Extinction per metre at height `y`. */
export function mistSigma(y: number, density = MIST_DENSITY, height = MIST_HEIGHT, floor = MIST_FLOOR): number {
  return density * height * Math.exp(-clampExp((y - floor) / scaleHeight(height)))
}

/**
 * Optical depth along a straight ray of length `d` from a camera at `yCam`
 * to a fragment at `yFrag`: ∫σ(y(s))ds in closed form. Symmetric in its two
 * heights, and the level ray is σ(y)·d exactly.
 */
export function mistTau(
  d: number,
  yCam: number,
  yFrag: number,
  density = MIST_DENSITY,
  height = MIST_HEIGHT,
  floor = MIST_FLOOR,
): number {
  const h = scaleHeight(height)
  // The HEIGHTS saturate, not the exponentials, and `delta` is taken from the
  // saturated pair. Clamping after the difference would make `ec − ef` exactly
  // zero for two fragments that both saturate — which reads as PERFECTLY CLEAR
  // air 41 m under the world, where the honest answer is solid fog. Inside the
  // band the two are identical: `hf − hc` is `(yFrag − yCam) / h`.
  const hc = clampExp((yCam - floor) / h)
  const hf = clampExp((yFrag - floor) / h)
  const ec = Math.exp(-hc)
  const ef = Math.exp(-hf)
  const delta = hf - hc
  const k = Math.abs(delta) < MIST_LEVEL_EPS ? ec : (ec - ef) / delta
  return Math.min(MIST_TAU_MAX, density * height * d * k)
}

/**
 * The mist's factor at a distance — 0 clear, 1 the fog colour and nothing
 * else — the arithmetic `mistNode` hands the GPU. `yCam` defaults to the
 * fragment's height (a level ray), which is the case the shipped numbers
 * were quoted at. Banks omitted: this is the curve at their mean.
 */
export function mistFactor(
  distance: number,
  y: number,
  density = MIST_DENSITY,
  height = MIST_HEIGHT,
  aerialDensity = MIST_AERIAL,
  yCam = y,
  floor = MIST_FLOOR,
): number {
  const tau = mistTau(distance, yCam, y, density, height, floor)
  const ground = 1 - Math.exp(-tau * tau)
  const aerial = 1 - Math.exp(-Math.pow(aerialDensity * distance, 2))
  return 1 - (1 - ground) * (1 - aerial)
}

// ---------------------------------------------------------------------------
// The same pieces in TSL — shared so the two readers cannot disagree
// ---------------------------------------------------------------------------

type F = Node<'float'>
type FloatU = UniformNode<'float', number>

/** The TSL twins of `clampExp` / `scaleHeight`. */
const clampExpNode = (x: F): F => asFloat(asFloat(x).clamp(-DEEP_LIMIT, MIST_EXP_CLAMP))
const scaleHeightNode = (height: F): F => asFloat(asFloat(height).mul(MIST_SHAPE).max(MIST_H_MIN))

/** `mistTau` on the GPU. The level-ray branch is selected rather than
 *  divided around: the divisor is forced to 1 there, so the discarded branch
 *  never computes 0/0. */
export const mistTauNode = (d: F, yCam: F, yFrag: F, density: F, height: F, floor: F): F => {
  const h = scaleHeightNode(height)
  const hc = clampExpNode(asFloat(yCam).sub(floor).div(h))
  const hf = clampExpNode(asFloat(yFrag).sub(floor).div(h))
  const ec = asFloat(exp(hc.negate()))
  const ef = asFloat(exp(hf.negate()))
  const delta = asFloat(hf.sub(hc))
  const level = delta.abs().lessThan(MIST_LEVEL_EPS)
  const k = asFloat(select(level, ec, ec.sub(ef).div(asFloat(select(level, float(1), delta)))))
  return asFloat(asFloat(density).mul(height).mul(d).mul(k).min(MIST_TAU_MAX))
}

/** σ(y) on the GPU. */
export const mistSigmaNode = (y: F, density: F, height: F, floor: F): F =>
  asFloat(
    asFloat(density)
      .mul(height)
      .mul(exp(clampExpNode(asFloat(y).sub(floor).div(scaleHeightNode(height))).negate())),
  )

/**
 * The bank field at a world position: 1 at rest, `banks` deep either way,
 * eroded, floored. Sampled in 3D by both readers — the volume per cell, the
 * post at the fragment — so the in-range and beyond-range air are one
 * weather. `churn` is plain time: travel is the wind's doing, the shapes
 * changing is the fog's own.
 */
export const mistBankNode = (p: Node<'vec3'>, windPhase: FloatU, churn: F, banks: F): F => {
  const drift = asFloat(windPhase.mul(MIST_DRIFT * MIST_BANK_SCALE))
  const S = MIST_BANK_SCALE
  const q = vec3(
    asFloat(p.x).mul(S).add(drift).add(asFloat(churn).mul(MIST_CHURN)),
    asFloat(p.y).mul(S * MIST_BANK_Y),
    asFloat(p.z).mul(S).add(drift.mul(0.6)),
  )
  const base = asFloat(mx_fractal_noise_float(q, 2, 2, 0.5))
  const E = MIST_EROSION_SCALE
  const r = vec3(
    asFloat(p.x).mul(E).add(drift.mul(1.4)).add(asFloat(churn).mul(MIST_CHURN * 1.7)),
    asFloat(p.y).mul(E * MIST_BANK_Y),
    asFloat(p.z).mul(E).sub(drift.mul(0.8)),
  )
  const erosion = asFloat(asFloat(mx_noise_float(r)).max(0).sub(MIST_EROSION_MEAN))
  const bank = asFloat(float(1).add(asFloat(banks).mul(base)).sub(asFloat(banks).mul(MIST_EROSION).mul(erosion)))
  return asFloat(bank.max(MIST_BANK_FLOOR))
}

/** 1 a scale height below the floor, 0 a scale height above it — where the
 *  ground mist takes the hollow's colour. */
/** …and the band is floored for the same reason the scale height is: a mood
 *  that closes the layer would otherwise hand `smoothstep` a zero-width edge,
 *  which is a divide by zero at exactly `y = floor` — the plaza. */
export const mistDeepNode = (y: F, height: F, floor: F): F => {
  const band = asFloat(asFloat(height).max(MIST_H_MIN))
  return asFloat(smoothstep(asFloat(floor).sub(band), asFloat(floor).add(band), y).oneMinus())
}

/**
 * Henyey-Greenstein, normalised so it reads 0 looking away from the light
 * and 1 looking into it — a glow SHAPE the anisotropy dial widens and
 * narrows, replacing the fixed `dot⁴` the first mist used.
 */
export const mistGlowNode = (cosT: F, g: F): F => {
  const g2 = asFloat(asFloat(g).mul(g))
  const hg = (c: F): F => asFloat(float(1).sub(g2).div(g2.add(1).sub(asFloat(g).mul(2).mul(c)).max(1e-3).pow(1.5)))
  const lo = hg(float(-1))
  const hi = hg(float(1))
  return asFloat(hg(cosT).sub(lo).div(hi.sub(lo).max(1e-3)).clamp(0, 1))
}

export interface MistPalette {
  /** The ground mist's colour — the look's air. */
  fogColor: Node<'vec3'>
  /** …and its colour in a hollow (`MIST_DEEP`). */
  deepColor: Node<'vec3'>
  /** The distance haze's colour — the sky's horizon band, untinted. */
  aerialColor: Node<'vec3'>
  sunColor: Node<'vec3'>
  /** Unit, toward the luminary. */
  sunDir: Node<'vec3'>
  glow: F
  anisotropy: F
}

/**
 * The colour a fragment fogs toward: the ground mist (shaded by height, lit
 * toward the sun) and the distance haze, mixed by their shares of the
 * squared optical depth — `tauB` the banked ground depth to the fragment,
 * `aerial` the haze's. At d → 0 both shares vanish and the haze's colour
 * stands in, which no pixel can see (F → 0 there too).
 */
export const mistColorNode = (
  pal: MistPalette,
  y: F,
  height: F,
  floor: F,
  viewDir: Node<'vec3'>,
  tauB: F,
  aerial: F,
): Node<'vec3'> => {
  const deep = mistDeepNode(y, height, floor)
  let ground = asVec3(mix(pal.fogColor, pal.deepColor, deep))
  const glow = asFloat(mistGlowNode(asFloat(viewDir.dot(pal.sunDir)), pal.anisotropy).mul(pal.glow))
  ground = asVec3(mix(ground, pal.sunColor, glow))
  const wg = asFloat(asFloat(tauB).mul(tauB))
  const wa = asFloat(asFloat(aerial).mul(aerial))
  const share = asFloat(wg.div(wg.add(wa).max(1e-6)))
  return asVec3(mix(pal.aerialColor, ground, share))
}
