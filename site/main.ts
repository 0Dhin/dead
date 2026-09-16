import {
  AVATARS_SETTING_KEY,
  FPS_CAPS,
  FPS_CAP_SETTING_KEY,
  avatarsEnabled,
  createSchizoApp,
  defaultLoader,
  isHandheld,
  readSettingIndex,
  writeSetting,
  type SchizoApp,
} from '@schizo/client'
import { deriveBodyDims, normalizeMorph, type PartialMorph, type SpawnParams } from '@schizo/engine'
import { bootstrapSchoolGround, seedSchoolPopulation } from '../content/world/school'
import { schoolMapWanted } from '../content/world/map-choice'
import { schoolMobileWanted, schoolSmoothWanted, SCHOOL_SMOOTH_HORDE } from '../content/world/school-profile.view'
import { humanoidIdentity, pawnAppOptions } from '@schizo/body'
import { bootstrap, camera, defs, hud, hudExtra, setHudPolicy, views } from './manifest.client'
import { createAccountClient } from './account/client'
import { enterPreparedMode } from './preparation'
import { MODE_WARM_AFTER_SEED } from '../content/modes/kit.view'
import {
  DEFAULT_MODE,
  HORDE_DEFAULT,
  HORDE_KEY,
  HORDE_PARAM,
  HORDE_SIZES,
  MODE_IDS,
  MODE_KEY,
  MODE_PARAM,
  hordeIndexOf,
  hordeOf,
  isModeId,
  modeOf,
  type ModeId,
} from '../content/modes/kit'
import { MODE_BLURB, MODE_LABEL, MODE_UI } from '../content/modes/kit.view'
import { bootstrapGround, seedPopulation } from '../content/world/world'
import { shotBook, SCHOOL_TITLE_YAW } from '../content/world/camera.view'
import { CONTENT, MULTIPLAYER, NET } from './config'
import { deckStandY, titleWanted } from './boot'
import { enterDisplayNow, installMobileDisplay } from './display'
import { PAWN_TUNING } from '../content/pawn/tuning'
import { environment } from '../content/world/environment.view'
import { autoDefaults } from '../content/world/quality.view'
import { PROBE_STATIONS } from '../content/world/probe.view'
import { BRACKETS } from '../content/ui/tokens.view'
import { worldHelp } from '../content/world/help.view'
import { PAWN_AVATAR } from '../content/pawn/view'
import { HEIGHT_MORPH, isHeightBand } from '../content/pawn/height'
import footstep1Url from '../content/pawn/footstep1.mp3?url'
import footstep2Url from '../content/pawn/footstep2.mp3?url'
import footstep3Url from '../content/pawn/footstep3.mp3?url'
import footstep4Url from '../content/pawn/footstep4.mp3?url'
import groanUrl from '../content/creatures/zombie/groan.mp3?url'
import groan2Url from '../content/creatures/zombie/sfxzombie1.mp3?url'
import groan3Url from '../content/creatures/zombie/sfxzombie2.mp3?url'
import groan4Url from '../content/creatures/zombie/sfxzombie3.mp3?url'
import groan5Url from '../content/creatures/zombie/sfxzombie4.mp3?url'
import groan6Url from '../content/creatures/zombie/sfxzombie5.mp3?url'
import { DEAD_SCHEME } from '../content/ui/kit.view'
// The Multiplayer tab MINTS these links; this file READS them. One definition
// of the parameter AND of how a code is normalized, and it lives in content
// because the site may import content and never the reverse (P2).
import { currentCode } from '../content/ui/menu/multiplayer.view'

// Wallet-adapter login + shared Axe gold (ADR 0049). The HUD draws it; this
// file is the only place that may construct the client (content must not
// import the site — P2). Lives here rather than in manifest.client.ts so
// site tests that import views do not boot a wallet session.
hud.account = createAccountClient()

/** What a handheld seeds when nobody has picked (ADR 0116). A rung on
 *  `HORDE_SIZES` — the row stores an index — and 50 rather than 0 because a
 *  zombie game with no zombies is a different game, not a lighter one. */
const HANDHELD_HORDE = 50

const q = new URLSearchParams(location.search)
const schoolMap = schoolMapWanted(location.search)
const mobileSchool = schoolMap && schoolMobileWanted(location.search, isHandheld())

