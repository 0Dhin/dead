import { createSchizoApp } from '@schizo/client'
import { normalizeMorph, type PartialMorph, type SpawnParams } from '@schizo/engine'
import { humanoidIdentity, pawnAppOptions } from '@schizo/body'
import { bootstrap, camera, defs, hud, hudExtra, setWaveReadout, views } from './manifest.client'
import { CONTENT, NET } from './config'
import { installMobileDisplay } from './display'
import { PAWN_TUNING } from '../content/pawn/tuning'
import { environment } from '../content/world/environment.view'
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

const q = new URLSearchParams(location.search)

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
const matchCode = currentCode()
const netParam = q.get('net')
const net = netParam === 'match' || netParam === 'solo' ? netParam : matchCode ? 'match' : NET
// The wave/score card is SOLO-ONLY until hub-driven script state has a
// replication lane (ADR 0036). The hub claims the Director, the client's copy
// stops ticking, and its state ships once at welcome — so in a match the number
// is frozen at whatever was true when you joined. Hiding it beats painting a
// stale number a player would act on.
setWaveReadout(net !== 'match')
const hubUrl = matchCode
  ? `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/match/${matchCode}`
  : undefined

// --- Dev toggle: drape a VRM over the pawn to test the avatar retarget.
//   ?avatar               → load public/avatar.vrm
//   ?avatar=/mine.vrm     → load a specific file from public/
//   &scale=1.1            → uniform fit scale (proportion tuning)
//   &faceYaw=3.14159      → extra yaw if the avatar faces the wrong way
// The avatar retargets the SAME animation the prim rig computes, so walk /
// run / jump / crouch / vault to see it across states. A missing/broken file
// logs an error and falls back to the prim rig. No ?avatar = the PRIM pawn,
// which is the default now — bare `?avatar` drapes the one bundled with the
// pawn folder rather than a file from public/ that may not exist.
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
    console.log('[schizo] pawn morph:', JSON.stringify(normalizeMorph(morph)))
  }
}

// Public height bands (short / average / tall). ?morph= still wins if both
// are set — that's the debug kitchen. Height is the three-choice setting.
const heightParam = q.get('height')
if (heightParam !== null && isHeightBand(heightParam) && !spawnParams) {
  const morph = HEIGHT_MORPH[heightParam]
  spawnParams = { morph }
  console.log(`[schizo] pawn height: ${heightParam}`, JSON.stringify(normalizeMorph(morph)))
}

// --- Dev toggle: sweep the horde size against the fps counter.
//   ?horde=400            → 400 zombies total, curated pack included
// The ring grows with the count (content/world/world.ts), so this changes how
// MANY there are without also changing how packed they are. Open the debug
// sidebar with ` to read fps / draws / gpu ms while you sweep.
//
// SOLO ONLY, and refused rather than half-applied in a match: the hub seeds
// the world there and the client never runs `bootstrap` at all, so honouring
// this would silently mean one number in the tab and another in the world.
let worldBootstrap = bootstrap
const hordeParam = q.has('horde') ? Number(q.get('horde')) : NaN
if (Number.isFinite(hordeParam) && hordeParam >= 0) {
  if (net === 'match') {
    console.warn('[schizo] ?horde is solo-only — the hub seeds a match. Ignored.')
  } else {
    const horde = Math.min(2000, Math.round(hordeParam)) // a typo shouldn't hang the tab
    worldBootstrap = (s) => bootstrap(s, { horde })
    console.log(`[schizo] horde: ${horde}`)
  }
}

// --- Phones and tablets play in fullscreen landscape (site/display.ts).
// Armed before the app boots so the very first touch counts; a no-op on
// anything with a precise pointer.
installMobileDisplay()

void createSchizoApp({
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
  // `spawnPos` puts the solo pawn over THE PLATFORM's deck
  // (content/platform/entity.ts, placed by content/world/world.ts) — the game
  // starts a storey up, out of the horde's reach, with the two guns beside
  // you. site/server.ts's `spawnPoint` is the match half of the same call and
  // the two must agree; y 5 is the number that makes them safe for every
  // body: the drop has to clear the 3.0 m deck by the pawn's own
  // `CAPSULE_HALF`, and that scales with `morph` — at `MORPH_RANGE`'s ceiling
  // (2.0, ADR 0007) it is 1.75, so anything lower than 4.75 spawns a giant
  // INSIDE the slab. A default pawn falls the last 1.1 m.
  pawn: { ...pawnAppOptions(PAWN_TUNING), def: 'pawn', identity: humanoidIdentity, spawnParams, spawnPos: [0, 5, 6] },
  // The platform joins ground and pawn as undeletable for the same reason
  // they are: the place tool would otherwise let you drop the floor every
  // future spawn arrives on, and a world where joining means falling to the
  // plaza is broken rather than edited.
  protectedDefs: ['ground', 'pawn', 'platform'],
  camera,
  hud,
  // dead's control scheme (ADR 0018). Actions and their DEFAULT bindings;
  // what a player rebinds is theirs and lives in localStorage.
  bindings: DEAD_SCHEME,
  help: worldHelp,
  environment,
  footstepUrls: [footstep1Url, footstep2Url, footstep3Url, footstep4Url],
  groanUrls: [groanUrl, groan2Url, groan3Url, groan4Url, groan5Url, groan6Url],
})
