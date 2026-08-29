import { writeFileSync } from 'node:fs'
import { describe, it } from 'vitest'
import { qRotate, vAdd, vSub, vLen, vScale, type V3 } from '@schizo/engine'
import { CLIPS, type Clip } from '../../content/clips/sample'
import { clipArc, MELEE_ROLL } from '../../content/weapons/melee'

/**
 * THE SURVEY — where is the axe HEAD, tick by tick. Gated on `AXE_SURVEY=1`;
 * it writes a table, it does not assert.
 *
 * It exists because the design was measured on the wrong body. `melee-clips`
 * measures the HAND — its position, its speed, the frame it moves fastest —
 * and every strike window was picked from that. The hand is not the weapon:
 * the head sits 0.575 m further out along the forearm, so a clip whose hand
 * accelerates ACROSS the body has a head that accelerates SIDEWAYS, and the
 * window lands on a frame where the edge is nowhere near what the player is
 * looking at. That is what shipped, and it is what inverted the verdict on
 * `MeleeHook`: its HAND finishes behind the shoulder line, so the plan called
 * it a boxer's hook and skipped it — its HEAD sweeps the front at 23 m/s.
 *
 * So this reports what a fight cares about: how far in FRONT the head is, how
 * high, which way it travels, and whether the cutting face leads.
 */
const GRIP: V3 = [0, -0.26, 0]
const HEAD_POINT: V3 = [0, 0.315, 0]

const headAt = (clip: Clip, p: number, roll: number): { head: V3; face: V3 } => {
  const a = clipArc(clip, p, GRIP, { roll })
  return { head: vAdd(a.pos, qRotate(a.rot, HEAD_POINT)), face: qRotate(a.rot, [0, 0, -1]) }
}

const N = 40

/** One attack as the weapon states it, so the survey reads the same numbers. */
interface Seg { name: string; clip: string; from: number; span: number; ticks: number; hitFrom: number; hitTo: number }

/** The chain under consideration — keep in step with `weapons/axe/entity.ts`. */
const CHAIN: Seg[] = [
  { name: 'opener swordRegularA', clip: 'swordRegularA', from: 0, span: 1, ticks: 25, hitFrom: 11, hitTo: 17 },
  { name: 'cross  treeChop', clip: 'treeChoppingLoop', from: 0.05, span: 0.15, ticks: 12, hitFrom: 3, hitTo: 9 },
  { name: 'heavy  treeChop', clip: 'treeChoppingLoop', from: 0.85, span: 0.34, ticks: 36, hitFrom: 23, hitTo: 35 },
]

const pOf = (s: Seg, t: number): number => {
  const p = s.from + s.span * Math.min(1, Math.max(0, t / s.ticks))
  return p - Math.floor(p)
}

const clipOf = (name: string): Clip => (CLIPS as Record<string, Clip>)[name]!

