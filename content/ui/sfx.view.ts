import { settings } from './settings/store.view'
import openUrl from './menu-open.mp3?url'
import navUrl from './menu-navigate.mp3?url'
import okUrl from './arcade-ui-6.mp3?url'
import noUrl from './action-negative-19.mp3?url'
import popUrl from './achievement-badge-pop-.mp3?url'

const SRC = { open: openUrl, nav: navUrl, ok: okUrl, no: noUrl, pop: popUrl } as const

// ponytail: HTMLAudio — menu isn't in the world; ConfirmFX is the gun-confirm pool.
const slots: Partial<Record<keyof typeof SRC, HTMLAudioElement>> = {}
export function playUi(kind: keyof typeof SRC): void {
  const a = (slots[kind] ??= new Audio(SRC[kind]))
  a.volume = settings.masterVolume() * settings.sfxVolume()
  a.currentTime = 0
  void a.play().catch(() => {})
}
