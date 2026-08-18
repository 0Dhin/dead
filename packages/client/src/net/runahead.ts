import { TICK_RATE } from '@schizo/engine'
import { RUN_AHEAD_TICKS, RUN_AHEAD_MAX_TICKS } from '@schizo/engine/net'

/**
 * The client's adaptive run-ahead (protocol v9, ADR 0030).
 *
 * The prediction contract needs the input frame for tick K to ARRIVE at the
 * hub before the hub steps K. v8 bought that with a fixed 3-tick head start
 * over a clock estimate that itself trails by one-way latency — enough
 * margin for RTT < ~66 ms and nothing else. Past it, every frame fell to
 * the hub's latest-wins fallback and the predictor corrected the pawn on
 * nearly every snapshot: measured 15–20 corrections/second at 120–200 ms
 * RTT, felt as continuous rubber-banding. Localhost never sees it, which is
 * how it shipped.
 *
 * This controller closes the loop on the exact quantity that matters
 * instead of modeling latency: the hub reports (in each pong) the MINIMUM
 * arrival lead of this client's input frames over the report window —
 * "your frames are reaching me N ticks early" — and the run-ahead slews to
 * keep that minimum inside a small positive band. No RTT model, no clock
 * symmetry assumption; asymmetric routes and jitter are absorbed because
 * the measurement already includes them.
 *
 * C0-continuity is inherited from how the value is USED: the session's step
 * target is floor(est + ra), so a slewing `ra` shows up as a brief ≤ ~13 %
 * time dilation of the local sim (a couple of extra/fewer ticks spread over
 * a second) — the same trick ClockEstimator uses, invisible where a snap
 * would warp. The floor is the v8 constant, so a LAN match runs exactly the
 * old timeline; the cap bounds what a distant client can ask of the hub's
 * op margin (see OP_STAMP_MARGIN_MAX).
 */

/** Keep the hub-measured minimum lead inside [LO, HI] ticks. LO is the
 *  safety margin against one bad delivery; HI is where run-ahead is wasted
 *  staleness (remote entities age by every tick of it) and gets trimmed.
 *  The band is 5 ticks wide so frame-timing noise cannot make it hunt. */
const LEAD_LO = 2
const LEAD_HI = 7
/** Raising is urgent (lateness = the player is rubber-banding RIGHT NOW);
 *  lowering is a luxury (the only cost of excess is remote staleness). */
const SLEW_UP_PER_S = 8
const SLEW_DOWN_PER_S = 1

export class RunAhead {
  /** Live run-ahead, ticks (float — the session floors est + ra). */
  ra: number
  private target: number

  /**
   * Seed from the hello→welcome round trip so the FIRST seconds of a match
   * are right — the feedback loop refines from there, it should not have to
   * climb from 3 while a fresh joiner rubber-bands. Slightly generous
   * (ceil + LEAD_LO of pad); the HI trim walks off any excess.
   */
  constructor(seedRttMs = 0) {
    const rttTicks = (Math.max(0, seedRttMs) / 1000) * TICK_RATE
    this.ra = Math.min(RUN_AHEAD_MAX_TICKS, Math.max(RUN_AHEAD_TICKS, Math.ceil(rttTicks) + LEAD_LO))
    this.target = this.ra
  }

  /** A pong's `lead` report (min arrival lead, ticks; negative = late). */
  onLead(lead: number): void {
    if (lead < LEAD_LO) {
      this.target = this.ra + (LEAD_LO - lead)
    } else if (lead > LEAD_HI) {
      // Halve the excess per report rather than removing it all: the window
      // that measured it predates any trim already in flight.
      this.target = this.ra - (lead - LEAD_HI) / 2
    } else {
      this.target = this.ra
    }
    this.target = Math.min(RUN_AHEAD_MAX_TICKS, Math.max(RUN_AHEAD_TICKS, this.target))
  }

  /** Advance by wall time, slewing toward the target at the bounded rates. */
  advance(dtSeconds: number): void {
    const gap = this.target - this.ra
    if (gap > 0) this.ra += Math.min(gap, SLEW_UP_PER_S * dtSeconds)
    else if (gap < 0) this.ra += Math.max(gap, -SLEW_DOWN_PER_S * dtSeconds)
  }
}
