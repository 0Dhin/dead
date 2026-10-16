/**
 * THE TITLE SCREEN (ADR 0119) — the world, a body standing in it, and three
 * words in the corner.
 *
 * It draws on the same surface as the HUD, in the same language, and it owns
 * nothing the HUD does not: two `Panel`s on angled glass, the focus graph for
 * a stick, a pointer routed by position, the menu shell's own tabs for
 * Settings and Account. What it adds is a STATE — root, the Play list, the
 * loading beat, the leave — and the one decision that state exists for: the
 * game is not seeded until the player has said which game.
 *
 * ── The two loaders, and why the second is short ──────────────────────────
 *
 * The document's boot screen covers the fetch and the world build; this is
 * what it reveals. The beat after Play covers the population being seeded and
 * the skins being warm — and it is short because the title's idle time is
 * spent warming them (`warm`): the hero is already worn on screen, and the
 * four zombie skins arrive while the player reads three words. A loader that
 * has nothing left to load is a fade.
 *
 * ── It is modal, and the sim is fed neutral frames ────────────────────────
 *
 * The HUD pushes the `menu` context and suspends input while this is up, the
 * way it does for the shell: no verb reaches the pawn, so the body the camera
 * is circling stands still — which is also the condition under which a
 * camera-owned shot is allowed to take the look at all (ADR 0114).
 */

import {
  NavRepeat,
  drawClipped,
  hash,
  line,
  panelAt,
  rect,
  stickDir,
  type Dir,
  type FocusGraph,
  type Panel,
  type Rect,
  type UiSurface,
} from '@schizo/ui'
import { isHandheld, type ActionMap, type DeviceKind } from '@schizo/client'
import type { ModeId } from '../../modes/kit'
import type { AccountHandle } from '../menu/account.view'
import { GROUND, INK, INK_DIM, INK_FAINT, SPACE, TRACK, TYPE, font } from '../tokens.view'
import { label, menuItem, promptStrip, rule, row as rowChrome, value, wordmark } from '../paint/chrome.view'
import { HUD_BOW, PITCH_BOTTOM, YAW_LEFT, YAW_RIGHT } from '../layout/hud.view'
import { playUi } from '../sfx.view'
import {
  MARK_H,
  MARK_W,
  MENU_W,
  markLayout,
  menuHeight,
  rowId,
  rowIndexOf,
  smooth,
  titleFocus,
  titleFrame,
  titleMenuLayout,
  type TitleFrame,
} from './layout.view'

/** Seconds the loading beat is held at MINIMUM, however fast the seed and
 *  the skins land. Under this a "preparing" line is a flicker the player
 *  cannot read and will report as a glitch. */
const HOLD = 0.9
/** Seconds the title takes to leave. The camera's takeover is longer (the
 *  shot's `blend`), so the words are gone before the swoop settles. */
const FADE_OUT = 0.45
/** Seconds after the title's first frame before the idle-time warm-up
 *  starts — past the pipeline compiles, which are the expensive ones and are
 *  what the boot screen is still covering at that point. */
const WARM_AFTER = 1
/** The loading line's sweep: fraction of the track lit, and laps per second.
 *  The boot screen's `.line`, redrawn. */
const SWEEP_W = 0.38
const SWEEP_RATE = 0.6

export interface TitleMode {
  readonly id: ModeId
  readonly label: string
  /** One line under the label — what the player is choosing between. */
  readonly blurb: string
}

