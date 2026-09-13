// @schizo/client — the browser runtime: rendering, procedural animation,
// camera/HUD defaults, and the online session, composed by
// createSchizoApp. The three-free def types live in `@schizo/client/def`
// (importable from node tooling); everything here may touch three/DOM.

export * from './def'
export * from './api'
export { createSchizoApp } from './createApp'

// Swappable-surface defaults + building blocks for custom ones.
export { DefaultCameraRig } from './render/default-camera'
export { OrbitCamera, CameraJuice, WALLRUN_CAM_ROLL } from './render/camera'
// The camera as a stack of shots (ADR 0114): a world writes a `ShotBook` and
// hands it to the brain; the FOV policy and the angle helpers are exported so
// a book can state its numbers in the brain's own units.
export {
  CameraBrain,
  stockBook,
  shot,
  vfovFor,
  hfovFor,
  anglesOf,
  travelYaw,
  HFOV_FOOT,
  HFOV_AIM,
  VFOV_MIN,
  VFOV_MAX,
  REF_ASPECT,
  type Shot,
  type ShotBook,
  type OwnedSpec,
  type BrainReport,
  type LookOwner,
} from './render/shots'
export { CHASE_MIN, CHASE_RADII, chaseDistance, chaseRecenter } from './render/chase'
export { DefaultHud } from './ui/default-hud'
export { computeView } from './render/prepare-compute'
export { DomHud, clearSetting, readSetting, readSettingIndex, writeSetting } from './ui/hud'
// WHAT MACHINE THIS IS (ADR 0116). The classifier is pure and the probe is
// the browser half; content imports the TYPES to write its auto-default table
// (`content/world/quality.view.ts`) without pulling three in with them.
export {
  DEVICE_CLASSIFIER_VERSION,
  KNOWN_GPUS,
  LOW_MEMORY_GB,
  TABLET_MIN_SHORT_SIDE,
  classify,
  describeDevice,
  gpuHaystack,
  matchGpu,
  parseDeviceOverride,
  probeSignals,
  unknownDevice,
  type AdapterInfo,
  type DeviceClass,
  type DeviceProfile,
  type DeviceSignals,
  type GpuRow,
  type GpuTier,
} from './device'
// THE FRAME PROBE — what a frame submitted, at a named place. Counts are
// exact on any adapter (SwiftShader included); milliseconds are not, which is
// why the headless golden keeps the first and drops the second.
export { runProbe, type ProbeReading, type ProbeReport, type ProbeStation } from './probe'
// The frame-rate cap (ADR 0043). The key and the ladder are exported because
// content declares the menu row against them and `site/main.ts` writes the
// same key from `?fps=` — one definition, three readers, which is what stops a
// URL toggle and a settings row becoming two settings.
export {
  FrameGate,
  FPS_CAPS,
  FPS_CAP_DEFAULT_INDEX,
  FPS_CAP_LABELS,
  FPS_CAP_SETTING_KEY,
  frameCapHz,
} from './frame-cap'
export { buildPalette, type PaletteItem } from './render/palette'

