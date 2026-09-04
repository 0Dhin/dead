// Minimal deterministic math over plain arrays. Only +,-,*,/ and sqrt are used
// in simulation paths — all IEEE 754-exact, safe for the determinism domain.

export type V3 = [number, number, number]
export type Q4 = [number, number, number, number] // x, y, z, w

export const v3 = (x = 0, y = 0, z = 0): V3 => [x, y, z]
export const qIdent = (): Q4 => [0, 0, 0, 1]

export const vAdd = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const vSub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const vScale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
export const vDot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const vCross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const vLen = (a: V3): number => Math.sqrt(vDot(a, a))
export const vNorm = (a: V3): V3 => {
  const l = vLen(a)
  return l > 1e-12 ? vScale(a, 1 / l) : [0, 0, 0]
}
export const vClampLen = (a: V3, max: number): V3 => {
  const l = vLen(a)
  return l > max ? vScale(a, max / l) : a
}
export const vLerp = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

// ---------------------------------------------------------------------------
// Deterministic trig. Math.sin/cos are implementation-defined per spec and
// may differ across JS engines by ULPs — fatal for spawn-time part placement
// (inside the determinism domain). These use only IEEE-exact ops (+,*,round)
// with fdlibm polynomial coefficients, so they are bit-identical everywhere.
// Accuracy ~1e-15 over sane angle ranges. ALWAYS use these in sim/def code.
// ---------------------------------------------------------------------------

const PIO2_HI = 1.57079632679489655800e0
const PIO2_LO = 6.12323399573676603587e-17
const INV_PIO2 = 6.36619772367581382433e-1

const S1 = -1.66666666666666324348e-1
const S2 = 8.33333333332248946124e-3
const S3 = -1.98412698298579493134e-4
const S4 = 2.75573137070700676789e-6
const S5 = -2.50507602534068634195e-8
const S6 = 1.58969099521155010221e-10

const C1 = 4.16666666666666019037e-2
const C2 = -1.38888888888741095749e-3
const C3 = 2.48015872894767294178e-5
const C4 = -2.75573143513906633035e-7
const C5 = 2.08757232129817482790e-9
const C6 = -1.13596475577881948265e-11

const sinPoly = (r: number): number => {
  const z = r * r
  return r + r * z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)))))
}
const cosPoly = (r: number): number => {
  const z = r * r
  return 1 - z * 0.5 + z * z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))))
}

/** Deterministic sine (bit-identical across engines/platforms). */
export const dSin = (x: number): number => {
  const n = Math.round(x * INV_PIO2)
  const r = x - n * PIO2_HI - n * PIO2_LO
  switch (((n % 4) + 4) % 4) {
    case 0: return sinPoly(r)
    case 1: return cosPoly(r)
    case 2: return -sinPoly(r)
    default: return -cosPoly(r)
  }
}

/** Deterministic cosine (bit-identical across engines/platforms). */
export const dCos = (x: number): number => {
  const n = Math.round(x * INV_PIO2)
  const r = x - n * PIO2_HI - n * PIO2_LO
  switch (((n % 4) + 4) % 4) {
    case 0: return cosPoly(r)
    case 1: return -sinPoly(r)
    case 2: return -cosPoly(r)
    default: return sinPoly(r)
  }
}

// ---------------------------------------------------------------------------
// Deterministic noise — the terrain's substrate (ADR 0094). Integer hashing
// (imul / xor / shift) and polynomial smoothing only, so a heightfield built
// from a seed is bit-identical on the hub and on every client without ever
// crossing the wire. No `Math.sin`, no permutation table to disagree about.
// ---------------------------------------------------------------------------

/** Lattice hash in [0, 1): (ix, iy, seed) → the same value on every engine.
 *  Three multiply-xorshift rounds (murmur3's finalizer) over three keys. */
export const dHash2 = (ix: number, iy: number, seed: number): number => {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Perlin's quintic fade — C2 at the lattice, so a slope field derived from
 *  the noise (terrain normals) has no creases along cell edges. */
const fade5 = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)

