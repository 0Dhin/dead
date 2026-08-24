import * as THREE from 'three'
import {
  AVATARS_SETTING_KEY,
  FPS_CAP_DEFAULT_INDEX,
  FPS_CAP_LABELS,
  FPS_CAP_SETTING_KEY,
  defaultEnvironment,
  readSettingIndex,
  writeSetting,
  type EnvFrame,
  type Environment,
  type SettingSpec,
  type View,
} from '@schizo/client'
import {
  AO_VALID,
  FOCUS_RANGE,
  aoTexelsAt,
  applyPost,
  driveUniforms,
  initialDrive,
  makePostUniforms,
  reactTo,
  restFor,
  type PostDrive,
} from './post.view'
import { QUALITY_NAMES, isQualityName, resolveQuality, QUALITY_DEFAULT, type QualityName } from './quality.view'
import { makeVolumetrics } from './volumetric.view'
import { composeNightSky } from './night-sky.view'
import { makeDust } from './dust.view'
import { makeSoundscape } from './soundscape.view'

/**
 * NIGHT. The plaza after dark — a moonlit, blue-black world where the horde
 * arrives out of the fog and the truck's headlights are the only thing that
 * genuinely shows you the road.
 *
 * A Tier-1 palette override for the colours PLUS the repo's first Tier-2 sky
 * recomposition (schizo ADR 0017 — stars, a landmark moon, night-sky.view.ts),
 * the two light intensities a colour cannot express — and a post stack on top
 * (`post.view.ts`, ADR 0016), because the palette only gets you as far as the
 * geometry. Everything past it — the falloff at the edges, the grade, the
 * grain, the mist that pools on the ground, and the way all of it reacts when
 * something bites you — is the frame, and the frame is where the horror is.
 *
 * The three palette numbers that make it work, and why they are where they are:
 *
 *  · MOONLIGHT is a KEY light, not an ambient wash. Dropping the sun to
 *    0.5 keeps shape and direction on everything — a zombie still has a lit
 *    side and a dark side — where a flat fill would turn the horde into
 *    cardboard.
 *  · The HEMI fill sets the floor of what you can see with no lights at all.
 *    Too low and the plaza is unnavigable black; too high and darkness stops
 *    being a threat. 0.22 leaves silhouettes and ground shapes readable and
 *    nothing else.
 *  · FOG pulled in HARD (25→150 m, from 110→460). These are the LINEAR band,
 *    which now only the OFF preset uses — every other tier replaces it with
 *    the two-term mist in `post.view.ts`. Kept honest anyway: the fog colour
 *    is glued to `horizon` by `resolveSky`'s coupling, and the mist reads it
 *    from there, so retuning the palette retunes the mist with it.
 */

/** The moon as a key light — see the note above. */
const MOON_INTENSITY = 0.5
const HEMI_FILL = 0.22

/** The settings key the graphics preset is remembered under, and the same
 *  key the sidebar writes. One definition, read through the framework's
 *  helper so the storage prefix lives in exactly one place. */
const GFX_KEY = 'gfx'

/**
 * The Director publishes a 0…1 `intensity` on its replicated script state —
 * Booth's emotional-intensity estimator, rising with how many bodies are
 * pressing and decaying through quiet, already driving the spawn rate. The
 * frame reads the same number, which is what Left 4 Dead means by the
 * Director creating mood through emotional cues and not only through
 * population.
 *
 * This REPLACED an earlier ambient term derived from `nominalPop` — how thick
 * the ground nominally is, a pure function of place. That was a proxy for
 * exactly this signal, invented before anyone noticed the real one was
 * already being computed one folder over and replicated for free. Two slow
 * terms summed into one uniform is a dial nobody can tune; this one is
 * strictly better motivated, and it is dynamic, which the proxy never was.
 */
const DIRECTOR_DEF = 'director'

