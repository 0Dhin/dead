import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'

/**
 * THE CLIP BAKE (docs/animation-scale.md §5 phase 2) — `animlib.glb` in, a key
 * table out.
 *
 * Not a test: a dev tool, like `blueprint.test.ts`, and OPT-IN for the same
 * reason — it writes a file, and `npm test` must not.
 *
 *   # what is in the bank, and how big each clip bakes
 *   CLIP_BAKE_LIST=1 npx vitest run site/test/clip-bake.test.ts
 *
 *   # bake the WANTED list
 *   CLIP_BAKE_OUT=content/clips/table.ts npx vitest run site/test/clip-bake.test.ts
 *
 *   # bake something else, without editing the list
 *   CLIP_BAKE_ONLY='VRM|PistolReload@40,VRM|Roll@35' CLIP_BAKE_OUT=... npx vitest ...
 *
 *   # bake ALL 116 to the gitignored survey table the studio reads
 *   CLIP_BAKE_SURVEY=1 npx vitest run site/test/clip-bake.test.ts
 *
 * **THE BANK IS A LIBRARY, NOT A LEFTOVER.** `animlib.glb` holds 116 clips and
 * `clip-table.ts` holds the ten a consumer reads; the rest are not dead, they
 * are unbaked.
 * Reaching for one later is a line in `WANTED` and a re-bake — no new tooling,
 * no new format, no decision to re-litigate. That is why the tool takes clip
 * NAMES rather than having the zombie set wired into it, and why the bank stays
 * in the repo as source art (`ASSETS.md`) even once nothing fetches it at
 * runtime. Shipping it to the browser and keeping it in the repo are different
 * questions; only the first one is a cost.
 *
 * The assertions below DO run in `npm test`, because they are about the
 * SOURCE: if somebody swaps `animlib.glb` for a file with different bones or
 * loses a clip we bake from, the checked-in table silently stops matching its
 * own provenance and this is the only place that would notice.
 *
 * WHY BAKE AT ALL, since the GLB already exists. A GLB clip can only ever feed
 * a `THREE.AnimationMixer`, which owns the drawn pose outright and cannot
 * reach the muscles — physics stops being the truth while it plays, which is
 * why that path was reverted and is now unreachable. A key table can feed all
 * three consumers: the doll's motor targets (sim, interruptible), the rig's
 * `ActionClip` blend (render, composes over locomotion), and a GPU tier.
 * ADR 0004 names this bake explicitly and calls it the only sanctioned route
 * for authored motion: "generate, bake to the key tables, ship the tables".
 *
 * WHAT IT THROWS AWAY, and why each is safe:
 *
 *  · **Every clip but the ones with a reader.** The bank ships 116 — dances,
 *    sword combos, farming, spellcasting — for a game with zombies in it. See
 *    `WANTED`.
 *  · **Fingers.** 30 of the 56 nodes are finger bones. The doll has 13 parts
 *    and the prim rig draws hands as two boxes; nothing downstream can express
 *    a knuckle, so their keys are dead weight in every consumer.
 *  · **Translation and scale tracks.** Rotation only, which is what
 *    `retargetLibClip` already strips at runtime for the reason its comment
 *    gives: "slamming them onto a differently-proportioned VRM is the crumpled-
 *    plaza pretzel". Root motion is the sim's, not a clip's. (Bind translations
 *    ARE kept — see `readRest`; a rest offset is the skeleton's shape, not
 *    animation, and composing a rest world transform needs it.)
 *
 * WHAT IT NOW KEEPS THAT IT USED TO DROP: the bind pose (`CLIP_REST`). Without
 * it a table is un-retargetable in principle — the frame each track is stated
 * in is simply unknown — which is where `docs/animation-scale.md` §5 phase 3
 * stalled. `readRest` below has the argument and the measurements.
 *
 * WHY UNIFORM SAMPLES rather than the source's key times. A uniform table is
 * sampled by `i = t * (frames - 1)` and one lerp — no search, no per-track key
 * cursor, and the same arithmetic works in a shader. It also lets the runtime
 * use NLERP: slerp needs `acos`, which is banned in the sim domain (D1), and
 * at these key densities the two are indistinguishable. The bake does the
 * expensive, correct thing offline so the runtime can do the cheap one.
 */