// --- Which world this tab plays in, and where its hub is.
//
//   ?match=ABCD → THE REAL ENTRY POINT. A code is an ask for a match, so it
//                 implies ?net=match, and it resolves the hub to this
//                 origin's /match/<code> — one Durable Object, shared by
//                 everyone holding the code (ADR 0029). Works deployed and
//                 under `wrangler dev`, which is the point: same URL shape,
//                 same worker, no build-time branch.
//   ?net=match  → dial the LOCAL dev hub instead (run `npm run dev:server`
//                 first). No code, so the kit falls back to its dev port —
//                 this is the vite-on-5173 iteration loop.
//   ?net=solo   → in-process authority, zero netcode fetched. Wins over a
//                 code, because an explicit mode is a deliberate override.
//   ?server=…   → the kit's own manual override, ahead of all of this.
//
// `currentCode` reads AND normalizes (uppercase, trimmed) — one definition,
// shared with the menu tab that mints these links, because a second copy of
// "what counts as a code" is a rule that can disagree with itself.
//
// …UNLESS MULTIPLAYER IS PARKED (site/config.ts, ADR 0053), which outranks
// every line above it. The whole table then collapses to solo: a `?match=`
// link somebody is still holding from when the game had matches, and a
// developer's `?net=match` habit, both land in the solo world rather than
// retrying a hub forever behind a red banner (`createApp.ts` retries UNTIL
// the hub answers, on purpose — with nothing on the other end that is a tab
// that never boots). The link case gets a sentence on screen, because a
// player who clicked an invite is owed a reason and will not open the console.
const matchCode = MULTIPLAYER ? currentCode() : null
const netParam = q.get('net')
const net = !MULTIPLAYER
  ? 'solo'
  : netParam === 'match' || netParam === 'solo'
    ? netParam
    : matchCode
      ? 'match'
      : NET
if (!MULTIPLAYER && (currentCode() !== null || netParam === 'match')) {
  // Only for a LINK. `?net=match` is a developer typing at their own URL bar
  // and the console line below is the right audience for it; the notice strip
  // is for the person who clicked something somebody sent them.
  if (currentCode() !== null) hud.bootNotice = 'multiplayer is off for now — playing solo'
  console.warn('[schizo] multiplayer is parked (site/config.ts MULTIPLAYER) — playing solo.')
}
/**
 * THE GAME MODE (ADR 0042) — which population the world seeds, decided once,
 * here, before `createApp` builds anything.
 *
 * Read from `?mode=`, else from what the Settings → Gameplay row remembered,
 * else the default. A URL pick is WRITTEN THROUGH to storage so a link and the
 * menu cannot disagree about what is running — the same shape `bootQuality()`
 * uses for `?gfx=` in `content/world/environment.view.ts`.
 *
 * SOLO ONLY, and refused rather than half-applied in a match, for the reason
 * `?horde` is: the hub seeds a match and the client never runs `bootstrap` at
 * all, so honouring it would mean one mode in the tab and another in the
 * world. Plumbing a mode to the hub means a join-link parameter surviving
 * `site/worker.ts` into the Durable Object and a wider `HubConfig.bootstrap`;
 * ADR 0042 records that as follow-up rather than smuggling it in here.
 */
/** What this profile last played — the boot's fallback AND the row the
 *  title's Play list opens on. One definition: the two are the same question
 *  asked at two moments, and a second copy is the one that goes stale when
 *  the key or the default moves. */
const rememberedMode = (): ModeId =>
  modeOf(MODE_IDS[readSettingIndex(MODE_KEY, MODE_IDS.length, MODE_IDS.indexOf(DEFAULT_MODE))])

const modeParam = q.get(MODE_PARAM)
let mode = DEFAULT_MODE
if (net === 'match') {
  if (modeParam !== null) console.warn('[schizo] ?mode is solo-only — the hub seeds a match. Ignored.')
} else if (isModeId(modeParam)) {
  // ONLY A VALID id is written through, which is `bootQuality`'s guard and was
  // the difference between this and it. Coercing first and persisting after
  // meant a typo — or `?mode=Sandbox`, since the menu renders the label
  // capitalised and the ids are lower case — silently overwrote the player's
  // remembered pick with the default, and every plain visit after it was
  // survival with nothing to explain why. A bad value now plays the default
  // for this tab and leaves the setting alone.
  mode = modeParam
  writeSetting(MODE_KEY, String(MODE_IDS.indexOf(mode)))
} else {
  if (modeParam !== null) console.warn(`[schizo] unknown ?mode=${modeParam} — playing ${DEFAULT_MODE}.`)
  mode = rememberedMode()
}
if (mode !== DEFAULT_MODE) console.log(`[schizo] mode: ${mode}`)