/** What the SITE supplies: the modes, the memory, the work Play does. */
export interface TitleOpts {
  readonly modes: readonly TitleMode[]
  /** The mode the Play list opens on — the last one played. */
  readonly remembered: () => ModeId
  /** The build stamp, for the line under the mark. */
  readonly build: string
  /** Idle-time warm-up: called once, shortly after the title shows. */
  readonly warm?: () => void
  /**
   * The pick. Seeds the world and warms whatever the mode needs; resolves when
   * play may begin. The title holds its loading beat until then and for
   * `HOLD` at least, and a rejection ends the beat all the same — a world
   * that failed to warm a skin is a world with prim bodies, not no world.
   */
  readonly onPlay: (mode: ModeId) => Promise<void>
  /** The frame the title is gone: the camera's cue to hand the look back. */
  readonly onEnter: () => void
  /**
   * Host a match and join it IN PLACE (no reload). Resolves when the hub owns
   * the world — the title then leaves exactly as it does after a mode — and
   * rejects with a reason the Multiplayer row shows. Absent = no row.
   */
  readonly onMultiplayer?: () => Promise<void>
}

/** What the HUD supplies: the surface, the shell, and the facts it holds. */
export interface TitleHost {
  readonly surface: UiSurface
  readonly account: () => AccountHandle | null
  /** The graphics tier in force, for the Settings row's value. */
  readonly tier: () => string
  /** Open the menu shell on a tab. */
  readonly openMenu: (tab: string) => void
  /** Take the pointer, from inside the click that pressed Play — a desktop
   *  game needs the lock for its look, and only a gesture may ask. */
  readonly lockPointer: () => void
  /** Whether this site has matches (site/config.ts MULTIPLAYER). True adds
   *  the zombie-free Multiplayer row to the Play list. */
  readonly multiplayer: () => boolean
}

/** The Play list's match row: what it says, and the line under it. A match is
 *  the hub's world, and the hub seeds it with NOBODY (site/hub-config.ts) —
 *  friends and the map, no zombies. */
const MULTIPLAYER_LABEL = 'Multiplayer'
const MULTIPLAYER_BLURB = 'with friends · no zombies'

type Phase = 'root' | 'play' | 'loading' | 'leaving' | 'done'

interface TitleRow {
  readonly label: string
  /** Right-hand value, mono — a fact about the row. */
  readonly value?: string
  /** …or a quiet line, for a choice. */
  readonly hint?: string
  readonly selected?: boolean
  /** Painted LIT — the one primary action on the screen, filled whether or
   *  not the cursor is on it, so the first thing a player sees is where to
   *  press. */
  readonly lit?: boolean
  readonly run: () => void
}

/** The list panel's longest list: the modes plus Multiplayer plus a way
 *  back, or the three root rows — whichever is longer. Sized once. */
const rowsNeeded = (modes: number): number => Math.max(3, modes + 2)

export class TitleScreen {
  private phase: Phase = 'root'
  private readonly mark: Panel
  private readonly menu: Panel
  private place: TitleFrame
  private graph: FocusGraph | null = null
  private rows: readonly TitleRow[] = []
  private focusId: string | null = null
  private readonly nav = new NavRepeat()
  /** Seconds since the first frame — the warm-up's clock, and nothing else:
   *  the title does not fade itself IN. The document's boot screen is still
   *  over it while it paints, and that cover's own fade is the reveal (ADR
   *  0119). A second fade under it would be a cross-fade with itself. */
  private age = 0
  private loadT = 0
  private leaveT = 0
  /** The pick's promise has settled (either way). */
  private ready = false
  private warmed = false
  private loadingLabel = ''
  /** Why the last Multiplayer pick failed, shown on its row until retried. */
  private joinFailed: string | null = null
  private rev = 1

