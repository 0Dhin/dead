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
  smoothstep,
  type Ctx,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'

/**
 * The weapon kit: the little that's genuinely shared across hand-held guns —
 * the gunmetal palette, the two hand-socket grip orientations, the drop
 * toss speed, the MAGAZINE (rounds, the two-length reload, and the pose
 * weight that draws it), and the shot itself: aim-true convergence, the
 * deterministic spread cone, damage falloff, and impulse-vs-sequenced-hit
 * routing. Everything else (aim geometry, recoil, cadence, the spread
 * NUMBERS, the pin poses, the prim skins) is per-weapon feel, owned by the
 * item's own folder.
 *
 * The line between the two is worth stating, because the magazine straddles
 * it: **the mechanism is shared and every number in it is not.** Both guns
 * run the same countdown; how long it takes, how many rounds it holds and
 * what the gun looks like doing it belong to the gun.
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

// ---------------------------------------------------------------------------
// The magazine
// ---------------------------------------------------------------------------

/**
 * THE MECHANISM IS SHARED; EVERY NUMBER IN IT IS NOT. A magazine that empties
 * as you fire, a countdown that refills it, and a reload that costs more when
 * the gun is dry is the same machine on both guns — down to the one-tick
 * sentinel that defers the last-round announce. What differs is the size and
 * the two durations, which are feel and stay with the weapon.
 *
 * It lives here because it was written twice first, and keeping the two copies
 * in step was already manual by the second edit.
 */
export interface MagState {
  /** Rounds left, and the countdown (0 = not reloading). Both PERSIST through
   *  stow and drop — a half-spent gun stays half-spent, and a reload in
   *  flight freezes rather than restarting. */
  mag: number
  reload: number
  /** …and the length THIS reload was started at. Held rather than inferred:
   *  there are two lengths, and the pose needs the FRACTION, which `reload`
   *  alone cannot give. */
  reloadLen: number
}

/** What a magazine costs its weapon. */
export interface MagSpec {
  size: number
  /** Topping up: a magazine swap. */
  ticks: number
  /** …and running dry, which racks the action as well. That difference is the
   *  whole decision the reload button buys — reload in a gap you chose, or
   *  fight it down to nothing and pay for the slide too. */
  emptyTicks: number
  /** The weapon's own `ACTION_RELOAD` — an action namespace is per-def, so
   *  the kit cannot know it. */
  action: number
}

/** Ticks a gun takes to swing into its reload pose and back out at the end.
 *  Short: this is a hand moving, not a blend you watch. */
export const RELOAD_EASE = 8

/**
 * Start a reload now. `defer` holds the announce back by one tick, which the
 * LAST-ROUND case needs: triggering the reload on the same tick as the shot
 * would stomp the FIRE edge on the one-shot lane, since one action value
 * rides one seq bump.
 */
export const startReload = (ctx: Ctx, st: MagState, spec: MagSpec, defer = false): void => {
  st.reloadLen = st.mag === 0 ? spec.emptyTicks : spec.ticks
  st.reload = st.reloadLen + (defer ? 1 : 0)
  if (!defer) ctx.triggerAnim(spec.action)
}

/**
 * R: the EARLY reload, which is the only thing the button adds — a dry gun
 * reloads itself on the trigger. Three silent refusals, and silence is the
 * right answer to all three: a full magazine has nothing to gain, a reload
 * already running must not restart (a mashed key would hold the gun empty
 * forever), and `busy` is the draw sweep, which owns the gun for its own
 * quarter-second.
 *
 * Refused rather than QUEUED on purpose. A queued reload fires at a moment
 * the player has stopped asking for, which in a fight is the gun going away
 * exactly when it came back.
 */
export const askReload = (ctx: Ctx, st: MagState, spec: MagSpec, asked: boolean, busy: boolean): void => {
  if (!asked || busy || st.reload > 0 || st.mag >= spec.size) return
  startReload(ctx, st, spec)
}

/** One tick of a reload in flight: the deferred announce, then the count, then
 *  the magazine — which lands whole, at the end. There is no partial credit
 *  and no cancel. */