/**
 * AUTOFOCUS. One ray per frame down the camera's own look direction; whatever
 * it hits is what the lens focuses on.
 *
 * This is the piece the first depth-of-field attempt was missing, and its
 * absence was the whole bug: with a fixed focal plane, pressing aim softened
 * any enemy who happened to stand further away than the guessed distance.
 * A raycast is the honest answer — the same probe the aim system already uses
 * for grab targets, just longer, and one cast per frame is nothing next to
 * what the sim does anyway.
 *
 * The range is `FOCUS_RANGE`, and it lives in `post.view.ts` beside the curve
 * that racks toward it — one definition, two readers. A ray that hits nothing
 * reports the FAR end: focusing at infinity would rack the lens all the way
 * out every time you looked at the sky, so a miss focuses at the far edge of
 * what the fog leaves visible instead.
 */

/**
 * Which preset to boot in. A `?gfx=high` in the URL WINS and is written
 * through to storage — a dev override that the sidebar then immediately
 * contradicted would be no override at all, and this is the knob a live
 * sweep drives (the same spirit as `?horde`, site/main.ts). Otherwise the
 * player's last pick, and failing that MEDIUM.
 */
function bootQuality(): QualityName {
  const url = new URLSearchParams(location.search).get('gfx')
  if (url !== null && isQualityName(url)) {
    writeSetting(GFX_KEY, String(QUALITY_NAMES.indexOf(url)))
    console.log(`[schizo] graphics: ${url} (?gfx)`)
    return url
  }
  // Through the framework's parser, and that is load-bearing rather than
  // tidy: `Number(readSetting(k))` reads an ABSENT setting as 0, which is a
  // valid index — so the hand-rolled version booted every fresh profile at
  // `off` while the sidebar agreed with it (see `readSettingIndex`).
  const stored = readSettingIndex(GFX_KEY, QUALITY_NAMES.length, QUALITY_NAMES.indexOf(QUALITY_DEFAULT))
  return QUALITY_NAMES[stored] ?? QUALITY_DEFAULT
}