/**
 * THE TITLE SCREEN (ADR 0119), or straight in.
 *
 * A plain solo URL opens on the world with nobody in it and the player
 * picks; a URL that names a world (`site/boot.ts` says which parameters do)
 * gets that world at boot exactly as before. With the title up, `mode` above
 * is only what the Play list opens on, and the population is seeded when the
 * player says so — through `SchizoApp.seed`, the same submitter the boot
 * used, so the two paths place the same world.
 */
const title = titleWanted(location.search, net)
if (title) console.log('[schizo] title screen — add ?play (or ?mode=) to skip')

// The round card needs BOTH: a mode that has rounds, and solo. The match half
// is SOLO-ONLY until hub-driven script state has a replication lane (ADR 0036)
// — the hub claims the Director, the client's copy stops ticking, and its
// state ships once at welcome, so in a match the number is frozen at whatever
// was true when you joined. Hiding it beats painting a stale number a player
// would act on.
// On the title nobody has picked yet, and there is no Director to read: the
// policy is set on Play, per mode, below.
setHudPolicy({ wave: !title && MODE_UI[mode].wave && net !== 'match' })
const hubUrl = matchCode
  ? `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/match/${matchCode}`
  : undefined

// --- BODIES: skinned avatars, or the prim rig underneath them.
//   ?avatars=off          → prims, for everything that has a skin
//   ?avatars=on           → back to skins
// Written THROUGH to the same key Settings → Graphics → Bodies drives, so a
// URL and the menu cannot disagree — the shape `?gfx` uses. It is render-only
// (both draw the same procedural pose off the same replicated state), so
// unlike `?mode` it is legal in a match and needs no hub agreement.
//
// The measurement it exists for: a skinned mesh cannot be instanced, so every
// avatar in view is its own draw where the whole prim pool is one. Sweep it
// against `?mode=sandbox&horde=N` with ` open. It is also how ADR 0015's
// dismemberment gets WATCHED, since a severed limb cannot travel on a welded
// bone (that flag is sim state and stays a spawn param — this does not set it).
const avatarsParam = q.get('avatars')
if (avatarsParam === 'off' || avatarsParam === 'on') {
  writeSetting(AVATARS_SETTING_KEY, avatarsParam === 'off' ? '1' : '0')
  console.log(`[schizo] bodies: ${avatarsParam === 'off' ? 'prims' : 'avatars'} (?avatars)`)
}

// --- FRAME RATE: how often the app is allowed to draw (ADR 0043).
//   ?fps=60               → cap at 60
//   ?fps=off  /  ?fps=0   → the display's own rate
// Written THROUGH to the key Settings → Graphics → Frame Rate drives, the same
// shape `?gfx` and `?avatars` use, so a link and the menu cannot disagree. Only
// values the ladder offers are honoured: the cap is a stored INDEX, and a page
// that wrote an arbitrary Hz would leave the menu showing a pick that is not
// the one running.
//
// `?fps=off` is the setting a perf sweep is taken at: a capped loop idles, and
// an idling loop's `gpuMs` is not a measurement of anything (docs/performance.md).
//
// The empty check is not defensive noise: `Number('')` is **0**, which is a
// VALID entry on this ladder (Display) — so a bare `?fps` would silently pick
// it. Same trap `readSettingIndex` documents, in a new place.
const fpsParam = q.get('fps')?.trim()
if (fpsParam) {
  const hz = fpsParam === 'off' ? 0 : Number(fpsParam)
  // `indexOf` answers "is it on the ladder" and "which entry" at once, and
  // returns -1 for `Number('sixty')` — NaN is never strictly equal to itself,
  // so junk cannot match an entry.
  const i = FPS_CAPS.indexOf(hz)
  if (i >= 0) {
    writeSetting(FPS_CAP_SETTING_KEY, String(i))
    console.log(`[schizo] frame rate: ${hz === 0 ? 'display' : `${hz} cap`} (?fps)`)
  } else {
    const offered = FPS_CAPS.filter((h) => h > 0).join(', ')
    console.warn(`[schizo] ?fps=${fpsParam} is not on the ladder (${offered}, or off) — ignored`)
  }
}

