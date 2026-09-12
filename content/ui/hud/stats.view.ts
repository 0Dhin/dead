/**
 * The dev panel — ` toggles it.
 *
 * This is the developer's instrument, and it is deliberately NOT the player's:
 * the settings a player changes live in the menu, and what is here is what you
 * need to take an honest measurement. `docs/performance.md` is the authority
 * on what "honest" means, and three of its rules are built into the layout
 * rather than left in a document nobody has open while measuring:
 *
 * 1. **`gpuMs` is the number; fps is not.** fps is capped, so it reads 144
 *    whether the frame costs 2 ms or 6. It is shown small and labelled with
 *    WHAT is capping it — the display, or the player's own Frame Rate pick
 *    (ADR 0043), which is the same statement about headroom but a different
 *    fact about the machine. The GPU time is the hero.
 * 2. **A reading names its tier.** Presets change what a frame costs by
 *    design, so a number without its graphics tier means nothing — the tier is
 *    on the panel beside the number. A cap in force is named for the same
 *    reason, and a sweep is taken with it OFF: a capped loop is idling, and an
 *    idling loop's `gpuMs` says nothing about what the frame could do.
 * 3. **An unfocused window lies.** This is not hypothetical: it is why two
 *    figures in performance.md are inferred rather than measured, and why the
 *    HIGH preset once read *cheaper* than MEDIUM. The panel says so, loudly,
 *    the moment focus leaves.
 *
 * The method it exists to serve: switch presets IN PLACE, within one page
 * load, and watch `gpuMs`. Reloading between settings is not an A/B.
 *
 * The presets now live in the MENU rather than beside these numbers, so that
 * sweep is open-change-close rather than one screen — the panel hides while
 * the menu is up because they both want the top-left corner. What matters for
 * the measurement is unchanged: it is still one page load.
 */

import { hash, rect, type Rect } from '@schizo/ui'
import { INK, INK_DIM, INK_FAINT, SPACE, THREAT, TYPE } from '../tokens.view'
import { hero, label, rule, value } from '../paint/chrome.view'
import type { HudStats } from '@schizo/client'

export interface DevInfo {
  readonly stats: HudStats
  /** The graphics tier the numbers were taken at. Empty if the world declares
   *  none — in which case a perf claim from this panel cannot name one. */
  readonly tier: string
  /** The window is visible but does NOT have focus. */
  readonly unfocused: boolean
}

/** Vertical rhythm. Rules are drawn in the GAPS between groups, never on a
 *  baseline — the first cut advanced `y` past a label and then drew its rule
 *  there, which struck the text through. */
const PAD = 14
const ROW = 21
const GAP = 14

/** One label/value line, advancing the cursor. */
function line(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  y: number,
  k: string,
  v: string,
  tone = INK_DIM,
): number {
  label(ctx, k, r.x, y, INK_FAINT)
  value(ctx, v, r.x + r.w, y, tone, 'right')
  return y + ROW
}

/** A separator sitting in the gap, plus the space either side of it. */
function divide(ctx: CanvasRenderingContext2D, r: Rect, y: number): number {
  rule(ctx, rect(r.x, y - GAP / 2, r.w, 0), 'row')
  return y + GAP / 2
}