/** 1/√2, written out: the diagonal gradients are unit length so the eight
 *  directions weigh the same and the field is isotropic. */
const R2 = 0.7071067811865476
const GRAD_X = [1, -1, 0, 0, R2, -R2, R2, -R2]
const GRAD_Y = [0, 0, 1, -1, R2, R2, -R2, -R2]

const gradDot = (ix: number, iy: number, seed: number, dx: number, dy: number): number => {
  const k = (dHash2(ix, iy, seed) * 8) | 0
  return GRAD_X[k]! * dx + GRAD_Y[k]! * dy
}

/**
 * 2D gradient noise on the unit lattice, in about [−1, 1] (scaled by √2 so a
 * single octave fills the range; classic Perlin peaks at ±0.707). Zero at every
 * lattice point, which is the property that makes fbm sums well-behaved.
 */
export const dNoise2 = (x: number, y: number, seed: number): number => {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const u = fade5(fx)
  const v = fade5(fy)
  const n00 = gradDot(x0, y0, seed, fx, fy)
  const n10 = gradDot(x0 + 1, y0, seed, fx - 1, fy)
  const n01 = gradDot(x0, y0 + 1, seed, fx, fy - 1)
  const n11 = gradDot(x0 + 1, y0 + 1, seed, fx - 1, fy - 1)
  const nx0 = n00 + (n10 - n00) * u
  const nx1 = n01 + (n11 - n01) * u
  return (nx0 + (nx1 - nx0) * v) * 1.4142135623730951
}

/**
 * Fractal Brownian motion over `dNoise2`: `octaves` layers, each `lacunarity`×
 * finer and `gain`× fainter, normalised so the sum stays in about [−1, 1]
 * whatever the octave count. Each octave takes its own seed so the layers do
 * not share lattice zeros (which would print the base grid through the sum).
 */
export const dFbm2 = (
  x: number,
  y: number,
  seed: number,
  octaves: number,
  lacunarity = 2,
  gain = 0.5,
): number => {
  let sum = 0
  let amp = 1
  let freq = 1
  let norm = 0
  for (let o = 0; o < octaves; o++) {
    sum += amp * dNoise2(x * freq, y * freq, seed + o * 1013)
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

/**
 * Ridged fbm — `1 − |noise|` per octave, squared to sharpen the crests — in
 * [0, 1]. Mountains: the ridges read as ridgelines rather than as soft hills.
 */
export const dRidged2 = (
  x: number,
  y: number,
  seed: number,
  octaves: number,
  lacunarity = 2,
  gain = 0.5,
): number => {
  let sum = 0
  let amp = 1
  let freq = 1
  let norm = 0
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(dNoise2(x * freq, y * freq, seed + o * 1013))
    sum += amp * r * r
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

export const qMul = (a: Q4, b: Q4): Q4 => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]

/** Rotation of `b` in `a`'s frame: conj(a) ∘ b — the relative-orientation
 *  read every derived-pose system needs (steering yaw, wheel spin). */
export const qRel = (a: Q4, b: Q4): Q4 => [
  a[3] * b[0] - a[0] * b[3] - (a[1] * b[2] - a[2] * b[1]),
  a[3] * b[1] - a[1] * b[3] - (a[2] * b[0] - a[0] * b[2]),
  a[3] * b[2] - a[2] * b[3] - (a[0] * b[1] - a[1] * b[0]),
  a[3] * b[3] + a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
]

export const qRotate = (q: Q4, v: V3): V3 => {
  const qv: V3 = [q[0], q[1], q[2]]
  const t = vScale(vCross(qv, v), 2)
  return vAdd(vAdd(v, vScale(t, q[3])), vCross(qv, t))
}

export const qAxisAngle = (axis: V3, angle: number): Q4 => {
  const h = angle * 0.5
  const s = dSin(h)
  return [axis[0] * s, axis[1] * s, axis[2] * s, dCos(h)]
}

/** Yaw around world Y, then pitch around local X (FPS-style look). */
export const qFromYawPitch = (yaw: number, pitch: number): Q4 =>
  qMul(qAxisAngle([0, 1, 0], yaw), qAxisAngle([1, 0, 0], pitch))

export const qConj = (q: Q4): Q4 => [-q[0], -q[1], -q[2], q[3]]

/**
 * `qMul` / `qConj` into a caller-owned quaternion — the SAME expressions in
 * the same operand order, so the bits are identical; only the allocation is
 * gone. For the per-bone chains that run per body per tick (the clip retarget
 * was ~150 fresh arrays per call). Safe when `out` aliases an input: every
 * component is computed before any is written.
 */
export const qMulInto = (out: Q4, a: Readonly<Q4>, b: Readonly<Q4>): void => {
  const x = a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1]
  const y = a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0]
  const z = a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3]
  const w = a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  out[0] = x
  out[1] = y
  out[2] = z
  out[3] = w
}
export const qConjInto = (out: Q4, q: Readonly<Q4>): void => {
  out[0] = -q[0]
  out[1] = -q[1]
  out[2] = -q[2]
  out[3] = q[3]
}