// --- Dev toggle: drape a DIFFERENT VRM over the pawn to test the retarget.
//   ?avatar               → the bundled pawn VRM (already the default)
//   ?avatar=/mine.vrm     → a specific file from public/
//   &scale=1.1            → uniform fit scale (proportion tuning)
//   &faceYaw=3.14159      → extra yaw if the avatar faces the wrong way
// The avatar retargets the SAME animation the prim rig computes, so walk /
// run / jump / crouch / vault to see it across states. A missing/broken file
// logs an error and falls back to the prim rig. This picks WHICH skin the pawn
// wears; `?avatars=off` above decides whether skins are drawn at all.
let worldViews = views
if (q.has('avatar') && views.pawn) {
  const src = q.get('avatar') || PAWN_AVATAR.src
  const scale = q.has('scale') ? Number(q.get('scale')) : undefined
  const faceYaw = q.has('faceYaw') ? Number(q.get('faceYaw')) : undefined
  worldViews = { ...views, pawn: { ...views.pawn, avatar: { src, scale, faceYaw } } }
  console.log(`[schizo] pawn avatar: ${src}${scale ? ` scale=${scale}` : ''}`)
}

// --- Dev toggle: spawn the pawn at a different SIZE (ADR 0007).
//   ?morph=1.4            → uniform: 1.4× tall AND wide
//   ?morph=tall           → a named preset (see below)
//   ?morph={"height":1.6,"arm":{"len":1.4}}  → the full per-region morph
// It rides `spawnParams`, which is the same path a hub-spawned pawn takes, so
// this is a real sized body and not a viewer trick — the capsule, the mass,
// the doll and the drawn skeleton all come from it. Every axis is clamped to
// MORPH_RANGE, so a nonsense value is harmless.
const MORPH_PRESETS: Record<string, PartialMorph> = {
  // A uniform giant/child asks for BOTH axes: `height` lengthens and `girth`
  // widens, independently, so height alone gives a stretched body.
  giant: { height: 1.8, girth: 1.6 },
  tall: HEIGHT_MORPH.tall,
  average: HEIGHT_MORPH.average,
  short: HEIGHT_MORPH.short,
  child: { height: 0.65, girth: 0.7, head: { len: 1.15, wid: 1.15 } },
  // …and the shapes only a PER-REGION morph can make, which is the whole
  // argument for having one.
  lanky: { arm: { len: 1.3 }, leg: { len: 1.25 }, torso: { wid: 0.85 } },
  stocky: { girth: 1.35, leg: { len: 0.85 }, arm: { len: 0.9 } },
}
let spawnParams: SpawnParams | undefined
/** The SAME morph `spawnParams` carries, kept typed: `SpawnParams` is a loose
 *  record (params are replicated as data), and `deckStandY` needs the shape. */
let pawnMorph: PartialMorph | undefined
const morphParam = q.get('morph')
if (morphParam !== null) {
  let morph: PartialMorph | undefined
  const uniform = Number(morphParam)
  if (Number.isFinite(uniform) && morphParam.trim() !== '') morph = { height: uniform, girth: uniform }
  else if (MORPH_PRESETS[morphParam]) morph = MORPH_PRESETS[morphParam]
  else {
    try {
      morph = JSON.parse(morphParam) as PartialMorph
    } catch {
      console.warn(`[schizo] ?morph="${morphParam}" is not a number, a preset (${Object.keys(MORPH_PRESETS).join('/')}) or JSON — ignored`)
    }
  }
  if (morph) {
    spawnParams = { morph }
    pawnMorph = morph
    console.log('[schizo] pawn morph:', JSON.stringify(normalizeMorph(morph)))
  }
}

// Public height bands (short / average / tall). ?morph= still wins if both
// are set — that's the debug kitchen. Height is the three-choice setting.
const heightParam = q.get('height')
if (heightParam !== null && isHeightBand(heightParam) && !spawnParams) {
  const morph = HEIGHT_MORPH[heightParam]
  spawnParams = { morph }
  pawnMorph = morph
  console.log(`[schizo] pawn height: ${heightParam}`, JSON.stringify(normalizeMorph(morph)))
}

// --- THE POPULATION SIZE. WHAT IT MEANS DEPENDS ON THE MODE, and that is not
// a wart — it is the honest reading of each (ADR 0042):
//
//   ?mode=sandbox&horde=800 → 800 bodies PLACED, over the whole map, scored by
//                             the world's own density field
//                             (content/modes/sandbox.ts). This is the fps
//                             sweep. ⚠ The map is fixed, so a bigger horde is
//                             a DENSER one — read a sweep as "this many bodies
//                             over this map" and not as per-body cost.
//   ?horde=400              → in survival, the Director's population CEILING,
//                             L4D's `z_common_limit`. The wave quota decides
//                             how many actually spawn, so a big number here
//                             raises a limit that early waves never reach and
//                             looks, correctly, like nothing happened.
//
// Open the debug sidebar with ` to read fps / draws / gpu ms while you sweep.
//
// TWO SOURCES, URL FIRST, exactly as `?mode` above has two — Settings →
// Gameplay → Horde size writes a rung and reloads with it, so a fresh tab with
// a bare URL plays what was remembered. A `?horde` that is NOT one of the
// rungs is a deliberate sweep and leaves the setting alone: the menu goes on
// showing what was picked while the tab runs what was typed, which is the same
// bargain `?morph` strikes with the height band.
//
// ?solver=N — Rapier solver iterations for a solo world, for feel-testing the
// sim's biggest CPU knob live (docs/performance.md §2). Solo only, like
// ?horde: a match's world is the hub's. Not remembered — a feel experiment
// should not outlive the tab.
const solverParam = q.has('solver') ? Number(q.get('solver')) : NaN
const solverIterations = net !== 'match' && Number.isInteger(solverParam) && solverParam >= 1 && solverParam <= 64 ? solverParam : undefined
if (q.has('solver') && solverIterations === undefined) console.warn(`[schizo] ?solver=${q.get('solver')} ignored — solo only, an integer 1…64`)
if (solverIterations !== undefined) console.log(`[schizo] solver iterations: ${solverIterations}`)