  constructor(
    private readonly host: TitleHost,
    private readonly opts: TitleOpts,
  ) {
    const s = host.surface
    const touch = isHandheld()
    const need = rowsNeeded(opts.modes.length)
    // The design sizes, for the one frame before the surface's first
    // `resize`. `responsive` re-derives all of it from the viewport below,
    // and every read after that is of what it returned.
    this.place = titleFrame(MARK_W, MARK_H, touch, need)
    // The mark: the frame's own corner, toed in like the button that lives
    // there in play and on the same glass — a gentle bow, so it reads as a
    // surface rather than a sticker (ADR 0017's fourth pass).
    this.mark = s.panel({
      cssW: MARK_W,
      cssH: MARK_H,
      anchor: 'top-left',
      yaw: YAW_LEFT * 0.5,
      bow: HUD_BOW,
      responsive: (fw, fh) => {
        this.place = titleFrame(fw, fh, touch, need)
        const m = this.place.mark
        return { w: m.w, h: m.h, scale: this.place.k, offset: m.offset }
      },
    })
    // The list: the magazine's corner, the magazine's angle — the one
    // instrument the player already reads bottom-right. Bare, like the mark
    // above it — both are words on the world (ADR 0122's addendum).
    this.menu = s.panel({
      cssW: MENU_W,
      cssH: menuHeight(need),
      anchor: 'bottom-right',
      yaw: YAW_RIGHT,
      pitch: PITCH_BOTTOM,
      bow: HUD_BOW,
      responsive: (fw, fh) => {
        this.place = titleFrame(fw, fh, touch, need)
        const m = this.place.menu
        return { w: m.w, h: m.h, scale: this.place.k, offset: m.offset }
      },
    })
  }

  /** Up until the frame it has faded out. The HUD reads this every frame. */
  get active(): boolean {
    return this.phase !== 'done'
  }

  /**
   * Hidden while the menu shell is open over it. Two panels on this surface
   * may not overlap (ADR 0017's `NoBlending`), and the shell's corners reach
   * the title's — so the title steps out of the way rather than fighting for
   * the pixels, and comes back when the shell closes.
   */
  set shown(v: boolean) {
    if (this.phase === 'done') return
    this.mark.visible = v
    this.menu.visible = v
  }

  /**
   * Give the two panels back. Called once, by the HUD, on the frame it drops
   * the screen — these are the largest canvases in the app and the title
   * will never draw again, which on a phone's budget is worth the four lines
   * (`UiSurface.remove`). Hiding them would leave both textures resident and
   * both re-placed on every resize.
   */
  dispose(): void {
    this.host.surface.remove(this.mark)
    this.host.surface.remove(this.menu)
  }

  private bump(): void {
    this.rev++
  }

  // --- the model --------------------------------------------------------

  private modeLabel(id: ModeId): string {
    return this.opts.modes.find((m) => m.id === id)?.label ?? id
  }

  private accountValue(): string {
    const a = this.host.account()?.snapshot()
    if (!a) return 'Guest'
    switch (a.status) {
      case 'ready':
        // The thing they are wearing outranks the address: a name is a name.
        return a.nftName ?? a.short ?? 'Signed in'
      case 'connecting':
      case 'signing':
      case 'loading':
        return 'Connecting…'
      default:
        return 'Guest'
    }
  }

  private rootRows(): TitleRow[] {
    return [
      { label: 'Play', value: this.modeLabel(this.opts.remembered()), lit: true, run: () => this.showPlay() },
      { label: 'Settings', value: this.host.tier(), run: () => this.host.openMenu('settings') },
      { label: 'Account', value: this.accountValue(), run: () => this.host.openMenu('account') },
    ]
  }

  private playRows(): TitleRow[] {
    const remembered = this.opts.remembered()
    const out: TitleRow[] = this.opts.modes.map((m) => ({
      label: m.label,
      hint: m.blurb,
      selected: m.id === remembered,
      run: () => this.start(m),
    }))
    const join = this.opts.onMultiplayer
    if (this.host.multiplayer() && join) {
      out.push({
        label: MULTIPLAYER_LABEL,
        // A failed join says why, here, on the row you would press to retry.
        hint: this.joinFailed ?? MULTIPLAYER_BLURB,
        // Hosting a match IN PLACE, through the same loading beat as a mode:
        // the site joins the running world to a fresh match and the title
        // leaves when the hub owns it. Never a reload — a reload drops a
        // phone out of fullscreen and back to portrait (the reported bug).
        run: () => this.begin(MULTIPLAYER_LABEL, join, false),
      })
    }
    out.push({
      label: 'Back',
      run: () => {
        this.showRoot()
        playUi('no')
      },
    })
    return out
  }

