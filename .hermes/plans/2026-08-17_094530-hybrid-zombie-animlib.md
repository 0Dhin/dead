# Hybrid Zombie Animation (Procgen + AnimLib GLB) Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Replace the zombie's prim-bone visuals with GLB mesh skins (4 zombie types), and overlay skeletal animations from `animlib.glb` on top of the existing procedural ragdoll/gait system — procgen stays the authority for physics, hits, and desync; clips translate motion intent to the viewer.

**Architecture:** The existing engine has a clean seam: `ViewDef.avatar` drapes a VRM over the posed prim skeleton via rotation-only retarget (`AvatarSync`). The zombie GLBs use the same VRM bone naming convention (`.L`/`.R`, `hips`, `spine`, `chest`, `head`, `upper_arm`, etc.), so the existing `DEFAULT_VRM_BONE_MAP` applies. The animlib GLB's 116 animations use the same skeleton and can be loaded as `THREE.AnimationClip`s, played on an `AnimationMixer`, and blended with the retargeted pose. The hybrid approach: procgen drives physics + intent (unchanged), the GLB mesh replaces prims as the visual surface (like `ViewDef.avatar`), and animation clips provide locomotion overlays that BLEND with the procedural gait rather than replacing it.

**Tech Stack:** Three.js (WebGPU), GLTFLoader, three-vrm (already a dependency), `THREE.AnimationMixer` + `AnimationAction` for clip playback

---

## Current State — What Exists

### The zombie today (`content/creatures/zombie/`)
- **`entity.ts`** (1054 lines): hub-driven humanoid pawn with sight-checked stalking, swipe attack, dismemberment, hibernation LOD. Sets `AnimState`/`AnimFlags`/`AnimAction` via `ctx.setAnim`/`ctx.triggerAnim`. The BRAIN is unchanged by this plan.
- **`view.ts`** (60 lines): `pawnView()` base + red eyes + audio. No `avatar` or `model` — pure prim bones.
- **No GLB usage** — zombies draw as recolored prim capsules/bones.

### The avatar system (`packages/client/src/render/avatar.ts`)
- `ViewDef.avatar = { src }` triggers `AvatarSync` which loads a VRM, clones it per entity, and retargets prim bone worlds → VRM normalized humanoid bones every frame.
- `DEFAULT_VRM_BONE_MAP` maps prim names (`pelvis`, `armL`, `handR`, etc.) → VRM names (`hips`, `leftUpperArm`, `rightHand`, etc.).
- Proportion fit: auto-scale to body height + manual `scale`/`faceYaw`/`gearFit` trims.
- Hip offset correction for foot contact.
- The rig computes poses; the avatar REPLACES prims visually.

### The animation library (`content/animlib.glb`)
- 116 animations, all using VRM bone naming (`hips`, `spine`, `head`, `upper_arm.L`, etc.).
- Key zombie-relevant clips:
  - `ZombieIdleLoop@32` (109), `ZombieScratch@43` (110), `ZombieWalkFwdLoop@32` (111)
  - `ZombieRise@81` (112), `ZombieWalk2@70` (113), `ZombieWalk@32` (114), `ZombieYell@89` (115)
  - `Death@57` (16), `Crawl@41` (9), `HitHead@10` (32), `HitChest@8` (31)
  - `WalkLoop@32` (108), `RunAnime@13` (71), `IdleLoop@60` (35)
  - `FightingIdle@41` (23), `PunchJab@20` (66), `PunchCross@24` (64), `MeleeHook@11` (52)

### The zombie GLBs (`content/creatures/zombie/*.glb`)
- 4 files: `NormalZombie.glb`, `SuperZombie.glb`, `TankZombie.glb`, `TinyZombie.glb`
- All use the same VRM bone naming convention (56 nodes each, same hierarchy as animlib).
- No embedded animations — they're pure mesh + skeleton skins.
- Node names: `hips`, `spine`, `chest`, `neck`, `head`, `upper_arm.L/R`, `lower_arm.L/R`, `hand.L/R`, `upper_leg.L/R`, `lower_leg.L/R`, `foot.L/R`, etc.
- These are VRM-format skeletons (not VRM extension files, but the bone naming matches VRM normalized names directly).

### Key constraint: the altitude rule
- `content/` is the safe zone. All zombie work stays in `content/creatures/zombie/`.
- Framework changes (`packages/client/src/render/avatar.ts` or a new animation mixer system) need guard approval.
- **This plan is designed to minimize framework edits** — the avatar retarget system already exists and can be reused. The animation mixer is the one new framework piece, and it can potentially live as a content-layer extension.

---

## Proposed Approach

### The hybrid model

```
 ┌─────────────────────────────────────────────────────┐
 │  PROCGEN (unchanged) — the authority                  │
 │  entity.ts: AnimState, AnimFlags, AnimAction          │
 │  doll.ts:   ragdoll physics, tone, stagger, crash     │
 │  rig.ts:    procedural gait, flinch, reach, idle      │
 └───────────────┬─────────────────────────────────────┘
                 │ prim bone world transforms (every frame)
                 ▼
 ┌─────────────────────────────────────────────────────┐
 │  AVATAR RETARGET (existing, reused)                  │
 │  AvatarSync: prim bone worlds → GLB skeleton         │
 │  DEFAULT_VRM_BONE_MAP or custom map for .L/.R names   │
 └───────────────┬─────────────────────────────────────┘
                 │ retargeted GLB bone rotations
                 ▼
 ┌─────────────────────────────────────────────────────┐
 │  ANIMATION BLEND (new)                                │
 │  AnimationMixer plays clips from animlib.glb          │
 │  Clip weight = intent-driven blend:                   │
 │    walk clip × speed, idle clip × stillness           │
 │    attack clip × windup, death clip × 0-crossing      │
 │  Final bone = lerp(retargeted_pose, clip_pose, w)     │
 └───────────────┬─────────────────────────────────────┘
                 │
                 ▼
 ┌─────────────────────────────────────────────────────┐
 │  GLB MESH (new surface)                               │
 │  NormalZombie/SuperZombie/TankZombie/TinyZombie       │
 │  Selected by spawn param or entity id hash            │
 │  Replaces prim bones as the visual                    │
 └─────────────────────────────────────────────────────┘
```

**The key insight:** The procgen rig computes bone ROTATIONS every frame. The avatar retarget maps those rotations onto the GLB skeleton. The animation mixer ADDITIONALLY plays clips that also target the same bones. By blending clip rotations with retargeted procgen rotations — weighted by intent — we get:

