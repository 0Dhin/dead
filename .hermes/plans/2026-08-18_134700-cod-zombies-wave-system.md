# COD Zombies-Style Wave System Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Transform the current continuous-flow director into a wave-based COD Zombies-style gameplay loop with progressive difficulty, kill tracking, points, and spawning 4 distinct zombie variants over waves.

**Architecture:** Extend the existing `director` entity with wave state. Modify spawn logic to use discrete wave rounds. Add HUD wave/points display. Wire all 4 zombie variants with progressive spawn rates.

**Tech Stack:** TypeScript, existing `@schizo/engine` entity framework, DOM HUD.

---

## Current Context

- **Normal zombie** (`zombie/`) walks correctly. Brain is 1054 lines, fully functional.
- **3 variant folders** (`tinyzombie/`, `tankzombie/`, `superzombie/`) with `.vrm` files and thin `makeZombie()` entities.
- **Director** runs continuous flow. No wave concept yet. Has a `killed: number` field already added.
- **HUD** has health/ammo/speed but no wave counter or points.
- **Manifests** already register `zombie-super`, `zombie-tank`, `zombie-tiny` in both sim and client.
- **Variants are NOT yet spawning** — director only spawns `zombie`.

---

## Wave Mechanics Design

```
Wave 1-4:  normals only, ramping count (10-20)
Wave 5-9:  normals + tanks start appearing
Wave 10-14: normals + tanks + supers
Wave 15+:  all 4 variants in mix
```

Each wave is discrete:
- Wave has a quota of zombies "due"
- Director spawns until quota is filled
- When ALL zombies are dead AND at least one player is alive → breather (5-8s) → next wave
- Points per kill: normal=10, tiny=20, tank=50, super=100
- Health refills to full each wave

---

### Task 1: Wave config in kit.ts

**Objective:** Add wave progression constants and variant spawn curves to the shared creatures kit.

**Files:**
- Modify: `content/creatures/kit.ts` (append after line 770)

**Step 1: Append wave config section to kit.ts**

Add this block at the end of `content/creatures/kit.ts`:

```typescript
// =====================================================================
// WAVE SYSTEM — COD Zombies-style discrete rounds
// =====================================================================

export interface WaveVariantConfig {
  defName: string
  points: number
  /** Returns how many of this variant appear at the given wave. */
  count(wave: number): number
}

export const WAVE_VARIANTS: WaveVariantConfig[] = [
  {
    defName: 'zombie',
    points: 10,
    count: (wave) => Math.min(40, 10 + wave * 2),
  },
  {
    defName: 'zombie-tiny',
    points: 20,
    count: (wave) => wave >= 5 ? Math.min(12, (wave - 4) * 2) : 0,
  },
  {
    defName: 'zombie-tank',
    points: 50,
    count: (wave) => wave >= 5 ? Math.min(6, Math.floor((wave - 4) * 0.6)) : 0,
  },
  {
    defName: 'zombie-super',
    points: 100,
    count: (wave) => wave >= 10 ? Math.min(3, Math.floor((wave - 9) * 0.4)) : 0,
  },
]

/** Ticks of quiet between waves (8s at 60fps). */
export const WAVE_PAUSE_TICKS = 480

/** First wave number. */
export const WAVE_START = 1

/** Health a pawn resets to each wave. */
export const WAVE_HEAL_HP = 100
```

**Step 2: Verify**

Run: `npm run typecheck`
Expected: PASS (only pre-existing errors)

**Step 3: Commit**

```bash
git add content/creatures/kit.ts
git commit -m "feat: wave progression config in creatures kit"
```

---

### Task 2: Wave state in director entity

**Objective:** Transform the director from continuous flow to discrete wave rounds.

**Files:**
- Modify: `content/creatures/director/entity.ts`

**Step 1: Import wave config**

Change the kit import on line 2 from:
```typescript
import { HORDE_PACE, HORDE_POP, HORDE_SECTORS, Pace, hordeBand, nominalPop, sectorKey, sectorKeyAt, sectorPop, type HordeSpawnParams } from '../kit'
```
to:
```typescript
import { HORDE_PACE, HORDE_POP, HORDE_SECTORS, Pace, WAVE_VARIANTS, WAVE_PAUSE_TICKS, WAVE_START, hordeBand, nominalPop, sectorKey, sectorKeyAt, sectorPop, type HordeSpawnParams, type WaveVariantConfig } from '../kit'
```