export const tickReload = (ctx: Ctx, st: MagState, spec: MagSpec): void => {
  if (st.reload <= 0) return
  if (st.reload === st.reloadLen + 1) ctx.triggerAnim(spec.action)
  if (--st.reload === 0) st.mag = spec.size
}

/**
 * The reload's pose weight — a pure function of the countdown, so nothing has
 * to be carried between frames to draw it. Ramps in over the first
 * RELOAD_EASE ticks and out over the last, so the gun swings into the reload
 * and back rather than snapping.
 *
 * `reload` sits one tick ABOVE `len` for the deferred announce, which is why
 * the elapsed term is clamped rather than trusted.
 */
export const reloadWeight = (reload: number, len: number): number => {
  if (reload <= 0 || len <= 0) return 0
  const elapsed = Math.max(0, len - reload)
  return smoothstep(Math.min(1, elapsed / RELOAD_EASE, reload / RELOAD_EASE))
}

/** The guns' shared animFlags namespace (per-def, like VehicleFlags —
 *  a gun's bits never collide with a truck's). LIGHT is the flashlight
 *  latch: the holder's script streams it, LampSync lights the beam on
 *  every replica for free. RELOAD is the same trick for the reload pose
 *  (ADR 0031): a level flag the holder streams while the countdown runs,
 *  so a REMOTE replica's derive path can pose the reload it can hear —
 *  before this, a teammate's reload was audible (the action lane) and
 *  invisible (the pose weight needed script state, which never streams). */
export const WeaponFlags = {
  LIGHT: 1 << 0,
  RELOAD: 1 << 1,
  /** POINT-SHOOTING: the trigger is down with the aim UP, so the weapon has
   *  come off its carry to a waist-level point along the look. Streamed for the
   *  same reason RELOAD is — the BODY has a pose for it (`pointStanceOverlay`),
   *  and the renderer cannot see `hipW`, which is script state on the holder. */
  POINT: 1 << 2,
} as const

/** The gun's per-tick animFlags word — one definition so every gun streams the
 *  same facts the same way (the LIGHT latch, the RELOAD level, the POINT
 *  level). `point` is a boolean rather than read off `st` because `hipW` is
 *  each gun's own field and this kit only knows the magazine. */
export const weaponFlags = (light: boolean, st: MagState, point = false): number =>
  (light ? WeaponFlags.LIGHT : 0) |
  (st.reload > 0 ? WeaponFlags.RELOAD : 0) |
  (point ? WeaponFlags.POINT : 0)

/** How fast the REMOTE reload pose chases its replicated flag (per tick).
 *  Reaches ~90 % in RELOAD_EASE ticks — the same swing the holder's
 *  smoothstep ramp takes, just eased from a level instead of a countdown
 *  (the countdown is script state and does not ride the wire). */
const REMOTE_RELOAD_EASE = 0.25

/**
 * The reload weight a NON-holder replica can actually compute (ADR 0031):
 * ease toward the item's replicated RELOAD flag, banked in the local script
 *-state bag (`st`), which on a derive replica is exactly the scratchpad for
 * such easings (the aim ease already lives there). Never runs on the holder
 * — onDerivePlacement does not — so holder state, hashes, and the goldens
 * never see the field. The ramp-out trails the holder's anticipatory one by
 * ≤ RELOAD_EASE ticks, which on a body across the room reads as nothing.
 */
export const remoteReloadWeight = (st: Record<string, unknown>, itemFlags: number | undefined): number => {
  const on = ((itemFlags ?? 0) & WeaponFlags.RELOAD) !== 0
  const cur = typeof st.remoteReloadW === 'number' ? st.remoteReloadW : 0
  let next = cur + ((on ? 1 : 0) - cur) * REMOTE_RELOAD_EASE
  // Snap the tails (the guns' own ease convention): the ease never reaches
  // its limits, and a settled weight should be exactly 0/1, not a denormal.
  if (next < 1e-3) next = 0
  else if (next > 1 - 1e-3) next = 1
  st.remoteReloadW = next
  return next
}