  private showPlay(): void {
    this.phase = 'play'
    this.rows = this.playRows()
    // Open ON the remembered mode: the common case is "the same as last
    // time", and it should be one press away rather than two.
    const i = Math.max(0, this.opts.modes.findIndex((m) => m.id === this.opts.remembered()))
    this.focusId = rowId(i)
    this.nav.reset()
    this.bump()
    playUi('ok')
  }

  private showRoot(): void {
    this.phase = 'root'
    this.rows = this.rootRows()
    this.focusId = rowId(0)
    this.nav.reset()
    this.bump()
  }

  private start(m: TitleMode): void {
    this.begin(m.label, () => this.opts.onPlay(m.id), true)
  }

  /**
   * The loading beat, for whatever the pick has to do. `enterOnFail`: a mode
   * that failed to warm a skin is still a world (see `TitleOpts.onPlay`); a
   * match that could not be joined is not, so that one comes back to the
   * list with the reason on its row.
   */
  private begin(label: string, work: () => Promise<void>, enterOnFail: boolean): void {
    if (this.phase !== 'play') return
    this.phase = 'loading'
    this.loadingLabel = label
    this.joinFailed = null
    this.loadT = 0
    this.ready = false
    this.focusId = null
    this.bump()
    playUi('ok')
    // Called synchronously, inside the gesture: the site's first act may be a
    // fullscreen request, which only a gesture may make.
    void work().then(
      () => {
        this.ready = true
      },
      (err: unknown) => {
        if (enterOnFail) {
          console.error('[title] play failed to prepare — entering anyway:', err)
          this.ready = true
          return
        }
        console.error(`[title] ${label} failed:`, err)
        const why = err instanceof Error ? err.message : String(err)
        this.joinFailed = `couldn't join — ${why.slice(0, 40)}`
        this.showPlay()
        this.focusId = rowId(this.opts.modes.length)
        playUi('no')
      },
    )
  }

  // --- input ------------------------------------------------------------

  /**
   * Drive the title for one frame. The HUD calls this only while the shell is
   * CLOSED — an open shell owns the input, and the title waits under it.
   */
  update(dt: number, map: ActionMap): void {
    this.age += dt
    if (!this.warmed && this.age >= WARM_AFTER) {
      this.warmed = true
      this.opts.warm?.()
    }
    if (this.phase === 'loading') {
      this.loadT += dt
      this.bump() // the sweep moves
      if (this.ready && this.loadT >= HOLD) {
        this.phase = 'leaving'
        this.leaveT = 0
      }
      return
    }
    if (this.phase === 'leaving') {
      this.leaveT += dt
      // The whole surface, not the two panels: nothing else is visible while
      // the title is up, and a uniform is free where a repaint is not. The
      // HUD ramps it back once it is showing the readouts.
      this.host.surface.alpha.value = 1 - smooth(this.leaveT / FADE_OUT)
      if (this.leaveT >= FADE_OUT) {
        this.phase = 'done'
        this.host.surface.alpha.value = 0
        this.opts.onEnter()
      }
      return
    }
    if (this.phase === 'done') return
    // The first frame: the root list, with Play under the cursor — a title
    // opens with its first word lit, so a pad or a keyboard knows where it is
    // before it has pressed anything. The shell leaves focus empty until the
    // first press; here there is one obvious thing to press.
    if (this.rows.length === 0) this.showRoot()

    if (map.pressed('back')) {
      // Only out of the Play list. On the root there is nothing behind the
      // title to go back to, and a key that does nothing is honest there.
      if (this.phase === 'play') {
        this.showRoot()
        playUi('no')
      }
      return
    }
    const [sx, sy] = map.pad.stick(0)
    const pad = stickDir(sx, sy)
    const keyDir: Dir | null = map.held('navUp')
      ? 'up'
      : map.held('navDown')
        ? 'down'
        : map.held('navLeft')
          ? 'left'
          : map.held('navRight')
            ? 'right'
            : null
    const step = this.nav.update(dt, pad ?? keyDir)
    if (step) this.navigate(step)
    if (map.pressed('confirm')) this.activate(false)
  }

