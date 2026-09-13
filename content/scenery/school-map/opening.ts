import { box, defineEntity, qAxisAngle, qRotate, qIdent, type V3, type Q4, type Ctx } from '@schizo/engine'
import { OPENINGS, type Opening } from './opening-data'

const smooth = (v: number) => { const x = Math.max(0, Math.min(1, v)); return x * x * (3 - 2 * x) }
export function openingPose(d: Opening, home: V3, amount: number): { pos: V3; rot: Q4 } {
  if (d.motion === 'hinge') {
    const c: V3 = [(d.bounds[0]! + d.bounds[3]!) / 2, (d.bounds[1]! + d.bounds[4]!) / 2, (d.bounds[2]! + d.bounds[5]!) / 2]
    const arm: V3 = [c[0] - d.pivot[0], c[1] - d.pivot[1], c[2] - d.pivot[2]]
    const rot = qAxisAngle([0, 1, 0], d.angle * smooth(amount)), turned = qRotate(rot, arm)
    return { pos: [home[0] + turned[0] - arm[0], home[1] + turned[1] - arm[1], home[2] + turned[2] - arm[2]], rot }
  }
  const slide = smooth((amount - 0.18) / 0.82), release = smooth(amount / 0.18)
  return { pos: [home[0] + d.slide[0] * slide + d.release[0] * release, home[1] + d.slide[1] * slide + d.release[1] * release, home[2] + d.slide[2] * slide + d.release[2] * release], rot: qIdent() }
}

function occupied(ctx: Ctx, d: Opening, pos: V3, rot: Q4): boolean {
  const half: V3 = [(d.bounds[3]! - d.bounds[0]!) / 2, (d.bounds[4]! - d.bounds[1]!) / 2, (d.bounds[5]! - d.bounds[2]!) / 2]
  const inverse: Q4 = [-rot[0], -rot[1], -rot[2], rot[3]]
  for (const n of ctx.nearby(pos, Math.max(...half) + 1.3)) {
    if (n.ref.part !== 'body' || !n.body.repelsPeers()) continue
    const p = n.body.position(), local = qRotate(inverse, [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]])
    if (Math.abs(local[0]) < half[0] + .34 && Math.abs(local[1]) < half[1] + .86 && Math.abs(local[2]) < half[2] + .34) return true
  }
  return false
}

export default defineEntity({
  parts: params => { const d = OPENINGS[Number(params.index ?? 0)]!; const b = d.bounds; return { leaf: { geometry: box(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!), gravityScale: 0, lockRotations: true, lockTranslations: true, surface: d.kind === 'window' ? 'glass' : 'wood', density: 200 } } },
  state: () => ({ amount: 0, target: 0, home: null, blocked: false }),
  takeOnInteract: true,
  onInteract(ctx) { ctx.state.target = ctx.state.target === 0 ? 1 : 0 },
  onTick(ctx) {
    const st = ctx.state as { amount: number; target: number; home: V3 | null; blocked: boolean }
    const body = ctx.part('leaf'); st.home ??= body.position()
    if (st.amount === st.target) return
    const d = OPENINGS[Number(ctx.params.index ?? 0)]!, delta = st.target - st.amount
    const next = st.amount + Math.sign(delta) * Math.min(Math.abs(delta), 1.6 / 60)
    const pose = openingPose(d, st.home, next)
    st.blocked = occupied(ctx, d, pose.pos, pose.rot)
    if (st.blocked) return
    st.amount = next; body.setPosition(pose.pos); body.setRotation(pose.rot); body.setVelocity([0, 0, 0]); body.setAngvel([0, 0, 0])
  },
})
