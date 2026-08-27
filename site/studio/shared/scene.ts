import * as THREE from 'three'
import type { EntityDef } from '@schizo/engine'
import { Registry } from '@schizo/engine'
import { makeSky, makeView, type SkyPalette } from '@schizo/client'
import { BENCH, STAGE } from './palette'
import type { Views } from '@schizo/client/def'
import { entities as fixtureEntities } from '../../../packages/engine/test/fixtures'
import { views as fixtureViews } from '../../../packages/engine/test/fixtures/views'
import { defs as liveDefs } from '../../manifest.sim'
import { views as liveViews } from '../../manifest.client'

/**
 * The content pack every editor stages, and the renderer it draws into.
 *
 * **The studio stages SHIPPED content**, over a floor of fixtures. That order
 * is the whole point of the tool and it was half-wrong until 2026-08-16: the
 * pack registered `packages/engine/test/fixtures` and nothing else, so the
 * only weapon any scenario names — `deagle` — was not a registered def, and
 * the Gear scenario staged a pawn miming at thin air. The rifle, its
 * nineteen-prim skin and its shoulder mount could not be looked at here AT
 * ALL, which is exactly the blindness this tool exists to end (ADR 0024's
 * geometry was authored off headless numbers for that reason).
 *
 * Fixtures stay as the FLOOR because three scenarios need scaffolding content
 * has no equivalent for — the `ragdoll` dummy, the `windmill`, the `seesaw`.
 * Everything a shipping folder also defines wins: the live crate, the live
 * truck, both guns, the pawn. Where the two disagree, what the game draws is
 * the thing worth looking at.
 *
 * The scenarios spawn the pawn as `player`; content calls it `pawn`. That
 * rename is the one piece of glue here.
 */
export const studioPack = (): { registry: Registry; views: Views } => {
  const registry = new Registry()
  const merged: Record<string, EntityDef> = { ...fixtureEntities, ...liveDefs, player: liveDefs.pawn }
  for (const [name, def] of Object.entries(merged)) registry.register(name, def)
  return {
    registry,
    views: { ...fixtureViews, ...liveViews, player: liveViews.pawn },
  }
}

/**
 * The longest wall-clock step a rendered frame may claim, in seconds.
 *
 * A backgrounded tab returns with a multi-second gap; without the clamp the
 * tool leaps forward by however long you were reading something else, which in
 * the anim editor means replaying hundreds of sim ticks in one frame. 0.1 s is
 * six ticks at 60 Hz — long enough to absorb an ordinary hitch, short enough
 * that a resumed tab visibly pauses rather than jumping.
 *
 * Here because both tools' frame loops need it and both had it typed as a bare
 * `0.1`. Two copies of a number nobody had named is exactly what the
 * single-source rule is about (docs/conventions.md).
 */
export const MAX_DT = 0.1

/**
 * THE STUDIO'S OWN ENVIRONMENT — a viewport, not a world.
 *
 * The tools used to boot `defaultEnvironment`, which is the kit's stock
 * BotW-flavoured daylight: a blue sky with clouds, a warm sun, and a 512 m
 * grid helper. None of that is what the game ships either — the world builds
 * its look from a mood table (ADR 0054) — so the studio was never showing the
 * game's environment. It was showing a third thing, chosen by nobody, and it
 * fought the subject: a green floor and a ruled grid under a blocky character
 * whose SILHOUETTE is the thing being judged (docs/weapon-hold.md).
 *
 * So this declares the studio an editor and lights it like one. The line it
 * does not cross: **the CHARACTER is untouched**. Its skin, its materials, its
 * weapon and its animation are exactly what the game draws, because that is
 * the whole promise of staging shipped content. What changes is the room.
 *
 * Three ideas, all of them standard viewport practice:
 *
 * 1. **A neutral sweep instead of a sky.** Achromatic and cool, so the
 *    character's own colour is the only colour in frame and can be judged
 *    truly. It is a photographer's backdrop, not weather — no clouds, no sun
 *    disc, nothing with an opinion.
 * 2. **Three-point lighting.** A key to model the form, a cool fill to keep
 *    the shadow side readable, and — the one that matters most here — a RIM
 *    from behind to separate the body from the backdrop. Silhouette is the
 *    first thing weapon-hold.md's acceptance test asks about, and a silhouette
 *    needs an edge.
 * 3. **A floor that fades out.** A disc, not a plane and not a grid: it
 *    receives the contact shadow that tells you the feet are ON something,
 *    and it dissolves into the backdrop rather than ending at a hard line.
 */