// SOLO ONLY, and refused rather than half-applied in a match: the hub seeds
// the world there and the client never runs `bootstrap` at all, so honouring
// this would silently mean one number in the tab and another in the world.
let horde: number | undefined
const hordeParam = q.has(HORDE_PARAM) ? Number(q.get(HORDE_PARAM)) : NaN
if (net === 'match') {
  if (q.has(HORDE_PARAM)) console.warn('[schizo] ?horde is solo-only — the hub seeds a match. Ignored.')
} else if (Number.isFinite(hordeParam) && hordeParam >= 0) {
  horde = Math.min(2000, Math.round(hordeParam)) // a typo shouldn't hang the tab
  // NOT WRITTEN THROUGH, and that is a fix rather than an omission.
  //
  // It used to persist any value that landed on a rung, so a link and the
  // Settings → Gameplay row could not disagree. That row is GONE (ADR 0119),
  // which turned a two-way agreement into a one-way trapdoor: `?horde=0` is
  // blessed by `content/modes/kit.ts` as "how you look at the landscape", and
  // one such visit made every later bare URL an empty world — in survival too,
  // where the number is the Director's ceiling — with nothing in the game able
  // to change it back. It cost this project two separate "where are the
  // zombies?" reports, the second of them from a measurement sweep.
  //
  // So a `?horde=` is a SWEEP now, exactly as `?solver=` is and for the same
  // reason: it belongs to the tab that asked for it. The key is still READ
  // below, so the day the count returns to the title's Play list (PLAN §2.5)
  // its row persists as it always would have.
  console.log(`[schizo] horde: ${horde} (this tab only)`)
} else if (schoolMap && schoolSmoothWanted(location.search) && !q.has(HORDE_PARAM)) {
  horde = SCHOOL_SMOOTH_HORDE
  console.log(`[schizo] School population ceiling: ${horde}`)
} else {
  if (q.has(HORDE_PARAM)) console.warn(`[schizo] unknown ?horde=${q.get(HORDE_PARAM)} — playing what was remembered.`)
  // The fallback is the device's (ADR 0116): a phone that never touched the
  // Gameplay row seeds fewer bodies, because the sim is the wall there and no
  // preset moves it (docs/performance.md §4). THE ONE SIM-READ NUMBER in the
  // device work, legal as `?mode` and `?horde` are: chosen here before the
  // world exists, refused in a match above. `isHandheld()` rather than the
  // classifier because this runs before `makeView` has an adapter to ask.
  const hordeDefault = isHandheld() ? HANDHELD_HORDE : HORDE_DEFAULT
  horde = hordeOf(readSettingIndex(HORDE_KEY, HORDE_SIZES.length, hordeIndexOf(hordeDefault)))
  if (horde !== HORDE_DEFAULT) console.log(`[schizo] horde: ${horde} (remembered)`)
  // AN EMPTY WORLD HAS TO SAY SO. Zero is a legal remembered value and there
  // is no row that can show it, so a profile carrying one from before the
  // write-through was removed would go on booting a world with nobody in it
  // and nothing to explain why. This is the line that answers "where are the
  // zombies?" without a debugger.
  if (horde === 0) {
    console.warn('[schizo] horde: 0 — this world seeds NOBODY, from a remembered setting. Add ?horde=100 once to clear it.')
  }
}
// The ground alone under a title; the whole world otherwise (ADR 0119).
const worldBootstrap: typeof bootstrap = schoolMap
  ? (s) => { bootstrapSchoolGround(s); if (!title) seedSchoolPopulation(s, mode, horde) }
  : title ? (s) => bootstrapGround(s) : (s) => bootstrap(s, { mode, horde })