  private navigate(dir: Dir): void {
    const g = this.graph
    if (!g) return
    const from = this.focusId ?? g.first()
    if (from === null) return
    const next = this.focusId === null ? from : g.next(from, dir)
    if (next === null || next === this.focusId) return
    this.focusId = next
    this.bump()
    playUi('nav')
  }

  private activate(viaPointer: boolean): void {
    const i = rowIndexOf(this.focusId)
    if (i === null) return
    const r = this.rows[i]
    if (!r) return
    // Each row plays its own sound: the shell announces itself when a row
    // opens it, and a second note over that is the double-fire the bindings
    // file warns about, heard rather than seen.
    r.run()
    // A mode picked WITH THE POINTER takes it: the click is the gesture a
    // desktop needs for the look's lock, and there is no later one — play
    // begins on its own. A pad or keyboard pick has no pointer to take.
    // `phase === 'loading'` is the whole test: `start` is the only way in
    // and it only runs from the Play list.
    if (viaPointer && this.phase === 'loading' && !isHandheld()) this.host.lockPointer()
    this.bump()
  }

  /** The pointer moved; focus follows it, as it does in the shell. */
  hover(clientX: number, clientY: number, domRect: DOMRect): void {
    if (this.phase !== 'root' && this.phase !== 'play') return
    const g = this.graph
    if (!g) return
    const hit = panelAt(this.host.surface, clientX, clientY, domRect, this.menu)
    if (!hit) return
    const id = g.at(hit.x, hit.y)
    if (id === null || id === this.focusId) return
    this.focusId = id
    this.bump()
  }

  /**
   * A click or a tap. ALWAYS consumed — the title is modal, and a click that
   * fell through to the canvas would take the pointer lock and start looking
   * around a screen the player is reading.
   */
  pointer(clientX: number, clientY: number, domRect: DOMRect): boolean {
    if (this.phase !== 'root' && this.phase !== 'play') return true
    const g = this.graph
    const hit = panelAt(this.host.surface, clientX, clientY, domRect, this.menu)
    if (!g || !hit) return true
    const id = g.at(hit.x, hit.y)
    if (id === null) return true
    this.focusId = id
    this.activate(true)
    return true
  }

  // --- paint ------------------------------------------------------------

  /** Repaint what moved. Every frame, cheap on most of them. */
  frame(device: DeviceKind, map: ActionMap | null): void {
    if (this.phase === 'done') return
    if (this.rows.length === 0) this.showRoot()
    this.mark.paint(hash(this.place.mark.w, this.place.mark.h, this.opts.build), (ctx, w, h) =>
      this.paintMark(ctx, w, h),
    )
    const values = this.rows.map((r) => `${r.label}|${r.value ?? ''}|${r.selected ? 1 : 0}`)
    this.menu.paint(
      hash(this.rev, this.phase, this.focusId, device, this.place.s, this.place.menu.h, ...values),
      (ctx, w, h) => this.paintMenu(ctx, w, h, device, map),
    )
  }

  private paintMark(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const m = markLayout(w, h)
    const width = wordmark(ctx, 'dead', m.word.x, m.word.y + m.size * 0.92, m.size)
    // The rule spans the WORD, not the panel: a rule wider than the thing it
    // underlines is a rule underlining the frame.
    rule(ctx, rect(m.rule.x, m.rule.y, Math.min(w, width), 0), 'section')
    // The build, and nothing else. The device class and tier were here too
    // and are developer facts on a player's screen — the dev panel already
    // names them, and a title that reads like a diagnostic is not the one
    // this design is for. A build stamp earns its line: it is what a bug
    // report has to carry.
    label(ctx, this.opts.build, m.line.x, m.line.y + TYPE.label, INK_FAINT)
  }