const STUDIO_SKY: SkyPalette = {
  /** Deep and cool overhead — the top of a sweep, where a backdrop falls off. */
  zenith: STAGE.zenith,
  /** Mid-dome, between the bright band and the fall-off. */
  sky: STAGE.sky,
  /** The bright band the figure is read against. Light enough to silhouette a
   *  dark limb, dark enough not to glare beside a near-white doll. ALSO the
   *  fog colour, which is what closes the room — see `fogFar`. */
  horizon: STAGE.horizon,
  /** Equal to the horizon on purpose: below the line is all fogged geometry
   *  (see `fogFar`), so any difference here would only show as a seam. */
  ground: STAGE.horizon,
  /** No weather in a viewport. */
  cloudCover: 0,
  /** The disc itself is off (see the key light below, which does the work). */
  sunSize: 0,
  sunColor: STAGE.rim,
  /**
   * The fog CLOSES THE ROOM, and that is its job here rather than depth cueing.
   *
   * The scenarios stand on a 512 m fixture slab in a muted green — scaffolding
   * they need for physics, and not something any amount of set dressing can
   * remove, because it is a fixed body and the rig's `hiddenEntities` does not
   * reach the batch it lives in (verified: the slab still draws with its id in
   * that set, and with the sky's own below-horizon colour set to magenta the
   * band stayed green, which is what proved it was geometry and not the dome).
   *
   * So the answer is the one a real cyclorama uses: you do not see the far
   * wall. Everything past `fogFar` is exactly the horizon band it sits under,
   * so the slab, the studio floor's own rim, and the dome all arrive at one
   * colour and the seam disappears. A studio is a room, and rooms end.
   */
  /** Nothing inside a subject's own depth is hazed — the deepest thing on the
   *  bench is a 5.6 m truck, and a character is under 2. */
  fogNear: 18,
  fogFar: 70,
}

/** How far the floor reaches. Past `fogFar` on purpose, so its rim is never
 *  something you can see — the fog gets there first. */
const FLOOR_RADIUS = 80

/** Where the floor's own tone has finished giving way to the backdrop. Well
 *  inside the fog so the two hand over gradually rather than at a line. */
const FLOOR_FADE = 34

/** How far the studio floor sits above the staged 512 m slab, so it is what
 *  you see wherever the two overlap. 2 cm wins the depth test at every
 *  distance the fog leaves visible. */
export const FLOOR_LIFT = 0.02

/**
 * Lights, in the order they matter for reading a body.
 *
 * KEY is high and off to the camera's left, the classic 3/4 position: it is
 * what gives a limb a lit side and a shaded side, which is what makes a
 * cube-armed figure read as a body at all. FILL is opposite, cool and weak —
 * enough that the shadow side is legible, not enough to flatten the form.
 * RIM is behind and high, and it is the one a stock environment never has.
 */
const KEY_DIR: [number, number, number] = [-4, 7, 5]
const FILL_DIR: [number, number, number] = [5, 2.5, 3]
const RIM_DIR: [number, number, number] = [2, 5, -7]