// --- THE TITLE'S CONTRACT (content/ui/title/title.view.ts): the modes as the
// list shows them, the memory the list opens on, and the work Play does —
// remember the pick, set the HUD's policy for it, seed the population into
// the running world, and make sure the skins it will wear are warm. The
// shared character/shader preparation now runs under the first loading cover.
// Play reuses it, and only modes that seed visible entities need another warm.
// The camera's cue rides `onEnter` (ADR 0128).
let app: SchizoApp | null = null
let initialPreparation: Promise<void> = Promise.resolve()
let schoolBenchmark: ReturnType<typeof import('./school-benchmark').installSchoolBenchmark> | undefined
if (title) {
  shotBook.title = true
  hud.titleFacingYaw = schoolMap ? SCHOOL_TITLE_YAW : null
  hud.titleOpts = {
    modes: MODE_IDS.map((id) => ({ id, label: MODE_LABEL[id], blurb: MODE_BLURB[id] })),
    remembered: rememberedMode,
    build: CONTENT.slice(0, 8),
    onPlay: async (picked) => {
      // FIRST, and before any await: this runs inside the click or tap that
      // pressed Play, and a handheld's fullscreen may only be asked for from
      // inside a gesture. `installMobileDisplay` also watches for one, but
      // its arm expires after 30 s and a title is a screen people READ.
      enterDisplayNow()
      writeSetting(MODE_KEY, String(MODE_IDS.indexOf(picked)))
      // No `net !== 'match'` term: a title only exists in solo (`titleWanted`
      // refuses a match), so the mode's own policy is the whole answer here.
      setHudPolicy({ wave: MODE_UI[picked].wave })
      // THE SKINS FIRST, THE POPULATION LAST, and the order is the whole
      // point of doing both here.
      //
      // Seeding first was the obvious spelling and it is wrong in a way you
      // only see live: the beat is as long as the warm-up (a first visit
      // downloads five VRMs), and a world seeded at the START of it is a
      // world whose Director began its wave, and whose zombies walked in,
      // while the player was still reading "Preparing" and holding an input
      // the HUD is feeding NEUTRAL. Watched on a slow dev frame: four
      // zombies were already on the map before the title had gone.
      //
      // Seeded last, the ops drain on the tick the title starts to leave, so
      // the first body arrives as the player takes control — which is what
      // the beat was always claiming to cover.
      const started = performance.now()
      const active = app
      if (!active) throw new Error('The world is not ready')
      await enterPreparedMode(
        initialPreparation,
        () => active.seed((s) => schoolMap ? seedSchoolPopulation(s, picked, horde) : seedPopulation(s, picked, horde)),
        MODE_WARM_AFTER_SEED[picked],
        () => active.warm(mobileSchool ? 'visible' : undefined),
      )
      console.log(`[schizo] mode preparation: ${picked} ${(performance.now() - started).toFixed(0)} ms`)
      console.log(`[schizo] play: ${picked}${horde !== undefined ? ` · horde ${horde}` : ''}`)
    },
    onEnter: () => {
      shotBook.title = false
    },
  }
}

// --- THE HERO'S SKIN, warmed before the app is even built.
//
// `AvatarSync` binds asynchronously — fetch, parse, clone — and until it does,
// the pawn draws as the prim rig underneath (ADR 0119, the reported "we see
// our prim character first"). The cover now waits for `wearing`, so this is
// not what makes it correct; it is what makes it FAST, by turning that wait
// from a download into a clone of an already-parsed template. Same shared
// cache the app itself loads through (`defaultLoader`), so warming it here
// and binding there cannot be two copies of the file.
//
// Fire-and-forget: a failure leaves the prim rig, which is exactly what a
// missing avatar has always meant, and `AvatarSync` logs it.
void defaultLoader.warm(PAWN_AVATAR.src).catch(() => {})

// --- Phones and tablets play in fullscreen landscape (site/display.ts).
// Armed before the app boots so the very first touch counts; a no-op on
// anything with a precise pointer.
installMobileDisplay()

