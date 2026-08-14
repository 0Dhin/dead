import { Buttons, box, defineEntity, revolute, slot, spherical } from '@schizo/engine'

/**
 * The crash double: a jointed prim body the pawn swaps into on hard hits.
 * The hub orchestrates the swap (reqRagdoll: spawn with the crash velocity →
 * ghost the pawn → possess the 'meat' seat, exactly the driver-seat flow),
 * so the crashing client's own physics drives the tumble and streams it.
 * Recovery goes back through the seat plumbing; despawnOnExit cleans up.
 * Proportions and colors match the player rig — it reads as "you".
 */
export const ragdoll = defineEntity({
  // Proportions mirror the 1.75m player rig (Drillis–Contini landmarks);
  // entity origin = the pawn's capsule center (0.875m above its feet).
  parts: () => ({
    // Real-mass budget (schizo ADR 0016): ~78 kg total, matching the 80 kg pawn it
    // stands in for — the old densities summed to 0.25 kg (a paper doll that
    // barely dented a crate). Per-segment targets follow the same
    // Drillis–Contini anthropometry as the proportions: pelvis 15, torso 25,
    // head 5.5, arm 3.5 ea, thigh 8 ea, shin+foot 4.5 ea; density = kg / vol.
    pelvis: { geometry: box(0.34, 0.17, 0.22), pos: [0, 0.085, 0], density: 1180, friction: 0.7, color: slot(1) },
    torso: { geometry: box(0.36, 0.44, 0.23), pos: [0, 0.395, 0], density: 686, friction: 0.7, color: slot(0) },
    head: { geometry: box(0.24, 0.235, 0.26), pos: [0, 0.795, 0], density: 375, friction: 0.7, color: slot(0) },
    armL: { geometry: box(0.11, 0.62, 0.12), pos: [-0.26, 0.247, 0], density: 428, friction: 0.7, color: slot(0) },
    armR: { geometry: box(0.11, 0.62, 0.12), pos: [0.26, 0.247, 0], density: 428, friction: 0.7, color: slot(0) },
    thighL: { geometry: box(0.15, 0.43, 0.17), pos: [-0.095, -0.162, 0], density: 729, friction: 0.7, color: slot(1) },
    thighR: { geometry: box(0.15, 0.43, 0.17), pos: [0.095, -0.162, 0], density: 729, friction: 0.7, color: slot(1) },
    shinL: { geometry: box(0.12, 0.5, 0.14), pos: [-0.095, -0.626, 0], density: 536, friction: 0.7, color: 0x2e343a },
    shinR: { geometry: box(0.12, 0.5, 0.14), pos: [0.095, -0.626, 0], density: 536, friction: 0.7, color: 0x2e343a },
  }),
  joints: () => ({
    spine: revolute('pelvis', 'torso', { anchorA: [0, 0.087, 0], anchorB: [0, -0.223, 0], axis: 'x', limits: [-0.5, 0.5] }),
    neck: revolute('torso', 'head', { anchorA: [0, 0.255, 0], anchorB: [0, -0.145, 0], axis: 'x', limits: [-0.6, 0.4] }),
    shoulderL: spherical('torso', 'armL', [-0.26, 0.162, 0], [0, 0.31, 0]),
    shoulderR: spherical('torso', 'armR', [0.26, 0.162, 0], [0, 0.31, 0]),
    hipL: spherical('pelvis', 'thighL', [-0.095, -0.032, 0], [0, 0.215, 0]),
    hipR: spherical('pelvis', 'thighR', [0.095, -0.032, 0], [0, 0.215, 0]),
    kneeL: revolute('thighL', 'shinL', { anchorA: [0, -0.214, 0], anchorB: [0, 0.25, 0], axis: 'x', limits: [-2.2, 0.05] }),
    kneeR: revolute('thighR', 'shinR', { anchorA: [0, -0.214, 0], anchorB: [0, 0.25, 0], axis: 'x', limits: [-2.2, 0.05] }),
  }),
  seats: { meat: { part: 'pelvis', mount: [0, 0.15, 0], drives: true, hideRider: true, despawnOnExit: true } },
  colorSlots: [0x9aa4ad, 0x3a4046, 0xd8b08a, 0xffd166],
  state: () => ({ ticks: 0, prevButtons: 0 }),
  onPossess(ctx) {
    // The impact frame's buttons must not edge-trigger an instant get-up.
    ;(ctx.state as { prevButtons: number }).prevButtons = ctx.input().buttons
  },
  onTick(ctx) {
    // Runs on the crashing client only (possession = authority). Recovery:
    // E, or automatically once the tumble has settled. No script-side
    // despawn — the hub's despawnOnExit owns cleanup (script ops don't
    // replicate off-holder).
    if (ctx.possessor() === null) return
    const st = ctx.state as { ticks: number; prevButtons: number }
    const inp = ctx.input()
    st.ticks++
    const pressed = (inp.buttons & Buttons.INTERACT) !== 0 && (st.prevButtons & Buttons.INTERACT) === 0
    st.prevButtons = inp.buttons
    const v = ctx.part('pelvis').velocity()
    const settled = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < 1.5
    if (pressed || (st.ticks > 90 && settled) || st.ticks > 600) ctx.unseat()
  },
})