/**
 * The clips this game bakes TODAY — the ones a CONSUMER READS, and no more.
 *
 * That rule is the whole discipline and it is easy to drift off: this list was
 * briefly twelve, of which nine had no reader, sitting in `content/` — which is
 * sim domain, inside the CONTENT stamp, and in the shipped bundle. ~230 KB of
 * motion nothing could play, re-hashing the stamp on every re-bake.
 *
 * "But we will want them" is what the SURVEY table is for
 * (`CLIP_BAKE_SURVEY=1`): all 116 baked to a gitignored studio-only file, so a
 * clip can be watched, judged and compared without shipping it. Promotion is
 * one line here plus a re-bake and a re-stamp.
 *
 * Thirty-two of 116. The other 84 are not rejected, they are unbaked: the bank
 * carries emotes, sitting and driving loops, a farming set and a spell set, all
 * of which this game plausibly wants later. Nothing here assumes zombies.
 * (The sword set left that list on 2026-08-28 — docs/melee.md measured it and
 * the axe reads it.)
 *
 * Five of the six GUN clips are among the unbaked, and deliberately: they were
 * measured and their NUMBERS were kept where their tables could not be. A
 * full-auto rifle re-triggers a recoil every six ticks and a clip restarted
 * every 0.1 s never leaves its first frames, so `PistolShoot`'s envelope lives
 * in `rig/tuning.ts` as a curve instead ([ADR 0058](../../docs/decisions/0058-a-reload-is-the-window-a-clip-fits-through.md)).
 * Measuring a clip you will not ship is not waste — it is the cheapest way to
 * find out what an animator knew.
 */