// --- THE BOOT SCREEN. The markup is inline in `index.html` (it covers the
// stretch before this module is fetched); this is the part only the app
// knows — when it is ready.
//
// IT USED TO WAIT FOR A TAP, and does not any more (ADR 0119). "Click to
// start" carried three riders and the title screen took all three over: the
// fullscreen request rides the tap on Play (`enterDisplayNow`, plus the
// listeners `installMobileDisplay` arms), the AudioContext leaves
// `suspended` on the first click or key the title receives (`createApp`
// listens for both), and "loading" is told from "broken" by a title
// appearing rather than by a word inviting one more press. Two press-starts
// in a row is one too many, and the second was the one with nothing behind
// it.
//
// It waits for the WORLD instead — see `SETTLE_TICKS`. That was the tap's
// unnamed fourth job, and the only one worth keeping.
//
// The cover blocks menu clicks during preparation, so a player cannot queue
// multiple graph replacements behind a compile they cannot yet see (ADR 0128).
const boot = document.getElementById('boot')
const bootStatus = document.getElementById('boot-status')
const qualityStatus = document.getElementById('quality-status')
let initialReady = false
let dismissTimer: ReturnType<typeof setTimeout> | undefined
let slowTimer: ReturnType<typeof setTimeout> | undefined

const dismissBoot = (): void => {
  if (!boot) return
  clearTimeout(slowTimer)
  boot.classList.remove('slow')
  boot.classList.add('gone')
  // Retain the lightweight DOM loader for a settings transition; hidden
  // removes it from compositing while the game is running.
  dismissTimer = setTimeout(() => { boot.hidden = true }, 500)
}

const showPreparation = (phase: 'avatars' | 'shaders' | 'quality' | 'idle'): void => {
  if (!boot) return
  if (phase === 'quality') {
    // A preset changes the running renderer, not the world or its assets.
    // Keep the game/settings visible; reserve the boot cover for loading.
    if (qualityStatus) qualityStatus.hidden = false
    return
  }
  if (phase === 'idle') {
    if (qualityStatus) qualityStatus.hidden = true
    if (initialReady) dismissBoot()
    return
  }
  clearTimeout(dismissTimer)
  clearTimeout(slowTimer)
  slowTimer = setTimeout(() => boot.classList.add('slow'), 30_000)
  boot.hidden = false
  boot.classList.remove('gone')
  if (bootStatus) bootStatus.textContent = phase === 'avatars' ? 'Preparing characters' : 'Preparing graphics'
}

/**
 * WHEN THE COVER COMES OFF: the frame rate is real, and the body on screen is
 * wearing its own face.
 *
 * Both halves are things a player reported seeing, and both are the same
 * mistake — uncovering the screen during the part of a session that is not
 * yet the game:
 *
 *  · **The first frames are the pipeline compiles.** A frame costs hundreds
 *    of milliseconds while the shaders build, and the sim steps at most twice
 *    per frame, so everything in the world moves in slow motion. Counting
 *    SIM TICKS was the first attempt and it measured the wrong thing: a
 *    machine that cannot draw cannot tick either, so the tick budget was
 *    never met and the wall-clock cap did all the work. Frames are the honest
 *    signal — six in a row inside 34 ms is "this is running now".
 *  · **The avatar binds a beat after the prim rig draws.** Fetch, parse,
 *    clone; behind a cover it is invisible, in front of one the character
 *    changes shape while you watch. `SchizoApp.wearing` is the ask, and
 *    `warmSkins()` below has usually already cached the template by now.
 *
 * The cap is generous BECAUSE this is a genuine loading cover rather than a
 * gate on a gesture: twelve seconds of "still working" on a cold first visit
 * beats revealing a slideshow. It is also the reason the two conditions can
 * be strict — neither can hang the boot.
 */
const SETTLE_FRAMES = 6
const SETTLE_FRAME_MS = 34
const SETTLE_MAX_MS = 12_000