/**
 * How far out the lights sit, in metres. Directional lights do not care, but
 * the KEY's shadow camera does: it is a box from `near` to `far` ALONG this
 * distance, so a light parked further away than its own `far` casts nothing at
 * all. That is what happened first time — the direction vectors were scaled by
 * 8, which put the key 76 m out with a 60 m frustum, and the character stood
 * on the floor with no contact shadow under it.
 */
const LIGHT_DIST = 22

/**
 * Half-width of the shadow box, in metres.
 *
 * A studio frames ONE character, so ±14 m against the world's ±45 — which is
 * most of why the contact shadow here has a readable edge, since the same
 * 2048 map covers a tenth of the area. Wide
 * enough to keep a walking scenario's subject inside it; a scenario that
 * travels further than this loses its shadow at the edges, and the fix then is
 * a box that follows the subject rather than a bigger one.
 */
const SHADOW_HALF = 14

export interface StudioLights {
  key: THREE.DirectionalLight
  fill: THREE.DirectionalLight
  rim: THREE.DirectionalLight
  /**
   * The floor disc, so a tool can set the height it sits at.
   *
   * Only the model bench moves it, and only for a subject that is not standing
   * on anything. A def's origin is authored wherever its author liked, and on
   * anything with a rig or a skin the colliders do not bound the drawn shape —
   * so where the floor belongs is not knowable until the thing has been drawn
   * and measured. A character never moves it: its feet are on y = 0 because
   * physics put them there.
   */
  floor: THREE.Mesh
}

export interface EnvOpts {
  /**
   * A BENCH rather than a scene: a lighter grey sweep and more fill.
   *
   * The anim and clip tools want the night — they show a character in
   * something like the world it lives in. The model bench shows an object, and
   * most of the objects here are black; on a night backdrop the rifle is one
   * unlit slab. See `BENCH` in `palette.ts`.
   */
  bench?: boolean
}

export const studioEnvironment = (
  view: Awaited<ReturnType<typeof makeView>>,
  opts: EnvOpts = {},
): StudioLights => {
  const { scene } = view
  const room = opts.bench === true ? BENCH : STAGE
  const sky = makeSky({ ...STUDIO_SKY, zenith: room.zenith, sky: room.sky, horizon: room.horizon, ground: room.horizon })
  scene.backgroundNode = sky.node
  const r = sky.resolved
  scene.fog = new THREE.Fog(r.fogColor, r.fogNear, r.fogFar)

  // A touch of ambient so nothing goes to pure black — a limb that vanishes
  // into the ground is a limb whose pose cannot be judged.
  // More ambient on a bench: an inspection wants every face legible, where a
  // scene wants a shadow side.
  // Ambient floor, so nothing goes to pure black — a limb that vanishes into
  // the ground is a limb whose pose cannot be judged. Double on a bench: an
  // inspection wants every face legible where a scene wants a shadow side.
  scene.add(new THREE.HemisphereLight(r.hemiSky, r.hemiGround, opts.bench === true ? 1.1 : 0.55))

  // 2.1 against the fill's 0.55 — a ~4:1 key:fill, the ratio that gives a
  // cube-armed figure a lit side and a shaded one without losing the shade.
  const key = new THREE.DirectionalLight(STAGE.key, 2.1)
  key.position.set(...KEY_DIR).normalize().multiplyScalar(LIGHT_DIST)
  key.castShadow = true
  // 2048 over a ±14 m box is ~73 texels/m — enough that a foot's contact edge
  // is a line rather than a smudge. 4096 (the world's) buys nothing here.
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -SHADOW_HALF
  key.shadow.camera.right = SHADOW_HALF
  key.shadow.camera.top = SHADOW_HALF
  key.shadow.camera.bottom = -SHADOW_HALF
  key.shadow.camera.near = 1
  // Past the light's own distance, so the whole box in front of it is covered.
  key.shadow.camera.far = LIGHT_DIST * 2.5
  // normalBias is the primary acne defence and the depth bias stays small —
  // the same split, and the same reasoning, as `defaultLights`. Smaller here
  // than the world's 0.04 because the texels are finer.
  key.shadow.bias = -0.0002
  key.shadow.normalBias = 0.02
  scene.add(key)

  const fill = new THREE.DirectionalLight(STAGE.fill, opts.bench === true ? 1.0 : 0.55)
  fill.position.set(...FILL_DIR).normalize().multiplyScalar(LIGHT_DIST)
  scene.add(fill)

  // Brighter than the fill and cooler than the key: a rim has to survive being
  // seen against the backdrop's bright band, which the fill never competes with.
  const rim = new THREE.DirectionalLight(STAGE.rim, 1.25)
  rim.position.set(...RIM_DIR).normalize().multiplyScalar(LIGHT_DIST)
  scene.add(rim)

  const floor = studioFloor(room.floor, room.horizon)
  scene.add(floor)
  // Returned so a tool can drive them. The anim and clip tools want them
  // fixed — a scenario is a scene, and a light that chased the camera would
  // make a walk cycle change its own shading as you orbited it. The MODEL
  // bench wants the opposite: one object, turned in the hand, and the lighting
  // is furniture that should keep it readable from wherever you look.
  return { key, fill, rim, floor }
}

