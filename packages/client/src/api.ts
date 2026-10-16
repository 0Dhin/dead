import type * as THREE from 'three'
import type { EntityDef, InputFrame, SimWorld, SpawnParams, SpawnSubmitter, V3 } from '@schizo/engine'
import type { Views } from './def'
import type { NetMode } from './config'
import type { CursorState } from './render/aim'
// Type-only, and type-only in the other direction too (view.ts imports
// EnvFrame/SettingSpec from here) — the cycle erases at compile time.
import type { Environment, View } from './render/view'
import type { DeviceProfile } from './device'
import type { ProbeStation } from './probe'
import type { InputController } from './input/input'
import type { ControlScheme } from './input/stock'

/**
 * The composition API — the swappable surfaces of a schizo client.
 *
 * `createSchizoApp` wires the frame loop, sim session (online or offline),
 * render pools, rigs, and tools; these interfaces are the slots a world can
 * replace: the camera (world/camera.ts), the HUD (world/hud.ts), the tool
 * set, and the interaction policy (what the pawn can grab/reach — code, so
 * it ships with the pawn machinery, not as config data).
 */

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

/**
 * What the camera is looking at, as the app knows it this frame — enough for
 * a shot book (render/shots.ts, ADR 0114) to pick a framing without reaching
 * into the world itself. Every field is DERIVED from replicated state; the
 * rig never touches the sim.
 */
export interface CameraSubject {
  /** The local pawn's `AnimState`, or NORMAL with no pawn. */
  state: number
  /** …and its `AnimFlags`. */
  flags: number
  /** A vehicle hull is possessed (the focus is the hull). */
  driving: boolean
  /** The possessed thing is a body double — the crash/death ragdoll — rather
   *  than a vehicle. */
  bodyDouble: boolean
  /** The pawn's health is gone. */
  dead: boolean
  /** Mantling or vaulting: the vertical follow lags the climb. */
  climbing: boolean
  /** The focused body's velocity (m/s), for lead room and travel shots. */
  vel: V3
  /** Yaw the focused body faces (rad, the input's convention). */
  facingYaw: number
}

/** What a rig's update returns. `ownsLook` and `handback` exist for the
 *  shots that take the camera away from the player (ADR 0114). */
export interface CameraUpdate {
  /** The view is first-person (the app hides the local pawn's visuals). */
  firstPerson: boolean
  /** The camera is computing its own angles this frame; the look
   *  accumulator is not what is on screen. */
  ownsLook?: boolean
  /** Set on the ONE frame a camera-owned shot hands the view back: the
   *  angles the camera ended on, for the app to write into the look so the
   *  player comes back facing where the camera was. */
  handback?: { yaw: number; pitch: number }
}

/** Everything the app derives for the camera each frame. A custom rig can
 *  consume as much or as little as it wants; the default shoulder camera
 *  uses all of it. */
export interface CameraFrame {
  /** RAW focus point: the pawn eye (crouch-eased) or the driven vehicle's
   *  hull + lift. The rig applies the vertical lag, the lead room and the
   *  juice offset itself, per shot. */
  focus: V3
  subject: CameraSubject
  /** The landing dip + shake, in world units, for the rig to add to the
   *  focus at whatever share the shot admits. */
  juiceOff: V3
  yaw: number
  pitch: number
  dt: number
  /** 0 on foot; >0 forces third person (vehicles). */
  minDist: number
  /** Aim-down-sights is held (RMB with a wielded weapon). */
  aiming: boolean
  /** Camera roll target (rad) — wall-run tilt; 0 otherwise. */
  roll: number
  /** FOV addition from movement juice (launch punch, sprint widen). */
  fovAdd: number
  /** Raycast to the first obstruction: distance along dir within maxDist, or
   *  null. Already skips the focused entity and pawn attachments. */
  collide: (origin: V3, dir: V3, maxDist: number) => number | null
}