- **Locomotion that follows physics exactly** (the procgen gait drives the root, the feet plant on the ground, the flinch reacts to real hits)
- **Authored motion that reads better** (the zombie walk clip's arm swing, the attack clip's windup, the death clip's collapse are authored animations, smoother than procedural)
- **Zero desync risk** (clips are render-only, driven by already-replicated intent; the mixer is a render-side system like the rig)

### Why not just play clips?

1. **Dismemberment** — the procgen doll physically detaches limbs. Clip-based animation can't show that. The blend keeps the doll's authority on tone=0 lanes (severed limbs follow physics).
2. **Ragdoll** — crashes, staggers, and the rise-again are physical events the procgen owns. Clips would fight them.
3. **Crowd variety** — the `signature` system gives each zombie a unique gait. Clips alone would make them all identical. The blend keeps the signature while adding clip flavor.
4. **Multiplayer determinism** — the procgen rig is deterministic and replicated. Clips are render-only, so they can't desync.

### Why not just use `ViewDef.avatar` as-is?

The existing `AvatarSync` retargets prim bone worlds → VRM normalized bones. It works for VRM files. The zombie GLBs use the same bone naming but are NOT VRM files (no `VRMLoaderPlugin`, no `VRMHumanoid`, no normalized bones). We need either:

- **Option A:** Load the GLBs as plain GLTF and build a bone map from GLB node names → prim bone names (bypassing VRM normalization). This is the simplest path and stays closest to the existing `ModelSync` pattern but with retargeting.
- **Option B:** Treat the zombie GLBs as VRM-compatible by building a `VrmLike` wrapper that exposes `getNormalizedBoneNode(name)` using the raw GLB nodes. This reuses `AvatarSync` directly.

**This plan uses Option B** — a thin `VrmLike` adapter around a GLTF scene that maps VRM normalized bone names to the GLB's `.L`/`.R` node names. This reuses the entire `AvatarSync` retarget pipeline (correction quaternions, hip offset, gear scale) without modification, and the `AnimationMixer` runs on the same nodes after retarget.

---

## Step-by-Step Plan

### Task 1: Inspect GLB bone hierarchy and build the bone name map

**Objective:** Create a complete mapping from VRM normalized bone names to the zombie GLB's node names, so the existing `AvatarSync` retarget can drive them.

**Files:**
- Create: `content/creatures/zombie/bone-map.ts`

**Step 1: Verify the bone name correspondence**

The animlib and all 4 zombie GLBs share the same 56-node hierarchy. The node names use Blender/VRM convention:
- `hips`, `spine`, `chest`, `neck`, `head`
- `upper_arm.L`, `lower_arm.L`, `hand.L` (+ finger chains)
- `upper_arm.R`, `lower_arm.R`, `hand.R`
- `upper_leg.L`, `lower_leg.L`, `foot.L`, `toes.L`
- `upper_leg.R`, `lower_leg.R`, `foot.R`, `toes.R`
- `shoulder.L`, `shoulder.R`

VRM normalized names use `leftUpperArm`, `leftLowerArm`, `leftHand`, etc.

The existing `DEFAULT_VRM_BONE_MAP` maps prim names → VRM normalized names. We need a second map: VRM normalized names → GLB node names (`.L`/`.R` convention).

**Step 2: Write the bone map**

```typescript
// content/creatures/zombie/bone-map.ts

/**
 * VRM normalized bone name → zombie GLB node name.
 *
 * The zombie GLBs (Normal/Super/Tank/Tiny) and animlib.glb all share the
 * same 56-node Blender/VRM skeleton: `hips`, `upper_arm.L`, etc. This maps
 * the VRM normalized vocabulary (which AvatarSync's retarget expects) onto
 * the GLB's raw node names, so the existing retarget pipeline can drive
 * a plain GLTF scene without a VRMLoaderPlugin.
 */
export const ZOMBIE_BONE_MAP: Record<string, string> = {
  hips: 'hips',
  spine: 'spine',
  chest: 'chest',
  neck: 'neck',
  head: 'head',
  leftUpperArm: 'upper_arm.L',
  leftLowerArm: 'lower_arm.L',
  leftHand: 'hand.L',
  rightUpperArm: 'upper_arm.R',
  rightLowerArm: 'lower_arm.R',
  rightHand: 'hand.R',
  leftUpperLeg: 'upper_leg.L',
  leftLowerLeg: 'lower_leg.L',
  leftFoot: 'foot.L',
  rightUpperLeg: 'upper_leg.R',
  rightLowerLeg: 'lower_leg.R',
  rightFoot: 'foot.R',
  // Finger bones (for clip finger animation — optional, can be added later)
  leftIndexProximal: 'index_proximal.L',
  leftMiddleProximal: 'middle_proximal.L',
  leftThumbProximal: 'thumb_proximal.L',
  rightIndexProximal: 'index_proximal.R',
  rightMiddleProximal: 'middle_proximal.R',
  rightThumbProximal: 'thumb_proximal.R',
}

/**
 * The inverse of the existing DEFAULT_VRM_BONE_MAP, composed with
 * ZOMBIE_BONE_MAP: prim bone name → GLB node name directly.
 *
 * This is what a GLB-native retarget would use. For the VrmLike adapter
 * approach (reusing AvatarSync), we pass ZOMBIE_BONE_MAP as the boneMap
 * override on ViewDef.avatar, and the adapter maps VRM→GLB internally.
 */
export const PRIM_TO_ZOMBIE_GLB: Record<string, string> = {
  pelvis: 'hips',
  belly: 'spine',
  chest: 'chest',
  neck: 'neck',
  head: 'head',
  armL: 'upper_arm.L',
  foreArmL: 'lower_arm.L',
  handL: 'hand.L',
  armR: 'upper_arm.R',
  foreArmR: 'lower_arm.R',
  handR: 'hand.R',
  thighL: 'upper_leg.L',
  shinL: 'lower_leg.L',
  footL: 'foot.L',
  thighR: 'upper_leg.R',
  shinR: 'lower_leg.R',
  footR: 'foot.R',
}
```

**Step 3: Verify the map is complete**

Run: `node -e "..."` to dump all node names from each GLB and cross-reference with the map.

---

### Task 2: Build a VrmLike adapter for plain GLB zombie models

**Objective:** Create a thin wrapper that makes a loaded GLTF scene look like a `VrmLike` object (the interface `AvatarSync` expects), so the existing retarget pipeline works without modification.

**Files:**
- Create: `content/creatures/zombie/avatar-adapter.ts`

**Step 1: Understand the VrmLike interface**

From `avatar.ts`:
```typescript
export interface VrmLike {
  scene: THREE.Object3D
  humanoid: { getNormalizedBoneNode(name: string): THREE.Object3D | null }
  update(dt: number): void
}
```

The retarget calls `getNormalizedBoneNode('hips')`, `getNormalizedBoneNode('leftUpperArm')`, etc. For a plain GLB, "normalized" just means "the raw node" — there's no normalization step because the GLB skeleton IS the rig (no proxy bones).

**Step 2: Write the adapter**

```typescript
// content/creatures/zombie/avatar-adapter.ts

import * as THREE from 'three'
import { ZOMBIE_BONE_MAP } from './bone-map'

/**
 * A VrmLike adapter for plain GLB zombie models.
 *
 * The zombie GLBs (Normal/Super/Tank/Tiny) use VRM bone naming (`.L`/`.R`)
 * but are not VRM files — no VRMLoaderPlugin, no normalized humanoid proxy.
 * This adapter wraps a loaded GLTF scene so it satisfies AvatarSync's
 * VrmLike contract: `getNormalizedBoneNode(vrmName)` looks up the GLB node
 * by the mapped raw name.
 *
 * `update(dt)` is a no-op (no spring bones on these models).
 */
export interface GlbVrmLike extends VrmLike {
  scene: THREE.Object3D
  humanoid: {
    getNormalizedBoneNode(name: string): THREE.Object3D | null
  }
  update: (dt: number) => void
}

export function makeZombieGlbAdapter(
  scene: THREE.Object3D,
  boneMap: Record<string, string> = ZOMBIE_BONE_MAP,
): GlbVrmLike {
  // Build a name→node index once
  const nodes = new Map<string, THREE.Object3D>()
  scene.traverse((o) => {
    if (o.name) nodes.set(o.name, o)
  })

  return {
    scene,
    humanoid: {
      getNormalizedBoneNode(name: string): THREE.Object3D | null {
        const glbName = boneMap[name]
        return glbName ? (nodes.get(glbName) ?? null) : null
      },
    },
    update: () => {},
  }
}
```

**Step 3: Verify type compatibility**

Run: `npx tsc --noEmit` on the file to confirm it satisfies `VrmLike`.

---

### Task 3: Build a GLB loader + cache for zombie avatar skins

**Objective:** Load and cache the 4 zombie GLB files, cloning per entity (like the VRM template cache).

**Files:**
- Create: `content/creatures/zombie/zombie-loader.ts`

**Step 1: Write the loader**

```typescript
// content/creatures/zombie/zombie-loader.ts

import * as THREE from 'three'
import { makeZombieGlbAdapter, type GlbVrmLike } from './avatar-adapter'

/**
 * One parse per src, shared by every zombie wearing the same model.
 * Clones the scene per entity (SkeletonUtils.clone shares geometry/materials).
 * Returns a VrmLike the AvatarSync can drive.
 */

let loaderPromise: Promise<typeof import('three/addons/loaders/GLTFLoader.js')> | null = null
async function loaderReady() {
  if (!loaderPromise) {
    loaderPromise = import('three/addons/loaders/GLTFLoader.js')
  }
  const m = await loaderPromise
  return new m.GLTFLoader()
}

const templates = new Map<string, Promise<THREE.Group>>()

async function loadTemplate(src: string): Promise<THREE.Group> {
  let p = templates.get(src)
  if (!p) {
    p = loaderReady().then((l) => l.loadAsync(src).then((g) => g.scene))
    p.catch(() => templates.delete(src))
    templates.set(src, p)
  }
  return p
}

const { SkeletonUtils } = await import('three/addons/utils/SkeletonUtils.js')

export async function loadZombieAvatar(src: string): Promise<GlbVrmLike> {
  const template = await loadTemplate(src)
  const scene = SkeletonUtils.clone(template)
  return makeZombieGlbAdapter(scene)
}
```

**Step 2: Verify it compiles**

Run: `npx tsc --noEmit`

---

### Task 4: Build the AnimationMixer overlay system

**Objective:** Load `animlib.glb` once, extract its `AnimationClip`s, and create a per-entity `AnimationMixer` that plays clips blended with the retargeted procgen pose.

This is the core of the hybrid approach. It runs AFTER `AvatarSync.retarget()` (which writes procgen bone rotations) and BEFORE the render — it overlays clip rotations on top.

**Files:**
- Create: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Design the blend model**

The overlay reads the same intent lanes the rig reads:
- `AnimState` (NORMAL, RAGDOLL, etc.) → which clip to play
- `AnimFlags` → crouch, wield, etc.
- `AnimAction` → one-shot triggers (flinch, attack, death)
- Velocity → walk vs idle clip selection + playback speed

Clip-to-intent mapping (initial set, curated from the 116 available):

| Intent | Clip | Blend weight |
|---|---|---|
| Walking (speed > 0.3) | `ZombieWalk@32` or `ZombieWalk2@70` | speed-scaled |
| Idle (speed < 0.3, state=NORMAL) | `ZombieIdleLoop@32` | 1 - speed_fraction |
| Attack windup | `PunchCross@24` or `MeleeHook@11` | windup fraction |
| Death (action=2) | `Death@57` | 1.0 (one-shot, no loop) |
| Ragdoll (state=RAGDOLL) | none — let physics own it | 0.0 |
| Crawl (both legs severed) | `Crawl@41` | 1.0 |

**Step 2: Write the overlay class**

```typescript
// content/creatures/zombie/anim-overlay.ts

import * as THREE from 'three'
import type { VrmLike } from '@schizo/client/def'  // or import type from avatar.ts
import { AnimState, AnimAction, type EntityInst, type SimWorld } from '@schizo/engine'

/**
 * Per-entity animation mixer that overlays animlib clips on the retargeted
 * procgen pose. Runs after AvatarSync.retarget() — it OVERWRITES bone
 * rotations with clip rotations, weighted by intent.
 *
 * The procgen rig is the authority: it drives the root, feet, and physics.
 * Clips add authored flavor — arm swing, head bob, torso lean — that reads
 * better than pure procedural for a CHARACTER but can't replace the
 * physical correctness of the doll.
 */

// Clip name → index in animlib.glb (verified by inspect-glb.ts)
export const CLIP = {
  ZOMBIE_WALK: 'ZombieWalk@32',
  ZOMBIE_WALK2: 'ZombieWalk2@70',
  ZOMBIE_IDLE: 'ZombieIdleLoop@32',
  ZOMBIE_SCRATCH: 'ZombieScratch@43',
  ZOMBIE_RISE: 'ZombieRise@81',
  ZOMBIE_YELL: 'ZombieYell@89',
  DEATH: 'Death@57',
  CRAWL: 'Crawl@41',
  HIT_HEAD: 'HitHead@10',
  HIT_CHEST: 'HitChest@8',
  PUNCH_CROSS: 'PunchCross@24',
  MELEE_HOOK: 'MeleeHook@11',
} as const

// Tunables
const WALK_SPEED_THRESHOLD = 0.3  // m/s — below this, idle clip
const BLEND_TIME = 0.3            // s — crossfade between clips
const DEATH_BLEND_TIME = 0.15     // s — fast into death
const RAGDOLL_BLEND = 0.0         // clips off during ragdoll — physics owns it

export interface OverlayInst {
  mixer: THREE.AnimationMixer
  clips: Map<string, THREE.AnimationClip>
  current: THREE.AnimationAction | null
  speed: number
  // Per-bone blend weights (0 = pure procgen, 1 = pure clip)
  // Keyed by bone name, applied after retarget
}

export class ZombieAnimOverlay {
  private instances = new Map<number, OverlayInst>()
  private clipCache: Map<string, THREE.AnimationClip> | null = null
  private clipLoadPromise: Promise<Map<string, THREE.AnimationClip>> | null = null

  /**
   * Load animlib.glb once, extract all clips into a name→clip map.
   * Called lazily on first zombie bind.
   */
  private async loadClips(): Promise<Map<string, THREE.AnimationClip>> {
    if (this.clipCache) return this.clipCache
    if (this.clipLoadPromise) return this.clipLoadPromise

    this.clipLoadPromise = (async () => {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
      // Import the animlib URL — must be passed in from view.ts via ?url
      // This is the one place that needs the asset URL.
      const loader = new GLTFLoader()
      const url = (globalThis as any).__zombie_animlib_url
      if (!url) throw new Error('animlib.glb URL not set — call setAnimLibUrl() from view.ts')
      const gltf = await loader.loadAsync(url)
      const clips = new Map<string, THREE.AnimationClip>()
      for (const clip of gltf.animations) {
        clips.set(clip.name, clip)
      }
      this.clipCache = clips
      return clips
    })()

    return this.clipLoadPromise
  }

  /** Set the animlib.glb URL (called once from view.ts at module init). */
  animLibUrl = ''
  setAnimLibUrl(url: string): void {
    this.animLibUrl = url
    ;(globalThis as any).__zombie_animlib_url = url
  }

  /** Bind a zombie entity's overlay mixer. */
  async bind(entityId: number, scene: THREE.Object3D): Promise<void> {
    const clips = await this.loadClips()
    const mixer = new THREE.AnimationMixer(scene)
    this.instances.set(entityId, {
      mixer,
      clips,
      current: null,
      speed: 0,
    })
  }

  /** Drop an entity's overlay. */
  drop(entityId: number): void {
    this.instances.delete(entityId)
  }

  /** Per-frame: read intent, select/blend clips, advance mixer. */
  frame(world: SimWorld, ent: EntityInst, dt: number): void {
    const inst = this.instances.get(ent.id)
    if (!inst) return

    // Read intent (same lanes the rig reads)
    const state = ent.animState
    const action = ent.animAction
    const actionSeq = ent.animActionSeq
    const speed = Math.sqrt(ent.vel[0] * ent.vel[0] + ent.vel[2] * ent.vel[2])

    // RAGDOLL: clips off, physics owns the body
    if (state === AnimState.RAGDOLL) {
      if (inst.current) {
        inst.current.setEffectiveWeight(0)
        inst.current = null
      }
      inst.mixer.update(dt)
      return
    }

    // Select the base locomotion clip
    let baseClipName: string
    let timeScale = 1.0
    if (speed > WALK_SPEED_THRESHOLD) {
      baseClipName = CLIP.ZOMBIE_WALK
      timeScale = Math.min(2.0, speed / 1.5)  // scale playback with speed
    } else {
      baseClipName = CLIP.ZOMBIE_IDLE
      timeScale = 1.0
    }

    // Crossfade to the new base clip if needed
    const targetClip = inst.clips.get(baseClipName)
    if (targetClip && (!inst.current || inst.current.getClip().name !== baseClipName)) {
      const newAction = inst.mixer.clipAction(targetClip)
      newAction.setEffectiveTimeScale(timeScale)
      if (inst.current) {
        newAction.reset().fadeIn(BLEND_TIME)
        inst.current.fadeOut(BLEND_TIME)
      } else {
        newAction.reset().play()
      }
      inst.current = newAction
    } else if (inst.current) {
      inst.current.setEffectiveTimeScale(timeScale)
    }

    // One-shot actions (death, attack, flinch) as overlay clips
    // These are handled via a secondary action on the mixer
    // (THREE.AnimationMixer supports multiple concurrent actions with weights)
    // For the initial implementation, death is the critical one-shot:
    if (action === AnimAction.FLINCH_BASE || (action >= 8 && action <= 31)) {
      // Flinch: brief overlay of HitHead/HitChest
      // (implementation: secondary action with short fade)
    }

    inst.mixer.update(dt)
  }
}
```

**Step 3: Verify it compiles**

Run: `npx tsc --noEmit`

---

### Task 5: Wire zombie GLB skins into the zombie view def

**Objective:** Update `content/creatures/zombie/view.ts` to use the GLB models as avatars instead of (or alongside) the prim rig. Select between the 4 zombie types based on entity spawn params or id hash.

**Files:**
- Modify: `content/creatures/zombie/view.ts`
- Modify: `site/assets.d.ts` (add `*.glb?url` if not present — already exists!)

**Step 1: Import the GLB assets**

```typescript
// content/creatures/zombie/view.ts

import { pawnView } from '@schizo/body'
import { AnimAction } from '@schizo/engine'
import attack1Url from './attack1.mp3?url'
import deathUrl from './death.mp3?url'
import hurtUrl from './hurt.mp3?url'
import animLibUrl from '../../animlib.glb?url'
import normalZombieUrl from './NormalZombie.glb?url'
import superZombieUrl from './SuperZombie.glb?url'
import tankZombieUrl from './TankZombie.glb?url'
import tinyZombieUrl from './TinyZombie.glb?url'
import { ZOMBIE_BONE_MAP } from './bone-map'
import type { ViewDef } from '@schizo/client/def'
```

**Step 2: Select zombie type by morph or spawn param**

```typescript
/**
 * Pick a zombie GLB skin from the entity's morph.
 * The morph drives body proportions (ADR 0007), and the skin follows:
 * tall+girthy → Tank, tall+thin → Super, short → Tiny, else → Normal.
 *
 * This is a RENDER choice — the sim body (capsule, mass, doll) is unchanged.
 * The GLB mesh drapes over the same prim skeleton regardless of which
 * skin is selected, so the hit zones, dismemberment and reach all read
 * off the real body.
 */
function zombieSkinOf(morph): string {
  const h = morph?.height ?? 1
  const g = morph?.girth ?? 1
  if (g > 1.2 && h > 1.0) return tankZombieUrl
  if (h > 1.15) return superZombieUrl
  if (h < 0.85) return tinyZombieUrl
  return normalZombieUrl
}
```

**Step 3: Update the view def**

The challenge: `ViewDef.avatar` takes a static `src`, but we need per-entity selection. The existing `AvatarSync` reads `view.avatar.src` per entity. We need to override `src` per entity.

**Approach:** Use the existing `?avatar=` URL mechanism — `site/main.ts` can swap `worldViews.zombie.avatar` at startup. But we need per-entity selection, not per-def.

**Better approach:** The `morph` is available on `EntityInst.morph`, and `AvatarSync` reads it at bind time. We can extend the `AvatarSkin` to accept a function `src: (morph) => string` — but that's a framework change.

**Simplest content-only approach:** Since all 4 zombie GLBs share the same skeleton, we can load ALL 4 as templates and select at bind time. But `ViewDef.avatar` is a static def-level field. 

**The real answer:** We need a small framework extension — either:
1. `AvatarSkin.src` accepts a function `(morph: BodyMorph) => string` 
2. Or a new `ViewDef.avatar.srcFn` field
3. Or we register 4 separate view defs (`zombie_normal`, `zombie_tank`, etc.)

**Option 3 is cleanest and stays in content:** Register 4 zombie variants in the manifest, each with a different GLB avatar. The sim `entity.ts` stays one def; the view layer picks the right one via a content-level dispatch. But the manifest maps by def NAME, and the sim only knows `zombie`.

**Revised approach — content-level avatar swap:** The zombie `view.ts` exports a `ViewDef` whose `avatar.src` is a placeholder. A thin content-level hook in `site/main.ts` (or a content kit) swaps the avatar per entity based on morph, using the same pattern `?avatar=` already uses.

**Actually, the simplest path:** Just use `normalZombieUrl` as the default `avatar.src` for ALL zombies initially. The morph already makes them look different (the GLB is fitted to the body height). Later tasks add per-type selection. This gets the pipeline working end-to-end first.

```typescript
export default {
  ...base,
  rig: {
    ...base.rig!,
    moves: [],
    signature: true,
    bones: {
      ...base.rig!.bones,
      eyeL: { ...base.rig!.bones.eyeL, color: 0xff2a2a },
      eyeR: { ...base.rig!.bones.eyeR, color: 0xff2a2a },
    },
  },
  // GLB mesh skin — draped over the posed prim skeleton like a VRM avatar.
  // The bone map connects prim bones to the GLB's VRM-named skeleton.
  avatar: {
    src: normalZombieUrl,
    boneMap: ZOMBIE_BONE_MAP,  // VRM normalized → GLB node names
  },
  audio: {
    attack: { src: attack1Url, refDistance: 8, volume: 0.8, onAction: 1 },
    death: { src: deathUrl, refDistance: 12, volume: 0.9, onAction: 2 },
    hurt: { src: hurtUrl, refDistance: 6, volume: 0.75, onAction: FLINCH_IDS },
  },
} satisfies ViewDef
```

**Step 4: Run typecheck**

Run: `npx tsc --noEmit`

---

### Task 6: Make AvatarSync work with non-VRM GLB avatars

**Objective:** The existing `AvatarSync` uses `parseVrm` which registers the `VRMLoaderPlugin`. For plain GLB files, we need a different loader path. The cleanest approach is to make `AvatarSync` accept an injectable loader (it already has one: `VrmLoader = (src) => Promise<VrmLike>`).

**Files:**
- Modify: `content/creatures/zombie/view.ts` (or a new content kit file)
- Read: `packages/client/src/render/avatar.ts` (the `makeSharedVrmLoader` and `defaultLoader`)

**Step 1: Understand the injection seam**

`AvatarSync` constructor:
```typescript
constructor(
  private scene: THREE.Scene,
  private views: Views,
  private rig: RigRenderer,
  private loader: VrmLoader = defaultLoader,  // injectable!
)
```

The `defaultLoader` is `makeSharedVrmLoader()` which uses `parseVrm` (VRMLoaderPlugin). But the constructor accepts any `VrmLoader` — a function `(src: string) => Promise<VrmLike>`.

**Step 2: Create a content-level GLB loader for zombies**

The zombie `view.ts` can't directly inject the loader into `AvatarSync` (that's constructed in `createSchizoApp`). But we can create a custom `VrmLike` via a content-level module that the app wires up.