/** Flashlight lens/beam tint — warm halogen white, shared so both guns
 *  read as carrying the same torch. */
export const TORCH_TINT = 0xfff3d6

// ---------------------------------------------------------------------------
// The shot record
// ---------------------------------------------------------------------------

/**
 * What a gun's state says about its last shot, plus the live spread — THE
 * read contract with the framework client (`WeaponStateView` mirrors it):
 * the local flash/tracer/impact, the kill watch, and the honest crosshair
 * all read these fields generically off whatever weapon is wielded. A new
 * gun gets all of that by spreading `shotState()` into its state factory
 * and calling `recordShot` on the fire edge.
 */
export interface ShotState {
  /** Tick of the last shot — the edge every local effect keys on. */
  shotTick: number
  shotFrom: V3
  shotTo: V3
  /** 0 miss, 1 surface, 2 flesh. */
  shotHit: number
  /** Entity struck (-1 none) — the kill-confirm watch. */
  shotRef: number
  /** Surface tag ('' none), hit normal, and whether the struck body was
   *  fixed — the impact kind and the decal gate. */
  shotSurface: string
  shotNormal: V3
  shotStill: boolean
  /** The cone the NEXT shot would wear (rad), republished every tick — the
   *  honest crosshair. Derived only; never an rng draw. */
  spread: number
}

/** Fresh shot-record fields for a state factory. A function, not a shared
 *  object — state is mutated per instance. */
export const shotState = (): ShotState => ({
  shotTick: 0,
  shotFrom: [0, 0, 0],
  shotTo: [0, 0, 0],
  shotHit: 0,
  shotRef: -1,
  shotSurface: '',
  shotNormal: [0, 0, 0],
  shotStill: false,
  spread: 0,
})

/** Bank one fired shot — the one writer, so the record and the ray cannot
 *  drift apart gun by gun. */
export const recordShot = (st: ShotState, tick: number, res: ShotResult): void => {
  st.shotTick = tick
  st.shotFrom = res.from
  st.shotTo = res.to
  st.shotHit = res.hit
  st.shotRef = res.ref
  st.shotSurface = res.surface ?? ''
  st.shotNormal = res.normal
  st.shotStill = res.still
}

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
  /** Entity the shot struck, or -1 — feeds the weapon's shotRef state, which
   *  is how the shooter's own HUD can later notice the target died (the hit
   *  op is fire-and-forget; nothing ever answers it). */
  ref: number
  /** The struck part's surface tag ('tarmac' / 'concrete' / 'metal' / 'wood',
   *  schizo ADR 0021) or undefined — keys the render impact (sparks vs chips
   *  vs dust) and the decal tint. */
  surface?: string
  /** Surface normal at the hit (unit; [0,0,0] on a miss) — a bullet hole lies
   *  on the surface it is in, not on world +Y. */
  normal: V3
  /** True when the struck body cannot move (fixed scenery/ground) — the only
   *  hits a world-space decal may mark; one laid on a crate would hang in the
   *  air the moment the crate moved. */
  still: boolean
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
  // `phantoms: true` — a far walker leaves the broadphase (ADR 0047), and a
  // shot is exactly the ray that must still connect at any range.
  // `liquids`: a shot stops at the water's surface (the splash is there, and
  // so is the crosshair), where every other sensor is passed through.
  const rayOpts = { excludeSensors: true, exclude: w.wielder, phantoms: true, liquids: true }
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
  if (!hit) return { from: muzzle, to: vAdd(muzzle, vScale(dir, spec.range)), hit: 0, ref: -1, normal: [0, 0, 0], still: false }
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
    return { from: muzzle, to: hit.point, hit: 2, ref: hit.ref.entityId, surface: hit.surface, normal: hit.normal, still: false }
  }
  const dynamic = hit.body.isDynamic()
  if (dynamic) hit.body.applyImpulseAt(vScale(dir, spec.impulse), hit.point)
  return { from: muzzle, to: hit.point, hit: 1, ref: hit.ref.entityId, surface: hit.surface, normal: hit.normal, still: !dynamic }
}
