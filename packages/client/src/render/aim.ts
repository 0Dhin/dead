import * as THREE from 'three'
import {
  clamp,
  qFromYawPitch,
  qRotate,
  smoothstep,
  vAdd,
  vDot,
  vLen,
  vScale,
  vSub,
  type EntityInst,
  type ExternalBodyRef,
  type RaycastHit,
  type SimWorld,
  type V3,
  geomHalfExtents,
} from '@schizo/engine'
import type { InteractionPolicy } from '../api'
import { sampleBodyPose, type PrimPools } from './pools'

/**
 * The single source of truth for "what is the crosshair on": one camera-ray
 * probe per frame feeds (a) input aim correction, so the pawn's eye ray
 * converges on exactly the crosshair point, (b) the reactive crosshair state,
 * and (c) the target highlight (instance tint + OBB brackets). Classification
 * mirrors the pawn script's ray and rules through the InteractionPolicy the
 * pawn machinery exports (grabRange, canCarry, interactRange), so what the
 * cursor promises is what the sim does on the action tick.
 */

/**
 * What the crosshair is over, and therefore what the interact key would do.
 *
 * `equip` / `wear` / `board` split what used to be one `interact` bucket, and
 * the split is the difference between a prompt and a guess. One verb covers
 * picking up a rifle, putting on a pack and climbing into a truck — which is
 * good design and completely opaque on screen, because the HUD could only draw
 * the glyph and never the word. A player looking at a crate had no way to know
 * whether E would carry it, wear it, or open it.
 *
 * The kit names the STATES; a world names them in its own voice (ADR 0017 —
 * `packages/ui` knows rectangles, `content/ui` knows English).
 */
export type CursorState = 'none' | 'beam' | 'carry' | 'equip' | 'wear' | 'board' | 'interact' | 'holding'

/** The states that answer to the interact key — one bracket, four words. */
const INTERACT_STATES: readonly CursorState[] = ['equip', 'wear', 'board', 'interact']

const AIM_FAR = 100
/** Below this eye→point distance the correction aims backwards — skip it. */
const MIN_CORRECT_DIST = 1.2
// Fade the aim-true correction OUT as the crosshair nears a wall. Close in, the
// eye→point parallax is huge and hypersensitive to camera/position jitter, so the
// corrected yaw snaps the pawn's facing back and forth (worst with an off-center
// camera; a centered camera has no offset, hence no correction, hence no glitch).
// Below FADE_NEAR we use the raw mouse yaw; above FADE_FAR, full aim-true; smooth
// between. TO ROLL BACK without reverting: set FADE_NEAR = FADE_FAR = 0 (→ weight
// always 1 = original always-on correction).
const FADE_NEAR = 2.5 // m — crosshair distance below which correction fully fades out
const FADE_FAR = 5.0 // m — …and above which it's fully applied
const BRACKET_PAD = 0.06
/** How many of the player's OWN bodies a probe may step past before giving up.
 *  A weapon in hand plus the gear slots is three or four; the cap is a guard
 *  against a degenerate ray, not a budget anyone is meant to spend. */
const MINE_SKIPS = 6
/** …and how far past each one to resume, so the re-cast cannot re-hit the face
 *  it just left. */
const SKIP_EPS = 0.01

/** The KIT'S stock bracket hues — the same family as the DomHud fallback's
 *  crosshair, so the stock composition stays coherent. They are a default,
 *  not a rule: a world with its own ink overrides per state through
 *  `SchizoAppOptions.cursorBrackets` (ADR 0071 — dead's COLD LIGHT UI is
 *  achromatic, and hued brackets were the one state colour left on screen). */
const BRACKET_COLORS: Partial<Record<CursorState, number>> = {
  beam: 0x7dc4ff,
  carry: 0x7dff9a,
  // Every interact flavour brackets the same: the split exists so the HUD can
  // say a different WORD, not so it can draw a different colour. Four hues for
  // one key would teach a player a code they never asked to learn.
  equip: 0xffe36a,
  wear: 0xffe36a,
  board: 0xffe36a,
  interact: 0xffe36a,
  holding: 0xffffff,
}

/** The stock hues with a world's overrides on top — split out so the merge
 *  rule is testable without a scene. */
export function bracketPalette(
  overrides?: Partial<Record<CursorState, number>>,
): Partial<Record<CursorState, number>> {
  return { ...BRACKET_COLORS, ...overrides }
}

/** Hover pop: lerp each channel 45% toward white. */
const brighten = (c: number): number => {
  const up = (ch: number): number => Math.round(ch + (255 - ch) * 0.45)
  return (up((c >> 16) & 0xff) << 16) | (up((c >> 8) & 0xff) << 8) | up(c & 0xff)
}