const WANTED = [
  // The swipe, acted out through the muscles (`zombie-brain.ts`).
  'VRM|ZombieScratch@43',
  // Locomotion, all read by `clip-gait.view.ts`, all picked per zombie by
  // entity id — two walks and two runs, so a crowd has four gaits rather than
  // one and neither of any pair is dead weight.
  'ZombieWalk@32',
  'ZombieWalk2@70',
  'VRM|JogFwdLoop@22',
  'VRM|SprintLoop@16',
  // …and the idle the same body stands in when it has nothing to chase.
  'VRM|ZombieIdleLoop@32',
  // The yell: the pose for first sight (`kit.view.ts`, the action lane).
  'ZombieYell@89',
  // The pawn's landing absorb (`pawn/pose-clips.view.ts`) — the recovery is
  // the expressive part; the airborne phase stays procedural (measured,
  // `jumpLoop` is a flat spine and a ±7° knee, strictly worse than airTargets).
  'VRM|JumpLand@30',
  // …the ascent (extension→tuck arc of its first third; the tail is a hold)
  // and the early-fall tuck. Rejected once for REPLACING airTargets wholesale;
  // used surgically they finally have readers (`pawn/pose-clips.view.ts`).
  'VRM|JumpStart@32',
  'VRM|JumpLoop@60',
  // THE HURT POSTURE (`pawn/pose-clips.view.ts`) — the stagger window's own
  // pose. An idle stance, and it is the HUNCH in it that earns the bake: the
  // snare after a zombie hit runs 1.48 s and had no signal at all past its
  // first third (ADR 0062), and a folded torso is what a body that has just
  // been hit does for the rest of it.
  'VRM|Tired@32',
  // THE SWIM (`pawn/swim-clips.view.ts`, ADR 0105): a tread and a crawl, both
  // loops, crossfaded on speed over the sim's surface spring. The whole-body
  // pitch stays the rig's (the sim owns the lean), so these carry the limbs
  // and the spine's curl.
  'VRM|SwimIdleLoop@80',
  'VRM|SwimFwdLoop@80',
  // The pawn's WALK, over its procedural gait (`pawn/gait-clips.view.ts`).
  // Measured: strides 1.31 m per cycle, feet exactly half a cycle apart, and a
  // left strike at p=0.25 — which is the rig's own `RIG_STRIKE_P`, so it needs
  // no phase shift at all. Its RUN half is `SprintLoop`, already baked above
  // for the zombies. `RunAnime` is rejected for the reason the zombie file
  // already records: 0.33 of a cycle between footfalls, not half.
  'VRM|WalkLoop@32',
  // THE RELOAD, and it is the off HAND that earns it (`pawn/gun-clips.view.ts`).
  // Measured in rig space: the support arm dives from its grip to the belt
  // (`armL` 22.9,-47.7,-77.8 → -13.4,57.9,-35.7 across p 0.10→0.25, elbow
  // folding 56°→99°), works the magwell through p 0.40–0.55, and eases home by
  // p 0.9 — with the head turning 22° onto the work while it happens. Chest and
  // legs move under a degree the whole way, which is what lets it play over a
  // walk. The LEAD arm is not taken from the table at all: it stays IK'd to the
  // gun, which the gun's own reload pin moves (ADR 0014's relationship, intact).
  //
  // The only gun clip in the bank a long gun can also wear: a rifle's off hand
  // fetches a magazine from the same belt, and its lead hand is the sim pin's
  // either way. Its siblings are pistol-shaped in ways a rifle is not, which is
  // why they stayed in the survey and this one did not.
  'VRM|PistolReload@40',
  // …and the CROUCH posture, on the same footing as `ZombieIdleLoop`: a stance,
  // not a stride. `CrouchFwdLoop` is not here — it is a 2 s creep authored at
  // 0.69 m/s, and the pawn crouches at 3, so it would play 3.55× over.
  'VRM|CrouchIdleLoop@70',
  // The hover pose (`Fly (dev)`), which is a static table today.
  'VRM|LevitateIdle@48',
  // The body of a LONG fall (`pawn/pose-clips.view.ts`). Measured against what
  // `airTargets` draws at full fall — arms 43° BEHIND and 24° out, elbows bent
  // 29°, legs 11° FORWARD, head 30° down, all of it the jump's throw held
  // rigid for the whole descent — this is the opposite shape and the right one:
  // arms level and 38° out, elbows straight, legs trailing 22° back, head up.
  // A hold rather than a motion (6° of drift across its 0.67 s), which is what
  // a settled fall is; the drift a long one needs is content's, not the clip's.
  'VRM|AirDive@16',
  // The pawn's STANDING postures (`pawn/gait-clips.view.ts`). Two, because one
  // authored idle is a different statue rather than a better one: measured, the
  // bank's idles MOVE about as much as the procedural idle already does (6–13°
  // against its own 6.9° sway and 14.8° head wander), so what a clip buys here
  // is a POSTURE, and the value is in changing between them. These two are
  // visibly different silhouettes — arms down and loose against arms folded
  // (elbow 30° vs 93°, upper arm 15° out vs 86°).
  'VRM|IdleLoop@60',
  'VRM|IdleFoldArmsLoop@60',
  // ---------------------------------------------------------------------
  // THE ONE-HANDED MELEE SET (docs/melee.md) — the axe, and the vocabulary
  // every single-handed weapon after it reads from.
  //
  // Measured before any of it was wired, and two of those measurements are
  // why this is a SET rather than a clip: none of them is a two-handed grip
  // (hand separation runs a 0.4–1.5 m spread against `IdleFoldArmsLoop`'s
  // constant 0.19 — the off hand is free in all of them), and the
  // attack→recovery→follow-up chaining is authored seamlessly (2–5° and
  // ≤0.05 m at every join). The combo structure is the animator's, not ours.
  //
  // Honest note, because this list's own rule is "only bake what a consumer
  // READS": six have readers at the axe's first landing. `Defend`/`SwordBlock`
  // get theirs with the guard, and the last five wait on the second and third
  // one-handed weapon. If those slip, they belong back in the survey table.
  // ---------------------------------------------------------------------
  // The carry posture — the 99% of the time. Legs 6°, spine 1°: it plays over
  // anything, which is what a stance has to do.
  'VRM|SwordIdle@40',
  // The light attack and its two exits. A→ARec is the no-follow-up path
  // (3°/1°/2°, 0.02 m at the join); A→B is the follow-up (5°/6°/14°, 0.05 m).
  // ARec→B is NOT a join (134°, 0.89 m) — which is exactly what makes the
  // window a window.
  'VRM|SwordRegularA@10',
  'VRM|SwordRegularARec@23',
  'VRM|SwordRegularB@12',
  'VRM|SwordRegularBRec@24',
  // THE HEAVY. Reaches furthest forward of the set (z −0.60 at the strike),
  // moves its legs 29° where `SwordRegularC` moves 146°, and closes its own
  // loop to 0° — so it can be entered and left anywhere, and it can play over
  // a walk. A tree chop is an axe swing; the name is the only thing about it
  // that is about trees.
  'VRM|TreeChoppingLoop@23',
  // The guard, and they are two different things despite the names: `Defend`
  // is the STANCE (0.14 m of travel, legs 8°, and it raises the OFF arm while
  // the weapon hand stays low — which is the shape a one-handed axe can
  // afford), `SwordBlock` is the parry REACTION (1.5 m of travel, legs 75°).
  'VRM|Defend@23',
  'VRM|SwordBlock@29',
  // Unread until the second and third one-handed weapons (docs/melee.md §8):
  // the big lunging cleave, the three-hit chain, the closing dash, and the
  // unarmed pair — whose strike lands BEHIND the shoulder line (z +0.06), so
  // it is a boxer's hook and never the axe's.
  'VRM|SwordRegularC@48',
  'VRM|SwordRegularCombo@72',
  'VRM|SwordAttack@36',
  'VRM|SwordDash@37',
  'VRM|MeleeHook@11',
  'VRM|MeleeHookRec@14',
  // ---------------------------------------------------------------------
  // THE SPRINT'S UPPER BODY (`pawn/gait-clips.view.ts`, ADR 0107). Rejected
  // above for its FEET — lowest at p 0.33 and 0.67, so the IK has no honest
  // footfall — and taken here for everything above the hips, where that
  // objection has no purchase: the near pawn's legs are the IK's regardless.
  // Measured against `SprintLoop`: 60° of arm swing against 14°, 95° of sweep
  // against 19°, elbows working 50–128° against a lock at 78–93°, a level head
  // against one 18° up. Its thighs alternate at exactly half a cycle (forward
  // peaks at p 0.83 / 0.33), which is the phase it is locked on.
  'VRM|RunAnime@13',
  // THE JETPACK'S FLIGHT (`pawn/gait-clips.view.ts`, ADR 0106). Prone — the
  // root pitches 91° — and the table keeps that in the root channel, so the
  // rig's fly move pitches the skeleton by speed and this carries the limbs:
  // a flat spine, head up 19°, knees at ~28°, feet pointed at 55°.
  //
  // Its ARMS are not read, and its sibling `FlyingForwardSuper` is not baked
  // at all: the two differ in the arms alone, and an overhead arm retargets
  // onto the YXZ euler pole (shoulder z = ±175°), where a blend sweeps rather
  // than interpolates. The sweep the flight wants is authored instead.
  'VRM|FlyingForward@12',
] as const