/** Hold the cover until what is under it is worth looking at. */
const settleThenReveal = (a: SchizoApp): void => {
  const until = performance.now() + SETTLE_MAX_MS
  // Nobody to dress: no local pawn (a spectator), or the player has skins
  // switched off. Waiting on `wearing` then would wait for the cap.
  const needsSkin = a.playerId !== null && avatarsEnabled()
  let fast = 0
  let prev = performance.now()
  const look = (now: number): void => {
    fast = now - prev <= SETTLE_FRAME_MS ? fast + 1 : 0
    prev = now
    const dressed = !needsSkin || a.wearing(a.playerId!)
    if ((fast >= SETTLE_FRAMES && dressed) || now >= until) dismissBoot()
    else requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

const bootFailed = (err: unknown): void => {
  console.error('[schizo] the app failed to start:', err)
  boot?.classList.add('failed')
}

void createSchizoApp({
  onPrepare: showPreparation,
  defs,
  views: worldViews,
  net,
  hubUrl,
  worldHash: CONTENT, // hello door gate: refuse a hub running different world code
  bootstrap: worldBootstrap,
  // Fills HudState.extra — the wave/score readout's source. In the site
  // because the def name it looks for is the site's, not the kit's.
  hudExtra,
  // This site's pawn def is the stock machinery; a custom character points
  // `def` at any registered def and supplies its own options here.
  // `identity` assigns the outfit colors locally in solo; in a match the hub
  // owns it and this mirrors what the hub would have picked.
  // `spawnPos` puts the solo pawn ON THE PLATFORM's deck
  // (content/scenery/platform/entity.ts, placed by content/world/world.ts) — the game
  // starts a storey up, out of the horde's reach, with the two guns beside you.
  //
  // IT USED TO BE A FLAT y 5 AND A 1.1 m DROP, and the drop is what changed
  // (ADR 0119). The number had to clear the 3.0 m deck by the pawn's own
  // capsule half for EVERY body, and that scales with `morph` — at
  // `MORPH_RANGE`'s ceiling (2.0, ADR 0007) it is 1.75 — so one constant
  // meant the canonical body fell the difference. Behind a loading cover
  // nobody saw it; on a title screen it is the first thing you see, a
  // character hanging in the air, and on a slow first frame it hangs there in
  // slow motion. Asking the body for its own half height puts every size on
  // the deck at rest instead.
  //
  // `site/hub-config.ts`'s `spawnPoint` is the match half of the same call
  // and DELIBERATELY still drops from 5: the hub assigns identity and cannot
  // know a client's morph, so a fixed height that clears the tallest body is
  // the only safe answer there. Both are on the deck a moment later, which is
  // what "the two must agree" was always about.
  pawn: { ...pawnAppOptions(PAWN_TUNING), def: 'pawn', identity: humanoidIdentity, spawnParams, spawnPos: [0, schoolMap ? deriveBodyDims(normalizeMorph(pawnMorph)).capsuleHalf + .02 : deckStandY(pawnMorph), 6] },
  // The platform joins ground and pawn as undeletable for the same reason
  // they are: the place tool would otherwise let you drop the floor every
  // future spawn arrives on, and a world where joining means falling to the
  // plaza is broken rather than edited.
  camera,
  hud,
  // The in-world target brackets wear COLD LIGHT's ink, not the kit's stock
  // hues — the reticle already names the state, the bracket only points
  // (ADR 0071). Content defines the look; the site is where it is composed.
  cursorBrackets: BRACKETS,
  // dead's control scheme (ADR 0018). Actions and their DEFAULT bindings;
  // what a player rebinds is theirs and lives in localStorage.
  bindings: DEAD_SCHEME,
  help: worldHelp,
  environment: view => {
    const env = environment(view)
    if (!q.has('schoolBench') && !q.has('mapBench')) return env
    void import('./school-benchmark').then(({ installSchoolBenchmark }) => {
      schoolBenchmark = installSchoolBenchmark(view, schoolMap ? 'school' : 'arena')
      if (initialReady) schoolBenchmark.ready()
    })
    return { ...env, update(frame) { env.update?.(frame); schoolBenchmark?.update() } }
  },
  // Five places to stand (docs/performance.md): the kit owns the instrument,
  // the world owns the list.
  probeStations: PROBE_STATIONS,
  solverIterations,
  // How many bodies this device dresses (ADR 0116): the kit owns the ceilings,
  // the world's policy over its own look picks the numbers.
  budgets: (device) => {
    const a = autoDefaults(device)
    return { avatars: a.avatarBudget, crowd: a.crowdCap }
  },
  footstepUrls: [footstep1Url, footstep2Url, footstep3Url, footstep4Url],
  groanUrls: [groanUrl, groan2Url, groan3Url, groan4Url, groan5Url, groan6Url],
})
  .then((a) => {
    app = a
    // Both entry paths prepare the shared scene under the cover (ADR 0128).
    // The DOM indicator and retry remain responsive without drawing the world.
    const started = performance.now()
    // Desktop prepares off-screen School materials before the first turn.
    // Phones use the bounded opening-view path: compiling the entire school
    // up front reserves too much GPU memory and delays mobile startup.
    initialPreparation = a.warm(schoolMap && !mobileSchool ? undefined : 'visible').then(() => {
      console.log(`[schizo] initial preparation: ${(performance.now() - started).toFixed(0)} ms`)
      initialReady = true
      schoolBenchmark?.ready()
      clearTimeout(slowTimer)
      boot?.classList.remove('slow')
      if (bootStatus) bootStatus.textContent = 'Finishing up'
      settleThenReveal(a)
    })
    void initialPreparation.catch(bootFailed)
  })
  .catch(bootFailed)