// Render internals — exposed for tests, custom visuals, and the anim system's
// M5 generalization; interfaces below this line are less stable.
export { PrimPools, entityBounds, sampleBodyPose } from './render/pools'
export { RigRenderer, fitGearOffset, type AttachFrame, type FirstPersonView } from './render/rig'
export { LampSync } from './render/lamps'
// The depth-soft particle fade — exported because `content/world/dust.view.ts`
// needs the same formula the kit's own emitters use, and it is not guessable
// (see its note). The sprite textures beside it stay internal: nothing outside
// the kit asks for them.
export { radialAlpha, softParticleFade } from './render/puff'
export { ModelSync } from './render/models'
export { AudioSync, cullDecision, emitterFrame, nextAlt, type EmitterSignals } from './render/audio'
export { surfaceImpactKind, type ImpactKind } from './render/fx'
export {
  GOV_COOL_PENALTY,
  GOV_DOWN_FRAMES,
  GOV_HI_MS,
  GOV_LO_MS,
  GOV_MAX_LEVEL,
  GOV_UP_FRAMES,
  governorSignals,
  governorStep,
  mkGovernor,
  type GovernorState,
  // The GPU sibling (ADR 0117) — dynamic resolution. Exported for its test
  // and for a world that wants to show the factor on its own readout.
  RES_LADDER,
  RES_UP_FRAMES,
  RES_DOWN_FRAMES,
  RES_HOLD_MS,
  RES_SETTLE_FRAMES,
  mkResolutionGovernor,
  resolutionGovernorSettle,
  resolutionGovernorStep,
  type ResolutionGovernorState,
  type ResolutionSignals,
} from './render/governor'
export type { ActionDef } from './render/rig/actions'
// `defaultLoader` is the app's OWN template cache — the hero tier, the crowd
// tier and `createApp` all share it — exported so a site can WARM it (a title
// screen preloading the skins the game is about to wear, ADR 0119) and be
// certain it warmed the cache the game reads rather than a second one.
export { AvatarSync, AVATARS_SETTING_KEY, AVATAR_BUDGET, GRIP_TRIM, DEFAULT_VRM_BONE_MAP, avatarsEnabled, defaultLoader, makeSharedVrmLoader, parseVrm, type AvatarSkin, type SharedVrmLoader, type VrmLike, type VrmLoader } from './render/avatar'
export {
  SpeedLines,
  SPEEDLINES_SETTING_KEY,
  SPEEDLINE_SCALES,
  SPEEDLINE_DEFAULT_INDEX,
  SAMPLES as SPEEDLINE_SAMPLES,
  strokeGain,
  taperAt,
  resampleRing,
  arcTrim,
  type StrokeBeats,
} from './render/speedlines'
export { SpinSync } from './render/spin'
export { WheelSync } from './render/wheels'
export { AimSystem, type CursorState, type HeldInfo } from './render/aim'
export {
  makeView,
  defaultEnvironment,
  defaultLights,
  defaultGrid,
  PIXEL_RATIO_CAP,
  type View,
  type Environment,
  type ScenePass,
} from './render/view'
export { type WarmView } from './render/warm'
export {
  makeSky,
  makeSkyUniforms,
  resolveSky,
  skyGradientNode,
  sunNode,
  cloudsNode,
  type Sky,
  type SkyPalette,
  type SkyUniforms,
  type ResolvedSky,
} from './render/sky'
export { InputController } from './input/input'
// The action layer (ADR 0018). A world supplies its scheme through
// `SchizoAppOptions.bindings`; its UI reads the live map off `HudControls`.
export {
  ContextStack,
  LONG_PRESS_MS,
  type ActionSpec,
  type ActionMode,
  type AxisSpec,
  type ScalarSpec,
  type DeviceKind,
} from './input/actions'
export { Bindings, bindingLabel, classOf, type Binding, type BindDevice, type BindingTable } from './input/bindings'
// Just `PAD` — a world writes button indices when it authors a binding, and
// gets the names typed for free. `padLabel`/`PAD_BUTTON_COUNT` stay internal
// until something outside the package actually wants them.
export { PAD } from './input/pad-layout'
export { PadCapture, CAPTURE_TIMEOUT } from './input/capture'
export { Rumble, type Actuator, type RumbleTuning } from './input/rumble'
export { ActionMap, type RawInput } from './input/map'
export { GamepadReader, type PadTuning } from './input/gamepad'
export { DeviceTracker } from './input/devices'
export { Engagement } from './input/engagement'
export { TouchSticks, isHandheld, type TouchUi } from './input/touch'
export { STOCK_ACTIONS, STOCK_BINDINGS, STOCK_SCHEME, type ControlScheme } from './input/stock'
// The Authority seam (ADR 0002). `Authority` is the interface every
// game talks to; the two implementations are chosen by `net` in the config.
export type { Authority } from './net/authority'
// TYPE-only on purpose: exporting `connectOnline` as a VALUE here put the
// whole session — and the netcode behind it — into every game's bundle,
// including solo games that never dial a hub. createApp imports it
// dynamically instead, so a solo build does not ship it at all.
export type { OnlineGame } from './net/session'