/**
 * Bones no consumer can express. 30 of 56 nodes are fingers; the doll has 13
 * parts and the prim rig draws a hand as one box, so a knuckle key has nowhere
 * to land.
 *
 * This is the line to change if that ever stops being true — a `grip` pose on a
 * weapon, say. It is a bake-time filter, not a format limit: the table is keyed
 * by bone name and a consumer that grows fingers just needs them baked back in.
 */
const DROP = /thumb|index|middle|ring|little|pinky/i
/**
 * Not bones: the mesh node, the armature, and `root`.
 *
 * `root` looks like it should be the skeleton's origin and is not — it is a
 * SIBLING of `hips` under `VrmRig` with no children of its own, and its track
 * is identity in every clip in the bank. An exporter's empty root-motion node.
 * Left in, it makes the rest table claim two parentless bones and gives the
 * hierarchy two roots; the real chain hangs off `hips`.
 */
const NOT_A_BONE = new Set(['Mesh_1', 'VrmRig', 'root'])

interface Gltf {
  /** `rotation`/`translation` are the BIND pose — see `readRest`. `children`
   *  is the only place the hierarchy is written down; glTF nodes do not name
   *  their parent. */
  nodes: { name?: string; rotation?: number[]; translation?: number[]; children?: number[] }[]
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[]
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  animations: {
    name?: string
    channels: { sampler: number; target: { node: number; path: string } }[]
    samplers: { input: number; output: number; interpolation?: string }[]
  }[]
}

/** GLB is a 12-byte header then length-prefixed chunks: JSON first, BIN next. */
function readGlb(path: string): { json: Gltf; bin: Buffer } {
  const b = readFileSync(path)
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf
  const binStart = 20 + jsonLen + 8 // chunk 1 header
  return { json, bin: b.subarray(binStart) }
}

/** Accessor → flat floats. Only what animation samplers use: FLOAT scalars and
 *  vec4s. A byteStride would mean interleaved data, which sampler outputs are
 *  not — assert rather than silently mis-read it. */
function readAccessor(g: Gltf, bin: Buffer, idx: number): Float32Array {
  const acc = g.accessors[idx]!
  const view = g.bufferViews[acc.bufferView]!
  if (acc.componentType !== 5126) throw new Error(`accessor ${idx}: not FLOAT (${acc.componentType})`)
  if (view.byteStride !== undefined) throw new Error(`accessor ${idx}: interleaved`)
  const comps = acc.type === 'VEC4' ? 4 : acc.type === 'VEC3' ? 3 : 1
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0)
  const out = new Float32Array(acc.count * comps)
  for (let i = 0; i < out.length; i++) out[i] = bin.readFloatLE(start + i * 4)
  return out
}

/** Shortest-arc quaternion lerp, normalised. The bake may use this freely; the
 *  runtime uses the same shape because slerp needs `acos` (banned, D1). */
function nlerp(a: Float32Array, ai: number, b: Float32Array, bi: number, t: number, out: number[]): void {
  let d = a[ai]! * b[bi]! + a[ai + 1]! * b[bi + 1]! + a[ai + 2]! * b[bi + 2]! + a[ai + 3]! * b[bi + 3]!
  const s = d < 0 ? -1 : 1 // take the short way round
  let x = a[ai]! + (b[bi]! * s - a[ai]!) * t
  let y = a[ai + 1]! + (b[bi + 1]! * s - a[ai + 1]!) * t
  let z = a[ai + 2]! + (b[bi + 2]! * s - a[ai + 2]!) * t
  let w = a[ai + 3]! + (b[bi + 3]! * s - a[ai + 3]!) * t
  const len = Math.hypot(x, y, z, w) || 1
  x /= len; y /= len; z /= len; w /= len
  out.push(x, y, z, w)
}

/** One bone's BIND pose: where it rests before any clip touches it. */
interface RestBone {
  /** Parent bone name, or `null` for the skeleton root. */
  parent: string | null
  /** Bind rotation, xyzw — the frame this bone's track values are stated in. */
  rot: [number, number, number, number]
  /** Bind translation in the PARENT's frame — the bone's offset, i.e. its
   *  length and direction. Needed to compose rest WORLD transforms. */
  pos: [number, number, number]
}