/**
 * asin(x)/x as a polynomial in x², twelve terms — coefficients (2n−1)!! over
 * 2ⁿ·n!·(2n+1), written as exact integer ratios so they fold identically on
 * every engine.
 *
 * Used ONLY for x² ≤ ½, where the truncated tail costs 2.6e-6 relative at
 * worst (the value AT the crossover; it falls off fast below). The series
 * converges far too slowly near the x → 1 pole to be usable there, which is
 * exactly what `qToRotVec` splits branches to avoid — and ½ is the balanced
 * crossover, since it is the only split where BOTH branches see x² ≤ ½.
 */
const asinOverX = (x2: number): number =>
  1 + x2 * (1 / 6 + x2 * (3 / 40 + x2 * (15 / 336 + x2 * (105 / 3456
    + x2 * (945 / 42240 + x2 * (10395 / 599040 + x2 * (135135 / 9676800
    + x2 * (2027025 / 175472640 + x2 * (34459425 / 3530096640
    + x2 * (654729075 / 78033715200 + x2 * (13749310575 / 1880240947200)))))))))))

/**
 * Rotation VECTOR (axis × angle, rad) of a UNIT quaternion, deterministically:
 * direction from the vector part (exact), magnitude θ = 2·asin(|v|) built from
 * the polynomial above — no banned transcendentals (schizo ADR 0026), IEEE-exact
 * throughout, `Math.sqrt` being exact and explicitly allowed.
 *
 * Two branches, because one series cannot cover the range. Writing
 * h = |v| = sin(θ/2) and w = |q.w| = cos(θ/2):
 *
 *   h² ≤ ½ (θ ≤ 90°)   θ = 2·asin(h)          — the series in h², no divide,
 *                                               so the rest pose is exact
 *   h² > ½ (θ > 90°)   θ = π − 2·asin(w)      — the SAME series, in w², which
 *                                               is small here and converges
 *
 * The old single-branch form clamped h² at 0.94 to stay off the pole, which
 * capped |rv| at 2.5675 rad — so **no target beyond ~147° was commandable at
 * all**, and the doll's own authored 2.9 rad shoulder cone was 0.351 rad
 * (20°) out of reach. Error ran 2.05 % at 130° and 18.3 % at 180°, against a
 * docstring promising "<0.3 % out to ~130°" (the real figure was ~103°). The
 * split form is accurate to ~1e-5 across the whole range.
 *
 * sign(w) picks the short way around; w == 0 (exactly 180°) keeps the vector
 * part's own direction — either way around is correct there.
 *
 * NOTE for callers: this is the exact magnitude, but Rapier drives a spherical
 * joint through three INDEPENDENT per-axis motors, and that decomposition is
 * only faithful for modest rotations. Keep authored muscle targets inside
 * |rv| ≲ 1.5 rad; past that the axes stop composing and the settled pose
 * drifts from the commanded one regardless of how exact this function is.
 */
