import { defineEntity, dSin, sphere } from '@schizo/engine'

/**
 * The wisp — the HUB-DRIVEN lane's proof entity (schizo ADR 0013): a floating
 * mote that drifts toward the nearest player. This behavior has NO other
 * lane: a neutral script forks on jitter-buffered pawn reads, and nobody
 * interacts with it to take it — so the def opts into `hubDriven`, the
 * hub claims holder 0 at spawn, runs this script server-side, and streams
 * the body like any holder. Zero view code on purpose: the prim ball IS
 * the look; the whole entity is this one file.
 *
 * Single-writer rules apply exactly as for a commanded dog: reading the
 * pawns' replica-local poses here is sound BECAUSE only the hub runs this.
 * The tick counter lives in state (no wall clock in the sim domain).
 */

const SEEK_SPEED = 1.1 // m/s — curious, not menacing
const NEAR_STOP = 2.0 // m — hovers at conversational distance
const BOB_AMP = 0.35 // m/s vertical bob velocity swing
const HOVER_Y = 1.4 // m — preferred float height

type WispState = { t: number; hp: number; kx: number; ky: number; kz: number; ko: number }

// Fragile — one deagle round puts the light out. KO'd
// it sinks to the ground and sits dark-quiet for the timer, then re-lights.
const MAX_HP = 20
const KO_TICKS = 360 // 6 s grounded
const WISP_MASS = 2 // kg — mirrors the density above; impulse ÷ this = kick m/s
const KNOCK_DECAY = 0.9 // per-tick: a fling dies out over ~half a second

export default defineEntity({
  parts: {
    body: {
      geometry: sphere(0.16),
      density: 120, // ~2 kg — a beam can still bat it away
      friction: 0.1,
      gravityScale: 0, // it floats; the script owns all motion
      lockRotations: true,
      linearDamping: 2.5,
      color: 0x9fe8ff,
    },
  },
  state: { t: 0, hp: MAX_HP, kx: 0, ky: 0, kz: 0, ko: 0 },
  hubDriven: true,
  onHit(ctx, hit) {
    // Hub-driven: holder 0 runs this server-side, like onTick. The script
    // owns ALL motion (setVelocity every tick), so a raw impulse would last
    // exactly one tick — carry the knock in state instead; onTick adds and
    // decays it: a 10 N·s round flings the 2 kg mote ~5 m/s and it recoils
    // back onto its seek path. hp 0: grounded-dark for KO_TICKS.
    const st = ctx.state as WispState
    st.hp = Math.max(0, st.hp - hit.amount)
    if (st.hp === 0 && st.ko === 0) st.ko = KO_TICKS
    const kick = hit.impulse / WISP_MASS
    st.kx += hit.dir[0] * kick
    st.ky += hit.dir[1] * kick
    st.kz += hit.dir[2] * kick
  },
  onTick(ctx) {
    const st = ctx.state as WispState
    st.t++
    const body = ctx.part('body')
    const p = body.position()

    // KO'd: no seeking, no hover — sink to the ground (the knock
    // still carries, so the killing shot's fling reads) and wait it out.
    if (st.ko > 0) {
      if (--st.ko === 0) st.hp = MAX_HP // re-lit; hover resumes below next tick
      body.setVelocity([st.kx, Math.max(-1.5, (0.12 - p[1]) * 2) + st.ky, st.kz])
      st.kx *= KNOCK_DECAY
      st.ky *= KNOCK_DECAY
      st.kz *= KNOCK_DECAY
      return
    }

    // Nearest pawn — the generic entity query + single-writer reads.
    let tx = 0
    let tz = 0
    let best = Infinity
    for (const id of ctx.entityIds('pawn')) {
      const cap = ctx.body({ entityId: id, part: 'body' })
      if (!cap) continue
      const mp = cap.position()
      const dx = mp[0] - p[0]
      const dz = mp[2] - p[2]
      const d = Math.sqrt(dx * dx + dz * dz)
      if (d < best) {
        best = d
        tx = d > 1e-6 ? dx / d : 0
        tz = d > 1e-6 ? dz / d : 0
      }
    }

    const speed = best !== Infinity && best > NEAR_STOP ? SEEK_SPEED : 0
    // Vertical: ease toward hover height, bobbing on the tick counter
    // (dSin — determinism-domain trig, though only the hub ever runs this).
    const vy = (HOVER_Y - p[1]) * 1.5 + dSin(st.t * 0.05) * BOB_AMP
    // Knock carry (onHit) rides on top of the seek/hover velocity, decaying.
    body.setVelocity([tx * speed + st.kx, Math.max(-2, Math.min(2, vy)) + st.ky, tz * speed + st.kz])
    st.kx *= KNOCK_DECAY
    st.ky *= KNOCK_DECAY
    st.kz *= KNOCK_DECAY
  },
})