describe('axe arc survey', () => {
  it('prints the head path of every candidate clip', () => {
    if (!process.env.AXE_SURVEY) return
    const out: string[] = [`ROLL ${MELEE_ROLL}\n`]

    // ── 1. Every clip, whole, so a replacement can be picked from data ──────
    const names = [
      'swordIdle', 'swordRegularA', 'swordRegularARec', 'swordRegularB', 'swordRegularBRec',
      'swordRegularC', 'swordRegularCombo', 'swordAttack', 'swordBlock', 'swordDash',
      'defend', 'meleeHook', 'meleeHookRec', 'treeChoppingLoop',
    ] as const
    out.push('── every clip, head in the yaw frame ──────────────────────────')
    for (const name of names) {
      const clip = (CLIPS as Record<string, Clip | undefined>)[name]
      if (!clip) continue
      out.push(`\n═══ ${name}  dur=${clip.duration.toFixed(2)}s`)
      out.push('   p   fwd(-z)   up(y)    lat(x)   speed')
      let prev: V3 | null = null
      for (let i = 0; i <= N; i++) {
        const p = i / N
        const { head } = headAt(clip, p, MELEE_ROLL)
        const d = prev ? vSub(head, prev) : ([0, 0, 0] as V3)
        const sp = prev ? vLen(d) / (clip.duration / N) : 0
        out.push(
          `  ${p.toFixed(2)}  ${(-head[2]).toFixed(3).padStart(7)}  ${head[1].toFixed(3).padStart(7)}  ` +
          `${head[0].toFixed(3).padStart(7)}  ${sp.toFixed(1).padStart(5)}`,
        )
        prev = head
      }
    }

    // ── 2. The proposed chain, tick by tick, with the live window marked ────
    out.push('\n\n── the chain, per TICK (> = edge live) ────────────────────────')
    for (const s of CHAIN) {
      const clip = clipOf(s.clip)
      out.push(`\n═══ ${s.name}  ticks=${s.ticks}  p ${s.from}→${(s.from + s.span).toFixed(2)}`)
      out.push('    t    p     fwd      up      lat   speed   face*travel')
      let prev: V3 | null = null
      for (let t = 0; t <= s.ticks; t++) {
        const { head, face } = headAt(clip, pOf(s, t), MELEE_ROLL)
        const d = prev ? vSub(head, prev) : ([0, 0, 0] as V3)
        const l = vLen(d)
        const sp = prev ? l * 60 : 0
        const dot = l > 1e-4 ? Math.abs(face[0] * d[0] + face[1] * d[1] + face[2] * d[2]) / l : 0
        out.push(
          `${t >= s.hitFrom && t <= s.hitTo ? '>' : ' '} ${String(t).padStart(3)} ${pOf(s, t).toFixed(2)} ` +
          `${(-head[2]).toFixed(3).padStart(7)} ${head[1].toFixed(3).padStart(7)} ${head[0].toFixed(3).padStart(7)} ` +
          `${sp.toFixed(1).padStart(6)}  ${dot.toFixed(2)}`,
        )
        prev = head
      }
    }

    // ── 3. The joins the chain actually makes ──────────────────────────────
    out.push('\n\n── joins (head gap, one segment ending to the next starting) ──')
    const idle = headAt(CLIPS.swordIdle!, 0, MELEE_ROLL).head
    out.push(`  carry -> ${CHAIN[0]!.name}: ${vLen(vSub(headAt(clipOf(CHAIN[0]!.clip), pOf(CHAIN[0]!, 0), MELEE_ROLL).head, idle)).toFixed(3)} m`)
    for (let i = 0; i < CHAIN.length - 1; i++) {
      const a = CHAIN[i]!, b = CHAIN[i + 1]!
      const ha = headAt(clipOf(a.clip), pOf(a, a.ticks), MELEE_ROLL).head
      const hb = headAt(clipOf(b.clip), pOf(b, 0), MELEE_ROLL).head
      out.push(`  ${a.name} -> ${b.name}: ${vLen(vSub(hb, ha)).toFixed(3)} m`)
    }

    // ── 4. THE ROLL, swept over the chain's live windows ───────────────────
    //
    // Not reasoned. weapon-hold.md's rule, and the third time this file has had
    // to obey it: the score is the mean alignment between the cutting face and
    // the head's own direction of travel over every live tick of every attack.
    // Absolute, because the head is double-bitted — either face cuts.
    out.push('\n\n── roll sweep (mean |face*travel| over all live ticks) ────────')
    let best = { roll: 0, score: -9 }
    for (let k = -32; k <= 32; k++) {
      const roll = (k * Math.PI) / 32
      let sum = 0, n = 0
      const per: number[] = []
      for (const s of CHAIN) {
        const clip = clipOf(s.clip)
        let sSum = 0, sN = 0
        let prev = headAt(clip, pOf(s, s.hitFrom - 1), roll).head
        for (let t = s.hitFrom; t <= s.hitTo; t++) {
          const { head, face } = headAt(clip, pOf(s, t), roll)
          const d = vSub(head, prev)
          const l = vLen(d)
          if (l > 1e-4) {
            const u = vScale(d, 1 / l)
            sSum += Math.abs(face[0] * u[0] + face[1] * u[1] + face[2] * u[2])
            sN++
          }
          prev = head
        }
        per.push(sN ? sSum / sN : 0)
        sum += sSum
        n += sN
      }
      const score = n ? sum / n : 0
      if (score > best.score) best = { roll, score }
      out.push(`  ${roll.toFixed(2).padStart(6)}  ${score.toFixed(3)}   [${per.map((v) => v.toFixed(2)).join(' ')}]`)
    }
    out.push(`\n  BEST roll ${best.roll.toFixed(3)}  score ${best.score.toFixed(3)}   (current ${MELEE_ROLL})`)

    // ── 5. Which roll each CANDIDATE clip wants, over its own fast-and-
    //       forward stretch. A chain wants clips that AGREE: `gripRot` is
    //       static def data, so a roll that changes between attacks is a
    //       weapon the hand has to be re-cranked onto every hit.
    out.push('\n\n── preferred roll per clip (over its own fwd>0.7, speed>5 window) ──')
    out.push('  clip                 window p     bestRoll  score   (mod pi)')
    for (const name of names) {
      const clip = (CLIPS as Record<string, Clip | undefined>)[name]
      if (!clip) continue
      // Find the stretch where the head is both forward and moving.
      const live: number[] = []
      let prev = headAt(clip, 0, MELEE_ROLL).head
      for (let i = 1; i <= N; i++) {
        const p = i / N
        const h = headAt(clip, p, MELEE_ROLL).head
        const sp = vLen(vSub(h, prev)) / (clip.duration / N)
        if (-h[2] > 0.7 && sp > 5) live.push(p)
        prev = h
      }
      if (live.length < 2) { out.push(`  ${name.padEnd(20)} —`); continue }
      let bR = 0, bS = -9
      for (let k = -32; k <= 32; k++) {
        const roll = (k * Math.PI) / 32
        let sum = 0, n = 0
        let q = headAt(clip, live[0]! - 1 / N, roll).head
        for (const p of live) {
          const { head, face } = headAt(clip, p, roll)
          const d = vSub(head, q)
          const l = vLen(d)
          if (l > 1e-4) {
            const u = vScale(d, 1 / l)
            sum += Math.abs(face[0] * u[0] + face[1] * u[1] + face[2] * u[2])
            n++
          }
          q = head
        }
        const sc = n ? sum / n : 0
        if (sc > bS) { bS = sc; bR = roll }
      }
      const mod = ((bR % Math.PI) + Math.PI) % Math.PI
      out.push(
        `  ${name.padEnd(20)} ${live[0]!.toFixed(2)}-${live[live.length - 1]!.toFixed(2)}   ` +
        `${bR.toFixed(2).padStart(6)}   ${bS.toFixed(3)}    ${mod.toFixed(2)}`,
      )
    }

    writeFileSync(process.env.AXE_SURVEY_OUT ?? '/tmp/axe-survey.txt', out.join('\n'))
  })
})