/**
 * THE BIND POSE, and why a table without it is un-retargetable.
 *
 * A clip track stores each bone's ABSOLUTE LOCAL rotation, stated in that
 * bone's own bind frame. Those frames are not identity and not tidy: measured
 * in this file, `upper_leg.L` rests at (0.999, 0, 0, 0.039) — ~180° about X —
 * and `shoulder.L` at (-0.5, -0.5, -0.5, 0.5), a full axis permutation. 23 of
 * the 24 bones we keep carry a non-trivial one.
 *
 * A consumer's joints live in a DIFFERENT frame — the doll's are body-local,
 * where "+x swings a hanging limb forward" (`muscle.ts`). Converting between
 * the two needs both skeletons' rest, because the conversion IS a basis change:
 *
 *     delta      = bind⁻¹ ⊗ clip                    (rotation away from rest)
 *     retargeted = parentRestWorld · delta · restWorld⁻¹
 *
 * That is the formula STATUS records as having held live on 2026-08-19 ("the
 * Mixamo-rest bake … retarget holds"), and it is why the basis rotations are
 * COMPUTED rather than hand-authored: there is no table of magic quaternions
 * for anyone to get subtly wrong.
 *
 * It also makes the retarget falsifiable for free. Feed a bone its own bind
 * rotation and `delta` is identity; conjugating identity gives identity, so
 * SOURCE REST maps to the target's REST exactly — the check
 * `docs/animation-scale.md` §5 phase 3 asks for, satisfied by construction. A
 * failure there is an arithmetic bug, never a matter of taste.
 *
 * Emitted ONCE per table rather than per clip: it describes the skeleton, and
 * every clip in the bank rides the same one.
 */
function readRest(g: Gltf): Record<string, RestBone> {
  const parentOf = new Map<number, number>()
  g.nodes.forEach((n, i) => {
    for (const c of n.children ?? []) parentOf.set(c, i)
  })
  const kept = (i: number): boolean => {
    const nm = g.nodes[i]?.name ?? ''
    return nm !== '' && !DROP.test(nm) && !NOT_A_BONE.has(nm)
  }
  const out: Record<string, RestBone> = {}
  g.nodes.forEach((n, i) => {
    if (!kept(i)) return
    // Skip past dropped ancestors (fingers, the mesh node) so a kept bone
    // never claims a parent the table has no entry for.
    let p = parentOf.get(i)
    while (p !== undefined && !kept(p)) p = parentOf.get(p)
    const r = n.rotation ?? [0, 0, 0, 1]
    const t = n.translation ?? [0, 0, 0]
    out[n.name!] = {
      parent: p === undefined ? null : g.nodes[p]!.name!,
      rot: [r[0]!, r[1]!, r[2]!, r[3]!],
      pos: [t[0]!, t[1]!, t[2]!],
    }
  })
  return out
}

/**
 * The bone carrying ROOT motion. Kept out of `tracks` structurally, not by
 * convention, so no consumer can pose a joint with it by accident.
 *
 * ADR 0004: "do not re-merge the root channel into the pose channel". The sim
 * owns where a body is and which way it faces; a clip's hips track is facing
 * and lean, and it belongs in its own slot where a consumer must opt in.
 */
const ROOT_BONE = 'hips'

interface Baked {
  name: string
  duration: number
  frames: number
  /** The root channel — `frames * 4`, or undefined if the clip omits it. */
  root?: number[]
  /** Pose bones only. `hips` is NOT in here; see `ROOT_BONE`. */
  tracks: Record<string, number[]>
}

function bake(g: Gltf, bin: Buffer, clipName: string): Baked {
  const anim = g.animations.find((a) => a.name === clipName)
  if (!anim) throw new Error(`no clip named ${clipName}`)

  // Every rotation channel on a bone we keep, plus the clip's own extent.
  const chans: { bone: string; times: Float32Array; quats: Float32Array; step: boolean }[] = []
  let duration = 0
  for (const ch of anim.channels) {
    if (ch.target.path !== 'rotation') continue
    const bone = g.nodes[ch.target.node]?.name ?? ''
    if (bone === '' || DROP.test(bone) || NOT_A_BONE.has(bone)) continue
    const s = anim.samplers[ch.sampler]!
    // STEP is what the exporter emits for a track that never moves — the eyes
    // here — so it is common rather than exotic, and holding the previous key
    // is its exact meaning. CUBICSPLINE stores tangents either side of every
    // value and would be read as garbage by the LINEAR path, so it is refused
    // rather than approximated.
    if (s.interpolation !== undefined && s.interpolation !== 'LINEAR' && s.interpolation !== 'STEP') {
      throw new Error(`${clipName}/${bone}: ${s.interpolation} sampler — bake handles LINEAR and STEP`)
    }
    const step = s.interpolation === 'STEP'
    const times = readAccessor(g, bin, s.input)
    const quats = readAccessor(g, bin, s.output)
    duration = Math.max(duration, times[times.length - 1] ?? 0)
    chans.push({ bone, times, quats, step })
  }

  // Resample every track onto ONE uniform grid, at the density the densest
  // source track already carries — fidelity kept, no interpolation invented.
  const frames = Math.max(2, ...chans.map((c) => c.times.length))
  const tracks: Record<string, number[]> = {}
  for (const c of chans) {
    const out: number[] = []
    for (let f = 0; f < frames; f++) {
      const t = (f / (frames - 1)) * duration
      let k = 0
      while (k < c.times.length - 2 && c.times[k + 1]! < t) k++
      const t0 = c.times[k]!
      const t1 = c.times[k + 1] ?? t0
      const span = t1 - t0
      const u = c.step ? 0 : span > 0 ? (t - t0) / span : 0
      nlerp(c.quats, k * 4, c.quats, Math.min(k + 1, c.times.length - 1) * 4, u, out)
    }
    tracks[c.bone] = out
  }
  // The root channel leaves `tracks` — see ROOT_BONE. `root` alone is the
  // armature node and is identity in every clip measured; it carries nothing
  // and is dropped rather than shipped as a column of zeroes.
  const root = tracks[ROOT_BONE]
  delete tracks[ROOT_BONE]
  delete tracks['root']
  return { name: clipName, duration, frames, ...(root ? { root } : {}), tracks }
}