export const qToRotVec = (q: Q4): V3 => {
  const k = rotVecScale(q)
  return [q[0] * k, q[1] * k, q[2] * k]
}
/** The scalar `qToRotVec` multiplies the vector part by — exported so a caller
 *  that wants ONE component (a hinge's angle about its axis) can take
 *  `q[0] * rotVecScale(q)` without the array. Same floats. */
export const rotVecScale = (q: Q4): number => {
  const sgn = q[3] < 0 ? -1 : 1
  const h2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] // sin²(θ/2)
  let s: number // θ / |v| — the scale that turns the vector part into the rotvec
  if (h2 <= 0.5) {
    s = 2 * asinOverX(h2)
  } else {
    const w2 = q[3] * q[3] // cos²(θ/2) — small on this branch
    s = (Math.PI - 2 * Math.sqrt(w2) * asinOverX(w2)) / Math.sqrt(h2)
  }
  return sgn * s
}

/** Normalized quaternion lerp (shortest path) — good enough for pin/pose blends. */
export const qNlerp = (a: Q4, b: Q4, t: number): Q4 => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1
  return qNorm([
    a[0] + (b[0] * s - a[0]) * t,
    a[1] + (b[1] * s - a[1]) * t,
    a[2] + (b[2] * s - a[2]) * t,
    a[3] + (b[3] * s - a[3]) * t,
  ])
}

export const qNorm = (q: Q4): Q4 => {
  const l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
  return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1]
}

export const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x > hi ? hi : x

/** Smoothstep (Hermite): 0→1 ease with zero slope at both ends. Input is
 *  clamped to [0,1], so it is a no-op for in-range t (the raw cubic). The
 *  one home for the ease every blend/draw/anchor reaches for — don't inline
 *  `t*t*(3-2*t)` again. */
export const smoothstep = (t: number): number => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t
  return x * x * (3 - 2 * x)
}

/** Rate-limited exponential approach — THE blend-clock idiom (rig weights,
 *  camera eases): move `cur` toward `target` by the fraction `dt·rate`,
 *  clamped so a long frame lands exactly on the target instead of
 *  overshooting. Frame-rate-dependent by design (fy feel; a true
 *  `1−exp(−rate·dt)` would re-tune every constant). The one home — don't
 *  inline `b += (t − b) * Math.min(1, dt * k)` again. */
export const ease = (cur: number, target: number, dt: number, rate: number): number =>
  cur + (target - cur) * Math.min(1, dt * rate)

// ---------------------------------------------------------------------------
// Packed unit lanes — several 0..1 scalars in one integer word.
//
// The engine relays some render intent it deliberately does not interpret
// (`animFlags` is opaque bits; `animTone` is opaque lanes). When a script has
// a HANDFUL of unit scalars to replicate — a per-region muscle tone, a set of
// blend weights — sending a byte each is wasteful and adding a field per
// scalar bakes the script's vocabulary into the wire. These pack six of them
// into 24 bits, which is one `u24` on the state lane.
//
// FOUR bits per lane is deliberate. It is coarse (1/15 steps), and it is
// enough because the consumer eases toward the received value anyway: the
// snapshot lane runs at 20 Hz, so the reader is already smoothing a 3-tick
// staircase and the quantization disappears into the same ease. What matters
// far more than resolution is that the ENDPOINTS are exact — 15 decodes to
// exactly 1 and 0 to exactly 0, so "fully toned" means a blend weight of
// precisely zero and the golden digests stay byte-identical.
// ---------------------------------------------------------------------------

/** Lanes in a packed unit word (4 bits each, 24 bits total). */
export const UNIT_LANES = 6
/** A word with every lane at 1 — the neutral/rest value. */
export const UNIT_LANES_FULL = 0xffffff