**Step 2: Extend DirectorState interface**

After the `killed: number` field, add:
```typescript
  wave: number
  waveTarget: number
  waveAlive: number
  pauseCd: number
  points: number
```

**Step 3: Initialize wave state in state()**

Replace the `state` block (lines 80-89) with:
```typescript
  state: (params) => ({
    target: typeof params.target === 'number' ? params.target : HORDE_POP.target,
    cd: 0,
    pace: Pace.BUILD_UP,
    paceT: 0,
    intensity: 0,
    made: 0,
    killed: 0,
    wave: WAVE_START,
    waveTarget: WAVE_VARIANTS.reduce((s, v) => s + v.count(WAVE_START), 0),
    waveAlive: 0,
    pauseCd: 0,
    points: 0,
  }),
```

**Step 4: Add wave advancement logic to onTick**

After the line `if (alive >= want) return` (around line 272), insert the wave census and progression block. This is a large insertion — the full replacement for the census section through the spawn loop is described below.

Find the spawn loop (starts around line 297 with `const budget = Math.min...`). BEFORE it, add:

```typescript
    // --- WAVE CENSUS: count ALL variants alive near the team ---
    let totalAlive = 0
    for (const variant of WAVE_VARIANTS) {
      for (const id of ctx.entityIds(variant.defName)) {
        const cap = ctx.body({ entityId: id, part: 'body' })
        if (!cap) continue
        const q = cap.position()
        for (let i = 0; i < px.length; i++) {
          const dx2 = q[0] - px[i]!
          const dz2 = q[2] - pz[i]!
          if (dx2 * dx2 + dz2 * dz2 <= band2) {
            totalAlive++
            break
          }
        }
      }
    }
    st.waveAlive = totalAlive

    // --- WAVE ADVANCEMENT ---
    // Wave cleared? (all zombies dead, quota was met)
    if (totalAlive === 0 && st.pauseCd === 0 && st.made >= st.waveTarget) {
      if (pawns.length > 0) {
        st.pauseCd = WAVE_PAUSE_TICKS
      }
    }

    // Countdown the pause
    if (st.pauseCd > 0) {
      st.pauseCd--
      st.cd = pop.spawnPeriod
      return
    }

    // Advance to next wave
    if (st.pauseCd === 0 && totalAlive === 0 && st.made >= st.waveTarget) {
      st.wave++
      st.waveTarget = WAVE_VARIANTS.reduce((s, v) => s + v.count(st.wave), 0)
      st.made = 0
    }

    // Skip spawn logic if pausing
    if (st.pauseCd > 0) return
```

**Step 5: Replace hardcoded `ctx.entityIds('zombie')` with multi-variant census**

Replace `if (ctx.entityIds('zombie').length >= st.target) return` (around line 216) with:
```typescript
    // Hard cap: total of all variants alive
    let totalWorldAlive = 0
    for (const variant of WAVE_VARIANTS) {
      totalWorldAlive += ctx.entityIds(variant.defName).length
    }
    if (totalWorldAlive >= st.target) return
```

**Step 6: Modify spawn to pick variants based on wave**

Replace the single `ctx.spawn('zombie', ...)` around line 331 with:
```typescript
      // Pick a variant for this spawn based on wave availability
      const available = st.waveVariants
        .filter(v => v.count(st.wave) > 0)
      if (available.length === 0) break
      const variant = available[Math.floor(ctx.rng() * available.length)]
      st.made++
      ctx.spawn(variant.defName, { pos: [spot[0], BODY.capsuleHalf * height + 0.05, spot[2]], params })
```

**Step 7: Track kills and award points**

In the zombie entity `onHit` (after `st.health === 0` check), the director tracks kills. Add in the director's `onTick` after the wave census:
```typescript
    // Kills: infer from made vs alive (handles variant deaths uniformly)
    const expectedAlive = st.made - st.killed
    const newKills = Math.max(0, expectedAlive - totalAlive)
    if (newKills > 0) {
      st.killed += newKills
      // Award points: simplified — assume average points per kill based on wave
      // More precise: track per-variant kills, but that requires per-entity
      // death events. For now, estimate from the wave mix.
      let wavePoints = 0
      for (const v of WAVE_VARIANTS) {
        const inWave = v.count(st.wave)
        wavePoints += inWave * v.points
      }
      const avgPoints = st.waveTarget > 0 ? wavePoints / st.waveTarget : 10
      st.points += Math.round(newKills * avgPoints)
    }
```

