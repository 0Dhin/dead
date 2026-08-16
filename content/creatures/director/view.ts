import ambienceUrl from './ambience.mp3?url'
import type { ViewDef } from '@schizo/client/def'

/**
 * The Director is bodyless — it has no model, no rig, no parts to parent a
 * sound to. The view returns a single positional emitter at the origin driven
 * by the Director's replicated state. Since the Director has no parts, the
 * holder stays at (0,0,0) — a world-level ambience source.
 */
export default {
  audio: {
    ambience: {
      src: ambienceUrl,
      refDistance: 50,
      volume: 0.8,
      drive: () => ({
        gain: 0.4,
        rate: 1,
      }),
    },
  },
} satisfies ViewDef
