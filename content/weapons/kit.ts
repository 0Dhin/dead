import {
  dCos,
  dSin,
  qAxisAngle,
  qMul,
  vAdd,
  vCross,
  vLen,
  vNorm,
  vScale,
  vSub,
  type Ctx,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'

/**
 * The weapon kit: the little that's genuinely shared across hand-held guns —
 * the gunmetal palette, the two hand-socket grip orientations, the drop
 * toss speed, and the shot itself: aim-true convergence, the
 * deterministic spread cone, damage falloff, and impulse-vs-sequenced-hit
 * routing. Everything else (aim geometry, recoil, cadence, the spread
 * NUMBERS, the pin poses, the prim skins) is per-weapon feel, owned by the
 * item's own folder.
 */

// Gunmetal palette: stainless slide over a black frame — the classic two-tone.
export const STEEL = 0x9aa1a8
export const STEEL_DARK = 0x565e66
export const BLACK = 0x22262b
export const BLACK_DEEP = 0x17191c

// Right-hand pistol socket: the cyclic axis permutation (x→y→z→x, the 120°
// turn about [1,1,1]) maps hand→gun as palm→left face, fingertips→forward,
// thumb→up — i.e. a right hand wrapped on the grip — then a small x-tilt
// follows the handle's rake. Shared by every gun's primary grip.
export const PISTOL_GRIP_ROT: Q4 = qMul(qAxisAngle([1, 0, 0], -0.2), [0.5, 0.5, 0.5, 0.5])
// Support (left) hand: the MIRROR of the primary grip across the gun's sagittal
// plane (negate y,z) — a left hand cupping the OTHER side of the grip, not the
// right-hand orientation copied onto the left (which lands palm-up).
export const PISTOL_SUPPORT_ROT: Q4 = [PISTOL_GRIP_ROT[0], -PISTOL_GRIP_ROT[1], -PISTOL_GRIP_ROT[2], PISTOL_GRIP_ROT[3]]

/** Drop/toss launch speed (G) — the rifle scales it down for its heft. */
export const TOSS_SPEED = 9

/** The guns' shared animFlags namespace (per-def, like VehicleFlags —
 *  a gun's bits never collide with a truck's). LIGHT is the flashlight
 *  latch: the holder's script streams it, LampSync lights the beam on
 *  every replica for free. */
export const WeaponFlags = {
  LIGHT: 1 << 0,
} as const

/** Flashlight lens/beam tint — warm halogen white, shared so both guns
 *  read as carrying the same torch. */
export const TORCH_TINT = 0xfff3d6

export interface FireSpec {
  range: number
  damage: number
  impulse: number
  /** Damage falloff: full inside `near`, sliding to `floor`×damage at `far`. */
  falloffNear: number
  falloffFar: number
  falloffFloor: number
  /** Spread half-angle (rad) for THIS shot — the caller mixes hip/aim/bloom
   *  (per-weapon feel). 0 = perfectly true, and draws NO rng, so an aimed
   *  deagle's rng stream — and its goldens — stay byte-identical. */
  cone: number
  kind: string
}

export interface ShotResult {
  from: V3
  to: V3
  /** 0 miss, 1 surface, 2 flesh — feeds the weapon's shotHit state. */
  hit: 0 | 1 | 2
}

/**
 * One hitscan shot from `muzzle` (world), aim-corrected against the wielder's
 * eye ray, spread-perturbed, damage-falloff'd, and routed: onHit targets get
 * the sequenced hit op (their authority reacts — schizo ADR 0014), plain dynamics
 * take the direct impulse. Deterministic throughout — ctx.rng for the cone,
 * dSin/dCos for its trig — and runs on the holder like the rest of onUse.
 */
export const fireShot = (ctx: Ctx, w: WielderCtx, muzzle: V3, spec: FireSpec): ShotResult => {
  // Aim-true ballistics (deagle lineage): the eye ray finds the point the
  // crosshair promises; the bullet leaves the MUZZLE and converges on it.
  // Both rays exclude the gun (the ctx entity, auto-excluded) AND the
  // wielder — the eye ray starts inside its capsule.
  const rayOpts = { excludeSensors: true, exclude: w.wielder }
  const aimHit = ctx.raycast(w.eye, w.fwd, spec.range, rayOpts)
  const target = aimHit ? aimHit.point : vAdd(w.eye, vScale(w.fwd, spec.range))
  const toTarget = vSub(target, muzzle)
  const span = vLen(toTarget)
  // A target closer than the muzzle would fire backwards — eye ray wins.
  let dir = span > 0.25 ? vScale(toTarget, 1 / span) : w.fwd
  if (spec.cone > 0) {
    // Uniform cone sample (small-angle: tan r ≈ r): deterministic polar
    // draw; basis off whichever world axis is least parallel to the shot.
    const theta = ctx.rng() * Math.PI * 2
    const r = spec.cone * Math.sqrt(ctx.rng())
    const ref: V3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const u = vNorm(vCross(dir, ref))
    const v = vCross(dir, u)
    dir = vNorm(vAdd(dir, vAdd(vScale(u, dCos(theta) * r), vScale(v, dSin(theta) * r))))
  }
  const hit = ctx.raycast(vAdd(muzzle, vScale(dir, 0.02)), dir, spec.range, rayOpts)
  if (!hit) return { from: muzzle, to: vAdd(muzzle, vScale(dir, spec.range)), hit: 0 }
  if (hit.body.hittable()) {
    // Falloff shaves the sequenced damage only — the physics impulse is the
    // round's momentum, which these ranges don't meaningfully spend.
    const t = Math.min(1, Math.max(0, (hit.distance - spec.falloffNear) / (spec.falloffFar - spec.falloffNear)))
    const damage = Math.round(spec.damage * (1 - (1 - spec.falloffFloor) * t))
    ctx.requestHit(hit.ref, {
      point: hit.point,
      dir,
      amount: damage,
      impulse: spec.impulse,
      kind: spec.kind,
      source: w.wielder,
    })
    return { from: muzzle, to: hit.point, hit: 2 }
  }
  if (hit.body.isDynamic()) hit.body.applyImpulseAt(vScale(dir, spec.impulse), hit.point)
  return { from: muzzle, to: hit.point, hit: 1 }
}