**The framework seam:** `createSchizoApp` in `packages/client/src/createApp.ts` constructs `AvatarSync`. We need to check if it accepts a custom loader. If not, this is the one framework change needed.

**Step 3: Check createApp.ts**

Read `packages/client/src/createApp.ts` to find how `AvatarSync` is constructed and whether the loader is injectable from content.

If `AvatarSync` uses the `defaultLoader` and there's no injection seam from content, we need a minimal framework change:
- Add an option to `SchizoAppOptions` like `avatarLoader?: VrmLoader` 
- Or: detect non-`.vrm` file extensions and use a GLB loader automatically

**The cleanest framework change (minimal):** In `parseVrm` or `defaultLoader`, check the file extension. If `.glb` (not `.vrm`), use a plain `GLTFLoader` + the zombie adapter instead of `VRMLoaderPlugin`. This is a ~10-line change in `avatar.ts`.

```typescript
// In avatar.ts, modify parseVrm or makeSharedVrmLoader:
const parseGlb = async (src: string): Promise<VrmTemplate> => {
  const [{ GLTFLoader }, SkeletonUtils] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/utils/SkeletonUtils.js'),
  ])
  const loader = new GLTFLoader()
  const gltf = await loader.loadAsync(src)
  // Wrap as VrmTemplate — no VRM humanoid, use raw nodes
  return { vrm: makeGlbVrmLike(gltf.scene), mod: null, SkeletonUtils }
}
```