/** Pack up to `UNIT_LANES` scalars (clamped to 0..1) into one 24-bit word. */
export const packUnitLanes = (v: readonly number[]): number => {
  let out = 0
  for (let i = 0; i < UNIT_LANES; i++) {
    const x = v[i] ?? 0
    const q = Math.round((x < 0 ? 0 : x > 1 ? 1 : x) * 15)
    out |= q << (i * 4)
  }
  return out >>> 0
}

/** Read one lane back as 0..1 — exact at both ends (0 → 0, 15 → 1). */
export const unitLane = (packed: number, i: number): number =>
  ((packed >>> (i * 4)) & 0xf) / 15

// ---------------------------------------------------------------------------
// Ray-vs-primitive intersection, in JS, for bodies the broadphase cannot see.
//
// A phantom body (ADR 0047) has no collider, so Rapier's `castRay` skips it by
// construction — yet a rifle shot at 40 m must still connect. These are the
// pure-math tests the phantom sweep runs per candidate. Deterministic by the
// same argument as everything above: f64 arithmetic and `Math.sqrt` only,
// both IEEE-exact (D-rules).
// ---------------------------------------------------------------------------

/**
 * First hit of ray `origin + t·dir` (dir unit) against a sphere. Returns the
 * entry distance, `0` when the origin starts inside (a solid hit, matching
 * Rapier's `solid: true` convention), or `-1` for a miss beyond `maxDist`.
 */
export const raySphereT = (origin: V3, dir: V3, maxDist: number, center: V3, r: number): number => {
  const mx = origin[0] - center[0], my = origin[1] - center[1], mz = origin[2] - center[2]
  const b = mx * dir[0] + my * dir[1] + mz * dir[2]
  const c = mx * mx + my * my + mz * mz - r * r
  if (c <= 0) return 0
  const disc = b * b - c
  if (disc < 0) return -1
  const t = -b - Math.sqrt(disc)
  return t >= 0 && t <= maxDist ? t : -1
}

/**
 * First hit against a capsule: core segment `center ± axis·hh` (axis unit),
 * radius `r`. Infinite-cylinder quadratic clamped to the core span, then the
 * two cap spheres. Same solid/miss conventions as {@link raySphereT}.
 */
export const rayCapsuleT = (
  origin: V3, dir: V3, maxDist: number,
  center: V3, axis: V3, hh: number, r: number,
): number => {
  const mx = origin[0] - center[0], my = origin[1] - center[1], mz = origin[2] - center[2]
  const md = mx * axis[0] + my * axis[1] + mz * axis[2]
  const dd = dir[0] * axis[0] + dir[1] * axis[1] + dir[2] * axis[2]
  // Components perpendicular to the axis — the infinite-cylinder problem.
  const px = mx - md * axis[0], py = my - md * axis[1], pz = mz - md * axis[2]
  const qx = dir[0] - dd * axis[0], qy = dir[1] - dd * axis[1], qz = dir[2] - dd * axis[2]
  const a = qx * qx + qy * qy + qz * qz
  const b = px * qx + py * qy + pz * qz
  const c = px * px + py * py + pz * pz - r * r
  let best = -1
  if (a > 1e-12) {
    const disc = b * b - a * c
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a
      if (t >= 0 && t <= maxDist) {
        // Inside the core span → a side hit; outside → defer to the caps.
        const s = md + t * dd
        if (s >= -hh && s <= hh) best = t
      } else if (t < 0 && c <= 0) {
        const s = md
        if (s >= -hh && s <= hh) return 0 // origin inside the cylinder core
      }
    }
  } else if (c <= 0 && md >= -hh && md <= hh) {
    return 0 // ray parallel to the axis, origin inside
  }
  for (const sign of [-1, 1]) {
    const capT = raySphereT(origin, dir, maxDist,
      [center[0] + sign * hh * axis[0], center[1] + sign * hh * axis[1], center[2] + sign * hh * axis[2]], r)
    if (capT >= 0 && (best < 0 || capT < best)) best = capT
  }
  return best
}