export interface CameraRig {
  /** Position/orient the camera for this frame. Owns FOV. Says whether the
   *  view is first-person (the app hides the local pawn's visuals), and — for
   *  a rig with camera-owned shots — when it takes and returns the look. */
  update(camera: THREE.PerspectiveCamera, frame: CameraFrame): CameraUpdate
  /** Wheel zoom (dir +1 out, -1 in); omit if the rig doesn't zoom. */
  zoom?(dir: number): void
  /**
   * Go to an absolute orbit distance in metres AT BODY SCALE 1 (the rig scales
   * it, as it scales its own zoom step — ADR 0007). 0 means first person.
   *
   * Separate from {@link zoom} because a wheel and a button want different
   * verbs, not different rates: a wheel converges on a distance by steps you
   * watch, a button jumps to a framing you already know. Framing PRESETS — how
   * many, how far apart, what they are for — are a game's decision and live in
   * content; this is only the mechanism that lets one be asked for. Omit if
   * the rig has no meaningful notion of distance.
   */
  zoomTo?(dist: number): void
  /** The followed character's body scale (ADR 0007) — 1 is the canonical
   *  adult. The app calls this when the character changes. Every orbit
   *  distance is a LENGTH, so a rig that ignores it frames a 1.8× character's
   *  chest where it frames a normal pawn head-to-toe. Omit if the rig's
   *  framing is genuinely size-agnostic (a fixed overhead cam). */
  setBodyScale?(scale: number): void
  /** Live internals for the HUD stats line / dev console. */
  debug?(): Record<string, unknown>
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

export type { HudStats } from './ui/hud'
import type { HudStats } from './ui/hud'

/** One frame of HUD-relevant state. `help` and `stats` refresh at ~4Hz (the
 *  app carries the last value between refreshes); the rest is per-frame. */
/**
 * Two numbers a site may put on its HUD, named by their SHAPE rather than by
 * what this game uses them for. `primary` is the big one, `secondary` the
 * small one; null means "do not draw it".
 *
 * Two, and no more, on purpose: a growing bag here would become a second
 * HudState with none of its curation, and the moment a site needs a third it
 * should be asking for its own HUD instead — which the kit already supports
 * (`Hud` is an interface and this site supplies its own).
 */
export interface HudExtra {
  primary: number | null
  secondary: number | null
}

export interface HudState {
  cursor: CursorState
  wheelHint: string | null
  speedKmh: number | null
  help: string
  stats: HudStats | null
  /** Seconds since the last frame. A HUD drawn in the scene animates its own
   *  drift and eases (ADR 0017), and deriving dt from a clock inside the HUD
   *  would be a second, disagreeing frame timer. */
  dt: number
  /** The local pawn's health, when it exposes one — drives
   *  the low-health vignette + readout. null: no pawn / no health system. */
  health: { hp: number; max: number } | null
  /**
   * The local pawn's FLIGHT, when something grants it (ADR 0076) — `fuel` is
   * the tank 0..1 and `flying` says whether it is holding you up right now.
   *
   * null for a pawn that cannot fly at all, which is the state a world wants
   * a readout to disappear in: `canGrab`'s twin question is answered by the
   * bracket, and this one is answered by the gauge not being there. A pawn
   * built with the kit's default `fly: 'always'` reports a full tank forever
   * — nothing burns it — so a stock HUD showing a gauge sees a constant, which
   * is the honest picture of an unlimited dev toggle.
   */
  flight: { fuel: number; flying: boolean } | null
  /** Set ONLY on the frame a hit lands on the local pawn: the body-local
   *  octant it came from (0 = ahead, clockwise) — one damage pulse. */
  hitPulse: number | null
  /** The wielded weapon's magazine; null = nothing wielded
   *  or the weapon keeps no ammo. */
  ammo: { mag: number; size: number; reloading: boolean } | null
  /** The wielded weapon's live spread cone (rad) — deterministic sim state
   *  the weapon republishes every tick, so the crosshair can bloom with the
   *  TRUTH rather than a decorative constant. null = nothing wielded or the
   *  weapon doesn't publish one. */
  spread: number | null
  /** Dealing-side pulse, set ONLY on its frame (hitPulse's mirror): 'hit'
   *  when the local shot struck flesh, 'kill' when a target it hit died
   *  within the watch window — the two beats of the kill-confirm chord. */
  dealt: 'hit' | 'kill' | null
  /**
   * Whatever the SITE's `hudExtra` selector returned this frame, or nulls if
   * it supplied none. Deliberately shapeless from here: this game fills it
   * with a wave number and a score, and the kit must not know that.
   *
   * It exists because a HUD reads `HudState` and nothing else — it is handed
   * no world — so a readout driven by some entity's state has no other route.
   * The selector runs in the site, which is the only layer allowed to know
   * which def that is.
   */
  extra: HudExtra
}

/**
 * A named choice a world wants in the HUD's settings sidebar. The framework
 * knows NOTHING about what one means — it renders the labels, remembers the
 * pick under `schizo.setting.<key>`, and calls back. That is deliberate: the
 * graphics presets this exists for are a property of the LOOK, which is
 * content (ADR 0016), and a framework that enumerated them would have to
 * learn what fog and bloom are.
 */
export interface SettingSpec {
  /** localStorage key suffix — stable across releases, or players lose their
   *  pick. */
  key: string
  label: string
  /** Choice labels, in order; the index is what `onSelect` receives. */
  options: string[]
  /** Index chosen when nothing is remembered yet. */
  initial: number
  /** Called once at mount with the restored (or initial) index, and again on
   *  every pick. The world does the work; the HUD only reports the choice. */
  onSelect(index: number, option: string): void
}

/**
 * What an in-scene HUD needs from the app that a DOM overlay did not (ADR 0017,
 * ADR 0018).
 *
 * A HUD drawn in the document could ignore all of this: it sat outside the
 * canvas, so it never fought pointer lock, and it was navigated by the browser.
 * A HUD drawn in the SCENE has to claim its own clicks, mute the sim while a
 * modal screen is up, read actions so a gamepad can drive it, and reach the
 * renderer to size itself. Handing it the two objects that own those — rather
 * than a growing list of callbacks — is what keeps this from becoming a
 * parallel API.
 */
export interface HudControls {
  /** Bindings, contexts and per-frame action edges. */
  readonly input: InputController
  /** Renderer, scene, camera and the post pipeline. */
  readonly view: View
}

export interface Hud {
  /** Called once with the app's DOM container. */
  mount(parent: HTMLElement): void
  /** Called once after `mount`. Optional — a DOM HUD needs none of it. */
  controls?(c: HudControls): void
  frame(state: HudState): void
  /**
   * The wheel turned (+1 down/out, -1 up/in). Return true to CONSUME it.
   *
   * The in-scene UI already gets first refusal on a click (`input.onPointer`),
   * and it needs the same on the wheel for the same reason: a screen drawn on
   * the canvas competes with the world for every pointer event. Without it the
   * wheel zoomed the game camera behind an open menu, and a windowed settings
   * list — the Keybinds category is sixteen rows and fits four on a landscape
   * phone — could not be scrolled with a mouse at all.
   *
   * Optional; a DOM HUD, and any HUD with nothing scrollable, omits it.
   */
  wheel?(dir: number): boolean
  /** Called once after `mount`, with whatever the world's environment asked
   *  to expose. Optional — a custom HUD that offers no settings just omits
   *  it, and the specs go unrendered. */
  settings?(specs: SettingSpec[]): void
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/**
 * What a world's environment may react to, once per frame, before the draw
 * (ADR 0016). Every field here is already a local at the `hud.frame(…)` call
 * site — this is the same curated "what the app knows now", without the HUD's
 * presentation shape, because a look that responds to being bitten needs the
 * same facts a health bar does.
 *
 * The contract on the receiving end is the render domain's usual one: DERIVE,
 * never mutate (S3). Nothing handed over here may be written to.
 */
export interface EnvFrame {
  /** Seconds since the previous frame, as the app's loop clamped it. */
  dt: number
  /** The live world, for a look that derives from it (reading the ground
   *  under the player, finding the entity that owns the pacing). READ-ONLY
   *  by contract — and `world.tick` is on it, so this struct does not carry
   *  a second copy. */
  world: SimWorld
  /** The local pawn's entity id; null while spectating or not yet spawned.
   *  Carried rather than derived because it cannot be: in a match every pawn
   *  looks alike from the world map, so this is the only thing that says
   *  which one is YOU. */
  playerId: number | null
  /** The local pawn's health, when it keeps one — null: no pawn, or a pawn
   *  with no health system. */
  health: { hp: number; max: number } | null
  /** Set ONLY on the frame a hit lands on the local pawn: the body-local
   *  octant it came from (0 = ahead, clockwise). */
  hitPulse: number | null
  /** Aiming down sights (and not driving). */
  aiming: boolean
}

/** What the app knows each refresh when it builds the help line — enough for a
 *  world to write its own control hints without a new state stream. The app
 *  prepends any transient notice (server rejections, hitch events) to whatever
 *  the formatter returns; `help` supplies only the steady-state hint. */
export interface HelpContext {
  /** Driving a vehicle (hull possessed). */
  driving: boolean
  /** A hitched trailer is attached (only meaningful while `driving`). */
  hitched: boolean
  /**
   * WHICH thing is being driven — its registry def name, or `null` when not
   * driving.
   *
   * Here because "driving" stopped being one verb the day a second kind of
   * vehicle shipped. A wheelchair has no throttle, no steering, no lights and
   * no horn (ADR 0095), so the world's driving hint was four-sevenths wrong
   * for it — and a world cannot tell which vehicle it is in from `driving`
   * alone. A def name rather than a category flag: the framework holds no
   * vocabulary of vehicle KINDS, and content already keys everything else off
   * its own def names.
   */
  drivingDef: string | null
  /** Hanging or mantling a ledge. */
  hanging: boolean
  /** A weapon is wielded (aim/fire prompts apply). */
  wielding: boolean
  /**
   * What to print for an action, on the device the player is actually
   * holding — `ActionMap.glyph`, handed over so a help line never has to name
   * a key.
   *
   * This exists because the alternative was in the codebase and was wrong in
   * two ways at once: the hints were string literals (`'Space jump · Shift
   * sprint'`), so they were a SECOND COPY of the control scheme that lied the
   * moment anybody rebound anything, and they were keyboard spellings shown
   * to whoever was holding a pad. A prompt that tells a controller player to
   * press E is worse than no prompt.
   */
  glyph: (action: string) => string
}

/** Control hints for the STOCK pawn's own moves — on-foot and hanging (both
 *  always-on). A world layers its content controls (vehicles, weapons) on top
 *  via `SchizoAppOptions.help`, delegating here for the on-foot case; see the
 *  playground's `help` for the pattern. */
export function defaultHelpText(ctx: HelpContext): string {
  const g = ctx.glyph
  return ctx.hanging
    ? `${g('moveLeft')}/${g('moveRight')} shimmy · ${g('moveForward')} mantle · ${g('jump')} leap · ${g('crouch')} drop`
    : `${g('jump')} jump · ${g('sprint')} sprint · ${g('crouch')} crouch · ${g('fire')} grab · ${g('interact')} interact`
}

// ---------------------------------------------------------------------------
// Interaction policy — code the pawn machinery exports, not config data.
// ---------------------------------------------------------------------------

export interface InteractionPolicy {
  /** Max grab-beam distance (m) — the cursor and the pawn ray must agree. */
  grabRange: number
  /** Max E-interact distance (m). */
  interactRange: number
  /** Can this raycast hit be picked UP (carried) rather than beamed? Must
   *  mirror the pawn script's own rule or the cursor promises the wrong
   *  action. */
  canCarry(hit: import('@schizo/engine').RaycastHit): boolean
  /**
   * How far from the player's FEET the interact key will reach for a loose
   * weapon when the ray found only scenery, and how far off the look direction
   * that weapon may be (a dot product against the look).
   *
   * The cursor needs both because the pawn has both: E picks up a gun you are
   * standing over without your having to put the crosshair on it, and a key
   * that quietly does more than the prompt admits is the same failure as one
   * that does less. Zero range = no assist, which is the default.
   */
  assistRange: number
  assistDot: number
}

/** Permissive fallback for worlds without a pawn policy: everything dynamic
 *  beams, nothing carries (carry rules are pawn tuning, not framework's). */
export const DEFAULT_INTERACTION: InteractionPolicy = {
  grabRange: 4.5,
  interactRange: 3.0,
  canCarry: () => false,
  assistRange: 0,
  assistDot: 1,
}

// ---------------------------------------------------------------------------
// The app options
// ---------------------------------------------------------------------------

export interface PawnOptions {
  /** Registry name the OFFLINE sequencer spawns/possesses for the local
   *  client (online, the hub decides). */
  def: string
  /** Def the pawn crash-swaps into on the OFFLINE legacy ragdoll flow.
   *  Default null since schizo ADR 0027 — crashes resolve on the pawn's own
   *  standing doll, no swap entity — so only a world that still wants the
   *  legacy flow names one. Validated at app creation; matches
   *  HubConfig.ragdollDef, which owns the online policy. */
  ragdollDef?: string | null
  /** Camera eye height above the pawn body center, standing / crouched. */
  eyeHeight: number
  eyeHeightCrouched: number
  /** Foot-plant ground fallback: capsule half-heights (standing/crouched). */
  capsuleHalf: number
  capsuleHalfCrouched: number
  /** Offline spawn position. */
  spawnPos?: V3
  /** Extra spawn params merged into the local pawn spawn
   *  (size mechanic) so the local player starts tall/short/fat. Online, the
   *  hub owns spawn params; this is the offline-mirror path. */
  spawnParams?: SpawnParams
  /** Server-assigned identity (e.g. outfit colors) for the OFFLINE pawn spawn,
   *  mirroring the hub's `HubConfig.identity`. Omit for the def's fallback
   *  colors; a humanoid world passes `humanoidIdentity` from
   *  `@schizo/body/identity`. */
  identity?: (clientId: number) => SpawnParams
  interaction?: InteractionPolicy
}

export interface SchizoAppOptions {
  /** Sim defs, keyed by registry name (the world's sim manifest). */
  defs: Record<string, EntityDef>
  /** View defs, keyed by the same names (the world's client manifest). */
  views?: Views
  /** The manifest's gen-time `worldHash` — sent in the hello so the hub
   *  refuses a hub/client WORLD-CODE skew at the door (mixed builds parse
   *  fine and then desync; schizo ADR 0011). Omit and the door check is skipped. */
  worldHash?: string
  /** Which Authority owns the world — see {@link NetMode}. Default `'solo'`.
   *  In `'solo'` the session module is never imported, so it never ships. */
  net?: NetMode
  /**
   * Where the hub lives, when `net` is `'match'`. Ignored in solo.
   *
   * The SITE owns this, because deployment shape is a site question and the
   * kit has no opinion about it: dead resolves it from a `?match=CODE` param
   * to a same-origin Durable Object (site/main.ts, ADR 0029), and another
   * game could point it anywhere. Omit and the kit falls back to the local
   * dev hub on {@link DEFAULT_PORT}; `?server=` overrides both, always, which
   * is the escape hatch that has to keep working when a URL scheme is wrong.
   */
  hubUrl?: string
  /** Curated starting scene. Seeds the local authority (and, in a match, the
   *  hub reads the same bootstrap so both start from one truth). */
  bootstrap?: (s: SpawnSubmitter) => void
  /**
   * Fills {@link HudState.extra} once per frame, or omitted for nulls.
   *
   * THE POINT IS WHAT IT KEEPS OUT. This game's wave/score readout lives on a
   * bodyless `director` entity, and the fastest way to reach it was a scan for
   * `defName === 'director'` inside this file — the only hardcoded content def
   * name the kit ever had, and a per-frame walk of every entity, twice. Copy
   * the kit into another game and it went looking for a director there too.
   *
   * The selector is the site's, so the def name stays where the def does. Run
   * on the frame path, so keep it cheap — cache the id and re-find only when
   * it goes missing, the way `content/world/soundscape.view.ts` does.
   */
  hudExtra?: (world: SimWorld) => HudExtra
  /** The local player; null = spectator (no spawn, free camera). */
  pawn: PawnOptions | null
  camera?: CameraRig
  hud?: Hud | null
  /** Per-state ink of the in-world target brackets (the box the crosshair
   *  draws around what it is on). Omitted, the kit's stock hues match its own
   *  DomHud fallback; a world whose UI has its own palette passes it here —
   *  dead's achromatic COLD LIGHT inks ride this seam (ADR 0071). */
  cursorBrackets?: Partial<Record<CursorState, number>>
  /** The world's control scheme — actions and their default bindings (ADR
   *  0018). Omit for `STOCK_SCHEME`, which is a faithful copy of what the
   *  input layer used to hardcode. */
  bindings?: ControlScheme
  /** Builds the scene environment (sky/fog/lights/skybox/…) against the live
   *  view; omit for the stock `defaultEnvironment`. Runs once, after scene
   *  creation and before the first frame. Call
   *  `defaultEnvironment(view, palette?)` inside for the stock look — a
   *  `SkyPalette` retunes it, and the returned `Environment` handle keeps
   *  everything live-mutable (schizo ADR 0017) — compose the exported sky/light/
   *  grid parts yourself, or skip it all for none.
   *
   *  RETURN the handle to get the two live seams: `update(EnvFrame)` runs
   *  every frame before the draw, and `settings` puts named choices in the
   *  HUD sidebar (ADR 0016). Returning nothing is still fine — a static look
   *  needs neither. */
  environment?: (view: View) => Environment | void
  /**
   * How many bodies this device should dress (ADR 0116) — the hero-avatar and
   * crowd-skin ceilings. A function of the classified device rather than two
   * numbers, because the kit must not learn what a phone is and the framework
   * must not import content. Clamped to the shipped maxima; read once, at
   * construction, because they size GPU buffers.
   */
  budgets?: (device: DeviceProfile) => { avatars?: number; crowd?: number }
  /** Places to stand, so two performance readings can be compared. The kit
   *  owns the instrument (`__schizo.probe()`), the world owns the list —
   *  the split `help` and `bindings` make. Omitted, the probe reports the
   *  current camera as one station called `here`. */
  probeStations?: readonly ProbeStation[]
  /** Rapier solver iterations for a SOLO world; omitted, the engine's default.
   *  A feel knob exposed so it can be A/B'd live (`?solver=` in the site)
   *  without touching the goldens, which build their own worlds. Ignored in a
   *  match — the hub owns that world. */
  solverIterations?: number
  /** Control-hint formatter for the HUD help line; omit for `defaultHelpText`
   *  (fy vocabulary). The app prepends transient notices to what it returns. */
  help?: (ctx: HelpContext) => string
  /** DOM element to mount into (default: document.body). Honored by both the
   *  canvas and the HUD. */
  mount?: HTMLElement
  /** Footstep audio URLs for the render-side footstep FX. When provided,
   *  a small pool of PositionalAudio nodes plays the sounds at the pawn's
   *  position on a speed-based timer — no per-entity emitters. */
  footstepUrls?: string[]
  /** Groan audio URLs for the pooled zombie groan FX. When provided,
   *  a small pool plays groans from nearby zombies' positions periodically. */
  groanUrls?: string[]
}

/** Handle returned by createSchizoApp — the dev-console surface. */
export interface SchizoApp {
  world: SimWorld
  playerId: number | null
  clientId: number
  /** Live input frame source (yaw/pitch/buttons) — read-only use. */
  input: { yaw: number; pitch: number; locked: boolean; sample(): InputFrame }
  /**
   * Seed MORE of the curated scene into a running SOLO world — the same
   * submitter `bootstrap` was handed, at the next tick boundary (ADR 0119).
   *
   * Exists for exactly one caller: a title screen that boots the ground and
   * lets the player pick who stands on it. Every spawn goes through the
   * sequencer the way the bootstrap's did, with the same neutral owner, so a
   * population seeded here is indistinguishable from one seeded at tick 0 —
   * the replay records it as ops at a later tick and nothing downstream can
   * tell. In a MATCH the hub owns the world and this returns false without
   * doing anything: a site that wants a hub to seed late needs a wire lane,
   * not a local shortcut that silently forks the two worlds.
   */
  seed(fn: (s: SpawnSubmitter) => void): boolean
  /**
   * Move this running SOLO game into the match at `url` (a hub WebSocket)
   * WITHOUT a reload: the hub's welcome is imported over the live world and
   * the Authority swaps underneath, so the canvas, the GPU pipelines and —
   * on a phone — the fullscreen and landscape lock all survive. Resolves once
   * the hub owns the world; rejects with the hub's refusal or "unreachable",
   * leaving the solo world exactly as it was. A no-op in a match already.
   */
  joinMatch(url: string, onRefused?: (reason: string) => void): Promise<void>
  /**
   * Compile every pipeline the world can need, now, so no later frame has to
   * (ADR 0124, `render/warm.ts` for why).
   *
   * Lets a few frames pass so the world's own systems bind, builds the avatar
   * groups nobody has asked for yet, then compiles. DRAWING STOPS for the
   * compile itself — the scene pass's target is bound — so this belongs to a
   * loading beat and never to a gameplay path.
   *
   * Bounded: everything it waits on can fail to ARRIVE rather than fail, so it
   * gives up after a timeout rather than holding the frame forever.
   */
  warm(): Promise<void>
  /**
   * Is this entity wearing its skinned avatar RIGHT NOW, rather than the prim
   * rig underneath it?
   *
   * A read of derived render state, for a site that must not uncover the
   * screen too early (ADR 0119): an avatar binds asynchronously — fetch,
   * parse, clone — so the first frames of any session draw the prim body and
   * the skin arrives a beat later. Behind a loading cover that is invisible;
   * in front of one it is the character changing shape while the player
   * watches, which is what a title screen is least able to afford.
   *
   * False for an entity with no avatar declared, one the budget has not
   * admitted, and one the player has switched skins off for — so a caller
   * that waits on it must have its own way out (a timeout, or asking
   * `avatarsEnabled()` first). It answers what IS, never what is coming.
   */
  wearing(id: number): boolean
  /** The render scene — add/remove environment or bespoke visuals post-hoc.
   *  (The `environment` hook is the pre-first-frame path; this is the same
   *  scene for later mutation.) The renderer/camera aren't on the composition
   *  API — reach them via the `environment` hook's `View` or `window.__schizo`. */
  scene: THREE.Scene
}