export function environment(view: View): Environment {
  const env = defaultEnvironment(view, {
    // A dome that reads as LUMINOUS blue, not as blackness — the Breath of
    // the Wild night rule, and the correction of an earlier palette that
    // pushed everything toward near-black navy. Its cel ramp lifts shadows
    // (0.45, "shadows read as color, not darkness"); a sky that IS darkness
    // fights that from above. These blues are dark but chromatic, so the
    // night reads as a blue place rather than an underexposed grey one.
    zenith: 0x0a1434,
    sky: 0x152a52,
    // The horizon is also the fog + haze colour (the coupling) — lifting it
    // is the value-structure move: silhouettes stage against a GLOWING band,
    // which is both the BotW read and classic horror staging (backlight the
    // fog, silhouette what walks out of it).
    horizon: 0x28456e,
    ground: 0x0a101c,
    // The moon: high, behind and to the left, so the plaza gets a raking
    // light and the warehouse throws a long shadow across the approach.
    sunDir: new THREE.Vector3(-50, 70, -35),
    sunColor: 0xb6d2f2, // cool — the warm/cool split flips after dark
    // sunSize is left at the palette default and then IGNORED — the night
    // composition below draws the moon at its own size (MOON_SIZE_DEG).
    cloudCover: 0.34, // enough clear sky for the stars to matter
    cloudTint: 0x3a5484, // cloud tops catching moonlight, not sunlit white
    windSpeed: 0.7,
    fogNear: 25,
    fogFar: 150,
  })
  // Night is a LIGHTING statement as much as a colour one — see the note
  // above. Everything else about the environment stays stock.
  env.sun.intensity = MOON_INTENSITY
  env.hemi.intensity = HEMI_FILL

  // The sky itself goes ALIVE: stars, a moon worth steering by, clouds
  // occluding both — the first Tier-2 recomposition (schizo ADR 0017), built
  // from the same live uniforms so `setSunDir` still moves the moon.
  view.scene.backgroundNode = composeNightSky(env.sky)

  // Uniforms are built ONCE and outlive every graph the tiers build over
  // them (ADR 0016) — that is what lets a player change preset mid-fight
  // without the vignette forgetting it was halfway through a damage spike.
  const post = makePostUniforms()
  // The volume, its material and its dials are built ONCE and outlive every
  // tier rebuild, the same way the post uniforms do — only the pass node is
  // thrown away and rebuilt (ADR 0016). Built unconditionally even for tiers
  // that do not raymarch it: the mesh is on its own layer, so a tier without
  // volumetrics simply never renders it, and building it lazily would put a
  // pipeline compile on a menu click.
  const volumetrics = makeVolumetrics(view)
  const soundscape = makeSoundscape(view)
  // Built once and kept, same as the volume above: the mote buffers are sized
  // for the richest tier at construction, and a preset change only moves the
  // instance COUNT. So switching graphics never reallocates and never
  // recompiles a shader (ADR 0016).
  const dust = makeDust(view)

  // NO GRID. The stock environment lays a 512 m GridHelper over the ground —
  // a dev convenience, and it reads as exactly that: hairlines stretching to
  // the horizon across a plaza that is supposed to be asphalt, visible from
  // anywhere, through the fog, at night. This world draws its own ground.
  //
  // Removed rather than hidden: `visible = false` would leave it in the
  // scene graph for every traversal and every shadow pass to walk past, and
  // leave its buffers on the GPU. The handle keeps the field (the stock
  // `Environment` shape is the framework's), so nothing downstream changes —
  // it simply names an object that is no longer in the scene.
  //
  // This also retires the AO-tier normal fix that used to live here: grid
  // lines carry no normal attribute, so on the AO tier they wrote garbage
  // into the MRT normal buffer and GTAO turned every line into a trail of
  // dark dashes. That bug leaves with the geometry that had it.
  view.scene.remove(env.grid)
  env.grid.geometry.dispose()
  env.grid.material.dispose()

  let current: QualityName | null = null
  // The tier's resting values, resolved ONCE per switch. `update` runs every
  // frame and neither of these can change between switches, so recomputing
  // them there would be a per-frame object allocation for a constant
  // (docs/performance.md — don't rebuild what didn't change).
  let rest = restFor(resolveQuality(QUALITY_DEFAULT))
  // Whether the autofocus probe is worth casting. Only `dof` reads the focus
  // uniform, and it lives in ONE tier — casting a world ray every frame on
  // the other three buys a number nothing looks at. Held rather than skipped
  // to zero: the drive carries `focus` between frames, so a tier that stops
  // probing simply parks the lens where it was and picks the subject back up
  // the moment HIGH is selected again.
  let focusing = false
  /** Scratch for the drawing-buffer query below — reused, not allocated per
   *  frame. */
  const bufSize = new THREE.Vector2()

  const apply = (name: QualityName): void => {
    if (name === current) return
    current = name
    const q = resolveQuality(name)

    // The moon's shadow map is the biggest single lever in the table, and
    // `defaultLights` sizes it for a NOON sun: 4096² so a 2.4-intensity key
    // lands crisp edges on the cel bands' flat backdrop. At 0.5 the moon
    // barely draws an edge at all, and the depth pass is one of the two or
    // three most expensive things in the frame — every instanced pool sets
    // `frustumCulled = false`, so each shadow-casting light re-renders the
    // WHOLE instance set (ADR 0011's postscript). 2048² is a quarter of the
    // fill for ~4.4 cm per texel over the same ±45 m box, still well clear
    // of the ~7 cm where coarse texels self-shadow into stripes.
    //
    // The BOX is deliberately never touched: it is centred on the origin, so
    // shrinking it would take the warehouse's long shadow across the approach
    // with it, and the box costs nothing.
    //
    // Toggling `castShadow` recompiles materials, same as adding a light
    // (ADR 0011) — which is exactly why it is a tier lever and not a runtime
    // one. A preset change is a menu click; nothing here is on a gameplay
    // path.
    env.sun.castShadow = q.shadowMap > 0
    if (q.shadowMap > 0) env.sun.shadow.mapSize.set(q.shadowMap, q.shadowMap)

    // The cheapest lever in the table, and the one a laptop panel pretending
    // to be a 4K display needs most. Applied here rather than in `applyPost`
    // so that module never has to touch `window`.
    view.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio))

    rest = restFor(q)
    focusing = q.dof
    dust.setTier(q)
    post.aberration.value = rest.aberration
    post.grain.value = rest.grain
    // The mist reads the sky's LIVE sun uniforms, not a snapshot — so a world
    // that ever drives time-of-day gets the fog's inscattering following the
    // sun round with it, for nothing.
    applyPost(
      view,
      q,
      post,
      {
        fogColor: env.sky.resolved.fogColor,
        sunDir: env.sky.uniforms.sunDir,
        sunColor: env.sky.uniforms.sunColor,
      },
      volumetrics,
    )
  }

  // Applied HERE, not left to the sidebar's mount callback: a world with
  // `hud: null` or a custom HUD that ignores settings would otherwise render
  // the framework's stock stack and quietly look like a different game.
  const boot = bootQuality()
  apply(boot)

  const settings: SettingSpec[] = [
    {
      key: GFX_KEY,
      label: 'Graphics',
      options: [...QUALITY_NAMES],
      // The SHIPPED DEFAULT, not the value this session happened to boot at,
      // and the distinction is the api's own: `initial` is documented as "the
      // index chosen when nothing is remembered yet". It used to be
      // `indexOf(boot)`, which is the same number in every ordinary case —
      // `bootQuality` reads the same key — so it never looked wrong, and it
      // left the menu with no idea what "default" meant. `Restore default
      // settings` needs a target, and this is it.
      initial: QUALITY_NAMES.indexOf(QUALITY_DEFAULT),
      // No-ops when the pick matches what is already built — the HUD calls
      // this once at mount with the restored value, which is the same one
      // `bootQuality` just applied.
      onSelect: (_i, option) => {
        if (isQualityName(option)) apply(option)
      },
    },
    {
      /**
       * BODIES — the skinned avatars, or the prim rig underneath them.
       *
       * A preset field would have been the tidier home and is the wrong one:
       * the graphics tiers are a monotone ladder ("down is never dearer") and
       * this is a knob you want to move ALONE, against a fixed tier, or the
       * measurement it exists for is confounded by six other changes.
       *
       * It needs no `onSelect` work at all. `AvatarSync` polls the key each
       * frame — the way `render/audio.ts` polls its volumes — so writing it is
       * the whole action, and the switch lands on the next frame in both
       * directions. `writeSetting` is done for us by the menu's control.
       *
       * The cost it exposes: a skinned mesh cannot be instanced, so avatars
       * cost draws the prim pool does not. Sweep it against
       * `?mode=sandbox&horde=N` with the ` sidebar open.
       */
      key: AVATARS_SETTING_KEY,
      label: 'Bodies',
      options: ['Avatars', 'Prims'],
      initial: 0,
      onSelect: () => {},
    },
    {
      /**
       * FRAME RATE — how often the app is allowed to draw (ADR 0043).
       *
       * The same argument BODIES makes above, and it lands the same way: this
       * is not a rung on the graphics ladder. The presets are
       * monotone ("down is never dearer") and a cap is orthogonal to all of it
       * — a machine that holds HIGH comfortably may still want 60 for heat,
       * fans, battery or a picture that does not swing between 90 and 144, and
       * a machine on OFF may want everything its panel will give it. As a tier
       * field neither could move alone.
       *
       * It needs no `onSelect` work: the app loop polls the key every callback
       * (the way `AvatarSync` polls its own), so writing it — which the menu's
       * control already does — IS the action, and the change lands on the next
       * frame in both directions.
       *
       * The labels and the ladder come from the kit rather than from here, and
       * that is the one place this differs from the presets: a preset is the
       * LOOK, which is dead's identity, while an interval names no colour,
       * panel, tab, readout or key. What content owns is the ROW.
       *
       * It is render-only, so it is legal in a match and needs no hub
       * agreement — unlike `?mode`, and for the same reason `?avatars` is fine.
       */
      key: FPS_CAP_SETTING_KEY,
      label: 'Frame Rate',
      options: [...FPS_CAP_LABELS],
      initial: FPS_CAP_DEFAULT_INDEX,
      onSelect: () => {},
    },
  ]

  // --- The reaction. Everything below drives UNIFORMS; nothing here ever
  //     rebuilds the graph, which is the whole rule (ADR 0016).
  let drive: PostDrive = initialDrive()
  // The Director is spawned once at bootstrap and lives forever, so its id is
  // worth caching — the scan below only re-runs if it ever goes away, rather
  // than walking 200-odd entities every frame to find one.
  let directorId: number | null = null

  const tensionOf = (f: EnvFrame): number => {
    let ent = directorId === null ? undefined : f.world.entities.get(directorId)
    if (ent === undefined || ent.defName !== DIRECTOR_DEF) {
      directorId = null
      for (const [id, e] of f.world.entities) {
        if (e.defName === DIRECTOR_DEF) {
          directorId = id
          ent = e
          break
        }
      }
    }
    // A world with no Director simply has no tension — the look degrades to
    // its resting values rather than to an error.
    const v = (ent?.state as { intensity?: unknown } | undefined)?.intensity
    return typeof v === 'number' ? v : 0
  }

  // Scratch for the per-frame focus probe — reused, never reallocated
  // (docs/performance.md: nothing in a frame path allocates).
  const look = new THREE.Vector3()

  const focusTarget = (f: EnvFrame): number => {
    view.camera.getWorldDirection(look)
    const eye = view.camera.position
    const hit = f.world.raycast(
      [eye.x, eye.y, eye.z],
      [look.x, look.y, look.z],
      FOCUS_RANGE.max,
      // Do not focus on your own body: the camera sits behind the pawn, so
      // without this the lens would lock onto the back of its own head.
      f.playerId ?? undefined,
      undefined,
      { excludeSensors: true },
    )
    const d = hit === null ? FOCUS_RANGE.max : hit.distance
    return d < FOCUS_RANGE.min ? FOCUS_RANGE.min : d
  }

  const update = (f: EnvFrame): void => {
    // Keep the volume around the camera, and let newly-built lamp beams into
    // the scattering layer (they are created lazily — ADR 0011).
    volumetrics.update(view, f.dt)
    dust.update(view, f.dt)
    soundscape.update(f)

    drive = reactTo(
      {
        dt: f.dt,
        wound: f.health === null ? 0 : 1 - f.health.hp / f.health.max,
        hit: f.hitPulse !== null,
        tension: tensionOf(f),
        aiming: f.aiming,
        focusTarget: focusing ? focusTarget(f) : drive.focus,
      },
      drive,
      rest,
    )
    driveUniforms(post, drive)

    // HOW FAR AO IS STILL WORTH BELIEVING (ADR 0044), in the only place that
    // can see both terms: the drawing buffer and the camera's own projection.
    //
    // THE BUFFER IS THE CANVAS, NOT THE SCENE PASS, and that is worth stating
    // because the obvious guess is wrong: `renderScale` shrinks the scene pass,
    // but `GTAONode.updateBefore` sizes itself off `renderer.getDrawingBufferSize`
    // and applies `resolutionScale` to THAT. Multiplying by the tier's render
    // scale here would describe a buffer that does not exist — inert today,
    // since AO only runs on tiers whose scale is 1, and a silent mis-fade the
    // day it does not. Asking the renderer the same question GTAO asks is what
    // keeps the two from drifting.
    //
    // Per frame rather than on resize, because "on resize" is three listeners
    // that have to agree — a window drag, a `setPixelRatio` from a preset, and
    // a camera whose fov a future zoom could touch — and this is one divide
    // against a graph that already runs a raycast here.
    //
    // `projectionMatrix.elements[5]` is P₁₁ = 1/tan(fovY/2). Read rather than
    // recomputed from `.fov`, so an orthographic or otherwise unusual camera
    // reports whatever it actually projects with instead of a lie.
    view.renderer.getDrawingBufferSize(bufSize)
    const aoH = bufSize.y * AO_VALID.resolutionScale
    post.aoResolve.value = aoTexelsAt(1, aoH, view.camera.projectionMatrix.elements[5] ?? 1)
  }

  return Object.assign(env, { settings, update })
}