  private paintMenu(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    device: DeviceKind,
    map: ActionMap | null,
  ): void {
    const s = this.place.s
    if (this.phase === 'loading' || this.phase === 'leaving') {
      this.paintLoading(ctx, w, h, s)
      return
    }
    const lay = titleMenuLayout(w, h, this.rows.length, s)
    // The head names the level — PLAY over the modes — and stays empty over
    // the root, whose three words name themselves.
    if (this.phase === 'play') {
      rule(ctx, lay.head, 'section')
      label(ctx, 'Play', lay.head.x, lay.head.y + SPACE.s3 + 3, INK_DIM)
    }
    lay.rows.forEach((r, i) => {
      const model = this.rows[i]
      if (!model) return
      const focused = this.focusId === rowId(i)
      const baseline = r.y + r.h / 2 + TYPE.title * 0.36
      const inset = SPACE.s3
      if (model.lit) {
        // LIT: an ink-filled block with ground-coloured words — the inverse of
        // every other row, so it reads as the button and not as a list entry.
        ctx.fillStyle = INK
        ctx.fillRect(r.x, r.y, r.w, r.h)
        drawClipped(ctx, model.label, r.x + inset, baseline, r.w * 0.55, { font: font('title', 'strong'), fill: GROUND })
        if (model.value) value(ctx, model.value, r.x + r.w - inset, baseline, GROUND, 'right')
        return
      }
      const state = rowChrome(ctx, r, { focused, selected: model.selected === true })
      menuItem(ctx, model.label, r.x + inset, baseline, r.w * 0.55, state)
      if (model.value) value(ctx, model.value, r.x + r.w - inset, baseline, focused ? INK : INK_DIM, 'right')
      else if (model.hint) label(ctx, model.hint, r.x + r.w - inset, baseline, INK_FAINT, 'right')
    })
    if (!isHandheld()) this.paintFooter(ctx, lay.footer, device, map)
    this.graph = titleFocus(lay.rows)
    if (this.focusId !== null && !this.graph.has(this.focusId)) this.focusId = this.graph.first()
  }

  /** "Preparing <mode>" and the boot screen's sweep, redrawn in the scene. */
  private paintLoading(ctx: CanvasRenderingContext2D, w: number, h: number, s: number): void {
    const lay = titleMenuLayout(w, h, 1, s)
    const r = lay.rows[0]!
    const baseline = r.y + r.h / 2 + TYPE.title * 0.36
    label(ctx, 'Preparing', r.x + SPACE.s3, r.y + TYPE.label, INK_FAINT)
    menuItem(ctx, this.loadingLabel, r.x + SPACE.s3, baseline + SPACE.s2, r.w, 'selected')
    const track = rect(r.x + SPACE.s3, lay.footer.y + lay.footer.h / 2, r.w - SPACE.s3 * 2, 1)
    line(ctx, track.x, track.y, track.x + track.w, track.y, TRACK, 1)
    // The lit segment travels the track and off its end, then comes round —
    // indeterminate on purpose: nothing downstream reports a fraction, and a
    // bar that lies about one is worse than a bar that only says "working".
    const lap = (this.loadT * SWEEP_RATE) % (1 + SWEEP_W)
    const x0 = track.x + (lap - SWEEP_W) * track.w
    const x1 = x0 + SWEEP_W * track.w
    const a = Math.max(track.x, x0)
    const b = Math.min(track.x + track.w, x1)
    if (b > a) line(ctx, a, track.y, b, track.y, INK_DIM, 1)
  }

  private paintFooter(ctx: CanvasRenderingContext2D, footer: Rect, device: DeviceKind, map: ActionMap | null): void {
    const prompts: Array<readonly [string, string]> = [['confirm', 'Select']]
    if (this.phase === 'play') prompts.push(['back', 'Back'])
    promptStrip(ctx, footer, prompts, (a) => map?.glyph(a, device) ?? '')
  }
}