/**
 * The floor: a disc that receives shadow and fades to nothing at its edge.
 *
 * The fade is vertex colour rather than a texture or a shader — the geometry
 * is a fan, so its rim ring can simply be painted the backdrop's own horizon
 * colour and let the interpolation do the gradient. Cheap, no material to keep
 * in step with the sky, and it dissolves instead of ending.
 */
function studioFloor(near: number, far: number): THREE.Mesh {
  // Enough segments that the disc's edge is never a visible polygon at the
  // distances the fog leaves it visible; enough rings for the fade to have
  // steps to interpolate across.
  const SEGMENTS = 96
  const RINGS = 16
  // A RING from radius 0 — not a circle — because a circle is a single fan and
  // its fade would have to interpolate in one hop from centre to rim. The
  // radial subdivisions are what give the gradient somewhere to happen.
  const ring = new THREE.RingGeometry(0, FLOOR_RADIUS, SEGMENTS, RINGS)

  const nearC = new THREE.Color(near)
  const farC = new THREE.Color(far)
  const pos = ring.attributes.position
  const colors = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const d = Math.hypot(pos.getX(i), pos.getY(i)) / FLOOR_FADE
    // Eased above linear so the floor stays solid under the subject and gives
    // way only out where nothing is being looked at; 1.6 holds full tone to
    // roughly half the fade radius.
    const t = Math.min(1, d ** 1.6)
    const c = nearC.clone().lerp(farC, t)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  ring.setAttribute('color', new THREE.BufferAttribute(colors, 3))

  const mesh = new THREE.Mesh(
    ring,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.receiveShadow = true
  // Just above the staged slab's top face (y = 0), so the studio's floor is
  // what you see wherever the two overlap. 2 cm is enough to win the depth
  // test at every distance the fog leaves visible. The model bench overrides
  // this for a subject it spawns no slab for — see `StudioLights.floor`.
  mesh.position.y = FLOOR_LIFT
  return mesh
}

/** The lights the last `bootView` installed, for a tool that wants to drive
 *  them (the model bench turns the key to follow the eye). */
export let studioLights: StudioLights | null = null

export const bootView = async (opts: EnvOpts = {}): Promise<Awaited<ReturnType<typeof makeView>>> => {
  const view = await makeView()
  studioLights = studioEnvironment(view, opts)
  view.camera.position.set(3.4, 1.9, 3.4)
  return view
}

/**
 * A studio camera has one job the game camera cannot do: stay where you put
 * it while the subject thrashes around.
 */
/**
 * How near a plan view gets to being orthographic, in degrees of field.
 *
 * A TRUE ortho view would mean swapping `View.camera`, and `makeView` bakes
 * one `PerspectiveCamera` into the render pass at boot — so a second camera
 * means rebuilding the post graph, which is a lot of machinery for a viewing
 * angle. A long lens from far away is the photographer's answer to the same
 * problem and it is one number: at 24° the convergence across a 60 m span is
 * small enough that two walls the same length measure the same on screen,
 * which is all a plan view is for.
 */
const PLAN_FOV = 24

/** The default field, restored when a plan view is left. `makeView`'s own. */
const WIDE_FOV = 75

/** rad — how far up a plan view tips the camera. Not exactly π/2: straight
 *  down degenerates the yaw (every heading looks the same) and the eye loses
 *  which way is north between one glance and the next. A few degrees off
 *  vertical keeps the building faces just readable. */
const PLAN_PITCH = 1.44

export class Orbit {
  yaw = 0.7
  pitch = 0.32
  dist = 5.2
  readonly target = new THREE.Vector3(0, 0.9, 0)
  follow = true
  /**
   * How far out the wheel may pull, in metres.
   *
   * 24 is right for a tool framing ONE character and hopeless for one framing
   * a map: the plaza's buildings span 140 m, so the world tool raises it. Kept
   * a property rather than a constructor argument because the three older
   * tools never think about it.
   */
  maxDist = 24
  /**
   * Whether a drag may MOVE the target as well as turn around it.
   *
   * Off by default, and that is deliberate rather than shy. An orbit around a
   * fixed point is exactly right when the subject is one character and the
   * question is what it looks like from over there. It is useless on a map,
   * where most of what you want to look at is somewhere the target is not.
   *
   * Middle-drag, or shift with the left button — the two gestures every
   * viewport in the industry already uses for this.
   */
  panEnabled = false
  private dragging = false
  private panning = false

  // `canvas` is not `private`: it is only ever used to hang these listeners,
  // so a field would be an unread property (and is, under noUnusedLocals).
  constructor(canvas: HTMLCanvasElement, private camera: THREE.Camera) {
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true
      this.panning = this.panEnabled && (e.button === 1 || e.shiftKey)
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointerup', (e) => {
      this.dragging = false
      this.panning = false
      canvas.releasePointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return
      if (this.panning) {
        this.pan(e.movementX, e.movementY)
        return
      }
      this.yaw -= e.movementX * 0.006
      this.pitch = Math.max(-1.2, Math.min(1.5, this.pitch - e.movementY * 0.005))
    })
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.dist = Math.max(1.2, Math.min(this.maxDist, this.dist * (1 + Math.sign(e.deltaY) * 0.12)))
    }, { passive: false })
  }

  /**
   * Let go of a drag this orbit should never have started.
   *
   * The canvas has ONE pointer stream and two consumers: this, and whatever
   * gizmo or picker a tool has laid over the scene. Listeners fire in
   * registration order and this one is registered first (it is built at boot),
   * so it has already claimed a press by the time a tool decides the press was
   * on a handle. Rather than teach the orbit about handles — which would make
   * a viewport control know about a tool's furniture — the tool tells it to
   * let go.
   */
  release(): void {
    this.dragging = false
    this.panning = false
  }

  /**
   * Slide the target across the ground, in the camera's own screen plane.
   *
   * Scaled by DISTANCE, which is the part that is easy to leave out and
   * immediately obvious when you do: a fixed metres-per-pixel that feels right
   * pulled all the way out crawls when you are down among the crates. The
   * factor is roughly "one screen height moves one view width", which is what
   * makes a drag feel like dragging the ground itself rather than nudging a
   * camera.
   */
  private pan(dx: number, dy: number): void {
    // Panning is a deliberate choice of where to look, so it takes the camera
    // off any subject it was following — otherwise the next frame drags it
    // straight back and the gesture appears to do nothing.
    this.follow = false
    const k = this.dist * 0.0022
    const cy = Math.cos(this.yaw)
    const sy = Math.sin(this.yaw)
    // Screen-right in the ground plane, then screen-up projected onto it. In a
    // plan view "up the screen" IS a ground direction, which is why this uses
    // the ground projection rather than the camera's own up vector.
    this.target.x -= (dx * cy - dy * sy) * k
    this.target.z -= (-dx * sy - dy * cy) * k
  }

  /**
   * Look straight down through a long lens — the level editor's plan view.
   *
   * Writes `pitch` and the camera's field of view together, because neither
   * alone is the thing: a steep perspective view of a map splays the buildings
   * outward from the centre of the screen, and a narrow field at a shallow
   * angle is just a zoom.
   */
  set plan(on: boolean) {
    if (on === this.planning) return
    this.planning = on
    // Remember the angle we came from, so the toggle is a round trip. Without
    // this, `G` twice left the camera looking straight down through a wide
    // lens — a valid view, and not the one anybody asked to come back to.
    if (on) {
      this.wasPitch = this.pitch
      this.pitch = PLAN_PITCH
    } else {
      this.pitch = this.wasPitch
    }
    if (this.camera instanceof THREE.PerspectiveCamera) {
      this.camera.fov = on ? PLAN_FOV : WIDE_FOV
      this.camera.updateProjectionMatrix()
      // …AND MOVE THE CAMERA TO MATCH, which is the half that is easy to miss
      // and immediately wrong without: narrowing the lens from 75° to 24° at a
      // fixed distance is a 3.6× zoom, so toggling plan view landed on a tight
      // crop of whatever was under the cursor rather than on a plan of the map.
      // Scaling the distance by the ratio of the half-angle tangents keeps the
      // ground COVERAGE the same, so the toggle changes the projection and
      // nothing else.
      const rad = (d: number): number => (d * Math.PI) / 360
      const k = Math.tan(rad(WIDE_FOV)) / Math.tan(rad(PLAN_FOV))
      this.dist = Math.max(1.2, Math.min(this.maxDist, on ? this.dist * k : this.dist / k))
    }
  }

  get plan(): boolean {
    return this.planning
  }

  private planning = false
  /** The pitch before the plan view took it. */
  private wasPitch = 0.32

  /**
   * Put a box on screen: centre the target on it and pull back far enough to
   * see all of it.
   *
   * `1.6` is headroom — framing a thing exactly to the edges of the viewport
   * makes it impossible to see what it is NEXT to, which on a map is most of
   * the question being asked.
   */
  frame(box: THREE.Box3): void {
    if (box.isEmpty()) return
    const size = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(this.target)
    this.follow = false
    this.dist = Math.max(2.5, Math.min(this.maxDist, Math.max(size.x, size.y, size.z) * 1.6))
  }

  /** Ease toward a world point — only when following. */
  lookAt(x: number, y: number, z: number): void {
    if (this.follow) this.target.lerp(new THREE.Vector3(x, y, z), 0.08)
  }

  /**
   * First-person: park the camera AT `eye` looking along `dir`, exactly as the
   * game does below its zoom threshold (`camera.ts`).
   *
   * A studio camera is an orbit because the job is looking AT a character. It
   * needs this too, because a first-person weapon is the one pose an orbit
   * cannot show you at all — the whole question is what the thing looks like
   * from inside the head, and the answer turned out to be "the rifle's stock
   * crosses the near plane" (docs/weapon-hold.md). Set `fp` and feed it.
   */
  fp = false
  readonly eye = new THREE.Vector3()
  readonly dir = new THREE.Vector3(0, 0, -1)

  place(): void {
    if (this.fp) {
      this.camera.position.copy(this.eye)
      this.camera.lookAt(this.eye.x + this.dir.x, this.eye.y + this.dir.y, this.eye.z + this.dir.z)
      return
    }
    const cp = Math.cos(this.pitch)
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    )
    this.camera.lookAt(this.target)
  }
}