**Step 4: Implement the GLB detection in the loader**

In `makeSharedVrmLoader`, branch on file extension:
```typescript
export const makeSharedVrmLoader = (parse: (src: string) => Promise<VrmTemplate> = parseVrm): VrmLoader => {
  const templates = new Map<string, Promise<VrmTemplate>>()
  return async (src) => {
    // ... existing cache logic ...
    const isGlb = src.endsWith('.glb') || src.endsWith('.gltf')
    const tpl = isGlb ? parseGlb(src) : parse(src)
    // ... rest is the same: clone, build humanoid, etc.
  }
}
```

**This is the one framework edit** — and it's a natural extension: the avatar system already handles VRM; adding GLB support is a file-extension branch in the loader. The retarget, hip offset, and gear scale all work on the `VrmLike` interface, which the GLB adapter satisfies.

**Step 5: Run typecheck and verify**

Run: `npx tsc --noEmit && npm run check`

---

### Task 7: Integrate the AnimationMixer overlay into the render loop

**Objective:** Run the `ZombieAnimOverlay` after `AvatarSync.retarget()` each frame, so clip rotations overlay the procgen pose.

**Files:**
- Modify: `packages/client/src/createApp.ts` (or a content-level hook)
- Read: `packages/client/src/createApp.ts` to find the render loop