**Step 8: Verify**

Run: `npm run typecheck`
Expected: PASS (pre-existing only)

**Step 9: Commit**

```bash
git add content/creatures/director/entity.ts
git commit -m "feat: wave system in director entity"
```

---

### Task 3: HUD wave/points display

**Objective:** Show wave number and points in the HUD.

**Files:**
- Modify: `packages/client/src/ui/hud.ts`
- Modify: `packages/client/src/createApp.ts`

**Step 1: Add HUD elements in hud.ts**

After `private setSlot!: HTMLDivElement` (line 132), add:
```typescript
  private waveEl!: HTMLDivElement
  private waveVal: number | null = null
  private pointsEl!: HTMLDivElement
  private pointsVal: number | null = null
```

Add CSS in the style block after `.hud-ammo`:
```css
      /* Wave + points: top-center. */
      .hud-wave { top: 10px; left: 50%; transform: translateX(-50%);
                  display: none; color: #eef4f8; font-variant-numeric: tabular-nums; }
      .hud-wave.show { display: block; }
      .hud-wave .w { font-size: 11px; color: #8fa3af; letter-spacing: .08em; margin-right: 6px; }
      .hud-wave .n { font-size: 18px; font-weight: 600; }
      .hud-points { top: 34px; left: 50%; transform: translateX(-50%);
                    display: none; color: #dfe8ee; font-variant-numeric: tabular-nums; }
      .hud-points.show { display: block; }
      .hud-points .n { font-size: 14px; }
```

In constructor() after `this.ammo` block, add:
```typescript
    this.waveEl = this.el('hud hud-wave')
    this.waveEl.innerHTML = `<span class="w">WAVE</span><span class="n">1</span>`
    this.pointsEl = this.el('hud hud-points')
    this.pointsEl.innerHTML = `<span class="n">0</span>`
```

After `setAmmo()` method, add:
```typescript
  setWave(w: number | null): void {
    if (w === this.waveVal) return
    this.waveVal = w
    this.waveEl.classList.toggle('show', w !== null)
    if (w !== null) (this.waveEl.lastElementChild as HTMLElement).textContent = String(w)
  }

  setPoints(p: number | null): void {
    if (p === this.pointsVal) return
    this.pointsVal = p
    this.pointsEl.classList.toggle('show', p !== null)
    if (p !== null) (this.pointsEl.firstElementChild as HTMLElement).textContent = String(p)
  }
```

**Step 2: Wire HUD update in createApp.ts**

Find the render loop where `hud.setHealth()` is called (search for `setHealth`). After it, add:
```typescript
  // Wave/points from director state
  const dirIds = app.world.sim.entityIds('director')
  if (dirIds.length > 0) {
    const dirInst = app.world.sim.instance(dirIds[0]!)
    const ds = dirInst?.state as { wave?: number; points?: number } | undefined
    hud.setWave(ds?.wave ?? null)
    hud.setPoints(ds?.points ?? null)
  }
```

**Step 3: Verify**

Run: `npm run typecheck`
Expected: PASS (pre-existing only)

**Step 4: Commit**

```bash
git add packages/client/src/ui/hud.ts packages/client/src/createApp.ts
git commit -m "feat: wave/points HUD display"
```

---

### Task 4: Register zombie variants in manifests

**Objective:** Ensure all 4 variants are properly registered and spawnable.

**Files:**
- Modify: `site/manifest.sim.ts`
- Modify: `site/manifest.client.ts`

**Step 1: Verify sim manifest has all variants**

Check `site/manifest.sim.ts` `defs` object has:
```typescript
  'zombie-tiny': tinyzombie,
  'zombie-tank': tankzombie,
  'zombie-super': superzombie,
  zombie,
```

If not present, add the imports and defs entries.

**Step 2: Verify client manifest has all views**

Check `site/manifest.client.ts` `views` object has:
```typescript
  'zombie-tiny': tinyzombie_view,
  'zombie-tank': tankzombie_view,
  'zombie-super': superzombie_view,
  zombie: zombie_view,
```

**Step 3: Run CONTENT stamp update**

```bash
npm run check
```
Paste the new CONTENT stamp into `site/config.ts` if it complains.

**Step 4: Commit**

```bash
git add site/manifest.sim.ts site/manifest.client.ts site/config.ts
git commit -m "feat: register all 4 zombie variants in manifests"
```