const bodyIdFor = (world: SimWorld, ref: ExternalBodyRef): number | null =>
  world.entities.get(ref.entityId)?.partIds.get(ref.part) ?? null

export interface HeldInfo {
  mode: 'beam' | 'carry'
  ref: ExternalBodyRef
}

export class AimSystem {
  state: CursorState = 'none'
  /**
   * Is the crosshair on something the INTERACT verb would answer?
   *
   * The same four states the prompt uses, asked as one question, because a
   * touch tap has to choose between shooting and interacting and the answer is
   * already sitting here. Zombies are excluded by construction rather than by
   * a rule: `interactable` above requires the target's def to carry
   * `onInteract` or `wieldable`, and a creature has neither — so a tap with a
   * zombie under the crosshair is a shot, which is the only thing it could
   * sensibly be.
   */
  get interactable(): boolean {
    return INTERACT_STATES.includes(this.state)
  }
  /** World point under the crosshair (camera ray), for aim correction. */
  private aimPoint: V3 | null = null
  /** Is the crosshair point a DYNAMIC body (a gun/prop/crate)? Then never fade
   *  the correction — the pawn's grab/interact/fire ray must land on it. Only
   *  static walls fade (that's where the near-wall yaw oscillation lives). */
  private aimDynamic = false
  private camDir: V3 = [0, 0, -1]
  private brackets: THREE.LineSegments
  private bracketMat: THREE.LineBasicMaterial
  private tinted: number | null = null
  private tPos = new THREE.Vector3()
  private tQuat = new THREE.Quaternion()
  private tGeomQuat = new THREE.Quaternion()
  /** Reused across frames — the probe runs twice per frame and this is a hot
   *  path (docs/performance.md: no allocation in the frame loop). */
  private mine = new Set<number>()
  /** The frame's already-computed wielded weapon for a client, when a rig is
   *  around to share it (`RigRenderer.wieldedWeaponOf` — the app wires it).
   *  `wieldPairs()` walks every entity twice and allocates three containers,
   *  and at horde scale paying that twice a frame for the same answer was
   *  the whole cost. Unset (tests, rig-less apps), `own()` falls back to
   *  asking the world directly — same rule, same answer. */
  pairedWeapon: ((owner: number) => EntityInst | undefined) | null = null

  private bracketInks: Partial<Record<CursorState, number>>