**Step 1: Find the render loop order**

The app's frame loop calls (in order):
1. `rig.frame()` — poses prim bones
2. `avatar.frame()` — retargets prim bones → avatar bones  
3. `audio.frame()` — audio
4. `renderer.render()` — draws

The overlay needs to run BETWEEN step 2 and step 4 — after retarget writes bone rotations, before the mesh draws.

**Step 2: Wire the overlay**

The overlay is a content-level system (lives in `content/creatures/zombie/`). The app needs to call it per frame. Two approaches:

**A. Content hook:** If `createSchizoApp` exposes a `postAvatarFrame` hook (it doesn't yet), content can register a callback. This is a small framework addition.

**B. Frame callback on ViewDef:** Add an optional `ViewDef.onFrame?: (world, ent, dt) => void` that runs after avatar retarget. This is the cleanest seam.

**C. Monkey-patch from content:** `site/main.ts` can wrap the app's frame function and call the overlay. This is hacky but stays in content/site.

**Recommended: Option B** — add `ViewDef.onFrame` as a new optional hook. This is a small, clean framework addition that any content can use for per-entity render-side logic.

```typescript
// In def.ts, add to ViewDef:
onFrame?: (ctx: { world: SimWorld; ent: EntityInst; dt: number }) => void
```

Then in `createApp.ts`, after `avatar.frame()`:
```typescript
for (const ent of world.entities.values()) {
  const view = views[ent.defName]
  if (view?.onFrame) view.onFrame({ world, ent, dt })
}
```

**Step 3: Wire the zombie overlay**

In `content/creatures/zombie/view.ts`:
```typescript
import { ZombieAnimOverlay } from './anim-overlay'

const overlay = new ZombieAnimOverlay()
overlay.setAnimLibUrl(animLibUrl)

export default {
  ...base,
  rig: { ... },
  avatar: { src: normalZombieUrl, boneMap: ZOMBIE_BONE_MAP },
  onFrame: ({ world, ent, dt }) => overlay.frame(world, ent, dt),
  audio: { ... },
} satisfies ViewDef
```

**Step 4: Run typecheck**

Run: `npx tsc --noEmit && npm run check`

---

### Task 8: Add per-entity zombie type selection (4 GLB skins)

**Objective:** Select between Normal/Super/Tank/Tiny zombie GLBs based on the entity's morph.

**Files:**
- Modify: `content/creatures/zombie/view.ts`
- Modify: `packages/client/src/render/avatar.ts` (if per-entity src selection needs a framework seam)

**Step 1: The problem**

`ViewDef.avatar.src` is a static string per def. All zombies use the same `zombie` def. We need per-entity skin selection.

**Step 2: Solutions (in order of preference)**

**A. AvatarSkin.src as function:** Change `AvatarSkin.src` to accept `string | ((morph: BodyMorph) => string)`. In `AvatarSync.bind()`, resolve it: if function, call with `ent.morph`.

This is a ~3-line framework change in `avatar.ts`:
```typescript
// In AvatarSkin interface:
src: string | ((morph: BodyMorph) => string)

// In bind():
const src = typeof skin.src === 'function' ? skin.src(ent.morph) : skin.src
```

**B. Register 4 view defs:** `zombie_normal`, `zombie_tank`, etc. But the sim only has one `zombie` def, and the manifest maps by sim def name. Would need sim-level variant dispatch.

**C. Content-level avatar swap in main.ts:** `site/main.ts` could post-process the views map per entity. But main.ts runs once at startup, not per entity.

**Recommended: Option A** — make `AvatarSkin.src` accept a function. It's the smallest change and the most natural (the avatar already reads `ent.morph` for fit scaling).

**Step 3: Implement src function support**

In `packages/client/src/render/avatar.ts`:
1. Update `AvatarSkin.src` type: `src: string | ((morph: BodyMorph) => string)`
2. In `bind()`: `const src = typeof skin.src === 'function' ? skin.src(ent.morph) : skin.src`
3. The rest of `bind()` uses `src` unchanged.

In `content/creatures/zombie/view.ts`:
```typescript
avatar: {
  src: (morph) => {
    const h = morph.height ?? 1
    const g = morph.girth ?? 1
    if (g > 1.2 && h > 1.0) return tankZombieUrl
    if (h > 1.15) return superZombieUrl
    if (h < 0.85) return tinyZombieUrl
    return normalZombieUrl
  },
  boneMap: ZOMBIE_BONE_MAP,
},
```

**Step 4: Run typecheck and verify**

Run: `npx tsc --noEmit && npm run check`

---

### Task 9: Implement death clip + ragdoll blend transition

**Objective:** When a zombie dies (health hits 0), play the `Death@57` clip as a one-shot that transitions into the ragdoll. The clip provides the initial collapse; the doll physics takes over as the body goes limp.

**Files:**
- Modify: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Understand the death sequence**

From `entity.ts`:
```typescript
if (wasAlive && st.health === 0) {
  ctx.triggerAnim(2)  // AnimAction 2 = death
  dollCrash(ctx, st, { deadTicks: st.t.RESPAWN_TICKS, wound: zone })
}
```

So `AnimAction=2` fires on the same tick the doll enters ragdoll mode. The rig sets `AnimState.RAGDOLL`. The overlay sees:
1. `action=2` (the one-shot trigger)
2. `state=RAGDOLL` (the doll owns the body)

**Step 2: The blend strategy**

The death clip should play for the first ~0.5s of the collapse, then fade out as the ragdoll physics takes over. This is a time-based blend:

```
weight = 1.0 at t=0 (clip owns the collapse)
weight fades to 0 over 0.5s (physics takes over)
```

But the rig's `ragBlend` already eases the doll blend from 0→1 over the crash. So the overlay can read `rig.ragdollBlendOf(ent.id)` and set `clip_weight = 1 - ragBlend` — as the doll takes over, the clip fades out.

**Step 3: Implement death one-shot**

```typescript
// In ZombieAnimOverlay.frame():
// Detect death action edge
if (action === 2 && inst.lastAction !== 2) {
  const deathClip = inst.clips.get(CLIP.DEATH)
  if (deathClip) {
    const deathAction = inst.mixer.clipAction(deathClip)
    deathAction.setLoop(THREE.LoopOnce, 1)
    deathAction.clampWhenFinished = true
    deathAction.reset().play()
    inst.deathAction = deathAction
  }
}

// Fade death clip out as ragdoll takes over
if (inst.deathAction) {
  const ragBlend = rig.ragdollBlendOf(ent.id)  // 0→1 as doll takes over
  inst.deathAction.setEffectiveWeight(1 - ragBlend)
  if (ragBlend >= 0.95) {
    inst.deathAction.stop()
    inst.deathAction = null
  }
}
```

**Step 4: Run typecheck**

Run: `npx tsc --noEmit`

---

### Task 10: Implement zombie rise clip for the respawn

**Objective:** When a dead zombie stands back up (`RESPAWN_TICKS` expires), play the `ZombieRise@81` clip as the body transitions from ragdoll back to standing.

**Files:**
- Modify: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Understand the rise**

The doll's get-up sequence handles the physical transition from ragdoll to standing. The `ZombieRise@81` clip would overlay during this transition, making the rise look authored rather than procedural.

**Step 2: Detect the ragdoll→normal edge**

```typescript
// Track previous state per entity
if (inst.prevState === AnimState.RAGDOLL && state === AnimState.NORMAL) {
  // Rise edge
  const riseClip = inst.clips.get(CLIP.ZOMBIE_RISE)
  if (riseClip) {
    const riseAction = inst.mixer.clipAction(riseClip)
    riseAction.setLoop(THREE.LoopOnce, 1)
    riseAction.clampWhenFinished = true
    riseAction.reset().play()
    inst.riseAction = riseAction
  }
}
inst.prevState = state
```

**Step 3: Fade the rise clip as the get-up completes**

The rig's `ragBlend` eases from 1→0 as the body stands. Use `1 - ragBlend` as the rise clip weight (inverse of death: the clip is strong at the start, fades as the body is fully up).

Actually, the rise clip should be strong as the body is GETTING UP and fade when it's fully standing. So `weight = ragBlend` (strong while ragdoll blend is high, fades as it goes to 0).

**Step 4: Run typecheck**

Run: `npx tsc --noEmit`

---

### Task 11: Implement attack windup clip overlay

**Objective:** When a zombie enters its swipe windup, overlay the `PunchCross@24` or `MeleeHook@11` clip to give the arms an authored windup motion.

**Files:**
- Modify: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Understand the attack**

From `entity.ts`:
```typescript
if (st.windup > 0) holdAttack(ctx)
// ...
if (inRange && st.swipeCd === 0 && st.windup === 0) {
  st.windup = SWIPE_WINDUP  // 24 ticks = 0.4s
  ctx.triggerAnim(1)  // attack action
}
```

`AnimAction=1` fires at windup start. The windup lasts 24 ticks (0.4s).

**Step 2: Play the attack clip as a one-shot**

```typescript
if (action === 1 && inst.lastAction !== 1) {
  const attackClip = inst.clips.get(CLIP.PUNCH_CROSS)
  if (attackClip) {
    const attackAction = inst.mixer.clipAction(attackClip)
    attackAction.setLoop(THREE.LoopOnce, 1)
    attackAction.clampWhenFinished = false
    attackAction.reset().play()
    inst.attackAction = attackAction
  }
}
```

**Step 3: Blend with the reach overlay**

The existing procgen reach overlay (`ARMS_OUT` in entity.ts) drives the arms forward during windup. The clip provides a punching motion. The blend: the clip adds the swing, the procgen adds the forward reach. They compose because the clip targets the same bones but with different rotation targets.

For the initial implementation, let the clip play at full weight during windup and fade out after the swipe lands. The procgen reach overlay still runs (it's on the doll motors, not the rig angles).

**Step 4: Run typecheck**

Run: `npx tsc --noEmit`

---

### Task 12: Implement walk clip speed scaling and idle/walk blend

**Objective:** Scale the walk clip's playback speed with the zombie's actual velocity, and crossfade between idle and walk clips based on speed.

**Files:**
- Modify: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Speed-scaled playback**

The zombie has three movement speeds:
- `SHAMBLE_SPEED = 0.9` (wander)
- `LURCH_SPEED = 2.6` (hunting)
- `LUNGE_SPEED = 3.6` (attack windup)

The walk clip should play faster when the zombie moves faster. `timeScale = speed / referenceSpeed` where `referenceSpeed` is the speed the clip was authored at (~1.5 m/s for a zombie walk).

**Step 2: Already partially implemented in Task 4**

The base clip selection already does:
```typescript
if (speed > WALK_SPEED_THRESHOLD) {
  baseClipName = CLIP.ZOMBIE_WALK
  timeScale = Math.min(2.0, speed / 1.5)
}
```

**Step 3: Add smooth speed transitions**

The timeScale shouldn't snap — ease it:
```typescript
inst.targetTimeScale = Math.min(2.0, speed / 1.5)
inst.timeScale = THREE.MathUtils.lerp(inst.timeScale, inst.targetTimeScale, dt * 5)
inst.current?.setEffectiveTimeScale(inst.timeScale)
```

**Step 4: Add walk2 variety**

Use `ZombieWalk2@70` for some zombies (entity id hash) to add gait variety:
```typescript
const walkClip = (ent.id % 2 === 0) ? CLIP.ZOMBIE_WALK : CLIP.ZOMBIE_WALK2
```

**Step 5: Run typecheck**

Run: `npx tsc --noEmit`

---

### Task 13: Handle the clip-procgen blend weight per body region

**Objective:** Not all bones should take the clip equally. The legs should follow procgen more (for foot contact), while the arms/torso can take the clip more (for authored flavor). And severed limbs must follow physics entirely.

**Files:**
- Modify: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Regional blend weights**

```typescript
const BLEND_WEIGHTS: Record<string, number> = {
  // Upper body: clip-led (authored arm swing, torso lean)
  head: 0.7,
  neck: 0.7,
  chest: 0.6,
  spine: 0.5,
  hips: 0.3,      // hips follow procgen for root motion
  // Arms: clip-led (the whole point)
  'upper_arm.L': 0.8,
  'lower_arm.L': 0.8,
  'hand.L': 0.7,
  'upper_arm.R': 0.8,
  'lower_arm.R': 0.8,
  'hand.R': 0.7,
  // Legs: procgen-led (foot contact, ground plant)
  'upper_leg.L': 0.3,
  'lower_leg.L': 0.3,
  'foot.L': 0.2,
  'upper_leg.R': 0.3,
  'lower_leg.R': 0.3,
  'foot.R': 0.2,
}
```

**Step 2: Severed limbs**

Read the doll's `severed` list (replicated) and set clip weight to 0 for those bones:
```typescript
// If a limb is severed, the doll owns it — clip weight = 0
const severed = ent.severed  // or read from animFlags/state
if (severed.includes('shoulderL')) {
  // Left arm bones: weight 0
}
```

**Step 3: Implement per-bone blend**

The `AnimationMixer` doesn't natively support per-bone blend weights for a single action. Options:

**A. Use clip tracks:** Split clips into per-bone-group tracks (upper body, lower body) and set per-track weights. This requires pre-processing the clips at load time.

**B. Post-mix override:** After `mixer.update()`, for each bone with weight < 1, lerp back toward the retargeted procgen rotation:
```typescript
// After mixer.update():
for (const [boneName, w] of Object.entries(BLEND_WEIGHTS)) {
  if (w >= 1.0) continue
  const node = scene.getObjectByName(boneName)
  const procgenRot = savedRotations.get(boneName)  // saved before mixer.update
  node.quaternion.slerpQuaternions(node.quaternion, procgenRot, 1 - w)
}
```

This requires saving the procgen rotations before the mixer runs, then blending back.

**Recommended: Option B** — simpler, no clip preprocessing, and the blend is explicit.

**Step 4: Run typecheck**

Run: `npx tsc --noEmit`

---

### Task 14: Content stamp, goldens, and full verification

**Objective:** Run all checks, re-stamp CONTENT, and verify nothing is broken.

**Files:**
- Modify: `site/config.ts` (CONTENT stamp)

**Step 1: Run the check suite**

```bash
npm run check
```

This will:
- Verify determinism rules (no `Math.sin`/`Date.now` in sim code — our changes are view-only)
- Verify portability (content imports only `@schizo/*` + siblings)
- Recompute the CONTENT stamp

**Step 2: Paste the new stamp**

```bash
# npm run check prints the new stamp; paste it:
# Edit site/config.ts: export const CONTENT = '<new-stamp>'
```

**Step 3: Run all tests**

```bash
npm test
npm run typecheck
npm run check
```

**Step 4: Verify goldens**

The golden tests pin byte-exact poses. Our changes are:
- **View-only** (avatar + overlay are render domain, not sim)
- The prim rig still runs identically (the avatar retargets FROM it)
- The `signature: true` flag is already set on the zombie

The goldens should NOT change because:
- The prim rig's pose computation is unchanged
- The avatar retarget is a render-side operation not hashed
- The animation mixer is render-side

If goldens DO change, it means a sim file was accidentally touched — investigate.

**Step 5: Run the build**

```bash
npm run build
```

**Step 6: Visual verification (CRITICAL)**

```bash
npm run dev
```

Open in a WebGPU browser and verify:
- [ ] Zombies appear with GLB mesh skins (not prim capsules)
- [ ] Walk animation blends with procedural gait
- [ ] Death triggers death clip → ragdoll transition
- [ ] Dismemberment still works (severed limbs follow physics, not clip)
- [ ] Horde LOD still works (far zombies don't animate clips — performance)
- [ ] Different zombie types appear (Normal/Super/Tank/Tiny based on morph)

---

### Task 15: LOD for the animation overlay (performance)

**Objective:** Skip the animation mixer for far zombies (past the rig LOD gate) to keep the horde affordable. The clip overlay is render-side cost on top of the rig.

**Files:**
- Modify: `content/creatures/zombie/anim-overlay.ts`

**Step 1: Reuse the rig's distance band**

The rig already bands by distance (RIG_LOD_NEAR=25m, RIG_LOD_FAR=50m). The overlay should:
- **Near (0-25m):** Full clip overlay
- **Mid (25-50m):** Simplified — only base locomotion clip, no one-shots
- **Far (50m+):** Skip entirely — procgen pose only (the avatar still retargets, but no clip overlay)

**Step 2: Implement the gate**

```typescript
// In ZombieAnimOverlay.frame():
const dist = distanceTo(ent, camera)  // or reuse rig's band
if (dist > RIG_LOD_FAR) {
  // Skip overlay entirely — just advance the mixer clock to keep sync
  inst.mixer.update(dt)
  return
}
if (dist > RIG_LOD_NEAR) {
  // Mid band: only base locomotion, no one-shots
  // Skip death/attack/rise one-shot logic
}
```

**Step 3: Run performance test**

```bash
# Open ?horde=400 and check FPS
npm run dev
# Open localhost:5173/?horde=400
```

**Step 4: Run typecheck**

Run: `npx tsc --noEmit && npm run check`

---

## Files Likely to Change

### Content (safe zone)
| File | Action | Purpose |
|---|---|---|
| `content/creatures/zombie/bone-map.ts` | Create | VRM→GLB bone name mapping |
| `content/creatures/zombie/avatar-adapter.ts` | Create | VrmLike wrapper for plain GLB |
| `content/creatures/zombie/zombie-loader.ts` | Create | GLB load + cache + clone |
| `content/creatures/zombie/anim-overlay.ts` | Create | AnimationMixer overlay system |
| `content/creatures/zombie/view.ts` | Modify | Add avatar, onFrame hook, animlib URL |
| `content/creatures/zombie/entity.ts` | **No change** | The brain is unchanged |
| `content/animlib.glb` | Already added | Animation library asset |
| `content/creatures/zombie/*.glb` | Already added | 4 zombie mesh skins |

### Framework (needs guard approval)
| File | Action | Purpose |
|---|---|---|
| `packages/client/src/render/avatar.ts` | Modify | GLB extension support in loader; `src` as function |
| `packages/client/src/def.ts` | Modify | Add `onFrame` hook to `ViewDef` |
| `packages/client/src/createApp.ts` | Modify | Call `onFrame` after avatar retarget |

### Site
| File | Action | Purpose |
|---|---|---|
| `site/config.ts` | Modify | CONTENT re-stamp |

---

## Tests / Validation

| What | How | Expected |
|---|---|---|
| Type check | `npx tsc --noEmit` | No errors |
| Determinism/portability | `npm run check` | Green + new stamp printed |
| Full test suite | `npm test` | All pass (goldens unchanged) |
| Build | `npm run build` | Succeeds |
| Visual: zombie mesh | `npm run dev` + look | GLB skins visible, not prims |
| Visual: walk blend | Look at moving zombie | Clip + procgen gait blend smoothly |
| Visual: death | Kill a zombie | Death clip → ragdoll transition |
| Visual: dismemberment | Shoot a limb | Severed limb follows physics |
| Visual: horde LOD | `?horde=400` | Far zombies skip clips, FPS holds |
| Visual: 4 types | Look at crowd | Normal/Super/Tank/Tiny visible |

---

## Risks, Tradeoffs, and Open Questions

### Risks

1. **Clip-procgen fight on the legs.** The walk clip's leg motion may fight the procgen foot-plant IK. Mitigation: low blend weight on legs (0.2-0.3) and high weight on arms/torso. If feet slide, drop leg clip weight to 0.

2. **Performance at horde scale.** 200 AnimationMixers + 200 avatar retargets is significant. The rig LOD already strides far zombies; the overlay must skip entirely past 50m. The animlib is 6.9MB — loading it once and sharing clips is fine, but 200 mixers each with active actions is real cost. Mitigation: LOD gate (Task 15), and consider sharing a single mixer clock for far zombies.

3. **Hip offset for non-VRM GLBs.** The `AvatarSync` hip offset correction measures VRM hip-to-sole height. For plain GLBs, the measurement should still work (it uses `Box3.setFromObject`), but the GLB's bind pose proportions may differ. Needs visual verification.

4. **Golden test impact.** The goldens test the prim rig's pose output, not the avatar. Since we don't touch the rig, goldens should be safe. But if `npm run check` detects the framework changes to `avatar.ts`/`def.ts` as sim-affecting, it may demand a restamp. The restamp is expected and harmless.

5. **Dismemberment with GLB mesh.** The existing VRM dismemberment issue (rotation-only retarget keeps severed parts attached) applies to the zombie GLBs too. The retarget is rotation-only, so a severed arm's bone rotates but the mesh stays attached. This is a known limitation documented in the engine workflow skill. Fixing it requires a mesh-splitting solution (future work, out of scope for this plan).

### Tradeoffs

- **Authored vs procedural:** The hybrid blend gives us authored flavor (smoother arm swings, better death collapses) while keeping physical correctness (foot contact, hit reactions, ragdoll). The tradeoff is complexity — two animation systems running simultaneously.
- **4 GLB files vs 1:** Loading 4 different zombie meshes adds ~3.5MB total. They share the same skeleton, so SkeletonUtils.clone shares geometry/materials. The mesh variety is worth the bandwidth.
- **Framework changes vs content-only:** This plan requires 3 small framework edits (GLB loader support, `src` function, `onFrame` hook). The alternative — a completely separate render system in content — would duplicate the retarget logic and be harder to maintain. The framework changes are natural extensions of existing seams.

### Open Questions

1. **Should the overlay use `AnimationMixer` or a custom blend?** `AnimationMixer` is battle-tested but doesn't support per-bone blend weights natively. The post-mix lerp (Task 13, Option B) is simpler but slightly hacky. If per-bone control is critical, consider splitting clips into upper/lower body tracks at load time.

2. **Should the animlib clips be preprocessed?** The 116 clips target all 162 channels (all bones). We could strip clips to only the bones we want (upper body only for walk, full body for death). This reduces per-frame cost but adds load-time processing. Defer unless performance demands it.

3. **How to handle the `ZombieYell@89` clip?** It could play as an idle break (occasionally a zombie yells). This is flavor — add it as a low-probability idle break after the core system works.

4. **Should the crawl clip play when both legs are severed?** The procgen doesn't have a crawl state. Adding one would require a sim change (new AnimState). For now, the ragdoll handles legless zombies — they fall and the rise-again stands them back up. A crawl state is future work.

5. **Should we add a `?zombietype=` URL param for testing?** Like `?zombietype=tank` to force all zombies to use a specific GLB. This would help visual QA. Add it to `site/main.ts` alongside the existing `?avatar=` param.

---

## Execution Order

Tasks 1-3 are independent foundational pieces (bone map, adapter, loader).
Task 4 depends on 1-3 (the overlay uses the clips and the mixer).
Tasks 5-6 are the integration (wiring GLBs into the view + framework loader support).
Tasks 7-8 are the render loop integration and per-entity selection.
Tasks 9-13 are the clip behavior implementations (death, rise, attack, walk, blend).
Tasks 14-15 are verification and performance.

**Recommended parallel tracks:**
- Track A: Tasks 1, 2, 3, 5, 6 (GLB avatar pipeline)
- Track B: Tasks 4, 9, 10, 11, 12, 13 (animation overlay system)
- Track C: Task 7 (framework render loop hook — blocks B's integration)
- Task 14 (verification) runs after all others complete.
- Task 15 (LOD) runs after 14 passes.