---

### Task 5: Wave heal mechanic in pawn entity

**Objective:** Heal pawns to full health between waves.

**Files:**
- Modify: `content/pawn/entity.ts`

**Step 1: Add wave heal detection in pawn onTick**

Find the pawn's `onTick` and add near the top:
```typescript
  // Wave heal: check if the director is in a pause (breather between waves)
  const dirs = ctx.entityIds('director')
  if (dirs.length > 0) {
    // Read director pause state — if pauseCd > 0, heal this tick
    // Note: we can't read another entity's state directly, so we use
    // the director to broadcast a wave- heal signal instead.
  }
```

Actually, the engine sandbox prevents reading other entity state. The director should broadcast a heal signal. **Alternative approach:** The director writes a global signal that any pawn can read.

**Alternative: Director heals pawns directly**

In the director's `onTick`, during `st.pauseCd > 0`:
```typescript
    if (st.pauseCd === WAVE_PAUSE_TICKS - 1) {
      // First tick of pause — heal all pawns
      for (const id of pawns) {
        const cap = ctx.body({ entityId: id, part: 'body' })
        if (!cap) continue
        // Set pawn health to max via ctx — but ctx can't read other entity state.
        // Use ctx.requestHeal if available, or accept that health reset
        // happens via the director writing to the pawn's state.
      }
    }
```

**Simplest approach:** Skip cross-entity state access. Instead, the director broadcasts `ctx.signal('wave-heal')` and the pawn listens. Check if the engine supports signals. If not, skip the heal mechanic for now — it can be added later when the signal API exists.

**For now:** Comment in the director noting the heal intent, skip implementation. The wave/breather pacing is the important part.

**Step 2: Commit**

```bash
git add content/creatures/director/entity.ts
git commit -m "note: wave heal mechanic deferred until signal API"
```

---

### Task 6: Restart dev servers and verify

**Objective:** Confirm all 4 zombie variants spawn correctly with wave progression.

**Step 1: Kill existing dev servers**

```bash
taskkill //F //IM node.exe 2>/dev/null; sleep 1
```

**Step 2: Start Vite dev server**

```bash
cd "C:/c/dev/dead-mp-horde" && npm run dev &
```

Wait for `Local: http://localhost:5173/` message.

**Step 3: Start match hub**

```bash
cd "C:/c/dev/dead-mp-horde" && npm run dev:server &
```

Wait for hub ready message.

**Step 4: Visual verification checklist**

Open `localhost:5173/?net=match` and verify:
- [ ] Wave counter shows "1" at top center
- [ ] Points counter shows "0"
- [ ] Wave 1 spawns only normal zombies
- [ ] All normal zombies die → 8s pause → wave advances to 2
- [ ] Wave 5+: tank zombies appear alongside normals
- [ ] Wave 10+: super zombies appear
- [ ] Different zombie variants have distinct colors
- [ ] Zombies walk forward correctly (no backward walking)

**Step 5: Commit**

```bash
git commit -m "verify: wave system visual test passed"
```

---

## Files Likely to Change

| File | Change Type |
|------|-------------|
| `content/creatures/kit.ts` | Append wave config |
| `content/creatures/director/entity.ts` | Wave state + variant spawning |
| `packages/client/src/ui/hud.ts` | Wave/points display |
| `packages/client/src/createApp.ts` | Wire HUD to director state |
| `site/manifest.sim.ts` | Already updated |
| `site/manifest.client.ts` | Already updated |
| `site/config.ts` | CONTENT stamp update |

---

## Risks & Open Questions

1. **Cross-entity state access:** Director cannot read pawn health, and pawn cannot read director pause state. The wave heal mechanic may need a signal/broadcast API or be deferred.
2. **Variant entity import paths:** `zombie-variants.ts` factory uses relative paths — verify each variant resolves correctly.
3. **Variant view registration:** Ensure the entity def names match between sim manifest, client manifest, and `WAVE_VARIANTS.defName`.
4. **Director performance:** Counting ALL variants alive on every tick may be expensive. Consider caching or only counting on spawn ticks.

---

## Testing / Validation

- `npm run typecheck` — PASS (pre-existing errors only)
- `npm run check` — CONTENT stamp updated if needed
- `npm run test` — Existing tests should still pass
- Visual test in browser — wave counter, variant spawning, wave progression