const OUT = process.env.CLIP_BAKE_OUT
const LIST = process.env.CLIP_BAKE_LIST
/** Bake something other than `WANTED` without editing the list — how you try a
 *  clip before committing to it. */
const ONLY = process.env.CLIP_BAKE_ONLY?.split(',').map((s) => s.trim()).filter(Boolean)
/**
 * Bake ALL 116 — the SURVEY table, for looking, not for shipping.
 *
 * Surveying and shipping are different questions and the answer differs.
 * `content/` is sim domain: `check/main.ts` seeds the CONTENT stamp by walking
 * every `.ts` under it, so a clip nothing imports still weights the stamp and
 * still churns it on every re-bake — and it lands in the bundle. The whole
 * bank is ~3 MB of TypeScript, most of it a sword set and a farming set for a
 * game with zombies in it.
 *
 * But "we cannot judge what we cannot see" is a fair objection, and
 * `CLIP_BAKE_LIST` only tells you a clip is 2.00s and 24 bones — not whether
 * it is any good. So the survey goes somewhere gitignored that the studio
 * imports dynamically: look at all 116, ship the ones that earn it.
 *
 *   CLIP_BAKE_SURVEY=1 npx vitest run site/test/clip-bake.test.ts
 */
const SURVEY = process.env.CLIP_BAKE_SURVEY
const SURVEY_OUT = 'site/studio/clip/clip-bank.gen.ts'
const GLB = 'content/animlib.glb'

