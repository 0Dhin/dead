import { DT, TICK_RATE, Registry, SimWorld, bodyIdOf, geomBoundRadius, qAxisAngle, qConj, qFromYawPitch, qMul, qNorm, qRotate, vAdd, vScale, type V3 } from '@schizo/engine'
import { AnimFlags, AnimState, Buttons, deriveBodyDims, verifyReplay, type BodyMorph, type PrimGeom, type Replay } from '@schizo/engine'
import {
  DEFAULT_INTERACTION,
  defaultHelpText,
  type CameraFrame,
  type Hud,
  type HudExtra,
  type SchizoApp,
  type SchizoAppOptions,
} from './api'
import { guardFrame } from './frame-guard'
import { HitchLog, describeHitch, readHeapMB, readPipelineCounts, type HitchCounts, type HitchState } from './hitch'
import { TexLog } from './texlog'
import { releaseWarmBinding, warmScene } from './render/warm'
import { settleModelBindings } from './render/prepare-models'
import { PreparedComputes } from './render/prepare-compute'
import { warmRenderPasses } from './render/warm-render-passes'
import { holdPresentation } from './render/hold-presentation'

/** A site with no `hudExtra` selector. Frozen and shared — it is read every
 *  frame and never written, so one object is the whole allocation. */
const NO_EXTRA: HudExtra = Object.freeze({ primary: null, secondary: null })
import { PrimPools, type CustomPoolMaterial } from './render/pools'
import { PhysDebug } from './render/phys-debug'
import { FlowDebug } from './render/flow-debug'
import { LampSync } from './render/lamps'
import { SpinSync } from './render/spin'
import { WheelSync } from './render/wheels'
import { AudioSync } from './render/audio'
import { EmitterSync } from './render/emitters'
import { VehicleFxState } from './render/vehicleFx'
import { SkidSync } from './render/skids'
import { SpeedLines } from './render/speedlines'
import { hullSlip } from './render/vehicleSlip'
import { chaseDistance, chaseRecenter } from './render/chase'
import { AvatarSync, defaultLoader } from './render/avatar'
import { AvatarCrowd } from './render/avatar-crowd'
import { ModelSync } from './render/models'
import { makeView, defaultEnvironment } from './render/view'
import { InputController } from './input/input'
import { HIP_SHARE, type AssistCandidate } from './input/aim-assist'
import { DefaultHud } from './ui/default-hud'
import { FrameGate, frameCapHz } from './frame-cap'
import { describeDevice } from './device'
import { runProbe, type ProbeStation } from './probe'
import { DefaultCameraRig } from './render/default-camera'
import { CameraJuice, WALLRUN_CAM_ROLL, DRIFT_ROLL_GAIN, DRIFT_ROLL_MAX } from './render/camera'
import { AimSystem, type HeldInfo } from './render/aim'
import {
  governorSignals,
  governorStep,
  mkGovernor,
  RES_UNCAPPED_TARGET_MS,
  mkResolutionGovernor,
  resolutionGovernorSettle,
  resolutionGovernorStep,
} from './render/governor'
import { RigRenderer, type FirstPersonView } from './render/rig'
import { ShotFX, ConfirmFX, FootstepFX, GroanFX, surfaceImpactKind } from './render/fx'
import { BulletHoles, CasingFX } from './render/impacts'
import { BloodFX } from './render/blood'
import { pawnStateOf, weaponStateOf, wieldedWeaponOf } from './pawn-state'
import type { OnlineGame } from './net/session'
import { LocalAuthority, RemoteAuthority, type Authority } from './net/authority'

// Remote-shot tracer cap (m): how far a derived tracer flies when its probe
// ray hits nothing. Purely visual — the shooter's replica already applied the
// real ballistics; this only has to read right at spectator distances.
const REMOTE_TRACER_RANGE = 120

// Rightward component of a hit's from-octant (pawn-state
// lastHit) — drives the victim's yaw kick away from the source.
const HIT_OCT_RIGHT = [0, 0.7071, 1, 0.7071, 0, -0.7071, -1, -0.7071]

/**
 * Wire a full schizo client: registry, render pools/rigs/lamps/spin/wheels,
 * input, tools, camera + HUD (defaults or the world's overrides), the online
 * session (or the ?offline local sequencer with the same op mirrors the hub
 * runs), and the frame loop. This is fy's app.ts inverted into a library:
 * the world supplies defs/views/pawn/bootstrap; the framework supplies
 * everything else.
 */