export function paintStats(ctx: CanvasRenderingContext2D, w: number, h: number, d: DevInfo): void {
  const s = d.stats
  const body = rect(PAD, 0, w - PAD * 2, h)
  let y = PAD + TYPE.label

  // --- header: what this is, and WHICH TIER it is measuring. A perf number
  //     without its preset means nothing (docs/performance.md), so the tier
  //     travels with it rather than living in a different panel.
  label(ctx, 'Performance', body.x, y, INK_DIM)
  if (d.tier) label(ctx, d.tier, body.x + body.w, y, INK, 'right')
  y += GAP
  rule(ctx, rect(body.x, y, body.w, 0), 'section')
  y += GAP + TYPE.hero - 8

  // --- what machine this is (ADR 0116): context for every number below, and
  //     the line a bug report has to be able to carry.
  if (s.device) {
    value(ctx, s.device, body.x, y, INK_FAINT)
    y += GAP
    rule(ctx, rect(body.x, y, body.w, 0), 'section')
    y += GAP + TYPE.hero - 8
  }

  // --- the one number that means anything.
  if (s.gpuMs !== null) {
    const n = s.gpuMs.toFixed(2)
    const wide = hero(ctx, n, body.x, y, INK, 'left')
    const unit = label(ctx, 'ms gpu', body.x + wide + SPACE.s2, y - 4, INK_DIM)
    // A `gpuMs` taken while the governor is repairing measures what the frame
    // was ALLOWED to cost — named beside the number, as the cap is beside fps.
    if (s.dynamicScale < 1) {
      label(ctx, `dyn ${s.dynamicScale.toFixed(2)}×`, body.x + wide + SPACE.s2 + unit + SPACE.s2, y - 4, INK)
    }
  } else {
    // Said, not left blank — a missing readout and a zero-cost frame must not
    // look the same.
    value(ctx, 'no timestamp-query', body.x, y, INK_FAINT)
  }
  y += SPACE.s3 + TYPE.label

  // fps is deliberately demoted: it is capped, so it says "the frame fit" and
  // never "by how much". WHAT is capping it has to be named, though — the
  // label read `vsync-capped` unconditionally, and the moment Settings →
  // Graphics → Frame Rate existed that became a lie: a player on 60 with a
  // 144 Hz panel would read a number the panel had nothing to do with, and a
  // perf sweep taken there is not a sweep at all (docs/performance.md, and
  // ADR 0043). A cap in force is the louder fact, so it gets INK_DIM.
  label(ctx, 'fps', body.x, y, INK_FAINT)
  const fw = value(ctx, s.fps.toFixed(0), body.x + 32, y, INK_DIM)
  const capped = s.fpsCap > 0
  label(
    ctx,
    capped ? `${s.fpsCap} cap` : 'vsync-capped',
    body.x + 32 + fw + SPACE.s2,
    y,
    capped ? INK_DIM : INK_FAINT,
  )
  y += GAP
  y = divide(ctx, body, y) + TYPE.label

  // --- the pair that says whether it is SMOOTH, which no average can
  //     (`hitch.ts`). `p99` is the 99th-percentile frame of the last few
  //     seconds, so a RUN of long frames shows here; one stall shows in the
  //     per-minute count beside it. Both in the panel's ordinary row idiom,
  //     because a bespoke left-aligned pair collided with the label the first
  //     time it was drawn.
  y = line(
    ctx,
    body,
    y,
    'p99',
    s.hitches > 0 ? `${s.p99Ms.toFixed(0)} ms · ${s.hitches}/min` : `${s.p99Ms.toFixed(0)} ms`,
    s.p99Ms > 33 || s.hitches > 0 ? INK : INK_DIM,
  )
  // …and the one row here that is a FAULT rather than a statistic. A thrown
  // frame and a GPU device error both present a BLACK FRAME and then go quiet
  // — the guard prints only the first of each distinct fault, and a device
  // error scrolls out of a console nobody had open — so a number here that is
  // not zero is the answer to "it flashes black sometimes". Drawn only when
  // there is something to say, in the threat ink, because it is not a reading
  // to compare against another: it is something that went wrong.
  if (s.faults > 0) y = line(ctx, body, y, 'faults', `${s.faults} — see the console`, THREAT)

  // --- what a frame is made of. `draws` is the one to watch when adding
  //     visuals: instancing should keep it flat.
  y = line(ctx, body, y, 'draws', String(s.drawCalls), INK)
  y = line(ctx, body, y, 'entities', String(s.entities))
  y = line(ctx, body, y, 'bodies', String(s.bodies))
  y = line(ctx, body, y, 'tick', String(s.tick))
  // The other half of a GPU reading now that a tier is a pixel budget.
  y = line(ctx, body, y, 'buffer', s.buffer)

  // --- WHERE THE CPU WENT. `gpuMs` above answers "is the GPU busy"; it cannot
  //     answer "then what IS this frame doing", and without that a slow frame
  //     can only be guessed at. Added after a 30 fps report survived dropping
  //     the whole post stack, which is the shape of a CPU-bound frame and was
  //     unprovable from this panel.
  //
  //     `sim×N` is the one to read first. The sim runs on a fixed 60 Hz
  //     accumulator, so a frame that overruns steps it more than once and pays
  //     the tick cost AGAIN — a steady 2 means the sim's cost is being doubled
  //     before it reaches the screen, and that no GPU-side saving will move
  //     the frame rate much. It is also the number that says whether you are
  //     in a spiral: 1 is keeping up, 3 is not.
  y = line(
    ctx,
    body,
    y,
    'sim',
    `${s.simMs.toFixed(1)} ms${s.ticks === 1 ? '' : ` ×${s.ticks}`}`,
    s.ticks > 1 ? INK : INK_DIM,
  )
  y = line(ctx, body, y, 'rig', `${s.rigMs.toFixed(1)} ms`)
  y = line(ctx, body, y, 'avatars', `${s.avatarMs.toFixed(1)} ms`)
  // The submit: three's per-object CPU across every pass. At horde 100 it is
  // the largest row, and it scales with render OBJECTS, not triangles.
  y = line(ctx, body, y, 'render', `${s.renderMs.toFixed(1)} ms`)
  // If the four rows are short and the frame is still long, the time is on
  // the GPU (see `gpu` above) or in the rest of the frame — input, HUD, GC.
  y = line(ctx, body, y, 'cpu', `${(s.simMs + s.rigMs + s.avatarMs + s.renderMs).toFixed(1)} ms of ${(1000 / Math.max(1, s.fps)).toFixed(1)}`)
  // Only under load: every number above was taken DEGRADED, and a perf
  // reading that hides that is worse than no reading.
  if (s.shed > 0) y = line(ctx, body, y, 'governor', `shedding L${s.shed}`, INK)
  y = divide(ctx, body, y - ROW + GAP) + TYPE.label

  // --- the camera. `input` is the one field here that is a bug detector
  //     rather than a statistic: NONE is why the pawn "died".
  const dist = typeof s.cam.dist === 'number' ? s.cam.dist.toFixed(1) : '—'
  y = line(ctx, body, y, 'cam', `${dist}${s.cam.aiming ? ' · aim' : ''}`)
  // `input` reports what decides whether the pawn MOVES, which stopped being
  // pointer lock the day a pad could engage without one. A controller player
  // walking around perfectly well used to read UNLOCKED here, which is the
  // opposite of what a bug detector is for.
  y = line(
    ctx,
    body,
    y,
    'input',
    s.cam.engaged ? (s.cam.byPad ? 'pad' : 'locked') : s.cam.blurred ? 'UNFOCUSED' : 'NONE',
    s.cam.engaged ? INK_DIM : INK,
  )
  y = divide(ctx, body, y - ROW + GAP) + TYPE.label

  // --- net, only when there is any.
  if (s.online) {
    const o = s.online
    y = line(ctx, body, y, 'peers', String(o.peers))
    // The connection, in the words a player asks with. Run-ahead beside it:
    // 3t is a LAN; climbing means the netcode is actively covering distance
    // (protocol v9's adaptive input timing — ADR 0030).
    if (o.rttMs !== null) y = line(ctx, body, y, 'ping', `${Math.round(o.rttMs)}ms · ahead ${o.runAhead.toFixed(0)}t`)
    y = line(ctx, body, y, 'behind', `${o.behind}t · play ${o.playout}t`)
    // The scheduling delay every broadcast op pays (pickup, seat, PvP hit) —
    // the hub's live op stamp margin. ~8t is a healthy lobby; parked high
    // means somebody's link is making everyone's ops late (ADR 0038).
    if (o.opMargin !== null) y = line(ctx, body, y, 'op margin', `${o.opMargin}t`, o.opMargin > 16 ? INK : INK_DIM)
    // Corrections climbing while you stand still means the authority keeps
    // disagreeing with the local pawn — the first thing to look at when
    // prediction feels wrong.
    y = line(ctx, body, y, 'corrections', String(o.corrections), o.corrections > 0 ? INK : INK_DIM)
    if (o.resyncing) y = line(ctx, body, y, 'sync', 'RESYNCING', THREAT)
    else if (o.resyncs > 0) y = line(ctx, body, y, 'resyncs', String(o.resyncs), INK)
    const ns = o.netSim
    if (ns.lagMs || ns.jitterMs || ns.lossPct) {
      y = line(ctx, body, y, 'netsim', `${ns.lagMs}±${ns.jitterMs}ms · ${ns.lossPct}%`)
    }
  } else {
    y = line(ctx, body, y, 'net', 'offline · local sim', INK_FAINT)
  }

  // --- and the warning that makes everything above it trustworthy or not.
  //
  // performance.md's hardest-won rule: a window that has lost focus reports
  // noise. It is why two of that document's figures are inferred rather than
  // measured, and why the HIGH preset once read CHEAPER than MEDIUM. Red is
  // honest here by the token rules — it is reporting a threat to the reading.
  if (d.unfocused) {
    y = divide(ctx, body, y - ROW + GAP) + TYPE.label
    label(ctx, 'Unfocused — readings are noise', body.x, y, THREAT)
  }
}