  constructor(
    scene: THREE.Scene,
    private pools: PrimPools,
    private policy: InteractionPolicy,
    bracketInks?: Partial<Record<CursorState, number>>,
  ) {
    this.bracketInks = bracketPalette(bracketInks)
    this.bracketMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
    this.brackets = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      this.bracketMat,
    )
    this.brackets.visible = false
    scene.add(this.brackets)
  }

  /**
   * Look angles that aim the eye at the crosshair point (what shooters call
   * aim correction). Null when degenerate — caller keeps the raw angles.
   */
  correction(eye: V3): { yaw: number; pitch: number; weight: number } | null {
    if (!this.aimPoint) return null
    const to = vSub(this.aimPoint, eye)
    const len = vLen(to)
    if (len < MIN_CORRECT_DIST || vDot(to, this.camDir) < len * 0.3) return null
    // Fade weight: 0 near a STATIC wall (use raw mouse yaw — stable), 1 at range
    // (full aim-true). Kills the parallax oscillation exactly where it's unstable.
    // A DYNAMIC crosshair target (a gun/prop) never fades — the pawn's grab/
    // interact/fire ray must converge on it, or you can't pick it up.
    const weight = this.aimDynamic
      ? 1
      : smoothstep(clamp((len - FADE_NEAR) / (FADE_FAR - FADE_NEAR), 0, 1))
    return {
      yaw: Math.atan2(-to[0], -to[2]),
      pitch: Math.asin(clamp(to[1] / len, -1, 1)),
      weight,
    }
  }

  /**
   * The entities this player already HAS — the wielded weapon and everything
   * worn in a gear slot.
   *
   * The crosshair has to skip them, and the bug that says why was visible for
   * as long as weapons have existed: equip a pistol and it is then pinned in
   * front of your own chest, directly under the crosshair, so the probe hit it,
   * saw a `wieldable`, and offered to equip the gun you were holding — bracket,
   * tint, prompt and all. Moving the pistol to eye height for its isoceles
   * (ADR 0024) put it squarely on the camera ray and made it constant.
   *
   * Worse than the prompt: `aimPoint` is what the eye ray converges on, so a
   * gun under the crosshair meant the pawn aim-corrected onto its own weapon.
   *
   * Derived from replicated facts (`wieldPairs` — the same rule the sim's
   * derive-pin and the rig both read — and the pawn's `gear` map), never from
   * local script state, so a remote player's crosshair is not involved and
   * nothing here can disagree with what the sim will do on the action tick.
   */
  private own(world: SimWorld, playerId: number): ReadonlySet<number> {
    this.mine.clear()
    const pawn = world.entities.get(playerId)
    if (!pawn) return this.mine
    const weapon = this.pairedWeapon
      ? this.pairedWeapon(pawn.owner)
      : world.wieldPairsForTick().get(pawn.owner)?.weapon
    if (weapon) this.mine.add(weapon.id)
    for (const id of Object.values(pawn.gear)) this.mine.add(id)
    return this.mine
  }

  /**
   * Raycast, skipping anything the player already owns and continuing THROUGH
   * it — a gun in your hands must not eclipse the wall behind it. Bounded: the
   * loop exists to step past your own kit, not to tunnel through a warehouse.
   *
   * Returns the total distance from the ORIGIN, which is what the interact
   * range is measured against; `hit.distance` is relative to wherever the last
   * step resumed from.
   */
  private probe(
    world: SimWorld, origin: V3, dir: V3, maxDist: number,
    playerId: number, mine: ReadonlySet<number>,
  ): { hit: RaycastHit; distance: number } | null {
    let travelled = 0
    for (let step = 0; step < MINE_SKIPS; step++) {
      const from = travelled === 0 ? origin : vAdd(origin, vScale(dir, travelled))
      const hit = world.raycast(from, dir, maxDist - travelled, playerId, undefined, {
        excludeSensors: true,
      })
      if (!hit) return null
      if (!mine.has(hit.ref.entityId)) return { hit, distance: travelled + hit.distance }
      travelled += hit.distance + SKIP_EPS
      if (travelled >= maxDist) return null
    }
    return null
  }

  /**
   * The loose weapon the interact key would reach for, mirroring the pawn's own
   * `nearestLoosePickup`: nearest first, entity id as the tiebreak, worn gear
   * and your own kit excluded, and roughly in front of you.
   *
   * Measured from the pawn's FEET rather than the eye, because that is where
   * the pawn measures it — a pickup radius is about where you are standing.
   */
  private assist(world: SimWorld, playerId: number, mine: ReadonlySet<number>): number | null {
    const pawn = world.entities.get(playerId)
    if (!pawn) return null
    const rec = world.bodies.get(pawn.partIds.get('body') ?? -1)
    if (!rec) return null
    const pos: V3 = [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
    let best: number | null = null
    let bestD = Infinity
    let bestId = 0
    for (const near of world.nearby(pos, this.policy.assistRange, playerId)) {
      const id = near.ref.entityId
      if (mine.has(id)) continue
      const def = world.entities.get(id)?.def
      if (!def?.wieldable) continue
      const b = near.body
      if (!b.isDynamic() || b.jointed() || b.heldByOther()) continue
      const p = b.position()
      const dx = p[0] - pos[0]
      const dy = p[1] - pos[1]
      const dz = p[2] - pos[2]
      const d2 = dx * dx + dy * dy + dz * dz
      const d = Math.sqrt(d2)
      if (d > 0.35) {
        const dot = (dx * this.camDir[0] + dy * this.camDir[1] + dz * this.camDir[2]) / d
        if (dot < this.policy.assistDot) continue
      }
      if (d2 < bestD - 1e-6 || (d2 < bestD + 1e-6 && id < bestId)) {
        best = bodyIdFor(world, near.ref)
        bestD = d2
        bestId = id
      }
    }
    return best
  }

  /** Per-frame: probe, classify, drive the highlight. Call after the camera is posed. */
  frame(
    world: SimWorld,
    camera: THREE.PerspectiveCamera,
    yaw: number,
    pitch: number,
    playerId: number,
    eye: V3,
    alpha: number,
    opts: { grab: boolean; interact: boolean; held: HeldInfo | null },
  ): void {
    this.camDir = qRotate(qFromYawPitch(yaw, pitch), [0, 0, -1])
    const mine = this.own(world, playerId)
    const origin: V3 = [camera.position.x, camera.position.y, camera.position.z]
    const camHit = this.probe(world, origin, this.camDir, AIM_FAR, playerId, mine)?.hit ?? null
    this.aimPoint = camHit ? camHit.point : vAdd(origin, vScale(this.camDir, AIM_FAR))
    this.aimDynamic = camHit ? camHit.body.isDynamic() : false

    let state: CursorState = 'none'
    let targetBody: number | null = null
    let tint = false

    if (opts.held) {
      state = 'holding'
      targetBody = bodyIdFor(world, opts.held.ref)
      tint = true
    } else if (opts.grab || opts.interact) {
      // Mirror the sim: on the action tick the pawn raycasts eye→(corrected
      // yaw/pitch), so classify with that exact ray, not the camera ray.
      const to = vSub(this.aimPoint, eye)
      const len = vLen(to)
      const aimDir = len > 1e-3 ? vScale(to, 1 / len) : this.camDir
      const probed = this.probe(world, eye, aimDir, this.policy.grabRange, playerId, mine)
      const hit = probed?.hit
      if (hit && probed) {
        const grabbable = opts.grab && hit.body.isDynamic()
        const targetDef = world.entities.get(hit.ref.entityId)?.def
        /**
         * WHAT THE INTERACT KEY WOULD ACTUALLY TAKE — and this list has to be
         * `runInteract`'s, not a shorter one that looks like it.
         *
         * It read `onInteract || wieldable`, which is neither the sim's set nor
         * a subset that fails safe: `runInteract` accepts `wieldable`,
         * `attach()` and `interactable()` (= `onInteract || seats`). Two of the
         * four states below were therefore UNREACHABLE — a pure `attach` item
         * (a pack, a hat) and a pure `seats` entity (every vehicle in the game)
         * both fell through to `none`, so E worked and the crosshair said
         * nothing. ADR 0021 split `equip`/`wear`/`board` precisely so the HUD
         * could say the right word, and two of the three had never once fired.
         *
         * It went unnoticed for the same reason on both: dead shipped no
         * wearable at all until the jetpack, and the truck carries `seats`
         * without `onInteract`, so the missing prompt read as "vehicles just
         * don't prompt".
         */
        const interactable =
          opts.interact &&
          probed.distance <= this.policy.interactRange &&
          (targetDef?.onInteract != null ||
            targetDef?.wieldable != null ||
            targetDef?.attach != null ||
            targetDef?.seats != null)
        // Weapons read as EQUIP (E puts it in your hands) even though they
        // would also carry. Then the two other things one key does: a thing
        // with a body slot is WORN, and a thing with a seat is BOARDED — each
        // named so the HUD can say the word instead of showing a bare glyph
        // and hoping. Order matters: wieldable beats wearable beats seat,
        // matching `runInteract`'s own branch order, because a prompt that
        // disagrees with what the key does is worse than no prompt.
        if (interactable && targetDef?.wieldable != null) state = 'equip'
        else if (interactable && targetDef?.attach != null) state = 'wear'
        else if (interactable && targetDef?.seats != null) state = 'board'
        else if (grabbable && this.policy.canCarry(hit)) state = 'carry'
        else if (interactable) state = 'interact'
        else if (grabbable) state = 'beam'
        if (state !== 'none') {
          targetBody = bodyIdFor(world, hit.ref)
          tint = !INTERACT_STATES.includes(state)
        }
      }
      // The ray found scenery, and the pawn would reach for a loose weapon near
      // your feet anyway (`PICKUP_ASSIST_RANGE`). Say so, or the key does more
      // than the prompt admits — which is the same failure as doing less, and
      // the reason this policy exists at all.
      if (state === 'none' && opts.interact && this.policy.assistRange > 0) {
        const near = this.assist(world, playerId, mine)
        if (near !== null) {
          state = 'equip'
          targetBody = near
        }
      }
    }

    this.state = state
    this.setTint(world, tint ? targetBody : null)
    this.poseBrackets(world, targetBody, alpha, state)
  }

  private setTint(world: SimWorld, bodyId: number | null): void {
    if (this.tinted === bodyId) return
    if (this.tinted !== null) {
      const rec = world.bodies.get(this.tinted)
      if (rec) this.pools.setColor(this.tinted, rec.color)
      this.tinted = null
    }
    if (bodyId !== null) {
      const rec = world.bodies.get(bodyId)
      if (rec) {
        this.tinted = bodyId
        this.pools.setColor(bodyId, brighten(rec.color))
      }
    }
  }

  private poseBrackets(world: SimWorld, bodyId: number | null, alpha: number, state: CursorState): void {
    const rec = bodyId !== null ? world.bodies.get(bodyId) : undefined
    if (!rec) {
      this.brackets.visible = false
      return
    }
    sampleBodyPose(rec, alpha, this.tPos, this.tQuat)
    this.tQuat.multiply(
      this.tGeomQuat.set(rec.geomRot[0], rec.geomRot[1], rec.geomRot[2], rec.geomRot[3]),
    )
    const he = geomHalfExtents(rec.geom)
    this.brackets.position.copy(this.tPos)
    this.brackets.quaternion.copy(this.tQuat)
    this.brackets.scale.set(he[0] * 2 + BRACKET_PAD, he[1] * 2 + BRACKET_PAD, he[2] * 2 + BRACKET_PAD)
    this.bracketMat.color.setHex(this.bracketInks[state] ?? 0xffffff)
    this.brackets.visible = true
  }
}