export async function createSchizoApp(opts: SchizoAppOptions): Promise<SchizoApp> {
  const views = opts.views ?? {}
  const pawnOpts = opts.pawn
  const interaction = pawnOpts?.interaction ?? DEFAULT_INTERACTION
  // Crash-out policy, validated at the door (mirrors createHub). Default
  // null since schizo ADR 0027: crashes resolve on the pawn's own standing doll,
  // so no crash-out entity exists to demand; a world that still wants the
  // legacy swap names its def explicitly.
  const ragdollDef = pawnOpts ? (pawnOpts.ragdollDef ?? null) : null
  if (ragdollDef !== null && !(ragdollDef in opts.defs)) {
    throw new Error(
      `pawn.ragdollDef '${ragdollDef}' is not in this world's defs. Register it, ` +
        `point ragdollDef at the right name, or set ragdollDef: null to disable crash-out.`,
    )
  }

  const registry = new Registry()
  for (const [name, def] of Object.entries(opts.defs)) registry.register(name, def)

  const view = await makeView(opts.mount)

  // --- INPUT AND THE HUD COME FIRST, and the order is load-bearing.
  //
  // An in-scene HUD (ADR 0017) builds its surface in `controls()`, and the
  // world's environment hook composites that surface onto the END of its post
  // chain — a graph built exactly once, right below. Built the other way round
  // the world asks for a surface that does not exist yet, silently gets none,
  // and the chain ends at the grain: everything renders correctly and the
  // interface is simply absent, with no error anywhere.
  const input = new InputController(view.renderer.domElement, opts.bindings)
  // Annotated, not inferred: without it the union `Hud | DefaultHud` loses the
  // optional members `DefaultHud` does not implement, and `hud?.controls?.()`
  // stops compiling for a HUD that legitimately has one.
  const hud: Hud | null = opts.hud === null ? null : (opts.hud ?? new DefaultHud())
  hud?.mount(opts.mount ?? document.body)
  // An in-scene HUD needs the input controller and the renderer: it claims its
  // own clicks, mutes the sim behind a modal screen, reads actions so a pad can
  // drive it, and sizes itself to the frame. A DOM HUD implements none of this
  // and is handed nothing.
  hud?.controls?.({ input, view })

  // The world owns the look (sky/fog/lights/grid): its hook runs against the
  // live view before the first frame, or the stock environment fills in.
  // Whatever it RETURNS is the live handle (ADR 0016): `update` runs each
  // frame before the draw, `settings` goes into the HUD sidebar. A hook that
  // returns nothing is a static look, which is the common case.
  const environment = (opts.environment ?? defaultEnvironment)(view) || null
  const pools = new PrimPools(view.scene)
  const rig = new RigRenderer(
    pools,
    views,
    pawnOpts ? { half: pawnOpts.capsuleHalf, halfCrouched: pawnOpts.capsuleHalfCrouched } : undefined,
  )
  // The scene arg turns on real beams for lamp groups that declare one
  // (ViewDef.lamps → LampBeam); tint-only groups don't touch it.
  const lamps = new LampSync(pools, views, view.scene)
  // The scenery folds into per-cell batches (ADR 0126): 821 render objects
  // become 317, and the opaque pass's median submission 172 → 108. `?batch=off`
  // is the A/B dial `?crowdskin=off` already is — a render change that cannot
  // be turned off cannot be blamed, and this one has already been blamed once
  // and was guilty (`render/batches.ts` has that story).
  const batching = new URLSearchParams(location.search).get('batch') !== 'off'
  const models = new ModelSync(view.scene, views, pools, undefined, batching)
  if (!batching) console.log('[schizo] scenery batching: OFF (?batch=off)')
  // The world's body budgets for this device (ADR 0116). Read once: they
  // size GPU buffers. The per-frame knob is the governor's shed, below.
  const budgets = opts.budgets?.(view.device) ?? {}
  const avatars = new AvatarSync(view.scene, views, rig)
  if (budgets.avatars !== undefined) avatars.setDeviceBudget(budgets.avatars)
  // THE CROWD TIER (ADR 0046) — every zombie past the hero budget wears the
  // shared instanced skin instead of prims. Render-only, legal in a match.
  // Default ON since 2026-08-25: the perf case closed (K_j) and the look
  // passed its live judging. `?crowdskin=off` keeps the prim A/B; the
  // gfx.avatars setting is honoured inside `AvatarCrowd.frame` itself.
  const crowd = new URLSearchParams(location.search).get('crowdskin') !== 'off'
    ? new AvatarCrowd(view.scene, views, rig, defaultLoader, budgets.crowd)
    : null
  /** Hoisted: `crowd.frame` runs per rAF and a fresh closure there is the
   *  allocation habit the hot loops ban. BOUND-only by contract — see the
   *  blink-of-nothing note on `AvatarCrowd.frame`. */
  const heroBound = (id: number): boolean => avatars.isBound(id)
  if (!crowd) console.log('[schizo] crowd skinning: OFF (?crowdskin=off)')
  const audio = new AudioSync(views, view.camera)
  const spins = new SpinSync(pools, views)
  const wheels = new WheelSync(pools, views)
  const vehicleFx = new VehicleFxState(views)
  const emitters = new EmitterSync(view.scene, views, view.camera)
  const skids = new SkidSync(view.scene, views, view.camera)
  // THE DRAWN MARKS a fast body leaves (ADR 0115) — limb arcs, the wake, and
  // the punctuation on a landing or a push-off. Derived like the lamps: it
  // reads the posed rig and the replicated anim state and writes nothing.
  const speedLines = new SpeedLines(view.scene, views)

  // Read once, after mount: the world declares what it wants offered, the HUD
  // decides how to draw it, and the framework stays ignorant of what any of
  // it means (ADR 0016). A HUD with no settings support just drops them.
  if (environment?.settings?.length) hud?.settings?.(environment.settings)
  const cameraRig = opts.camera ?? new DefaultCameraRig()
  const helpText = opts.help ?? defaultHelpText

  // schizo ADR 0016: a view's material factory gives that def's prims their own
  // (still instanced) pools. The def module keeps the factory type loose to
  // stay three-free; this is the render layer, so it narrows.
  const materialViews = new Map<string, CustomPoolMaterial>()
  // Per-part material overrides (tyres/rims): defName → part → pool material.
  const partMaterialViews = new Map<string, Map<string, CustomPoolMaterial>>()
  for (const [name, v] of Object.entries(views)) {
    if (v.material) materialViews.set(name, { key: name, make: v.material as CustomPoolMaterial['make'] })
    if (v.partMaterial) {
      // Dedupe by factory REFERENCE so parts sharing one factory (all four
      // wheels → `tireMaterial`) share ONE pool; each distinct factory gets a
      // stable per-def key.
      const byFactory = new Map<() => unknown, CustomPoolMaterial>()
      const byPart = new Map<string, CustomPoolMaterial>()
      let i = 0
      for (const [part, make] of Object.entries(v.partMaterial)) {
        let cpm = byFactory.get(make)
        if (!cpm) {
          cpm = { key: `${name}:pm${i++}`, make: make as CustomPoolMaterial['make'] }
          byFactory.set(make, cpm)
        }
        byPart.set(part, cpm)
      }
      partMaterialViews.set(name, byPart)
    }
  }

  // `world` is assigned before first render either way; hooks capture it lazily.
  let world: SimWorld
  const wirePools = (w: SimWorld): void => {
    // rec.defName, not an entities lookup: onBodyAdded fires BEFORE the
    // entity registers on both the spawn and snapshot paths.
    w.onBodyAdded = (rec) =>
      pools.add(rec, partMaterialViews.get(rec.defName)?.get(rec.part) ?? materialViews.get(rec.defName))
    w.onBodyRemoved = (rec) => pools.remove(rec)
  }

  // --- Which Authority owns this world. 'solo' (the default) never touches
  // the session module: the import below is DYNAMIC so a solo game's bundle
  // does not contain the netcode at all. `?offline` still forces solo on a
  // match game, for debugging without a hub.
  const netMode = opts.net ?? 'solo'
  const urlParams = new URLSearchParams(location.search)
  // ?smoothdebug probe state — permanently available, URL-gated.
  const smoothDebug = urlParams.has('smoothdebug')
  // ?netcap: a flight recorder for "it twitches on MY screen" reports. Keeps
  // the last ~5 s of per-frame playback state — clock, run-ahead, playout,
  // corrections, and every remote pawn's capsule — and dumps it as one JSON
  // blob to the console on F9, AT the moment the witness sees the artifact.
  // Exists because this class of bug is per-observer and intermittent: three
  // rounds of it were chased from descriptions, and a description cannot say
  // whether the freeze was the buffer, the clock, or the puppet. The blob
  // can. Ring-buffered, allocation-light, and completely inert without the
  // flag.
  //
  // DELIBERATELY outside the bindings/ui seams (the docs/ui.md split would
  // put a colour, a panel and a key in content): a crash recorder has to
  // work precisely when the scene, the focus graph or a binding rebuild is
  // the thing being debugged — the same survival rationale as the net
  // banner. The cost is accepted and contained: raw listener and DOM exist
  // only behind the URL flag, and F9 is claimed by no binding.
  const netCap = urlParams.has('netcap')
  const netCapRing: Array<Record<string, unknown>> = []
  if (netCap) {
    // No console, no DevTools: the dump is a FILE in the Downloads folder,
    // and the arming check is an on-screen badge. A recorder that needs its
    // witness to operate DevTools mid-match never fires — this one is a
    // click (or F9, which also works under pointer lock; Esc first to
    // reach the badge with the mouse).
    const dump = (): void => {
      const name = `netcap-${Date.now()}.json`
      const blob = new Blob(
        [JSON.stringify({ ua: navigator.userAgent, at: Date.now(), frames: netCapRing })],
        { type: 'application/json' },
      )
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = name
      a.click()
      URL.revokeObjectURL(a.href)
      badge.textContent = `netcap ▸ saved ${name}`
      setTimeout(() => { badge.textContent = BADGE_TEXT }, 4000)
      console.log(`[netcap] saved ${name} (${netCapRing.length} frames) to Downloads`)
    }
    const BADGE_TEXT = '● netcap — F9 or click to save last 5 s'
    const badge = document.createElement('div')
    badge.textContent = BADGE_TEXT
    badge.style.cssText =
      'position:fixed;top:8px;right:8px;z-index:9999;padding:4px 10px;' +
      'font:12px monospace;color:#f66;background:rgba(0,0,0,.6);' +
      'border:1px solid #f66;border-radius:3px;cursor:pointer;user-select:none'
    badge.addEventListener('click', dump)
    document.body.appendChild(badge)
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F9') dump()
    })
    ;(window as unknown as { netcap?: () => void }).netcap = dump
    console.log('[netcap] recording — F9, the badge, or netcap() saves the last ~5 s to Downloads')
  }
  // ?rigdebug probe — wield-pairing gates + animState edges.
  rig.debugPairing = urlParams.has('rigdebug')
  // ?physdebug — wireframe every live body at the pools' interpolated pose.
  // URL flag only (ponytail v1); a HUD setting row can flip `enabled` later.
  const physDebug = new PhysDebug(view.scene)
  physDebug.enabled = urlParams.has('physdebug')
  // ?flowdebug — the flow field's blocked cells (ADR 0013) as ground squares.
  const flowDebug = new FlowDebug(view.scene)
  flowDebug.enabled = urlParams.has('flowdebug')
  let smoothPrevClock: number | null = null
  let smoothPrevCorrections = 0
  let online: OnlineGame | null = null
  if (netMode === 'match' && urlParams.get('offline') === null) {
    // DEFAULT_PORT rides this same dynamic module on purpose: importing it
    // statically would pull @schizo/engine/net — the whole wire — back into
    // every solo bundle for the sake of one integer.
    const { connectOnline, DEFAULT_PORT } = await import('./net/session')
    // Three sources, most explicit first: ?server= is the manual override and
    // outranks everything; `hubUrl` is the site's deployment shape; the local
    // dev port is what is left when nobody said otherwise.
    const serverUrl = urlParams.get('server') ?? opts.hubUrl ?? `ws://${location.hostname}:${DEFAULT_PORT}`
    const netSim = {
      lagMs: Number(urlParams.get('lag') ?? 0),
      jitterMs: Number(urlParams.get('jitter') ?? 0),
      lossPct: Number(urlParams.get('loss') ?? 0),
    }
    // Send the pawn's chosen spawn params in the hello, so
    // the HUB spawns the pawn at the right size — online the hub owns the spawn,
    // so the offline spawnParams merge (below) never reaches it.
    //
    // Retry UNTIL THE HUB ANSWERS. ?net=match is an explicit ask for a
    // match: falling back to a silently-playable offline world gave two
    // players two parallel universes ("we see different things happening" —
    // they did). A hub restart takes seconds; a banner + patience beats a
    // wrong world. ?offline remains the explicit escape hatch.
    const bootBanner = (text: string): void => {
      let el = document.getElementById('schizo-net-banner') as HTMLDivElement | null
      if (!el) {
        el = document.createElement('div')
        el.id = 'schizo-net-banner'
        el.style.cssText =
          'position:fixed;top:0;left:0;right:0;z-index:100;padding:10px 16px;' +
          'background:#b91c1c;color:#fff;font:600 15px/1.4 system-ui,sans-serif;' +
          'text-align:center;letter-spacing:.02em;pointer-events:none;'
        document.body.appendChild(el)
      }
      el.textContent = text
    }
    // Held in an object rather than a `let` so the callback below can write it
    // without TypeScript narrowing it to null at the read site.
    const refused = { reason: null as string | null }
    for (let attempt = 0; !online; attempt++) {
      if (attempt > 0) {
        // A REFUSAL and an unreachable hub are different problems and get
        // different words. "match full (6/6)" is a thing to wait out; "start
        // the hub" is advice that would only confuse somebody whose hub is
        // running fine and simply has no seat for them.
        bootBanner(
          refused.reason
            ? `MATCH REFUSED — ${refused.reason} — retrying (${attempt})…`
            : `MATCH SERVER UNREACHABLE — retrying (${attempt})… start the hub, or add ?offline to play solo.`,
        )
        await new Promise((r) => setTimeout(r, 2000))
      }
      refused.reason = null // this attempt's own answer, not the last one's
      online = await connectOnline(serverUrl, registry, netSim, wirePools, pawnOpts?.spawnParams, opts.worldHash, {
        onRefused: (reason) => {
          refused.reason = reason
        },
      })
    }
    document.getElementById('schizo-net-banner')?.remove()
  }

  // --- The Authority seam (net/authority.ts). Everything past this line talks
  // to ONE interface: solo runs the sim in this tab, a match runs it in the
  // hub, and no gameplay code below can tell the difference. Keeping solo on
  // this path is what makes `net: 'match'` a swap rather than a port.
  const auth: Authority = online
    ? new RemoteAuthority(online)
    : await LocalAuthority.create({
        registry,
        seed: 7,
        bootstrap: opts.bootstrap,
        solverIterations: opts.solverIterations,
        wireWorld: wirePools,
        pawn: pawnOpts
          ? { def: pawnOpts.def, spawnPos: pawnOpts.spawnPos, spawnParams: pawnOpts.spawnParams, identity: pawnOpts.identity }
          : undefined,
        ragdollDef,
        // ?record — capture the session as a verifiable Replay. Read it with
        // `__schizo.replay()` in the console; a bug report becomes a file.
        record: urlParams.has('record'),
        worldHash: opts.worldHash,
      })
  world = auth.world
  const clientId = auth.clientId
  // null in pawnless (spectator) games: nothing spawns for the local client.
  const playerId = auth.playerId

  const juice = new CameraJuice()
  // Crosshair probe + highlight (reactive crosshair, hover tint, brackets).
  const aim = new AimSystem(view.scene, pools, interaction, opts.cursorBrackets)
  // The rig already computes the wield pairing once per frame (it poses
  // before aim probes); share it so the frame never walks wieldPairs twice.
  aim.pairedWeapon = (owner) => rig.wieldedWeaponOf(owner)
  // …and the same share for the particle emitters: an emitter that names a
  // drawn `bone` anchors at the thing you can SEE rather than at the physics
  // proxy under it, which on a worn item is tens of centimetres away (ADR 0079).
  // The rig has already posed by the time emitters run.
  emitters.bones = (id) => rig.boneWorldOf(id)
  // The speed lines want the same share and one thing more. `drawnBonePos`
  // rather than `boneWorldOf`: a mark has to leave the hand you can SEE, and
  // under a VRM that is not the prim bone. `beatsOf` hands over the landing,
  // the skid and the pivot the pose is already reacting to, so the punctuation
  // lands on the same instant as the flinch rather than on a second opinion.
  speedLines.bones = (id, bone, out) => rig.drawnBonePos(id, bone, out)
  speedLines.beats = (id) => rig.beatsOf(id)
  // A look-tap asks the crosshair whether it is a shot or an interact (ADR
  // 0035 addendum): on a door or a loose gun the tap interacts, anywhere else
  // it fires. This one line IS the touch interact path — it was lost once in
  // a merge with nothing failing (touch-wiring.test.ts now scans for it).
  input.tapInteracts = () => aim.interactable
  // Muzzle flash + tracer for the local pawn's shots.
  const fx = new ShotFX(view.scene, audio.listener)
  // The marks a fight leaves (ADR 0067): bullet holes on still surfaces,
  // brass on the floor. Fed from the same two shot feeds as fx.
  const holes = new BulletHoles(view.scene)
  const casings = new CasingFX(view.scene)
  // Blood (ADR 0070): spray/mist from flesh hits, probe-scheduled splats on
  // still surfaces, pools under corpses. This wrapper is where the holes rule
  // lives — pawns and movers answer null, so blood only ever marks the world.
  //
  // `exclude` is the body the blood came out of, and it is required, not an
  // optimisation: every probe starts on that body's own surface, and a
  // ragdolling corpse's doll parts go SOLID for three seconds after death, so
  // without it a centre-mass hit probes the target and gets refused.
  const blood = new BloodFX(view.scene, (origin, dir, maxDist, exclude) => {
    const h = world.raycast(origin, dir, maxDist, playerId ?? -1, undefined, { excludeSensors: true, exclude })
    if (!h || h.body.hittable() || h.body.isDynamic()) return null
    // A probe that began INSIDE a static collider comes back at distance 0
    // with a zero normal (Rapier's `solid` cast). Taking it would lay a
    // face-up splat inside the wall, on no delay — refuse it instead.
    if (h.distance <= 1e-4) return null
    return { point: h.point, normal: h.normal }
  })
  // Pools wait for the corpse to SETTLE: the DEAD edge fires mid-collapse, and
  // a pool laid then sits under where the body stood, not where it lies.
  const deadSeen = new Map<number, boolean>()
  const poolQueue: Array<{ id: number; at: number }> = []
  const POOL_DELAY_MS = 1400
  const confirms = new ConfirmFX(audio.listener)
  for (const v of Object.values(views)) {
    if (v.shot?.confirm?.src) confirms.preload(v.shot.confirm.src)
    if (v.shot?.confirm?.killSrc) confirms.preload(v.shot.confirm.killSrc)
  }
  const footsteps = opts.footstepUrls ? new FootstepFX(view.scene, audio.listener, opts.footstepUrls) : null
  const groans = opts.groanUrls ? new GroanFX(view.scene, audio.listener, opts.groanUrls) : null
  let lastShotSeen = 0
  // Kill watch: flesh hits the LOCAL pawn landed, awaiting their verdict. The
  // hit op is fire-and-forget (ADR 0037) — nothing ever answers it — so the
  // shooter learns of the kill by watching the entity it hit: alive at the
  // shot, dead (health <= 0, or despawned) within the window = OUR kill, and
  // the HUD gets its confirm beat. The window absorbs op latency; solo it is
  // a tick or two.
  const killWatch: Array<{ id: number; until: number }> = []
  const KILL_WATCH_MS = 600
  // Recoil-pattern cursor (ShotSpec.kick.pattern): which shot of the current
  // burst this is. A pause — or a different gun — starts the sequence over,
  // which is what makes the path learnable rather than a treadmill.
  let burstIdx = 0
  let burstLastAt = 0
  let burstGunId = -1
  const BURST_RESET_MS = 350
  // Brass out the port: gun-frame right + up off the gun's drawn pose (the
  // avatar remap the flash uses), with ONE downward probe for the floor the
  // casing will land on — the whole collision model (render/impacts.ts).
  const EJECT_OFFSET: V3 = [0.04, 0.06, -0.02]
  const ejectCasing = (gunEnt: { id: number; partIds: Map<string, number> }, size: number): void => {
    const body = world.bodies.get(gunEnt.partIds.values().next().value ?? -1)
    if (!body) return
    const rot = body.currRot
    const at = rig.remapPoint(
      gunEnt.id,
      vAdd([body.currPos[0], body.currPos[1], body.currPos[2]], qRotate(rot, EJECT_OFFSET)),
    )
    const right = qRotate(rot, [1, 0, 0])
    const up = qRotate(rot, [0, 1, 0])
    const vel: V3 = [
      right[0] * 2.1 + up[0] * 1.7 + (Math.random() - 0.5) * 0.7,
      right[1] * 2.1 + up[1] * 1.7 + (Math.random() - 0.5) * 0.7,
      right[2] * 2.1 + up[2] * 1.7 + (Math.random() - 0.5) * 0.7,
    ]
    const floor = world.raycast(at, [0, -1, 0], 4, gunEnt.id, undefined, { excludeSensors: true })
    casings.spawn(at, vel, floor ? floor.point[1] : at[1] - 1.4, size)
  }
  // Victim feedback: last-seen tick of a hit landed on OUR
  // pawn — the edge kicks the camera. Seeded high-water on first read so a
  // join/resync never replays an old hit.
  let lastHitSeen = -1
  // Remote guns' last-seen action seq (the fire one-shot lane), keyed by
  // entity id — a fresh sighting records without flashing (joining mid-match
  // must not replay an old shot).
  const shotSeqSeen = new Map<number, number>()
  // Only BEAM holds use the reach wheel — carry mode rides a fixed anchor
  // and ignores reach, so routing its wheel to reach just eats the zoom.
  const isBeamHolding = (): boolean => {
    if (playerId === null) return false
    const ent = world.entities.get(playerId)
    return pawnStateOf(ent).held?.mode === 'beam'
  }
  // Wheel priority: tool claim → beam reach → camera zoom. While driving
  // the tools are inactive, so the wheel always zooms (as the HUD says).
  input.onWheel = (dir) => {
    // The UI gets FIRST refusal, exactly as it does for a click. A screen drawn
    // on the canvas (ADR 0017) competes with the world for every pointer event,
    // and the wheel was the one we never handed over — so it zoomed the camera
    // behind an open menu while a windowed list sat there unscrollable.
    if (hud?.wheel?.(dir)) return true
    // Past the UI, the wheel is a PLAY input and wants the lock — the pointer
    // being free means a menu is up or the player has clicked away, and in
    // neither case should a scroll move a tool or a camera they are not
    // looking through. (The input layer hands the hook every wheel event now,
    // locked or not, so the UI can have one; this is where that stops.)
    if (!input.locked) return true
    if (drivingId === null && isBeamHolding()) return false
    cameraRig.zoom?.(dir)
    return true
  }
  // --- AIM ASSIST (input/aim-assist.ts). The mechanism is generic; what makes
  // it usable without the framework learning what a zombie is lives here.
  //
  // A TARGET IS A DEF SHAPE, NOT A NAME. `def.onHit !== undefined` is exactly
  // the engine's own `BodyCap.hittable()` test — "does this thing react to
  // being shot" — so anything a world makes shootable is assisted for free and
  // nothing has to be registered. Same move ADR 0010 made for creature LOD:
  // gate on what the def IS, never on what it is called.
  const ASSIST_RANGE = 32 // m — past the night fog's readable range there is nothing to help aim at
  /** A body already on the floor is not a target. `RAGDOLL` is a replicated
   *  `AnimState`, so this reads the same on every client — and without it the
   *  assist drags the reticle down to a corpse mid-fight, which is the single
   *  most infuriating thing an assist can do in a game where killing something
   *  leaves it lying there for ten seconds. */
  const assistCandidates = function* (origin: V3, dir: V3): Generator<AssistCandidate> {
    for (const ent of world.entities.values()) {
      if (ent.id === playerId || ent.def.onHit === undefined) continue
      if (ent.animState === AnimState.RAGDOLL) continue
      const bid = ent.partIds.get('body') ?? ent.partIds.values().next().value
      if (bid === undefined) continue
      const rec = world.bodies.get(bid)
      if (!rec) continue
      const dx = rec.currPos[0] - origin[0]
      const dy = rec.currPos[1] - origin[1]
      const dz = rec.currPos[2] - origin[2]
      // Cheap rejects before the cone maths: at horde scale this loop runs over
      // every entity in the world every frame, and an `acos` per zombie is a
      // cost with no upside for the six hundred standing behind you.
      if (dx * dx + dy * dy + dz * dz > ASSIST_RANGE * ASSIST_RANGE) continue
      if (dx * dir[0] + dy * dir[1] + dz * dir[2] <= 0) continue // behind the camera
      // The radius sizes this target's cone, so a big body is easier to help
      // with than a small one — which is both fair and what a player expects.
      // It is the SPAWNED geometry, so a morph-scaled body carries its own
      // size for free (ADR 0007).
      yield {
        id: ent.id,
        point: [rec.currPos[0], rec.currPos[1], rec.currPos[2]],
        radius: geomBoundRadius(rec.geom),
      }
    }
  }
  /**
   * Is the winner actually shootable from here? One ray, for the winner only.
   *
   * The crowd compromise, stated plainly: a hit on ANOTHER hittable entity
   * counts as clear. In a horde the nearest body to the crosshair is very often
   * standing behind one or two others, and rejecting it would switch the assist
   * off in exactly the fight it exists for. Both bodies are inside the same 7°
   * cone, so the aim lands on a thing worth shooting either way. Only STATIC
   * geometry — a wall, the warehouse — actually blocks, which is the same rule
   * the zombie's own gaze uses for cover.
   */
  const assistVisible = (c: AssistCandidate, origin: V3): boolean => {
    const dx = c.point[0] - origin[0]
    const dy = c.point[1] - origin[1]
    const dz = c.point[2] - origin[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-3) return false
    const hit = world.raycast(origin, [dx / len, dy / len, dz / len], len, playerId ?? -1, undefined, {
      excludeSensors: true,
    })
    if (!hit) return true
    if (hit.ref.entityId === c.id) return true
    return world.entities.get(hit.ref.entityId)?.def.onHit !== undefined
  }
  const refreshAimAssist = (aiming: boolean): void => {
    // No weapon out, or driving, means no share and therefore no assist — the
    // reticle must not tug at bodies while the player is walking around, and a
    // driver is not aiming at anything.
    const share =
      playerId === null || drivingId !== null || !pawnWieldingNow() ? 0 : aiming ? 1 : HIP_SHARE
    const origin: V3 = [view.camera.position.x, view.camera.position.y, view.camera.position.z]
    const dir = qRotate(qFromYawPitch(input.yaw, input.pitch), [0, 0, -1])
    input.assist.refresh({
      origin,
      dir,
      candidates: share > 0 ? assistCandidates(origin, dir) : [],
      share,
      los: (c) => assistVisible(c, origin),
    })
  }

  // Transient one-liner in the help row (server rejections, hitch events).
  let notice = ''
  let noticeUntil = 0
  const showNotice = (text: string): void => {
    notice = text
    noticeUntil = performance.now() + 4000
  }
  // Say so when a pad arrives. Without it the only feedback a controller ever
  // gives is the pawn moving — so a pad that is connected but not working looks
  // exactly like a pad that is not connected, and the player has no way to tell
  // which of the OS, the browser or the game is the one not seeing it.
  input.pad.onChange = (connected, id) => {
    if (!connected) {
      showNotice('controller disconnected')
      // A pad unplugged mid-effect has nothing left running to end it.
      input.rumble.reset()
      return
    }
    // The id is long and vendor-formatted ("Microsoft Xbox 360 for Windows
    // Controller (STANDARD GAMEPAD Vendor: 3537 Product: 1014)"); the leading
    // words are the useful part and the notice line is not wide.
    showNotice(`controller connected — ${id.replace(/\s*\(.*$/, '').trim().slice(0, 28) || 'gamepad'}`)
  }
  // PERSISTENT full-width banner for connection truth. A 4 s notice was the
  // only sign a tab had dropped to offline-local, after which it kept taking
  // input as a parallel universe — two such tabs literally show two different
  // games. Connection state must be unmissable.
  const showBanner = (text: string): void => {
    let el = document.getElementById('schizo-net-banner') as HTMLDivElement | null
    if (!el) {
      el = document.createElement('div')
      el.id = 'schizo-net-banner'
      el.style.cssText =
        'position:fixed;top:0;left:0;right:0;z-index:100;padding:10px 16px;' +
        'background:#b91c1c;color:#fff;font:600 15px/1.4 system-ui,sans-serif;' +
        'text-align:center;letter-spacing:.02em;pointer-events:none;'
      document.body.appendChild(el)
    }
    el.textContent = text
  }
  if (auth.session) {
    auth.session.onServerNotice = showNotice
    auth.session.onClosed = () => {
      // Rejoin by reload: the boot path retries the hub 3× over ~6 s, so a
      // hub restart heals itself; a hub that stays down lands in offline
      // mode WITH the banner below — never silently.
      showBanner('CONNECTION LOST — rejoining…')
      setTimeout(() => location.reload(), 1500)
    }
  }

  document.addEventListener('keydown', (e) => {
    if (!input.locked) return
    // Keyboard zoom (-/= like map apps): a fallback that goes STRAIGHT to the
    // camera, bypassing the whole wheel pipeline (palette/beam claims, wheel
    // event delivery — which has wedged under pointer lock on Wayland). If
    // the wheel ever dies again, these still zoom, and whether they work
    // splits "events lost" from "camera stuck" in one keypress.
    if (e.code === 'Minus') return cameraRig.zoom?.(1)
    if (e.code === 'Equal') return cameraRig.zoom?.(-1)
  })
  // While a weapon is wielded the gun owns the mouse — LMB fires, G tosses —
  // so the fire/toss buttons must reach the pawn script whatever else is true.
  // It used to guard the tool click too, and that is the half ADR 0076 removed.
  const pawnWieldingNow = () =>
    playerId !== null && ((world.entities.get(playerId)?.animFlags ?? 0) & AnimFlags.WIELD) !== 0

  // First gesture unlocks WebAudio (autoplay policy) — any click will do.
  view.renderer.domElement.addEventListener('mousedown', () => audio.resume())
  // Keyboard counts as the user gesture too — kills the autoplay warning for
  // key-first sessions (studio scrubbing, ?avatar viewing).
  document.addEventListener('keydown', () => audio.resume(), { once: true })

  // Per-tick smoothing of the aim-corrected look, scaled by (1 − weight) so it
  // only softens the near-wall fade band and is a NO-OP at range (zero aim lag).
  // Set to 1 to disable the smooth (keep the fade). Runs at sim-tick cadence.
  const AIM_CORRECT_SMOOTH = 0.35
  // TRUE modular wrap to [-π, π] — not a single-step one. The correction's
  // atan2 yaw is wrapped while the mouse yaw ACCUMULATES (2π per net full
  // turn); a single ±2π step only covers deltas within 3π, so past one net
  // turn a residual 2πk survived into the weighted blend and the sampled yaw
  // landed BETWEEN two representations a full turn apart — the pawn faced
  // (and ran) a genuinely wrong direction, worse the longer the session.
  const wrapPi = (a: number): number => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2
  let aimYaw = Number.NaN
  let aimPitch = Number.NaN

  /**
   * WHO MAY BEAM — asked of the SIM, not of a client-side mode (ADR 0076).
   *
   * The mask used to read `tools.activeId !== 'grab'`: the grab TOOL was how
   * these bits reached the pawn, and it was the default tool, so bare hands
   * beamed. The tools are gone, and the replacement is not a constant here —
   * it is `PlayerState.canGrab`, which the pawn resolves every tick from
   * whatever its world says grants the beam.
   *
   * Reading the sim rather than keeping a local copy is the whole point. The
   * same field gates the crosshair's `beam`/`carry` bracket below, so the
   * prompt and the verb cannot disagree — which is the failure `AimSystem`'s
   * header calls out about mirroring the pawn's rules by hand.
   *
   * Wielding still overrides: GRAB is the fire channel with something in your
   * hands, whatever the grant says.
   */
  const pawnMayGrab = (): boolean =>
    playerId !== null && pawnStateOf(world.entities.get(playerId)).canGrab === true

  const sampleFrame = () => {
    const f = input.sample()
    if (!pawnWieldingNow() && !pawnMayGrab()) f.buttons &= ~(Buttons.GRAB | Buttons.THROW)
    // Aim correction: re-derive look angles as eye→crosshair-point, so the
    // sim's eye ray lands exactly where the crosshair shows despite the
    // camera's shoulder offset. Faded toward the raw mouse yaw as the crosshair
    // nears a wall (c.weight), where the parallax correction is unstable and
    // snaps the facing back and forth; a light (1−weight)-scaled smooth eases
    // the fade band. Skipped while driving — the pawn's eye isn't the aim frame.
    if (drivingId === null && playerId !== null) {
      const c = aim.correction(playerEyePos(1))
      if (c) {
        const targetYaw = f.yaw + wrapPi(c.yaw - f.yaw) * c.weight
        const targetPitch = f.pitch + (c.pitch - f.pitch) * c.weight
        const sm = AIM_CORRECT_SMOOTH + (1 - AIM_CORRECT_SMOOTH) * c.weight // → 1 (instant) at range
        if (Number.isNaN(aimYaw)) {
          aimYaw = targetYaw
          aimPitch = targetPitch
        } else {
          aimYaw += wrapPi(targetYaw - aimYaw) * sm
          aimPitch += (targetPitch - aimPitch) * sm
        }
        f.yaw = aimYaw
        f.pitch = aimPitch
      } else {
        aimYaw = Number.NaN // re-engage snaps to the current raw yaw, no stale lag
      }
    }
    return f
  }

  // Driving = possessing any entity other than my pawn.
  let drivingId: number | null = null
  // The orbit distance that frames the vehicle currently being driven, and
  // which vehicle it was measured for — a hundred-part sweep is not a
  // per-frame loop, and the answer cannot change while you sit in it.
  let driveDist = 0
  let driveMeasured: number | null = null
  const detectDriving = (): void => {
    const was = drivingId
    drivingId = null
    for (const ent of world.entities.values()) {
      if (ent.possessedBy === clientId && ent.id !== playerId) {
        drivingId = ent.id
        break
      }
    }
    // THE MODE SWITCH (ADR 0021). `vehicle` is exclusive, so pushing it mutes
    // every on-foot verb and frees their inputs for the driving set — which is
    // what lets RT be the trigger on foot and the accelerator here, with the
    // conflict checker agreeing that both are legal. The context was declared
    // when the stack was written and had never been pushed by anything, so
    // driving had been reinterpreting the pawn's own wish vector as throttle.
    //
    // Derived from possession rather than tracked alongside it: a seat can be
    // left by an op nobody here originated (the hub unseating you, a crash
    // handing you a ragdoll), and a flag maintained beside the truth is a flag
    // that eventually disagrees with it.
    if ((was === null) !== (drivingId === null)) {
      if (drivingId === null) input.actions.contexts.pop('vehicle')
      else input.actions.contexts.push('vehicle')
    }
  }
  // A hideRider drives-seat is a BODY DOUBLE — the crash/death ragdoll: the
  // possessed entity REPLACES your body rather than carrying it. Camera
  // follow and tool lockout still apply (you ARE that tumbling thing), but
  // driving-flavored HUD (speedometer, drive help) must stay off: a corpse
  // showing km/h reads as a bug, because it is one (combat ledger, HIT-3
  // follow-up).
  const bodyDoubleRide = (): boolean => {
    if (drivingId === null) return false
    const ent = world.entities.get(drivingId)
    return ent?.def.seats?.[ent.possessedSeat]?.hideRider === true
  }

  // Tow hitch: back the driven vehicle's tow ball under a trailer coupler at a
  // crawl and it clunks on by itself — no key, no label; H unhitches. The op
  // couples the vehicle's `hitch` point to the nearest `hitchBall` entity with
  // a SPHERICAL (ball) joint at the TRUE authored anchors, `mate` seating the
  // trailer exactly onto the ball first (see the joint op) — so the coupling is
  // visibly mated AND born satisfied. Both sides are DEF CAPABILITIES (not def
  // names), so a new tow vehicle or trailer works here untouched (schizo ADR 0010).
  //
  // Spherical, not revolute: a real hitch IS a ball. An unhitched trailer rests
  // nose-down on its tongue, so at connect time its axes never align with the
  // truck's — a revolute would constrain that tilt and the solver would correct
  // the whole pitch error in one step, kicking both bodies airborne.
  const HITCH_COUPLE = 0.6 // m ball-to-coupler — forgiving capture zone: the mate carries the last bit so a rough back-up still clunks on
  const HITCH_REARM = 1.2 // m — after unhitch, pull the ball this far away before it can couple again (stays above the couple zone)
  const HITCH_MAX_SPEED = 2.5 // crawl-ish — you back onto a coupler; a gentle roll-up still takes
  let hitchJointId: number | null = null
  let hitchArmed = true
  // Nearest hitchBall within the re-arm radius (the widest distance the logic
  // cares about) for the driven vehicle — null when not driving a hitch vehicle
  // or nothing is near.
  // The hull-root part a hitch/hitchBall anchor lives in: the def's named
  // `part`, else the entity's FIRST part (like the camera-focus code) — never
  // a hardcoded 'chassis', so a differently-rooted tow vehicle needs no edit.
  const firstPart = (ent: { partIds: Map<string, number> }): string => ent.partIds.keys().next().value!
  const hitchTarget = (): { id: number; d: number; ballLocal: V3; ballPart: string } | null => {
    if (drivingId === null) return null
    const tower = world.entities.get(drivingId)
    const hitch = tower?.def.hitch
    if (!tower || !hitch) return null
    const trec = world.bodies.get(tower.partIds.get(hitch.part ?? firstPart(tower))!)?.rb
    if (!trec) return null
    const tt = trec.translation(), tq = trec.rotation()
    const hw = vAdd([tt.x, tt.y, tt.z], qRotate([tq.x, tq.y, tq.z, tq.w], hitch.anchor))
    let best: { id: number; d: number; ballLocal: V3; ballPart: string } | null = null
    let bestD = HITCH_REARM
    for (const ent of world.entities.values()) {
      const ball = ent.def.hitchBall
      if (!ball || ent.id === tower.id) continue
      const ballPart = ball.part ?? firstPart(ent)
      const rec = world.bodies.get(ent.partIds.get(ballPart)!)?.rb
      if (!rec) continue
      const bt = rec.translation(), bq = rec.rotation()
      const bw = vAdd([bt.x, bt.y, bt.z], qRotate([bq.x, bq.y, bq.z, bq.w], ball.anchor))
      const d = Math.hypot(hw[0] - bw[0], hw[1] - bw[1], hw[2] - bw[2])
      if (d < bestD) { bestD = d; best = { id: ent.id, d, ballLocal: ball.anchor, ballPart } }
    }
    return best
  }
  // Runs every frame while driving: couples when armed, in the zone, and slow.
  const autoHitch = (): void => {
    if (drivingId === null || hitchJointId !== null) return
    const tower = world.entities.get(drivingId)
    const hitch = tower?.def.hitch
    if (!tower || !hitch) return
    const best = hitchTarget()
    // Hysteresis: an unhitch disarms; only clearing the re-arm radius re-arms,
    // so dropping a trailer doesn't instantly pick it back up.
    if (best === null) {
      hitchArmed = true
      return
    }
    if (!hitchArmed || best.d > HITCH_COUPLE) return
    const trec = world.bodies.get(tower.partIds.get(hitch.part ?? firstPart(tower))!)!.rb
    const lv = trec.linvel()
    if (Math.hypot(lv.x, lv.y, lv.z) > HITCH_MAX_SPEED) return
    const a = { ent: drivingId, part: hitch.part ?? firstPart(tower) }
    const b = { ent: best.id, part: best.ballPart }
    hitchJointId = auth.hitch(a, b, hitch.anchor, best.ballLocal)
    showNotice('trailer hitched')
  }
  const tryUnhitch = (): void => {
    if (hitchJointId === null) return
    auth.unjoint(hitchJointId)
    hitchJointId = null
    hitchArmed = false
    showNotice('unhitched')
  }

  // Crouch lowers the eye: the sim's ray snaps, but the camera/aim eye eases
  // so the view dips instead of popping.
  const EYE_H = pawnOpts?.eyeHeight ?? 1.6
  const EYE_H_CROUCHED = pawnOpts?.eyeHeightCrouched ?? 1.1
  let camEyeH = EYE_H
  /** Is the camera inside the pawn's head? Set by the camera rig at the end of
   *  the frame, read at the top of the next one — see the `fpView` build. */
  let fpActive = false
  // The eye offset is a LENGTH, so it belongs to the body wearing it
  // (ADR 0007). `pawnOpts` is built once at app setup from the base tuning and
  // cannot know a morph, so held at 1 a 1.8× character's first-person camera
  // sits inside its own chest — measured looking at one. Cached against the
  // morph OBJECT, which is stable per entity and literally shared by every
  // canonical body, so this costs one lookup and no allocation for the
  // overwhelmingly common case.
  let camEyeMorph: BodyMorph | null = null
  let camEyeScale = 1
  let camCrouchScale = 1
  let camClipEnt: number | null = null // entity currently clipping the camera (stats line)
  const camAttached = new Set<number>() // pawn attachments the camera ray skips (reused per frame)
  // Mantle weight: the camera's vertical follow lags the climb, then
  // catches up — mass instead of elevator. Near-instant outside climbs.
  // Skull-base → eyes. Yaw-only so looking down shows the chest like an
  // FPS, not the neck cavity. 12 cm put a tall VRM behind the lens.
  const AVATAR_FP_FORWARD = 0.08
  const playerEyePos = (alpha: number): V3 => {
    const rec = playerId !== null ? world.bodies.get(bodyIdOf(playerId, 0)) : undefined
    if (!rec) return [0, 2, 8]
    // First person sits in the VRM neck hole setup() cut, then
    // a little forward to the eyes. The prim eye is on the capsule, so
    // looking down saw the outside of the chest.
    const head = fpActive && playerId !== null ? rig.avatarBones.get(playerId)?.get('head') : undefined
    if (head) {
      const f = AVATAR_FP_FORWARD * camEyeScale
      return [
        head.pos.x - Math.sin(input.yaw) * f,
        head.pos.y,
        head.pos.z - Math.cos(input.yaw) * f,
      ]
    }
    return [
      rec.prevPos[0] + (rec.currPos[0] - rec.prevPos[0]) * alpha,
      rec.prevPos[1] + (rec.currPos[1] - rec.prevPos[1]) * alpha + camEyeH,
      rec.prevPos[2] + (rec.currPos[2] - rec.prevPos[2]) * alpha,
    ]
  }

  const appHandle: SchizoApp = {
    world,
    playerId,
    clientId,
    input,
    scene: view.scene,
    // Late seeding (ADR 0119): the title screen's Play. Local only — see the
    // interface for why a match refuses rather than pretends.
    seed: (fn) => {
      if (!(auth instanceof LocalAuthority)) {
        console.warn('[schizo] seed() is solo-only — the hub owns a match world. Ignored.')
        return false
      }
      auth.seed(fn)
      return true
    },
    // ADR 0124. Declared below with the frame loop it drives; the handle only
    // forwards, so the TDZ closes long before a site can call it.
    warm: (scope) => warmNow(true, undefined, scope === 'visible'),
    // Derived render state, read-only (ADR 0119) — the site's gate on
    // uncovering a screen before the body on it has its skin.
    wearing: (id) => avatars.isBound(id),
  }
  /**
   * WHAT WENT WRONG, COUNTED — the two faults that present a BLACK FRAME and
   * then say nothing more about it.
   *
   * `frame-guard.ts` drops a throwing frame and reports the first of each
   * distinct fault; a frame that throws part-way through `view.render()`
   * leaves the swapchain cleared and not drawn, which is a black flash, and
   * every repeat after the first is silent by design (a console with three
   * thousand copies of one error is as unreadable as an empty one). A lost or
   * erroring GPU device is the same story from the other side: three logs it
   * and the picture goes black, and by the time anyone looks the line has
   * scrolled away.
   *
   * So both are COUNTED and put on the panel, where a number that is not zero
   * is the whole diagnosis. The console still gets the details.
   */
  let gpuFaults = 0
  /** Assigned at the bottom, with the frame loop it wraps. The handle below
   *  only reads it from inside a call, long after. */
  let guard: import('./frame-guard').FrameGuard
  {
    const r = view.renderer as unknown as {
      onDeviceLost?: (info: unknown) => void
      onError?: (info: unknown) => void
    }
    const lost = r.onDeviceLost?.bind(view.renderer)
    const erred = r.onError?.bind(view.renderer)
    r.onDeviceLost = (info: unknown): void => {
      gpuFaults++
      lost?.(info)
    }
    r.onError = (info: unknown): void => {
      gpuFaults++
      erred?.(info)
    }
  }
  /** THE FRAME THAT STALLED (`hitch.ts` for why) — always sampled; `?hitch`
   *  adds a console line per event, and `__schizo.hitches.all()` is the
   *  evidence a bug report can carry. */
  const hitches = new HitchLog()
  const hitchLog = urlParams.has('hitch')
  /**
   * `?texlog` — WHICH TEXTURE IS BEING RE-SENT (texlog.ts).
   *
   * A DevTools trace of this game put 52 % of the time inside its stalled
   * frames in `copyExternalImageToTexture`, reached from `Bindings._update →
   * Textures.updateTexture` in the transparent pass. Nothing three counts moves
   * for that — the texture already exists, it is being uploaded AGAIN — so the
   * hitch log reports "no counter moved" and the frame looks like a GC. This
   * names the texture instead of leaving it to be guessed at.
   */
  const texlog = urlParams.has('texlog') ? new TexLog() : null
  if (texlog !== null) {
    console.log(
      texlog.install(view.renderer)
        ? '[schizo] texture upload log: ON (?texlog) — a line per hitch, worst texture first'
        : '[schizo] texture upload log: UNAVAILABLE — three no longer exposes `_textures`',
    )
  }
  /** Written in place per frame — the frame path allocates nothing. */
  const hitchCounts: HitchCounts = {
    pipelines: 0,
    programs: 0,
    geometries: 0,
    textures: 0,
    entities: 0,
    bodies: 0,
  }
  const hitchState: HitchState = { ticks: 1, shed: 0, dynamicScale: 1, heapMB: -1 }

  // Dev console handle — introspect the live sim (window.__schizo.world etc.);
  // `online` exposes net diagnostics + a manual resync() trigger. `renderer`/
  // `camera` are the render objects (not on the typed handle); `cameraRig` is
  // the swappable rig.
  ;(window as unknown as Record<string, unknown>).__schizo = {
    ...appHandle,
    // ?record dev handles. `replay()` snapshots the session so far;
    // `verify(rec)` re-runs it in a fresh world and reports whether every
    // checkpoint matched — so 'is this reproducible?' is answerable in the
    // console, on the machine that saw the bug, before anyone files anything.
    replay: () => (auth instanceof LocalAuthority ? auth.replay() : null),
    verify: (rec: Replay) => verifyReplay(rec, registry, { worldHash: opts.worldHash }),
    renderer: view.renderer,
    camera: view.camera,
    view,
    /** `__schizo.probe()` — what the frame submits at each of the world's
     *  named stations (docs/performance.md). Counts are exact on any adapter;
     *  the milliseconds ride along and the headless golden drops them. */
    probe: (stations?: readonly ProbeStation[]) =>
      runProbe(
        {
          setPose: (p) => {
            probePose = p
          },
          nextFrame: () => new Promise<void>((r) => probeWaiters.push(r)),
          read: () => {
            const info = view.renderer.info
            const canvas = view.renderer.domElement
            return {
              drawCalls: info.render.drawCalls,
              triangles: info.render.triangles,
              passes: info.render.frameCalls,
              geometries: info.memory.geometries,
              textures: info.memory.textures,
              buffer: [canvas.width, canvas.height],
              pixelRatio: view.renderer.getPixelRatio(),
              gpuMs,
            }
          },
          // A downward ray rather than the terrain view: the framework must
          // not learn what a heightfield is, and "what would I stand on here"
          // keeps a station on a roof or a deck.
          groundAt: (x, z) => {
            const hit = world.raycast([x, 400, z], [0, -1, 0], 800)
            return hit ? hit.point[1] : 0
          },
          device: () => describeDevice(view.device),
        },
        stations ?? opts.probeStations ?? [{ name: 'here', pos: [view.camera.position.x, view.camera.position.y, view.camera.position.z], yaw: 0, pitch: 0, absolute: true }],
      ),
    aim,
    cameraRig,
    online,
    rig,
    avatars,
    // Null only under ?crowdskin=off — `crowd.parityProbe(__schizo.world, id)`
    // is ADR 0046's live gate: K_j vs the reference clone, on real hardware.
    crowd,
    models,
    audio,
    fx,
    // Beside `fx` for the same reason, and it earns its place twice over:
    // ADR 0070's numbers are all first-pass and gore can only be judged live,
    // so `__schizo.blood.wound([x,y,z], [dx,dy,dz])` is the tuning loop.
    blood,
    // Beside `blood` for its reason exactly (see there): ADR 0115's numbers
    // are all first-pass, a stroke lives for a sixth of a second, and the
    // question "does the rim read against this sky" cannot be answered by
    // sprinting past a wall thirty times. `__schizo.speedLines.probe(ink, at,
    // right, up)` holds one of each taper still.
    speedLines,
    // The frame log (`hitch.ts`): `__schizo.hitches.all()` is every stall this
    // session with the counter deltas that name it, and `p99()` is the number
    // "smooth" is defined on.
    hitches,
    /** Frames dropped to a throw, and GPU device faults — the two causes of a
     *  black flash. `seen` names the distinct frame faults. */
    faults: () => ({ frame: guard.faults(), gpu: gpuFaults, seen: guard.seen() }),
  }

  // --- Frame loop. Local mode steps here; online mode steps in the session.
  let last = performance.now()
  let fps = 60
  // How often we are allowed to DRAW (ADR 0043). Polled from the setting key
  // each callback rather than pushed, the way `AvatarSync` reads its own —
  // a setting is a plain localStorage key with no change event, and polling is
  // what makes the menu pick land on the next frame instead of the next reload.
  const frameCap = new FrameGate()
  // The CPU half of the frame. Smoothed on the same window as `fps` — one
  // frame's timing is noise, and these exist to be READ off a HUD.
  let simMs = 0
  let rigMs = 0
  let avatarMs = 0
  let renderMs = 0
  let ticks = 1
  // THE LOAD GOVERNOR (render/governor.ts): sustained overload sheds render
  // quality (pose strides, hero-avatar budget) instead of frame rate, and
  // gives it back when the load passes. Render-only by rule — it must never
  // reach the sim.
  /** Per-frame camera scratch, hoisted for the reason the rig hoists its own
   *  (`rig/ctx.ts`): a fresh object 60-144 times a second is GC for nothing. */
  const juiceOut = { fovAdd: 0, offX: 0, offY: 0, offZ: 0 }
  const subjVel: V3 = [0, 0, 0]
  const juiceOffScratch: V3 = [0, 0, 0]
  const gov = mkGovernor()
  /** The GPU sibling (ADR 0117): dynamic resolution. Publishes a scale on
   *  `view.dynamicScale`; content's `applyResolution` reads it, so the buffer
   *  keeps one owner with three inputs (tier budget, Resolution row, this). */
  const resGov = mkResolutionGovernor()
  /** Smoothed frame interval — the overload signal where `timestamp-query`
   *  is absent, which is most phones. */
  let frameMs = 16.7
  /** Last resolved GPU time, or null where the adapter has none. Held across
   *  frames because the query lands on some frames and not others. */
  let gpuMs: number | null = null
  /** What the governor last saw of the buffer — ratio, pass count, and its
   *  own rung — so it can tell its own step from somebody else's change. */
  let lastRatio = view.renderer.getPixelRatio()
  let lastPasses = 0
  let lastGovStep = resGov.step
  /** The probe's hold on the camera: non-null while `__schizo.probe()` is
   *  sweeping, written over the rig's pose so the loop's own frame is the
   *  frame at the station (see `ProbeHost`). */
  let probePose: { pos: [number, number, number]; yaw: number; pitch: number } | null = null
  const probeWaiters: (() => void)[] = []
  /**
   * THE WARM (ADR 0124, `render/warm.ts`) — everything compiled before anyone
   * is playing, and the two pieces of frame-loop state that takes.
   *
   * `WARM_SETTLE_FRAMES` is a settle: seeding queues ops that drain on a TICK, and
   * every per-entity system (emitters, lamp beams, prim pools, crowd rows)
   * binds during its first CPU frame. Compiling before that would
   * compile a world that has not arrived yet. Three frames is two ticks at
   * 60 Hz plus one to bind the result. These frames queue compute and skip
   * drawing; first-use GPU work belongs to the preparation stage afterward.
   *
   * `warming` suppresses the frame while the compile holds the scene pass's
   * render target: a frame drawn then would render the game into the pass's
   * own target and present nothing.
   */
  const WARM_SETTLE_FRAMES = 3
  /**
   * Asset-preparation watchdog interval, ms; not a GPU deadline.
   *
   * What this one waits on can fail to arrive rather than fail: rAF stops in a
   * background tab, and a VRM fetch can stall without rejecting. Either would
   * leave the warm running forever — no sim, no input, no draw, the last frame
   * frozen on screen and nothing in the console. That is the exact failure
   * `frame-guard.ts` exists to abolish, and it cannot catch this one because
   * nothing throws. (The COMPILE's own way of never settling is
   * `WARM_STALL_MS`'s, in `render/warm.ts`.)
   *
   * So the warm is bounded and gives up loudly. What is lost by giving up is
   * what the game did before it existed: pipelines compile on first draw.
   *
   * ⚠ AND IT MUST NOT LAND ON A LIVE COMPILE, which holds the renderer's
   * colour attachments and presents BLACK frames if the loop is let go while
   * it does (`render/warm.ts`'s header, ADR 0125). So it covers only the
   * phases BEFORE GPU work. CPU settle and background-tab waits defer it;
   * it is cancelled before compute or scene compilation begins. If it
   * does fire it ABANDONS the warm as well as releasing the frame: a compile
   * started after the frame was let go is the same black frame, later.
   */
  const WARM_TIMEOUT_MS = 20_000
  /**
   * One warm's deadline and its verdict — PER WARM, not per app.
   *
   * A single shared flag looks like it works and does not: two warms can be
   * queued (the site after seeding, a player changing preset), and whichever
   * ran second would clear the first one's verdict while the first was still
   * inside its prewarm. That first warm would then bind the renderer behind a
   * frame that had already been let go — the black frame this whole mechanism
   * exists to prevent, arriving by a longer road.
   */
  interface WarmGate {
    /** The deadline fired: this warm must not bind anything from here on. */
    abandoned: boolean
    /** Stand this warm's deadline down — from here the compile bounds itself. */
    disarm(): void
  }
  const frameWaiters: (() => void)[] = []
  const preparedComputes = new PreparedComputes(
    (node) => { view.renderer.compute(node) },
    () => {
      // WebGPU's queue completion covers driver work that the synchronous
      // compute API merely submits. Three's computeAsync only awaits init.
      const backend = view.renderer.backend as unknown as {
        device: { queue: { onSubmittedWorkDone(): Promise<void> } }
      }
      return backend.device.queue.onSubmittedWorkDone()
    },
  )
  view.compute = preparedComputes.submit
  let settling = false
  let finishing = false
  let warming = false
  let activeWarmGate: WarmGate | null = null
  const nextFrame = (): Promise<void> => new Promise<void>((r) => frameWaiters.push(r))
  const runWarm = async (settle: boolean, gate: WarmGate, change?: () => void, visibleOnly = false): Promise<void> => {
    activeWarmGate = gate
    const qualityChange = change !== undefined
    let releasePresentation: (() => void) | undefined
    // The hitch log's baseline is void from here: the compile's own frames are
    // long, and on a tier change the median before it described a different
    // machine. Reset at the START, so the frames the warm holds are not the
    // ones it is judged by.
    hitches.reset()
    try {
      if (qualityChange) {
        // Capture in the submitted frame's microtask, before WebGPU expires
        // its canvas texture and before the preset can resize that canvas.
        await nextFrame()
        if (gate.abandoned) return
        releasePresentation = holdPresentation(view.renderer.domElement)
      }
      // The SETTLE, for the caller that has just seeded: ops drain on a TICK,
      // and every per-entity system (emitters, lamp beams, prim pools, crowd
      // rows) binds on the first frame its entity is drawn, so compiling
      // sooner would compile a world that has not arrived. Three CPU frames
      // settle a seeded world; a tier change needs one to bind its resources.
      settling = true
      preparedComputes.begin()
      opts.onPrepare?.(qualityChange ? 'quality' : 'avatars')
      change?.()
      // Systems still bind on real simulation frames, but neither compute
      // dispatches nor the render/post chain run until preparation owns them.
      // A graph change needs one CPU frame to bind its new quality resources.
      for (let i = 0; i < (settle ? WARM_SETTLE_FRAMES : 1); i++) await nextFrame()
      if (gate.abandoned) return
      // Model loading/clone binding is asynchronous and can outlast three
      // CPU frames. Compile only after those models reach the real scene.
      await settleModelBindings(() => models.binding, nextFrame)
      if (gate.abandoned) return
      settling = false
      // Stop spending GPU time on the covered world while assets are prepared.
      // A graph replacement also belongs inside this exclusive interval:
      // disposing a target from a menu callback can invalidate a live compile.
      warming = true
      opts.onPrepare?.(qualityChange ? 'quality' : 'avatars')
      // Every avatar group, not only the defs already on the map — a wave that
      // brings the first tank must not pay for its VRM bind mid-fight. Inside
      // the try: a malformed VRM rejects the bind, and an unhandled rejection
      // here would poison the chain below for the rest of the session.
      if (crowd && !qualityChange) await crowd.prewarm(world)
      // Let go while we were loading? Then do not bind the renderer now —
      // the frame is already drawing (see WARM_TIMEOUT_MS above).
      if (gate.abandoned) return
      // From here the compile bounds itself, and the deadline must not land on
      // a compile that is working: doing so builds every pipeline it has left
      // against the wrong attachments (ADR 0125).
      gate.disarm()
      warming = true
      opts.onPrepare?.(qualityChange ? 'quality' : 'shaders')
      const computeStart = performance.now()
      const dispatches = await preparedComputes.flush()
      console.log(`[schizo] compute preparation: ${dispatches} dispatches in ${(performance.now() - computeStart).toFixed(0)} ms`)
      // …and the world's own second views (the water's planar reflector, on
      // the tier that has one). Asked HERE rather than cached: a tier change
      // queues another warm, and by then the answer can differ.
      // Full scenario preparation includes hidden effects. The opening view
      // and preset switches only need their actual passes; later first-use
      // effects take the renderer's asynchronous pipeline path.
      if (!qualityChange && !visibleOnly) {
        const r = await warmScene(view, environment?.warmViews?.() ?? [])
        console.log(`[schizo] warm: ${r.pipelines} pipelines over ${r.objects} objects in ${r.ms.toFixed(0)} ms${r.views.length > 0 ? ` (+ ${r.views.join(', ')})` : ''}`)
      }
      const passesStart = performance.now()
      const passPipelines = await warmRenderPasses(view, async () => {
        // The handoff must include a real update: avatar poses, water state
        // and other late material changes happen there, not in view.render.
        // Keep async pipeline preparation active through that first frame.
        finishing = true
        try { await nextFrame() } finally { finishing = false }
      }, qualityChange || visibleOnly ? 8 : Infinity)
      console.log(`[schizo] shadow/post preparation: ${passPipelines} pipelines in ${(performance.now() - passesStart).toFixed(0)} ms`)
      if (qualityChange) {
        // Pipeline readiness precedes GPU completion of the final picture.
        const backend = view.renderer.backend as unknown as {
          device?: { queue: { onSubmittedWorkDone(): Promise<void> } }
        }
        await backend.device?.queue.onSubmittedWorkDone()
      }
      if (qualityChange) console.log('[schizo] graphics applied in place')
    } catch (err) {
      // A failed warm is a slower first minute, not a broken session.
      console.warn('[schizo] warm failed — pipelines will compile on first draw:', err)
    } finally {
      releasePresentation?.()
      // A timed-out avatar load can finish after the next queued warm starts.
      // Its finally must not release that newer compile or hide its loader.
      if (activeWarmGate === gate) {
        activeWarmGate = null
        preparedComputes.cancel()
        settling = false
        finishing = false
        warming = false
        opts.onPrepare?.('idle')
      }
    }
  }
  /**
   * SERIALIZED, and never rejecting. Two callers can queue — the site between
   * seeding and handing over control, and content's tier switch, which a
   * player can trigger twice in a second — and a warm that ran while another
   * was mid-compile would render the game into the pass's own target.
   *
   * `.then(runWarm)` alone would be a trap: a rejection anywhere in the chain
   * propagates and every later `then` is SKIPPED, so one bad avatar would
   * silently disable every warm for the rest of the session. `runWarm` catches
   * its own faults and the race below cannot reject, so the chain cannot enter
   * that state — and the `catch` is kept anyway, because the cost of being
   * wrong about that is a feature that quietly stops working.
   */
  let warmChain: Promise<void> = Promise.resolve()
  const warmNow = (settle = true, change?: () => void, visibleOnly = false): Promise<void> => {
    warmChain = warmChain
      .then(() => {
        // The gate is built HERE, per queued warm, so one warm's deadline can
        // never speak for another's (see `WarmGate`).
        let timer: ReturnType<typeof setTimeout> | null = null
        const gate: WarmGate = {
          abandoned: false,
          disarm: () => {
            if (timer === null) return
            clearTimeout(timer)
            timer = null
          },
        }
        return Promise.race([
          runWarm(settle, gate, change, visibleOnly).finally(() => gate.disarm()),
          new Promise<void>((r) => {
            const timeout = (): void => {
              // Waiting for visible CPU settle frames is not a hung asset.
              // Background tabs deliberately stop receiving animation frames.
              if (settling || document.hidden) {
                timer = setTimeout(timeout, WARM_TIMEOUT_MS)
                return
              }
              timer = null
              console.warn('[schizo] warm timed out before it could compile — releasing the frame')
              gate.abandoned = true
              // ORDER MATTERS: the attachments go back BEFORE the frame is let
              // go, or the first frame out of the gate is the black one. A
              // no-op unless a compile is somehow holding them.
              releaseWarmBinding()
              preparedComputes.cancel()
              settling = false
              warming = false
              opts.onPrepare?.('idle')
              r()
            }
            timer = setTimeout(timeout, WARM_TIMEOUT_MS)
          }),
        ])
      })
      .catch((err) => {
        console.warn('[schizo] warm chain fault:', err)
      })
    return warmChain
  }
  view.warm = warmNow
  view.reconfigure = (change) => warmNow(false, change)
  let hudTimer = 0
  let lastHelp = ''
  let lastStats: import('./ui/hud').HudStats | null = null

  // --- Refocus glide. The first frame after a tab regains visibility runs a
  // CATCH-UP: the session steps the whole hidden-time debt at once, so every
  // moving body teleports ~half a second forward in one frame — "the world
  // jumps every time I switch windows". The bodies' visual error banks (the
  // machinery applyEntityState already uses for authoritative corrections)
  // turn that teleport into a glide: capture poses before the catch-up frame,
  // bank the deltas after, and pools.frame decays them smoothly. Capped per
  // body — a genuine teleport (resync, respawn) should still snap, not slide
  // across the map.
  const GLIDE_CAP = 5 // m — a sprint covers ~4 m in a half-second catch-up; beyond this the move was a teleport and should snap
  let refocusPending = false
  const preGlide = new Map<number, { pos: V3; rot: [number, number, number, number] }>()
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refocusPending = true
    })

  function frameBody(now: number): void {
    // --- THE FRAME CAP, first and before anything else in the frame (ADR 0043).
    //
    // A refused callback does no frame work — one storage read for the cap, and
    // out — and returns: `dt` keeps accumulating
    // toward the next admitted one, so the sim's fixed 60 Hz accumulator steps
    // exactly the ticks its elapsed time owes and the cap cannot change the
    // world. The 0.25 s `dt` clamp below is 7.5× the slowest cap's interval, so
    // no cap can starve it either.
    //
    // WHY IT DOES NOT SKIP ONLY THE DRAW, which is the tidier-looking version:
    // `input.pump` a few lines down LATCHES this frame's action edges and
    // clears the key/mouse pulses at the end of itself, and the readers that
    // consume those edges are in this function. Pumping on a callback that then
    // does not read them EATS a tap — the failure its own docblock warns about
    // ("the menu key just does nothing, occasionally"). Draw-only skipping also
    // saves almost nothing: the rig pose, the overlays and the HUD are the CPU
    // half of the frame, and the cap exists to stop paying for them.
    frameCap.setCap(frameCapHz())
    if (!frameCap.admit(now)) return
    // THE WARM HOLDS THE PICTURE (ADR 0124). `last` moves with it, so the
    // frame that resumes owes one frame of `dt` rather than the whole compile
    // — the sim must not catch up on time nobody was playing through.
    if (warming && !finishing) {
      last = now
      return
    }
    // THE FRAME BEFORE THIS ONE, RECORDED (`hitch.ts`) — interval and counters
    // together, at the top, because they have to describe the SAME frame.
    //
    // `now - last` is the span from the previous callback to this one, which
    // is the previous frame's whole length: its work, plus whatever it waited
    // for. Raw, before the sim's clamp — a 400 ms stall is 250 ms of `dt` and
    // 400 ms of hitch, and the 400 is what the player felt. The counters read
    // here have the previous frame's work in them and this frame's not yet, so
    // the delta against the last sample is exactly that frame's doing; `ticks`,
    // the shed level and the scale still hold its values too. Sampling after
    // the submit instead pairs each interval with the NEXT frame's deltas, so
    // a compile lands on a short frame and the long one reports "no counter
    // moved" — which is the one answer this log exists not to give.
    const rawFrameMs = now - last
    readPipelineCounts(view.renderer, hitchCounts)
    hitchCounts.geometries = view.renderer.info.memory.geometries
    hitchCounts.textures = view.renderer.info.memory.textures
    hitchCounts.entities = world.entities.size
    hitchCounts.bodies = world.bodies.size
    hitchState.ticks = ticks
    hitchState.shed = gov.level
    hitchState.dynamicScale = view.dynamicScale ?? 1
    hitchState.heapMB = readHeapMB()
    // `?texlog` (texlog.ts): which TEXTURE uploaded on this frame. Sampled
    // beside the hitch counters and for the same reason — a re-upload moves no
    // counter three exposes, so a stall it causes reads as "nothing changed".
    const uploads = texlog === null ? 0 : texlog.tick()
    const hitch = hitches.sample(now, rawFrameMs, hitchCounts, hitchState)
    if (hitch !== null && hitchLog) console.warn(describeHitch(hitch))
    if (hitch !== null && texlog !== null) {
      console.warn(`[texlog] that frame uploaded ${uploads} texture(s)\n${texlog.report()}`)
    }

    const dt = Math.min((now - last) / 1000, 0.25)
    last = now
    fps = fps * 0.95 + (dt > 0 ? 1 / dt : 60) * 0.05
    // Clamped like the sim's `dt`, so a tab coming back from the background
    // does not read as an overloaded GPU on its first frame.
    frameMs = frameMs * 0.9 + Math.min(dt * 1000, 250) * 0.1

    // Poll the pad and latch this frame's action edges (ADR 0018). Once, here,
    // and before anything reads an action: a `tap` edge consumed by whichever
    // caller asked first is a bug that only appears when a second caller does.
    // It runs even on frames that produce no input frame at all, because a
    // modal screen is navigated while `sample()` is returning neutral.
    input.pump(dt)

    // Two verbs the CLIENT owns — they request an op rather than setting a
    // bit, so there is nothing for the sim to read and they have to be
    // consumed here. Both were raw `keydown` handlers gated on `input.locked`
    // until ADR 0021, which is to say both were unreachable on a pad: a player
    // who hitched a trailer with a controller owned it for the rest of the
    // session, silently, because nothing on screen said the key existed.
    if (input.actions.pressed('unhitch')) {
      if (hitchJointId === null) showNotice('nothing hitched')
      else tryUnhitch()
    }
    // Flip-upright while hitched: the vehicle's recover script refuses to
    // teleport a jointed rig (it would leave the trailer behind and yank the
    // hitch), so say why nothing happened. The bit still goes through — this
    // is a hint, not a gate.
    if (input.actions.pressed('flipUpright') && drivingId !== null && hitchJointId !== null) {
      showNotice(`unhitch first — ${input.actions.glyph('unhitch', input.device.kind)}`)
    }

    const gliding = refocusPending
    if (gliding) {
      refocusPending = false
      preGlide.clear()
      for (const [id, rec] of world.bodies) {
        if (rec.fixed) continue
        preGlide.set(id, {
          pos: [rec.currPos[0], rec.currPos[1], rec.currPos[2]],
          rot: [rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3]],
        })
      }
    }

    // Timed, and the tick COUNT taken with it: the sim runs on a fixed 60 Hz
    // accumulator, so a frame that overruns steps it more than once and pays
    // the sim cost again before it ever reaches the screen. Without this
    // number a slow frame and a slow TICK look identical from outside.
    const tick0 = world.tick
    const simT0 = performance.now()
    const alpha = auth.step(dt, sampleFrame)
    simMs = simMs * 0.9 + (performance.now() - simT0) * 0.1
    ticks = world.tick - tick0

    // The governor's two signals, derived in `governorSignals` rather than
    // spelled out here: what counts as overload for a governor is exactly the
    // work it can shed, and that rule belongs beside the thresholds it reads
    // (ADR 0126). `rigMs`/`avatarMs` are last frame's smoothed values, which
    // is what a slow-twitch governor wants anyway.
    const govCpu = simMs + rigMs + avatarMs
    const sig = governorSignals(ticks, govCpu)
    const level = governorStep(gov, sig.overloaded, sig.relaxed)
    rig.loadShed = level
    avatars.setLoadShed(level)

    // …and the GPU half of the same idea.
    //
    // A BUFFER CHANGE SOMEBODY ELSE MADE IS NOT EVIDENCE: pipelines compile
    // on the frames after a preset change, and a resize or the Resolution
    // row invalidates the cost history just as completely. Without a settle
    // the governor reads a menu click as a machine that cannot cope. Detected
    // from the buffer itself rather than from content's setting key — no
    // seam, and it catches the tier, the row, a rotate and a resize alike.
    // Two signals, because on a 1× panel MEDIUM and HIGH share a ratio while
    // the pass count moves (3 / 8 / 20 / 25, measured); the governor's own
    // rung is what tells its step from everybody else's change.
    const ratioNow = view.renderer.getPixelRatio()
    const passesNow = view.renderer.info.render.frameCalls
    if ((ratioNow !== lastRatio || passesNow !== lastPasses) && resGov.step === lastGovStep) {
      resolutionGovernorSettle(resGov)
    }
    lastRatio = ratioNow
    lastPasses = passesNow
    lastGovStep = resGov.step
    // Resolved every frame, not at the 4 Hz stats tick: the governor wants a
    // signal. Stays 0 (→ null) on adapters without `timestamp-query`.
    void view.renderer.resolveTimestampsAsync()
    void view.renderer.resolveTimestampsAsync('compute')
    const ts = view.renderer.info.render.timestamp
    gpuMs = ts > 0 ? ts : null
    // What a frame is allowed to cost: the player's cap where they picked one,
    // else 60 — never the panel's own refresh, or a 144 Hz display at a healthy
    // 90 fps reads as permanent overload (`RES_UNCAPPED_TARGET_MS`).
    const budgetMs = Math.max(4, (frameCap.cap > 0 ? 1000 / frameCap.cap : Math.max(frameCap.refreshMs, RES_UNCAPPED_TARGET_MS)) - 1)
    view.dynamicScale = resolutionGovernorStep(resGov, {
      gpuMs,
      frameMs,
      cpuMs: govCpu,
      budgetMs,
      capped: frameCap.cap > 0,
      // `hasFocus()` rather than `!hidden`: an unfocused but visible window
      // still gets rAF and still lies about its timings.
      focused: typeof document === 'undefined' || document.hasFocus(),
      now,
    })

    if (gliding) {
      // The LOCAL pawn snaps with its camera — you expect to have kept
      // moving; it is the world around you that must not tear.
      const ownParts = new Set(
        playerId !== null ? world.entities.get(playerId)?.partIds.values() ?? [] : [],
      )
      for (const [id, pre] of preGlide) {
        if (ownParts.has(id)) continue
        const rec = world.bodies.get(id)
        if (!rec) continue
        const dx = pre.pos[0] - rec.currPos[0]
        const dy = pre.pos[1] - rec.currPos[1]
        const dz = pre.pos[2] - rec.currPos[2]
        const d = Math.hypot(dx, dy, dz)
        if (d < 1e-4 || d > GLIDE_CAP) continue
        rec.errPos[0] += dx
        rec.errPos[1] += dy
        rec.errPos[2] += dz
        rec.errRot = qNorm(qMul(pre.rot, qConj(rec.currRot)))
      }
      preGlide.clear()
    }
    const online = auth.session
    if (online) {
      if (netCap) {
        const pawns: Record<string, [number, number, number]> = {}
        for (const ent of world.entities.values()) {
          if (ent.possessedBy === null || ent.partIds.size === 0) continue
          const rec = world.bodies.get(ent.partIds.values().next().value!)
          if (!rec) continue
          const p = rec.rb.translation()
          pawns[ent.id] = [
            Math.round(p.x * 1000) / 1000,
            Math.round(p.y * 1000) / 1000,
            Math.round(p.z * 1000) / 1000,
          ]
        }
        netCapRing.push({
          t: Math.round(performance.now()),
          tick: world.tick,
          est: Math.round(online.clockNow() * 100) / 100,
          ra: Math.round(online.runAheadTicks() * 10) / 10,
          playout: online.playoutTicks(),
          corr: online.corrections(),
          rtt: online.rttMs(),
          pawns,
        })
        if (netCapRing.length > 300) netCapRing.shift()
      }
      // ?smoothdebug: surface render time-base discontinuities and
      // correction traffic — the evidence lane for jitter reports. A
      // "time-base jump" is the whole scene warping within one frame; the
      // clock slew should keep this silent outside genuine stalls.
      if (smoothDebug) {
        const cNow = online.clockNow()
        if (smoothPrevClock !== null) {
          const jump = cNow - smoothPrevClock - dt * TICK_RATE
          if (Math.abs(jump) > 0.5) console.warn(`[smooth] time-base jump ${jump.toFixed(2)} ticks`)
        }
        smoothPrevClock = cNow
        const cc = online.clockCorrections()
        if (cc.count !== smoothPrevCorrections) {
          smoothPrevCorrections = cc.count
          console.log(`[smooth] clock correction #${cc.count}: ${cc.last.toFixed(2)} ticks (slewing)`)
        }
        let maxErr = 0
        let maxId = -1
        for (const [id, rec] of world.bodies) {
          const e = rec.errPos
          const m = Math.hypot(e[0], e[1], e[2])
          if (m > maxErr) {
            maxErr = m
            maxId = id
          }
        }
        if (maxErr > 0.05) {
          // Name the culprit: banks are anonymous by default, and the live
          // "constant twitching" hunt needed the owning entity + part.
          const rec = world.bodies.get(maxId)
          const p = rec ? rec.rb.translation() : null
          const tag = rec
            ? `${rec.defName}#${rec.entityId}.${rec.part} @ ${p!.x.toFixed(1)},${p!.y.toFixed(1)},${p!.z.toFixed(1)}`
            : `body ${maxId}`
          console.log(`[smooth] max error-bank ${maxErr.toFixed(3)} m (${tag})`)
        }
      }
    }

    // Camera position (one frame stale — the rig draws before the camera
    // moves) feeds the rig's distance LOD; a 25 m gate cannot feel a frame.
    //
    // The FIRST-PERSON view is not stale in the part that matters. The MODE is
    // last frame's (it flips only when the zoom crosses its threshold, which no
    // one can see a frame of), but the eye and the look angles are this frame's
    // — built exactly as `camera.ts` will build them below. A viewmodel placed
    // off a frame-old camera swims on every fast turn, which is the one thing
    // the player would notice.
    let fpView: FirstPersonView | undefined
    if (fpActive && playerId !== null) {
      const q = qFromYawPitch(input.yaw, input.pitch)
      fpView = { entity: playerId, pos: playerEyePos(alpha), quat: q }
    }
    const rigT0 = performance.now()
    rig.frame(
      world, alpha, dt,
      [view.camera.position.x, view.camera.position.y, view.camera.position.z],
      fpView,
    )
    rigMs = rigMs * 0.9 + (performance.now() - rigT0) * 0.1
    spins.frame(world) // before pools.frame — overrides are read by writeMatrix
    wheels.frame(world, dt)
    pools.frame(alpha, world.bodies.values(), dt)
    physDebug.frame(world, alpha)
    flowDebug.frame(world, view.camera.position.x, view.camera.position.z)
    lamps.frame(world, alpha) // alpha: a beam samples the pose its lens is drawn at
    vehicleFx.frame(world, dt) // FIRST: shared per-vehicle slip + tire-heat, read below
    emitters.frame(world, dt, vehicleFx) // burnout smoke + exhaust + backfire, heat-driven
    skids.frame(world, dt, vehicleFx) // ground skid marks, world-space, heat-darkened
    // Gated on a tick like the remote-shot scan below: a seat is sim state and
    // cannot change without one, so at 144 Hz on a 60 Hz sim this skips two
    // walks in three. THE ASSUMPTION: a snapshot application also advances
    // the world (it does today). A future lane that delivered possession
    // without a tick would lag the `'vehicle'` context — re-check when
    // multiplayer un-parks (ADR 0053).
    if (ticks > 0) detectDriving()

    const pawnEnt = playerId !== null ? world.entities.get(playerId) : undefined
    const pawnFlags = pawnEnt?.animFlags ?? 0
    const pawnState = pawnEnt?.animState ?? AnimState.NORMAL
    const pawnCrouched = (pawnFlags & AnimFlags.CROUCH) !== 0
    const pawnWielding = (pawnFlags & AnimFlags.WIELD) !== 0
    const pawnAiming = (pawnFlags & AnimFlags.AIM) !== 0 && drivingId === null
    if (pawnEnt !== undefined && pawnEnt.morph !== camEyeMorph) {
      camEyeMorph = pawnEnt.morph
      const d = deriveBodyDims(pawnEnt.morph)
      camEyeScale = d.eyeFactor
      camCrouchScale = d.crouchFactor
      // The orbit's zoom range is a set of lengths too: without this a giant
      // frames its own chest where a normal pawn frames head-to-toe.
      cameraRig.setBodyScale?.(d.heightFactor)
    }
    camEyeH +=
      ((pawnCrouched ? EYE_H_CROUCHED * camCrouchScale : EYE_H * camEyeScale) - camEyeH) *
      Math.min(1, dt * 10)

    // --- Camera juice: an FOV punch on launch/sprint plus a landing dip +
    // shake, all derived from the pawn's own velocity (skipped while driving a
    // vehicle). Applied to the FOV target and the orbit focus below.
    // Written in place, not replaced — the frame path allocates nothing.
    juiceOut.fovAdd = 0
    juiceOut.offX = 0
    juiceOut.offY = 0
    juiceOut.offZ = 0
    let vehLatSlip = 0 // hull sideways-slide speed while driving (feeds the drift-lean)
    // The camera's subject (ADR 0114): the focused body's velocity and facing,
    // for a shot's lead room and a camera-owned shot's entry angle.
    subjVel[0] = 0
    subjVel[1] = 0
    subjVel[2] = 0
    let subjFacing = input.yaw
    if (drivingId === null && pawnEnt) {
      const pb = world.bodies.get(pawnEnt.partIds.get('body') ?? -1)
      if (pb) {
        const jvy = (pb.currPos[1] - pb.prevPos[1]) / DT
        const jvx = (pb.currPos[0] - pb.prevPos[0]) / DT
        const jvz = (pb.currPos[2] - pb.prevPos[2]) / DT
        subjVel[0] = jvx
        subjVel[1] = jvy
        subjVel[2] = jvz
        const pf = qRotate(pb.currRot, [0, 0, -1])
        if (Math.hypot(pf[0], pf[2]) > 0.05) subjFacing = Math.atan2(-pf[0], -pf[2])
        const jq = qFromYawPitch(input.yaw, input.pitch)
        const j = juice.update(jvy, Math.hypot(jvx, jvz), dt, qRotate(jq, [1, 0, 0]), qRotate(jq, [0, 1, 0]))
        juiceOut.fovAdd = j.fovAdd
        juiceOut.offX = j.offX
        juiceOut.offY = j.offY
        juiceOut.offZ = j.offZ
        // Footsteps: speed-based timer, plays from a small pool at the pawn's feet.
        // Fires on ground (NORMAL + low vertical velocity) and while wall-running.
        if (footsteps) {
          const wallrun = pawnState === AnimState.WALLRUN || pawnState === AnimState.WALLCLIMB
          const moving = pawnState === AnimState.NORMAL || wallrun
          const grounded = pawnState === AnimState.NORMAL && Math.abs(jvy) < 1.5
          // A climb's speed is vertical; its feet strike the wall all the same.
          footsteps.update(dt, pb.currPos, wallrun ? Math.hypot(jvx, jvy, jvz) : Math.hypot(jvx, jvz), moving && (grounded || wallrun))
        }
      }
    } else if (drivingId !== null) {
      // Vehicle juice: a speed-scaled FOV widen (reads as pace) + the hull's
      // lateral slip that banks the camera into a drift below. Derived from the
      // driven hull's velocity — no launch/dip/shake (those are on-foot).
      const dent = world.entities.get(drivingId)
      const hullId = dent?.partIds.values().next().value as number | undefined
      const hb = hullId !== undefined ? world.bodies.get(hullId) : undefined
      if (hb) {
        const lv = hb.rb.linvel()
        const hs = hullSlip([lv.x, lv.y, lv.z], hb.currRot)
        juiceOut.fovAdd = juice.driveVehicle(hs.speed)
        juiceOut.offX = 0
        juiceOut.offY = 0
        juiceOut.offZ = 0
        vehLatSlip = hs.lateralSlip
        subjVel[0] = lv.x
        subjVel[1] = lv.y
        subjVel[2] = lv.z
        const hf = qRotate(hb.currRot, [0, 0, -1])
        if (Math.hypot(hf[0], hf[2]) > 0.05) subjFacing = Math.atan2(-hf[0], -hf[2])
      }
    }

    // --- Wall-run: the camera tilts a few degrees AWAY from the face (+roll
    // tips the head left — away from a right-side wall). Render-only.
    // Camera roll: a drift-LEAN into the slide while driving (banks toward the
    // hull's sideways slide — GTA-style; sign is a feel call, confirm live), or
    // the wall-run tilt on foot. Both ease via the orbit's ROLL_EASE.
    const roll =
      drivingId !== null
        ? Math.max(-DRIFT_ROLL_MAX, Math.min(DRIFT_ROLL_MAX, -vehLatSlip * DRIFT_ROLL_GAIN))
        : pawnState === AnimState.WALLRUN
          ? (pawnFlags & AnimFlags.WALLRUN_L) !== 0
            ? -WALLRUN_CAM_ROLL
            : WALLRUN_CAM_ROLL
          : 0

    // --- Aim-down-sights: calmer mouse (the rig handles shoulder pull + FOV).
    input.sensScale = pawnAiming ? 0.55 : 1

    // --- Shots: the wielded weapon records each shot in ITS state; flash it,
    // trace it, and kick the camera (recoil the player actually fights). The
    // NUMBERS are the weapon's own (ViewDef.shot) — before that seam the
    // .50AE flashed, kicked and buzzed exactly like the carbine; the ?? are
    // the pre-seam constants, kept as the defaults.
    const weaponEnt = wieldedWeaponOf(world, pawnEnt)
    const shot = weaponStateOf(weaponEnt)
    const shotTick = shot.shotTick ?? 0
    let hudDealt: 'hit' | 'kill' | null = null
    if (weaponEnt && shot.shotFrom && shot.shotTo && shotTick > lastShotSeen) {
      lastShotSeen = shotTick
      const shotSpec = views[weaponEnt.defName]?.shot
      // The ray is cast from the PINNED weapon (replicated truth), but when
      // the wielder draws as an avatar the weapon is DRAWN on the avatar's
      // hand — so the flash and the tracer's near end move with it, or the
      // shot leaves thin air beside the barrel. Only the origin: `shotTo` is
      // the real impact and must not move. No-op without an avatar.
      fx.shot(models.muzzleOf(weaponEnt.id) ?? rig.remapPoint(weaponEnt.id, shot.shotFrom), shot.shotTo, shotSpec)
      // Exact impact burst from the authoritative ray: spray back
      // along the shot line; red on flesh (the sequenced-hit target class).
      if (shot.shotHit) {
        const bx = shot.shotFrom[0] - shot.shotTo[0]
        const by = shot.shotFrom[1] - shot.shotTo[1]
        const bz = shot.shotFrom[2] - shot.shotTo[2]
        const bl = Math.hypot(bx, by, bz) || 1
        // Impact keyed by the SIM's surface tag (flesh outranks); a hole only
        // on a hit the sim marked still — a decal on a mover would float.
        const kind = shot.shotHit === 2 ? 'flesh' : surfaceImpactKind(shot.shotSurface || undefined)
        fx.impact(shot.shotTo, [bx / bl, by / bl, bz / bl], kind)
        // The bleed rides the burst, off the authoritative ray: exact point,
        // exact travel direction, and the struck entity for the probes.
        if (kind === 'flesh') blood.wound(shot.shotTo, [-bx / bl, -by / bl, -bz / bl], shot.shotRef)
        if (shot.shotHit === 1 && shot.shotStill && shot.shotNormal) {
          holes.add(shot.shotTo, shot.shotNormal, kind, shotSpec?.hole?.size ?? 1)
        }
      }
      if (shotSpec?.casing) ejectCasing(weaponEnt, shotSpec.casing.size ?? 1)
      if (shot.shotHit === 2) {
        hudDealt = 'hit' // the hitmarker beat — this frame only
        const targetId = shot.shotRef ?? -1
        const targetHp = pawnStateOf(world.entities.get(targetId)).health
        // Only a target that was ALIVE at the shot can become OUR kill —
        // without the gate every corpse shot would ring the confirm.
        if (targetId >= 0 && typeof targetHp === 'number' && targetHp > 0) {
          killWatch.push({ id: targetId, until: now + KILL_WATCH_MS })
        }
      }
      const kick = shotSpec?.kick
      if (burstGunId !== weaponEnt.id || now - burstLastAt > BURST_RESET_MS) burstIdx = 0
      burstGunId = weaponEnt.id
      burstLastAt = now
      const pat = kick?.pattern
      if (pat && pat.length > 0) {
        // The learnable path: the camera walks a fixed per-burst sequence the
        // player counters. Deterministic on purpose — no jitter beside it.
        const [kp, ky] = pat[Math.min(burstIdx, pat.length - 1)]
        input.addLook(ky, kp)
      } else {
        input.addLook((Math.random() - 0.5) * 2 * (kick?.yaw ?? 0.003), kick?.pitch ?? 0.017)
      }
      burstIdx++
      if (kick?.fov) juice.firePunch(kick.fov)
      // Beside the view-kick deliberately: recoil the player SEES and recoil
      // they FEEL are one event, and splitting them across two call sites is
      // how they drift apart when one gains a condition.
      input.rumble.shot(now, shotSpec?.rumble)
    }
    // The kill watch's verdicts: a watched target at 0 health — or gone —
    // inside its window is our kill.
    for (let i = killWatch.length - 1; i >= 0; i--) {
      const wch = killWatch[i]
      const target = world.entities.get(wch.id)
      const hp = pawnStateOf(target).health
      if (!target || (typeof hp === 'number' && hp <= 0)) {
        hudDealt = 'kill'
        killWatch.splice(i, 1)
      } else if (now > wch.until) {
        killWatch.splice(i, 1)
      }
    }
    // The confirm's SOUND half — same pulse the hitmarker draws from, so ear
    // and eye cannot disagree. The weapon names its own sounds (or stays
    // silent until it has them).
    if (hudDealt !== null) {
      const cSpec = weaponEnt ? views[weaponEnt.defName]?.shot?.confirm : undefined
      if (cSpec) {
        const src = hudDealt === 'kill' ? (cSpec.killSrc ?? cSpec.src) : cSpec.src
        const vol = hudDealt === 'kill' ? (cSpec.killVolume ?? cSpec.volume ?? 0.5) : (cSpec.volume ?? 0.5)
        if (src) confirms.play(src, vol)
      }
    }
    // --- Taking a hit: OUR pawn's onHit records the landed
    // hit; the tick edge jolts the view away from the source (+yaw = left,
    // so a right-side octant kicks left) with a pitch flick scaled by the
    // damage. The flinch itself is the rig's (replicated); this kick is the
    // one part only the victim feels — the aim punch they fight.
    let hudHitPulse: number | null = null
    const hitInfo = pawnStateOf(pawnEnt).lastHit
    if (hitInfo) {
      if (lastHitSeen < 0) lastHitSeen = hitInfo.tick // first sighting: record, don't replay
      if (hitInfo.tick > lastHitSeen) {
        lastHitSeen = hitInfo.tick
        const right = HIT_OCT_RIGHT[hitInfo.octant] ?? 0
        const punch = Math.min(1.6, Math.max(0.5, hitInfo.amount / 30))
        input.addLook(right * 0.011 * punch, 0.013 * punch)
        // Same `punch` the view-kick and the HUD wash use, so how hard it felt
        // and how hard it looked cannot disagree.
        input.rumble.hit(punch, now)
        hudHitPulse = hitInfo.octant // one HUD damage pulse this frame
      }
    }
    // --- Remote shots: every OTHER wielder's gun announces each shot on the
    // action one-shot lane (animActionSeq — already streamed per entity; a
    // dropped packet drops a flash, never desyncs). The exact hit point never
    // rides the wire; this replica derives the flash from what it has: muzzle
    // from the gun's derived pin pose, direction from the wielder's streamed
    // yaw + eased aim pitch (the same frame the engine pins the gun with),
    // endpoint from a render-only probe ray. The local gun skips — its exact
    // shot (script state) flashed above.
    //
    // Only on a frame that TICKED: the sequence it watches changes inside
    // `world.step` and nowhere else, and at 144 Hz more than half of frames
    // run no tick — two full entity walks finding nothing by construction.
    if (ticks > 0) for (const id of shotSeqSeen.keys()) {
      if (!world.entities.has(id)) shotSeqSeen.delete(id) // despawned guns
    }
    if (ticks > 0) for (const ent of world.entities.values()) {
      if (!ent.def.wieldable) continue
      const seen = shotSeqSeen.get(ent.id)
      shotSeqSeen.set(ent.id, ent.animActionSeq)
      if (seen === undefined || ent.animActionSeq === seen) continue
      // A gun that names its fire action (WieldSpec.fireAction) only flashes
      // on THAT value — before this, every seq bump was treated as a shot,
      // so a teammate's RELOAD announce drew a tracer out of their barrel.
      const fireAction = ent.def.wieldable.fireAction
      if (fireAction !== undefined && ent.animAction !== fireAction) continue
      if (weaponEnt && ent.id === weaponEnt.id) continue
      const gunBody = world.bodies.get(ent.partIds.values().next().value ?? -1)
      if (!gunBody) continue
      const muzzle = vAdd(
        [gunBody.currPos[0], gunBody.currPos[1], gunBody.currPos[2]],
        qRotate(gunBody.currRot, ent.def.wieldable.muzzle),
      )
      // The wielder: the pawn wielding for this gun's authority-holder (the
      // rig's mapping — st.weapon is LOCAL-only script state and reads null
      // for remote pawns, but the WIELD flag + holder both replicate).
      const holder = world.effectiveHolder(ent)
      if (holder === null) continue
      for (const p of world.entities.values()) {
        if (p.def.wieldable || (p.animFlags & AnimFlags.WIELD) === 0 || p.owner !== holder) continue
        const pb = world.bodies.get(p.partIds.values().next().value ?? -1)
        if (!pb) break
        const look = qMul(pb.currRot, qAxisAngle([1, 0, 0], p.aimPitch))
        const dir = qRotate(look, [0, 0, -1])
        const hit = world.raycast(muzzle, dir, REMOTE_TRACER_RANGE, ent.id, undefined, {
          excludeSensors: true,
          exclude: p.id,
        })
        // Same origin remap as the local shot above — a remote pawn wearing an
        // avatar draws its gun on the avatar's hand too. The probe ray keeps
        // the PINNED muzzle: it is standing in for the authoritative shot.
        const rSpec = views[ent.defName]?.shot
        fx.shot(models.muzzleOf(ent.id) ?? rig.remapPoint(ent.id, muzzle), hit ? hit.point : vAdd(muzzle, vScale(dir, REMOTE_TRACER_RANGE)), rSpec)
        // Derived impact burst + hole + brass: the probe ray is this
        // replica's best guess at the hit — cosmetic, so close-enough is
        // enough, and it carries surface/normal/dynamic like the sim's ray.
        if (hit) {
          const kind = hit.body.hittable() ? 'flesh' : surfaceImpactKind(hit.surface)
          fx.impact(hit.point, vScale(dir, -1), kind)
          // Derived bleed — the probe hit is this replica's best guess, which
          // is exactly as good as its burst and hole already are.
          if (kind === 'flesh') blood.wound(hit.point, dir, hit.ref.entityId)
          if (!hit.body.hittable() && !hit.body.isDynamic()) holes.add(hit.point, hit.normal, kind, rSpec?.hole?.size ?? 1)
        }
        if (rSpec?.casing) ejectCasing(ent, rSpec.casing.size ?? 1)
        break
      }
    }
    // --- Death pools: the DEAD flag is replicated (ADR 0040), so every
    // client sees every corpse — pools work on replicas with zero wire data.
    // First sighting records without pooling (a join must not carpet the map
    // under every corpse that predates it).
    // Same gate as the remote-shot scan: the DEAD flag only moves in a tick.
    if (ticks > 0) for (const id of deadSeen.keys()) {
      if (!world.entities.has(id)) deadSeen.delete(id)
    }
    if (ticks > 0) for (const ent of world.entities.values()) {
      if (!ent.partIds.has('pelvis')) continue // only doll-bodied things bleed out
      const dead = (ent.animFlags & AnimFlags.DEAD) !== 0
      const prev = deadSeen.get(ent.id)
      deadSeen.set(ent.id, dead)
      if (prev === false && dead) poolQueue.push({ id: ent.id, at: now + POOL_DELAY_MS })
    }
    for (let i = poolQueue.length - 1; i >= 0; i--) {
      if (now < poolQueue[i].at) continue
      const ent = world.entities.get(poolQueue[i].id)
      poolQueue.splice(i, 1)
      // The pool goes under the PELVIS as it lies now, not where death struck
      // — and the corpse excludes itself, or the probe hits its own pelvis.
      const pb = ent ? world.bodies.get(ent.partIds.get('pelvis') ?? -1) : undefined
      if (pb && ent) blood.death(pb.currPos, ent.id)
    }
    fx.frame(dt)
    holes.frame(dt)
    casings.frame(dt)
    blood.frame(dt)

    // --- Camera focus: pawn eye or the driven vehicle's hull.
    let focusEntity = playerId ?? -1
    let focus: V3 = playerEyePos(alpha)
    let minDist = 0
    if (drivingId !== null) {
      const ent = world.entities.get(drivingId)
      const chassis = ent ? world.bodies.get(ent.partIds.values().next().value ?? -1) : undefined
      if (chassis) {
        focusEntity = drivingId
        focus = [
          chassis.prevPos[0] + (chassis.currPos[0] - chassis.prevPos[0]) * alpha,
          chassis.prevPos[1] + (chassis.currPos[1] - chassis.prevPos[1]) * alpha + 1.6,
          chassis.prevPos[2] + (chassis.currPos[2] - chassis.prevPos[2]) * alpha,
        ]
        // How far back to sit is a property of the VEHICLE, measured once on
        // entry from its own parts (render/chase.ts) — a flat number here read
        // as "too zoomed in to see the back of the truck", because a 5.5 m
        // pickup does not fit inside the distance a hatchback wants.
        if (driveMeasured !== drivingId) {
          const parts: { localPos: V3; geom: PrimGeom }[] = []
          for (const bodyId of ent!.partIds.values()) {
            const rec = world.bodies.get(bodyId)
            if (rec) parts.push(rec)
          }
          driveDist = chaseDistance(parts)
          driveMeasured = drivingId
        }
        minDist = driveDist
        // The chase recenter: the orbit stays fully free, and a second after
        // the player stops steering it, the look eases back behind the hull
        // (render/chase.ts). It nudges `input.yaw`/`pitch` rather than
        // overriding the rig, exactly as recoil does — so the look angle keeps
        // one owner and you dismount facing where the camera was.
        //
        // NOT on a body double: `drivingId` is also set for the crash/death
        // ragdoll you are possessing, and a tumbling corpse's "heading" is a
        // direction the camera has no business chasing.
        if (input.engaged && !bodyDoubleRide()) {
          const { dYaw, dPitch } = chaseRecenter(input.yaw, input.pitch, chassis.currRot, input.lookIdle, dt)
          if (dYaw !== 0 || dPitch !== 0) input.addLook(dYaw, dPitch)
        }
      }
    }
    const pawnClimbing =
      drivingId === null && (pawnState === AnimState.MANTLE || pawnState === AnimState.VAULT)
    // The climb's vertical lag and the landing dip + shake used to be applied
    // HERE, to the focus every rig received. They are the shot's now (ADR
    // 0114): the rig lags at the shot's rate and admits the shot's share of
    // the juice, so a hang can be steadier than a sprint and a phone can be
    // steadier than a desk.

    // The camera must IGNORE the pawn's own attachments: the wielded/holstered
    // gun and a beam/carried prop are pinned to the pawn, so a collide hit on
    // them travels WITH the focus and wedges the view at point-blank no matter
    // where you go (the holstered gun sits at the rear waist — pitch up and
    // the back-ray finds it). Skip through them; real geometry still clips.
    const attached = camAttached
    attached.clear()
    if (drivingId === null && pawnEnt) {
      const ps = pawnStateOf(pawnEnt)
      if (ps.weapon?.entityId !== undefined) attached.add(ps.weapon.entityId)
      if (ps.held?.ref?.entityId !== undefined) attached.add(ps.held.ref.entityId)
    }
    const collide = (o: V3, d: V3, m: number): number | null => {
      let traveled = 0
      let from = o
      for (let hop = 0; hop < 4; hop++) {
        const hit = world.raycast(from, d, m - traveled, focusEntity, undefined, { excludeSensors: true })
        if (!hit) break
        if (!attached.has(hit.ref.entityId)) {
          camClipEnt = hit.ref.entityId // who pinned the camera — the stats line names it
          return traveled + hit.distance
        }
        traveled += hit.distance + 0.02 // step just past the attachment and keep casting
        from = [o[0] + d[0] * traveled, o[1] + d[1] * traveled, o[2] + d[2] * traveled]
      }
      camClipEnt = null
      return null
    }
    juiceOffScratch[0] = juiceOut.offX
    juiceOffScratch[1] = juiceOut.offY
    juiceOffScratch[2] = juiceOut.offZ
    const camFrame: CameraFrame = {
      focus,
      subject: {
        state: pawnState,
        flags: pawnFlags,
        driving: drivingId !== null && !bodyDoubleRide(),
        bodyDouble: bodyDoubleRide(),
        dead: pawnEnt !== undefined && (pawnStateOf(pawnEnt).health ?? 1) <= 0,
        climbing: pawnClimbing,
        vel: subjVel,
        facingYaw: subjFacing,
      },
      juiceOff: juiceOffScratch,
      yaw: input.yaw,
      pitch: input.pitch,
      dt,
      minDist,
      aiming: pawnAiming,
      roll,
      fovAdd: juiceOut.fovAdd,
      collide,
    }
    const camOut = cameraRig.update(view.camera, camFrame)
    // The probe's hold, applied over the rig rather than instead of it, so
    // nothing in the camera has to know it exists.
    if (probePose) {
      view.camera.position.set(probePose.pos[0], probePose.pos[1], probePose.pos[2])
      // YXZ — the camera brain's own order, so a station's angles mean what
      // they would in a shot.
      view.camera.rotation.set(probePose.pitch, probePose.yaw, 0, 'YXZ')
      view.camera.updateMatrixWorld(true)
    }
    const firstPerson = camOut.firstPerson
    fpActive = firstPerson
    // A camera-owned shot ending hands its angles back through the ONE look
    // path (ADR 0103, ADR 0114): the player comes back facing where the
    // camera was, and nothing else learns it happened.
    if (camOut.handback) {
      const h = camOut.handback
      const dy = h.yaw - input.yaw
      input.addLook(dy - Math.round(dy / (Math.PI * 2)) * Math.PI * 2, h.pitch - input.pitch)
    }

    // Your own pawn only renders when the camera is outside it. Rigged
    // pawns: the rig owns the part visuals (permanently hidden), so first
    // person hides the RIG instead of toggling part visibility.
    if (pawnEnt && playerId !== null) {
      if (views[pawnEnt.defName]?.rig) {
        if (firstPerson) rig.hiddenEntities.add(playerId)
        else rig.hiddenEntities.delete(playerId)
      } else {
        for (const bodyId of pawnEnt.partIds.values()) {
          if (firstPerson) pools.hide(bodyId)
          else pools.unhide(bodyId)
        }
      }
    }

    // Avatars retarget AFTER the fp toggle above — a bound avatar re-hides
    // the prim rig (idempotent) and hides ITSELF in first person instead.
    const avT0 = performance.now()
    avatars.frame(world, dt, firstPerson && playerId !== null ? playerId : null, view.camera)
    // After the hero tier, same frame — a hero eviction hands its body to the
    // crowd inside one rAF, so the swap never flashes a prim.
    crowd?.frame(world, heroBound)
    avatarMs = avatarMs * 0.9 + (performance.now() - avT0) * 0.1
    // AFTER the retarget on purpose: a GLB weapon skin glues to the drawn
    // hand through `avatarBones`, and running before `avatars.frame` handed
    // it LAST frame's delta — at 30 fps and a 7 m/s run the skin oscillated
    // ±6 cm against the hand every frame (the "gun is not attached" report;
    // rig.reglueWielded's comment has the probe numbers). Everything models
    // places is consumed by the draw, not by the passes above.
    models.frame(world, alpha, dt, rig, fpView)
    // AFTER the retarget too, and for a sharper version of the same reason:
    // a stroke leaves the DRAWN hand, so both halves of `drawnBonePos` — the
    // prim pose and the avatar delta — want to be this frame's. It also wants
    // the camera already posed, because a burst sprays in the screen plane.
    // The last arg is pixels per metre at one metre of depth — the drawing
    // buffer's height and the vertical FOV, which the pixel floor on a
    // stroke's width needs (`dust.view.ts` computes the same number the same
    // way). Both move under the player: the FOV on a shot change, the buffer
    // on a resolution pick.
    speedLines.frame(
      world, dt, alpha, view.camera.position,
      view.renderer.domElement.height / (2 * Math.tan((view.camera.fov * Math.PI) / 360)),
    )
    audio.frame(world, dt, vehicleFx)
    // Pooled zombie groans — scan nearby zombies, play from their positions
    if (groans) groans.update(dt, audio.listener.position, world.entities.values(), world.bodies)

    // --- Cursor: probe what the crosshair is on, then show it — reactive
    // crosshair (HUD) plus tint/brackets on the target itself.
    const heldInfo =
      drivingId === null ? ((pawnStateOf(pawnEnt).held as HeldInfo | null | undefined) ?? null) : null
    if (playerId !== null) {
      aim.frame(world, view.camera, input.yaw, input.pitch, playerId, playerEyePos(1), alpha, {
        // Wielding owns LMB (fire) — don't promise grabs the pawn won't do.
        //
        // `engaged`, not `locked`: these two decide whether the player is shown
        // an interact/grab prompt at all, and a pad player is holding a verb
        // they can absolutely perform. Gating them on pointer lock left the
        // controller with a live INTERACT bit and no prompt telling them so.
        // `beam`/`carry` are the states the build tools owned (ADR 0076), and
        // in dead nothing grants them — so the box and the hover tint are left
        // to `equip`/`wear`/`board`/`interact`, the things you can pick up or
        // use. Asked of the pawn, not hardcoded: the day an item hands the beam
        // over, the bracket follows it with no change here.
        grab: drivingId === null && input.engaged && !pawnWielding && pawnMayGrab(),
        interact: drivingId === null && input.engaged,
        held: heldInfo,
      })
    }
    // --- Aim assist (input/aim-assist.ts). Resolved HERE, after the camera is
    // posed, and consumed by the NEXT frame's `input.pump` — one frame stale by
    // construction, which cannot change which body is nearest the crosshair.
    refreshAimAssist(pawnAiming)
    // A refused gear action (Q with no fitting free slot, E-wear with no fit)
    // beats the other hints for a moment — silence reads as a dead button.
    const gearDeniedRecently =
      drivingId === null &&
      pawnEnt !== undefined &&
      world.tick - (pawnStateOf(pawnEnt).gearDenied ?? -999) < 90
    if (ticks > 0) autoHitch()
    const wheelHint =
      drivingId !== null ? null
      : gearDeniedRecently ? 'no free slot fits that — stow or drop something first'
      : heldInfo?.mode === 'beam' ? 'wheel: reach — release LMB to zoom'
      : null
    // Minimal speedometer: km/h from the driven hull's velocity, shown only
    // while in a VEHICLE (hidden the instant you exit — and never for a
    // body-double ride like the death ragdoll).
    let speedKmh: number | null = null
    if (drivingId !== null && !bodyDoubleRide()) {
      const drivenEnt = world.entities.get(drivingId)
      // The hull root is the first part (same as the camera focus) — no
      // assumption that a vehicle names it 'chassis'.
      const chassis = drivenEnt && world.bodies.get(drivenEnt.partIds.values().next().value ?? -1)
      const lv = chassis?.rb.linvel()
      speedKmh = lv ? Math.round(Math.hypot(lv.x, lv.z) * 3.6) : 0
    }

    // The world's look gets its frame BEFORE the draw — a vignette driven off
    // this frame's health has to be on the uniform the draw reads, not one
    // frame behind it. Same facts the HUD gets below, which is why `psHud`
    // is read here and shared rather than re-derived (ADR 0016).
    const psHud = pawnStateOf(pawnEnt)
    const healthHud =
      psHud.health !== undefined ? { hp: psHud.health, max: psHud.t?.MAX_HEALTH ?? 100 } : null
    // Flight is reported only by a pawn that HAS it (ADR 0076) — `canFly`
    // false is a pawn with no jetpack, and the readout's ABSENCE is the answer
    // rather than a zeroed gauge. Derived beside health off the same `psHud`
    // read; unlike health it does not reach the environment, which has no look
    // that answers to a fuel level.
    const flightHud =
      psHud.canFly === true ? { fuel: psHud.flyFuel ?? 1, flying: psHud.flying === true } : null
    environment?.update?.({
      dt,
      world,
      playerId,
      health: healthHud,
      hitPulse: hudHitPulse,
      aiming: pawnAiming,
    })

    // The render SUBMIT is CPU too — three's WebGPU renderer spends ~5 µs of
    // bindings and node updates per render object per pass, and at horde
    // 100 that was 8–9 ms a frame that no panel row showed (docs/performance.md §2).
    const renderT0 = performance.now()
    if (!settling) view.render()
    renderMs = renderMs * 0.9 + (performance.now() - renderT0) * 0.1

    // The probe's waiters, drained AFTER the draw so they read a submitted
    // frame's counters (see `ProbeHost` for why it drives this loop).
    if (probeWaiters.length > 0) {
      const waiting = probeWaiters.splice(0, probeWaiters.length)
      for (const r of waiting) r()
    }
    // Preparation waiters need CPU bindings, not a submitted GPU frame.
    if (frameWaiters.length > 0) {
      const waiting = frameWaiters.splice(0, frameWaiters.length)
      for (const r of waiting) r()
    }

    hudTimer += dt
    if (hudTimer > 0.25) {
      hudTimer = 0
      const fresh = performance.now() < noticeUntil ? `${notice}   ·   ` : ''
      const pawnHanging = pawnState === AnimState.HANG || pawnState === AnimState.MANTLE
      // Steady-state hint from the world (or the fy default); the app owns the
      // transient notice prefix.
      lastHelp =
        fresh +
        helpText({
          driving: drivingId !== null && !bodyDoubleRide(), // a ragdoll ride is not driving
          drivingDef: drivingId !== null ? (world.entities.get(drivingId)?.defName ?? null) : null,
          hitched: hitchJointId !== null,
          hanging: pawnHanging,
          wielding: pawnWielding,
          glyph: (a: string) => input.actions.glyph(a, input.device.kind),
        })
      lastStats = {
        fps,
        // What was LIMITING that number — the gate's own value, not a re-read
        // of storage, so the panel reports the cap the frame actually ran at.
        fpsCap: frameCap.cap,
        tick: world.tick,
        bodies: world.bodies.size,
        entities: world.entities.size,
        // WebGPURenderer: `.calls` is cumulative since app start; the
        // per-frame number lives in `.drawCalls`.
        drawCalls: view.renderer.info.render.drawCalls,
        // The same reading the resolution governor acts on, so the two can
        // never disagree about what the frame cost.
        gpuMs,
        dynamicScale: view.dynamicScale,
        device: describeDevice(view.device),
        buffer: (() => {
          const r = view.renderer.getPixelRatio()
          return `${Math.round(window.innerWidth * r)}×${Math.round(window.innerHeight * r)} @${r.toFixed(2)}×`
        })(),
        simMs,
        rigMs,
        avatarMs,
        renderMs,
        // Resolved at the panel's own 4 Hz — the log keeps them per frame and
        // these two are a readout, not a signal anything acts on.
        p99Ms: hitches.p99(),
        hitches: hitches.perMinute(now),
        faults: guard.faults() + gpuFaults,
        shed: gov.level,
        ticks,
        cam: {
          ...(cameraRig.debug?.() ?? {}),
          aiming: pawnAiming,
          // Aim assist has THREE independent ways to be silent — switched off,
          // no weapon out, nothing inside the cone — and on screen all three
          // look exactly like a stick that is simply hard to aim. `null` here
          // says "helping with nothing right now", which is the reading that
          // separates "it is off" from "it is on and found no target".
          assist: input.assist.debug(),
          clipEnt: camClipEnt,
          locked: input.locked,
          engaged: input.engaged,
          byPad: input.focus.byPad,
          blurred: input.focus.blurred,
        },
        online: online
          ? {
              clientId,
              peers: online.peers.size,
              behind: online.behindTicks(),
              playout: online.playoutTicks(),
              held: online.heldCount(),
              resyncing: online.resyncing(),
              resyncs: online.resyncCount(),
              corrections: online.corrections(),
              rttMs: online.rttMs(),
              runAhead: online.runAheadTicks(),
              opMargin: online.opMarginTicks(),
              netSim: online.netSim,
            }
          : null,
      }
    } else {
      lastStats = null // stats refresh at 4Hz; the HUD keeps its last render
    }
    const magHud = weaponStateOf(weaponEnt)
    hud?.frame({
      cursor: playerId !== null ? aim.state : 'none',
      wheelHint,
      speedKmh,
      help: lastHelp,
      stats: lastStats,
      dt,
      health: healthHud,
      flight: flightHud,
      hitPulse: hudHitPulse,
      ammo:
        weaponEnt && magHud.mag !== undefined
          ? { mag: magHud.mag, size: magHud.magSize ?? magHud.mag, reloading: (magHud.reload ?? 0) > 0 }
          : null,
      spread: weaponEnt ? (magHud.spread ?? null) : null,
      dealt: hudDealt,
      // The site's selector, or nulls. What used to be here was two IIFEs
      // scanning every entity for `defName === 'director'` — the kit's only
      // hardcoded content def name, on the frame path, twice.
      extra: opts.hudExtra?.(world) ?? NO_EXTRA,
    })
  }
  // A throw in ANY of the above used to skip the reschedule below and end the
  // loop for good — a frozen picture, a live tab and no sign of why
  // (`frame-guard.ts`). The guard drops the bad frame instead, and says so.
  guard = guardFrame(frameBody, requestAnimationFrame)
  requestAnimationFrame(guard.frame)

  return appHandle
}