describe('the clip bake', () => {
  it('the source bank still holds every clip we bake from, with the bones we expect', () => {
    const { json } = readGlb(GLB)
    const have = new Set(json.animations.map((a) => a.name))
    for (const w of WANTED) {
      expect(have.has(w), `animlib.glb no longer contains '${w}' — the checked-in table's provenance is gone`).toBe(true)
    }
    // The bone set is the contract every consumer maps from. A rename upstream
    // would bake a table full of tracks nothing reads.
    const bones = json.nodes
      .map((n) => n.name ?? '')
      .filter((n) => n !== '' && !DROP.test(n) && !NOT_A_BONE.has(n))
    for (const need of ['hips', 'spine', 'chest', 'neck', 'head', 'upper_arm.L', 'lower_arm.L', 'upper_leg.R', 'lower_leg.R', 'foot.R']) {
      expect(bones.includes(need), `animlib.glb lost the '${need}' bone`).toBe(true)
    }
  })

  it('bakes a clip to a uniform, unit-quaternion table', () => {
    const { json, bin } = readGlb(GLB)
    const c = bake(json, bin, 'VRM|ZombieScratch@43')
    expect(c.frames, 'a clip needs at least two keys to interpolate').toBeGreaterThan(1)
    expect(c.duration).toBeCloseTo(1.79, 1)
    // Every track is the SAME length — that is what lets a sampler be one
    // index and one lerp, with no per-track cursor and no search.
    for (const [bone, q] of Object.entries(c.tracks)) {
      expect(q.length, `${bone} is not on the uniform grid`).toBe(c.frames * 4)
      for (let f = 0; f < c.frames; f++) {
        const n = Math.hypot(q[f * 4]!, q[f * 4 + 1]!, q[f * 4 + 2]!, q[f * 4 + 3]!)
        expect(n, `${bone} frame ${f} is not a unit quaternion`).toBeCloseTo(1, 5)
      }
    }
    expect(Object.keys(c.tracks).length, 'fingers should be gone, the body should not be').toBeLessThan(30)
    expect(Object.keys(c.tracks)).toContain('chest')
    expect(Object.keys(c.tracks)).not.toContain('thumb.L.001')
    // The root channel is SEPARATE, not merged (ADR 0004). A consumer that
    // wants facing asks for it; one that poses joints cannot reach it.
    expect(Object.keys(c.tracks), 'hips is the root channel, not a pose bone').not.toContain(ROOT_BONE)
    expect(c.root?.length, 'the root channel rides the same uniform grid').toBe(c.frames * 4)
  })

  it('emits a rest pose that every animated bone can be retargeted from', () => {
    const { json, bin } = readGlb(GLB)
    const rest = readRest(json)
    const c = bake(json, bin, 'VRM|ZombieScratch@43')

    // The point of the block: a track with no rest entry cannot be converted
    // into any consumer's frame, because the basis it is stated in is unknown.
    for (const bone of [...Object.keys(c.tracks), ROOT_BONE]) {
      expect(rest[bone], `'${bone}' is animated but has no rest entry`).toBeDefined()
    }
    // Every parent must resolve, or composing a rest WORLD transform walks off
    // the end of the table.
    for (const [bone, r] of Object.entries(rest)) {
      if (r.parent === null) continue
      expect(rest[r.parent], `'${bone}' names a parent '${r.parent}' the table lacks`).toBeDefined()
    }
    // Exactly one root, and it is the chain everything else hangs off.
    expect(Object.values(rest).filter((r) => r.parent === null).length).toBe(1)

    // The bind rotations are the whole reason this block exists — they are
    // emphatically not identity, and a bake that quietly started emitting
    // identity would produce a table that retargets to garbage while passing
    // every other assertion here.
    const bent = Object.values(rest).filter((r) => Math.abs(r.rot[3]) < 0.9999)
    expect(bent.length, 'the source skeleton rests in non-trivial bone frames').toBeGreaterThan(15)
    // Spot-check the two measured in readRest's header, so the numbers in that
    // comment cannot rot away from the file they describe.
    expect(rest['upper_leg.L']!.rot[0]).toBeCloseTo(0.999, 2)
    expect(rest['shoulder.L']!.rot[3]).toBeCloseTo(0.5, 2)
  })

  it('gives every clip in the bank a distinct, stable key', () => {
    // This is the pin for a bug that cost a clip silently: `IdleTalkingLoop@70`
    // and `IdleTalkingLoop@88` both bare-key to `idleTalkingLoop`, so the
    // survey wrote 116 clips into 115 entries and the second overwrote the
    // first. No error, no warning — just a clip that was not there.
    const { json } = readGlb(GLB)
    const names = json.animations.map((a) => a.name ?? '')
    const key = keyer(names)
    const keys = names.map(key)
    expect(new Set(keys).size, 'every clip must survive the bake').toBe(names.length)

    // Stability matters as much as uniqueness: keys are resolved against the
    // WHOLE bank, so adding a line to WANTED must never rename a clip that was
    // already baked. Keying a subset gives the same answers.
    const subset = keyer(names)
    for (const w of WANTED) expect(subset(w), `'${w}' key must not depend on the subset`).toBe(key(w))
    // …and the un-collided names stay clean, so today's table does not churn.
    expect(key('VRM|ZombieScratch@43')).toBe('zombieScratch')
  })

  it.skipIf(!LIST)('lists the bank (dev tool)', () => {
    const { json, bin } = readGlb(GLB)
    const baked = new Set<string>(WANTED)
    const rows = json.animations.map((a) => {
      const c = bake(json, bin, a.name ?? '')
      return { name: a.name ?? '', frames: c.frames, bones: Object.keys(c.tracks).length, dur: c.duration }
    })
    rows.sort((a, b) => a.name.localeCompare(b.name))
    process.stdout.write(`\n${rows.length} clips in ${GLB} — ✓ = baked today\n`)
    for (const r of rows) {
      process.stdout.write(
        `  ${baked.has(r.name) ? '✓' : ' '} ${r.name.padEnd(32)} ${String(r.frames).padStart(3)}f  ${r.dur.toFixed(2)}s  ${String(r.bones).padStart(2)} bones\n`,
      )
    }
    process.stdout.write(`\nbaked today: ${baked.size}. To take another, add its name to WANTED.\n`)
  })

  it.skipIf(!OUT)('writes the table', () => {
    const { json, bin } = readGlb(GLB)
    const clips = (ONLY ?? [...WANTED]).map((w) => bake(json, bin, w))
    write(OUT!, readRest(json), clips, 'docs/animation-scale.md phase 2', keyer(json.animations.map((a) => a.name ?? '')))
  })

  it.skipIf(!SURVEY)('writes the survey table — all 116, for looking at (dev tool)', () => {
    const { json, bin } = readGlb(GLB)
    const clips = json.animations.map((a) => bake(json, bin, a.name ?? ''))
    write(SURVEY_OUT, readRest(json), clips, 'the SURVEY table — gitignored, studio-only, never shipped', keyer(json.animations.map((a) => a.name ?? '')))
  })
})

