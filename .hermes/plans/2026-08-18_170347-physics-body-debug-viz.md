# Physics-body debug viz

> **For Hermes:** Implement later. Do not start until asked. Ponytail: smallest thing that shows collider vs mesh.

**Goal:** Toggle a wireframe of every live Rapier body so we can see when a VRM/clip pose is offset from the capsule/doll.

**Architecture:** Reuse `sampleBodyPose` + `geomHalfExtents` / `PrimGeom`. One `LineSegments` (or a few by shape) updated from `world.bodies`. Do **not** unhide `replacedEntities` prims (those are solid cel meshes and would double-draw the character). Off by default. Silent toast, not chat.

**Tech Stack:** Three.js WebGPU, existing `PrimPools` interpolation, `?physdebug` URL + a HUD setting.

---

## Why this exists

Clip playback on zombie VRMs can look hunched / facing-wrong while the sim doll is fine. Without seeing the capsule and doll parts, we guess. Wireframes in the **same interpolated pose the renderer already uses** answer “is the mesh off the body, or is the body itself wrong?”

## Non-goals

- No Rapier debug renderer (wasm dump, extra dep, wrong interpolation).
- No per-frame matrix rebuild when the overlay is off.
- No chat spam. No persist-ON across sessions (user: debug viz OFF by default).
- No joint/constraint drawing in v1.

## Approach

```
?physdebug  OR  settings key `physdebug` = '1'
        │
        ▼
 PhysDebug.frame(world, alpha)
   for each BodyRec (skip ghosted if we only care about tangible):
     sampleBodyPose(rec, alpha, pos, quat)
     write a wire unit-shape scaled to rec.geom
```

Shapes we already know how to size (`packages/client/src/render/pools.ts` `scaleFor`):

| geom | wire |
|---|---|
| box | unit box edges × `he*2` |
| sphere | low-seg sphere edges × `r*2` |
| capsule | reuse the same capsule geom the pool uses, `EdgesGeometry` |
| cylinder / cone | same |

One material: unlit cyan `0x66ffcc`, `depthTest: true` so it sits in the world.

Toggle:

- URL `?physdebug` — matches `?rigdebug` in `createApp.ts:174`.
- Setting `physdebug` via existing `readSetting` / `writeSetting` (`packages/client/src/ui/hud.ts`).
- Changing the setting: one toast (`phys debug on` / `off`). No chat.send.

`/debug redraw` is enough — no need for a new command if the URL/setting already gates `frame()`.

---

### Task 1: Stub `PhysDebug` that draws nothing when off

**Files:**
- Create: `packages/client/src/render/phys-debug.ts`
- Test: `site/test/phys-debug.test.ts` (or skip if no three in node — then a tiny `enabled` unit test only)

**Step 1:** Class with `enabled = false`, `frame()` early-returns.

```ts
export class PhysDebug {
  enabled = false
  constructor(private scene: THREE.Scene) {}
  frame(_world: SimWorld, _alpha: number): void {
    if (!this.enabled) return
  }
}
```

---

### Task 2: Build one EdgesGeometry per PrimGeom kind

**Files:**
- Modify: `packages/client/src/render/phys-debug.ts`

Reuse `makeGeometry` from pools or duplicate the 5-line switch. Wrap each in `THREE.EdgesGeometry`. One `LineSegments` per kind, instanced if easy — **ponytail: not instanced in v1**. A single merged `BufferGeometry` rebuilt when the body set changes (spawn/despawn), pose-only writes otherwise.

v1 even simpler: one `LineSegments` per **live body**, Map<bodyId, LineSegments>, add/remove on set change. 500 bodies is fine for a debug overlay (current HUD showed 527 bodies).

---

### Task 3: Pose each wire from `sampleBodyPose`

**Files:**
- Modify: `packages/client/src/render/phys-debug.ts`

Same `alpha` the pools use (`createApp` already has it). Copy pos/quat onto the line object. Apply `scaleFor(rec.geom)`.

Skip `rec.ghosted` by default (standing-doll ghosts would clutter). Optional later: show ghosts in dimmer magenta.

---

### Task 4: Wire into `createApp`

**Files:**
- Modify: `packages/client/src/createApp.ts` (next to `rig.debugPairing = urlParams.has('rigdebug')`)
- Export from `packages/client/src/index.ts` only if a test needs it

```ts
const physDebug = new PhysDebug(scene)
physDebug.enabled = urlParams.has('physdebug') || readSetting('physdebug') === '1'
// in the render tick, after pools.frame:
physDebug.frame(world, alpha)
```

---

### Task 5: Silent toggle

**Files:**
- Modify: content HUD / settings schema if one exists for debug flags
- Or: keep URL-only for v1 (ponytail default)

If a keybind: `KeyB` is taken. Prefer **no new key** — URL + a settings row under the existing debug/dev panel. On flip: toast, not chat.

---

## Verify

1. `localhost:5174/?net=match` — no wires.
2. `localhost:5174/?net=match&physdebug` — capsules/boxes outline every body, interpolated, no pop.
3. Walk up to a clip-emoting zombie: wire capsule should sit inside/under the mesh. If the mesh is 180° off, the wire still faces walk direction — that's the tell.
4. Kill one: doll parts appear as extra capsules/boxes for the linger, then vanish on despawn.
5. Toggle off: overlay gone, no leftover LineSegments in the scene.

## Risks

- 500 LineSegments = extra draws. Acceptable for debug. If it hurts the MS iGPU, merge later.
- Avatar `replacedEntities` hides solid prims — do not fight that. Wires are a separate pass.
- WebGPU `LineSegments` works with the current three r170+ stack (cursor brackets already use them in `aim.ts`).

## Open

- Show doll parts vs capsule only? v1 = all non-ghosted bodies.
- Persist last toggle? **No.** Off on every boot.