/**
 * Everything that can change what is drawn, as one number.
 *
 * Coarse on the floats: this refreshes at 4 Hz anyway, and keying the repaint
 * on a raw fps would rasterise the panel every frame forever.
 */
/**
 * How often the live numbers may repaint, ms. **THE READOUT IS ON A CLOCK, NOT
 * ON ITS DATA**, and that is a correctness fix as much as a cost one.
 *
 * The cost: a `Panel.paint` redraws a canvas and sets `texture.needsUpdate`,
 * which is a `copyExternalImageToTexture` of the whole panel PLUS a mipmap
 * regeneration (`configurePanelTexture` leaves `generateMipmaps` on), and both
 * land synchronously inside the transparent pass. Keying on data that moves
 * every frame therefore buys a full texture upload every frame — and
 * `s.drawCalls` was in the key UNROUNDED, so it changed on any frame where
 * culling changed, which is to say **on every frame the camera turns**. The
 * instrument was charging the frame it was measuring.
 *
 * The correctness: `simMs`, `rigMs`, `avatarMs`, `renderMs`, `ticks` and
 * `cam.dist` are all PAINTED and none of them were in the key. They updated
 * only as a side effect of `drawCalls` happening to change — so standing still,
 * where drawCalls is stable, the CPU rows silently froze at whatever they last
 * read. A clock fixes both: the live numbers are live, at a rate a human reads.
 *
 * 200 ms (5 Hz) is the slowest rate that still reads as live rather than as
 * stuck, and it is ~1/12th of the repaints at 60 fps.
 */
const STATS_REPAINT_MS = 200

export function statsRev(d: DevInfo): number {
  const s = d.stats
  return hash(
    // --- The clock. Every number that moves on its own rides this rather than
    // going in the key itself: fps, gpuMs, p99, hitches, draws, entities,
    // bodies, the four CPU rows, the camera distance and the net counters.
    Math.floor(performance.now() / STATS_REPAINT_MS),
    // --- What must repaint the INSTANT it changes, because a reading taken
    // against the wrong one is a wrong reading (see the header's three rules):
    // the tier the number belongs to, whether the window is lying, the buffer
    // the frame is drawn into, and the governor's factor.
    d.tier,
    d.unfocused,
    s.device,
    s.buffer,
    s.dynamicScale,
    // A fault is rare, and a zero that becomes a one must not wait 200 ms.
    s.faults,
    s.cam.engaged,
    s.cam.byPad,
    s.cam.blurred,
    s.online?.resyncing ?? null,
  )
}