/**
 * Emit a table. Same writer for the shipped one and the survey, deliberately:
 * two formats is exactly what `docs/animation-scale.md` says we cannot afford,
 * and a survey a consumer cannot read is a survey that teaches you nothing
 * about what shipping the clip would be like.
 */
function write(out: string, rest: Record<string, RestBone>, clips: Baked[], why: string, key: (n: string) => string): void {
  const q = (n: number): string => (Math.round(n * 10000) / 10000).toString()
  const body = clips
    .map(
      (c) => `  ${JSON.stringify(key(c.name))}: {
    duration: ${c.duration.toFixed(4)},
    frames: ${c.frames},${c.root ? `\n    root: [${c.root.map(q).join(',')}],` : ''}
    tracks: {
${Object.entries(c.tracks)
  .map(([b, v]) => `      ${JSON.stringify(b)}: [${v.map(q).join(',')}],`)
  .join('\n')}
    },
  },`,
    )
    .join('\n')
  // Rest is written to 9 decimals while tracks round to 4. The coarse rounding
  // buys size across 19,706 keyframes; rest is 23 rows, so it buys nothing
  // here and costs something real — a rest rotation is a BASIS, and composing
  // world transforms multiplies each bone's error into every descendant's. At
  // 4 decimals `eye.L` is not even unit (0.99999).
  //
  // 9 rather than raw: these came out of a float32 buffer, which carries ~7
  // significant digits, so printing every digit JS has emits denormal noise
  // like `-2.5e-22` for numbers that are exactly zero. 9 keeps everything
  // float32 actually knows and rounds the noise away.
  const r9 = (n: number): string => (Math.round(n * 1e9) / 1e9).toString()
  const restBody = Object.entries(rest)
    .map(
      ([b, r]) =>
        `  ${JSON.stringify(b)}: { parent: ${r.parent === null ? 'null' : JSON.stringify(r.parent)}, ` +
        `rot: [${r.rot.map(r9).join(',')}], pos: [${r.pos.map(r9).join(',')}] },`,
    )
    .join('\n')
  const src = `// GENERATED by site/test/clip-bake.test.ts from content/animlib.glb.
// Do not hand-edit: re-bake instead (${why}).

/**
 * The source skeleton's BIND POSE — the frame every track value below is
 * stated in, and the basis any retarget is built from. Emitted once: it
 * describes the skeleton, and every clip here rides the same one.
 */
export const CLIP_REST = {
${restBody}
} as const

export const CLIP_TABLE = {
${body}
} as const
`
  writeFileSync(out, src)
  const kb = Buffer.byteLength(src) / 1024
  process.stdout.write(`\nbaked ${clips.length} clips + ${Object.keys(rest).length} rest bones -> ${out} (${kb.toFixed(0)} KB)\n`)
  for (const c of clips.slice(0, 24)) {
    process.stdout.write(
      `  ${c.name.padEnd(28)} ${String(c.frames).padStart(3)} frames x ${String(Object.keys(c.tracks).length).padStart(2)} bones${c.root ? ' +root' : ''}\n`,
    )
  }
  if (clips.length > 24) process.stdout.write(`  … and ${clips.length - 24} more\n`)
}

/**
 * `VRM|ZombieScratch@43` → `zombieScratch`. The frame-count suffix and the
 * exporter's prefix are provenance, not identity.
 *
 * NOT unique on its own, and that silently cost a clip: the bank holds both
 * `IdleTalkingLoop@70` and `IdleTalkingLoop@88`, which collapse to the same
 * key, so the survey baked 116 clips into 115 table entries and the second
 * quietly overwrote the first. Use `keyer` below, never this directly.
 */
function bareKey(name: string): string {
  const bare = name.replace(/^VRM\|/, '').replace(/@[\d.]+$/, '')
  return bare.charAt(0).toLowerCase() + bare.slice(1)
}

/**
 * A stable, collision-free name → key function for the WHOLE bank.
 *
 * Resolved against every clip in the GLB rather than against the subset being
 * baked, and that is the load-bearing part: a key that depended on which clips
 * you happened to bake would RENAME a clip when somebody added an unrelated
 * line to `WANTED`, silently breaking whatever referenced it. Same GLB, same
 * keys, whether you bake one clip or all 116.
 *
 * Collisions keep the frame-count suffix, which is the thing that actually
 * distinguishes them: `idleTalkingLoop70` / `idleTalkingLoop88`. Clips with no
 * collision are unaffected, so the shipped table's names do not churn.
 */
function keyer(allNames: readonly string[]): (name: string) => string {
  const count = new Map<string, number>()
  for (const n of allNames) count.set(bareKey(n), (count.get(bareKey(n)) ?? 0) + 1)
  return (name: string): string => {
    const k = bareKey(name)
    if ((count.get(k) ?? 0) < 2) return k
    return k + (name.match(/@([\d.]+)$/)?.[1]?.replace('.', '_') ?? '')
  }
}
