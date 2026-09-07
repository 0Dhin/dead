/**
 * Fullscreen and landscape, on a handheld, at the first touch.
 *
 * Ported from the Axe Engine shell (the New-tings repo, axe.schizod.io), which
 * is the behaviour this is meant to match. The recipe there is three things and
 * this file is the same three: ask for fullscreen inside a real user gesture,
 * lock the orientation once fullscreen is actually granted, and re-assert both
 * whenever the page comes back to the foreground.
 *
 * ── Why it cannot simply run at boot ──────────────────────────────────────
 *
 * `requestFullscreen()` is gated on transient user activation, and a page load
 * is not activation. So there is no arrangement of this code that enters
 * fullscreen without the player touching the screen once; the honest shape is
 * to arm a listener and take the first touch that arrives. Android additionally
 * only honours the request from a RELEASE gesture — `touchend`/`click`, not
 * `touchstart` — which is why those are the two events armed.
 *
 * ── Why it does not disarm on `document.fullscreenElement` ────────────────
 *
 * Reading it straight after the call can report the pre-request state, so
 * trusting it drops the listener while still windowed and the next touch does
 * nothing. Only a real `fullscreenchange` proves it worked, and that is the
 * single place the orientation lock is attempted from.
 *
 * ── What this does NOT do on iOS, stated plainly ──────────────────────────
 *
 * iPhone Safari implements neither `Element.requestFullscreen()` (video
 * elements only) nor `ScreenOrientation.lock()`. Both calls therefore fail
 * here, are caught, and nothing happens — exactly as they do on the reference
 * site, which does not force landscape on an iPhone either. iOS gets the two
 * things that DO work: the `apple-mobile-web-app-capable` meta in index.html,
 * so an Add-to-Home-Screen launch runs chrome-free, and `viewport-fit=cover`
 * so the canvas reaches under the notch. Turning the phone is the rest of it.
 * iPadOS does implement fullscreen, and gets the full treatment.
 */

import { isHandheld } from '@schizo/client'

/**
 * How long the arm-on-next-touch listeners stay live before giving up.
 *
 * 30 s, from the reference shell: long enough to cover a player who loads the
 * page and then looks away, short enough that a document-level capture
 * listener is never left attached for a whole session on a device that was
 * never going to grant fullscreen anyway (every iPhone, for one).
 */
const RELOCK_ARM_MS = 30_000

/** Fullscreen's vendor-prefixed half. Safari and older Android WebViews expose
 *  the same API under `webkit*`, and the repo's DOM lib does not declare it. */
interface WebkitFullscreen {
  webkitRequestFullscreen?: () => Promise<void> | void
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

/** `ScreenOrientation.lock()` is not in the DOM lib this repo compiles against
 *  (it is absent from Safari, so TypeScript keeps it out of the base type).
 *  Optional, because reading it is exactly how we discover it is missing. */
interface OrientationLock {
  lock?: (orientation: 'landscape') => Promise<void>
}

const fsElement = (): Element | null =>
  document.fullscreenElement ?? (document as Document & WebkitFullscreen).webkitFullscreenElement ?? null

/**
 * Fire the request synchronously — no `await` may precede it, or the browser
 * has already discarded the activation by the time it runs. The options-less
 * retry is for engines that reject the `navigationUI` dictionary outright.
 */
const requestFullscreenNow = (): Promise<void> => {
  if (fsElement()) return Promise.resolve()
  const el = document.documentElement
  const req = el.requestFullscreen ?? (el as HTMLElement & WebkitFullscreen).webkitRequestFullscreen
  if (!req) return Promise.resolve()
  let p: Promise<void> | void
  try {
    p = req.call(el, { navigationUI: 'hide' })
  } catch {
    try {
      p = req.call(el)
    } catch {
      p = undefined
    }
  }
  return Promise.resolve(p).catch(() => {})
}

/** Landscape, or nothing. Rejects on any browser without the lock (all of
 *  iPhone Safari) and whenever the document is not fullscreen, so it is always
 *  called for effect and never for its result. */
const lockLandscape = (): void => {
  try {
    const orientation = screen.orientation as (ScreenOrientation & OrientationLock) | undefined
    void orientation?.lock?.('landscape')?.catch(() => {})
  } catch {
    /* unsupported — the player turns the phone, which is what happens on iOS */
  }
}

/**
 * Fullscreen + landscape RIGHT NOW, from inside a gesture the caller is
 * already handling — the title screen's Play (ADR 0119).
 *
 * The armed listeners below are a net for "the player touched something,
 * anything"; this is the one moment worth asking at directly. It matters
 * because the title is READ: a player can sit on it for longer than
 * `RELOCK_ARM_MS`, and the arm would have retired by the time they start.
 * A no-op off a handheld, so the caller never asks whether to call it.
 *
 * Must be called SYNCHRONOUSLY inside the gesture — an `await` before it and
 * the browser has already discarded the activation.
 */
export const enterDisplayNow = (): void => {
  if (!isHandheld()) return
  void requestFullscreenNow()
}

let armed = false

/** Take the first touch that arrives, and keep taking them until a real
 *  `fullscreenchange` says it worked. */
const armOnNextRelease = (): void => {
  if (armed) return
  armed = true

  const onRelease = (): void => void requestFullscreenNow()

  const onFsChange = (): void => {
    if (!fsElement()) return
    lockLandscape()
    stop()
  }

  const stop = (): void => {
    armed = false
    document.removeEventListener('touchend', onRelease, true)
    document.removeEventListener('click', onRelease, true)
    document.removeEventListener('fullscreenchange', onFsChange)
    document.removeEventListener('webkitfullscreenchange', onFsChange)
    clearTimeout(timer)
  }

  document.addEventListener('touchend', onRelease, true)
  document.addEventListener('click', onRelease, true)
  document.addEventListener('fullscreenchange', onFsChange)
  document.addEventListener('webkitfullscreenchange', onFsChange)
  const timer = setTimeout(stop, RELOCK_ARM_MS)
}

/**
 * Install the handheld display behaviour. A no-op on anything that is not a
 * phone or tablet, so a desktop player's fullscreen key stays theirs.
 *
 * Returning to the tab re-arms rather than re-requesting: coming back from the
 * app switcher or a permission prompt has no activation either, so the same
 * "next touch" path is the only one that can work. Fullscreen survives most
 * backgrounding on its own, in which case `requestFullscreenNow` sees the
 * element and the first release listener retires immediately.
 */
export const installMobileDisplay = (): void => {
  if (!isHandheld()) return
  armOnNextRelease()
  const rearm = (): void => armOnNextRelease()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') rearm()
  })
  window.addEventListener('pageshow', rearm)
  window.addEventListener('focus', rearm)
}
