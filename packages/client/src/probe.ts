/**
 * THE FRAME PROBE — what did this frame actually submit, and from where.
 *
 * ── WHY A COUNT AND NOT A MILLISECOND ────────────────────────────────────
 *
 * Headless GPU is SwiftShader and it lies about time (RULES C3). It does not
 * lie about DRAW CALLS, triangles, buffer sizes or texture counts — those are
 * what the renderer submitted, and they are identical on every adapter. So
 * there is a whole class of regression that CAN be caught automatically, in
 * CI, on a machine with no GPU at all: "this change quadrupled the draw
 * calls", "this tier stopped building its post chain", "the scatter stopped
 * being instanced". That class is most of what goes wrong.
 *
 * This is the instrument for it. It renders at a named place, reads the
 * counters, and returns them as data. The milliseconds ride along for a human
 * reading them live in a real browser, and the headless golden throws them
 * away — which is the whole discipline in one sentence.
 *
 * ── WHY IT LIVES IN THE FRAMEWORK ────────────────────────────────────────
 *
 * It names no place, no def, no colour and no preset: it takes a list of
 * poses and reports counters. The list is content's (`SchizoAppOptions
 * .probeStations`), the same way `help` and `bindings` are, and it reaches
 * the console through the `__schizo` dev handle that already exposes the
 * world, the rig and the renderer.
 */


/** A place to stand. Yaw is radians about +Y with 0 looking down −Z — the
 *  camera brain's own convention — and pitch is negative looking down. */
export interface ProbeStation {
  name: string
  pos: [number, number, number]
  yaw: number
  pitch: number
  /** Take `pos[1]` as a world height rather than height above the ground.
   *  Default false: the ground is a recipe somebody edits in the studio, and a
   *  hard-coded Y is underground the day it moves. Set it for a station on
   *  BUILT geometry (a roof, the platform deck). */
  absolute?: boolean
}

/** What one station cost, as counters. Every field here is exact on any
 *  adapter; only `gpuMs` is not, and it is nullable for that reason. */
export interface ProbeReading {
  station: string
  drawCalls: number
  triangles: number
  /** How many render PASSES the frame ran — the scene pass, each bloom mip,
   *  the ambient-occlusion pass, each depth-of-field target. The number that
   *  says whether a tier built the post chain it was supposed to, and the one
   *  that exposed the direct-render bug this probe is shaped around. */
  passes: number
  geometries: number
  textures: number
  /** Device pixels actually drawn, so a count is comparable between machines
   *  now that a tier states a pixel budget rather than a ratio cap. */
  buffer: [number, number]
  pixelRatio: number
  /** Real GPU time where the adapter has `timestamp-query`, else null. NEVER
   *  compared headlessly — the golden drops this field. */
  gpuMs: number | null
}

export interface ProbeReport {
  /** What the classifier made of this machine — a reading is not comparable
   *  across devices and this is what says so. */
  device: string
  stations: ProbeReading[]
}

/**
 * How many frames to let the loop draw at a station before reading.
 *
 * Four, and the first three are not politeness: the frame after a camera jump
 * compiles whatever pipelines that view needs, populates the culling caches,
 * and — because the shadow box follows the camera — re-renders a depth map
 * for ground it has never seen. Its counters describe the transition rather
 * than the place.
 */
const WARM_FRAMES = 4

/**
 * What the probe needs from the running app — and why it DRIVES THE LOOP
 * rather than calling `view.render()`: measured on this tree, a frame the app
 * drew reported 356 draws over 21 passes and the same render called from
 * outside reported one of each. The post chain's passes do not all run when
 * re-entered inside one task, so a direct render's numbers are meaningless.
 * The probe pins the camera and waits for the loop's own frames instead.
 */
export interface ProbeHost {
  /** Pin the camera, or release it back to the camera rig with `null`. */
  setPose(pose: { pos: [number, number, number]; yaw: number; pitch: number } | null): void
  /** Resolves after the loop has drawn one more frame. */
  nextFrame(): Promise<void>
  /** The counters, read after a frame the loop drew. */
  read(): Omit<ProbeReading, 'station'>
  /** Ground height under a point, for a station that floats above it. */
  groundAt(x: number, z: number): number
  device(): string
}

/**
 * Render at each station and report what the frame submitted.
 *
 * Restores the camera to the rig on the way out, including if a station
 * throws — a probe that left the camera parked in a meadow would be a far
 * worse bug than a probe that failed.
 */
let running = false

export async function runProbe(host: ProbeHost, stations: readonly ProbeStation[]): Promise<ProbeReport> {
  // ONE SWEEP AT A TIME. Two overlapping probes share one camera pin and one
  // waiter list: they would overwrite each other's pose, both resolve on the
  // same frame so neither gets its warm-up, and the first to finish would
  // release the camera while the second was still reading. Refused loudly
  // rather than producing numbers that look fine and mean nothing.
  if (running) throw new Error('schizo: a probe sweep is already running')
  running = true
  const out: ProbeReading[] = []
  try {
    for (const s of stations) {
      const y = s.absolute === true ? s.pos[1] : host.groundAt(s.pos[0], s.pos[2]) + s.pos[1]
      host.setPose({ pos: [s.pos[0], y, s.pos[2]], yaw: s.yaw, pitch: s.pitch })
      for (let i = 0; i < WARM_FRAMES; i++) await host.nextFrame()
      out.push({ station: s.name, ...host.read() })
    }
  } finally {
    host.setPose(null)
    running = false
  }
  return { device: host.device(), stations: out }
}
