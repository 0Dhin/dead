import type { HubConfig, HubPersist } from '@schizo/server'
import { humanoidIdentity } from '@schizo/body/identity'
import { bootstrap, defs } from './manifest.sim'
import { CONTENT, MAX_PLAYERS, SEED } from './config'

/**
 * THE HUB'S POLICY, in one place, because there are two entries that host it
 * and a fork between them would be invisible.
 *
 * `site/server.ts` (node + ws, `npm run dev:server`) and `site/match-do.ts`
 * (a Durable Object, production) both build their hub from this. They differ
 * ONLY in transport, clock and persistence — everything that decides what the
 * world IS lives here. When this was inline in server.ts, the DO would have
 * arrived with a copy, and the first divergence — a spawn radius, a protected
 * def, the interest radii — would have shipped as "it plays differently
 * online" with nothing to grep for.
 *
 * Deliberately NOT here: `persist` and `fresh`. Those are the embedder's
 * (docs/platform.md, N6), and the two entries answer them differently — the
 * node hub saves to a file, a match does not save at all.
 */

/** The site's hub policy. `over` supplies the embedder's half. */
export function matchHubConfig(over: {
  persist?: HubPersist | null
  fresh?: boolean
  /** ADR 0031's contact-lane dial, overridable by the embedder because the
   *  node hub can read an env var and a Durable Object cannot. Left unset it
   *  rides the hub default (every tick). It belongs in `over` rather than
   *  below for the same reason `persist` does: it is a property of where the
   *  hub is RUNNING — a dev machine A/B-ing the lane against a weak link —
   *  not of what the world IS. Production keeps the default until somebody
   *  has watched the cheaper setting (site/test/contact-lane-bench.test.ts
   *  measures what it saves; only eyes can price what it costs). */
  pawnRate?: number | false
  /** ADR 0032's pose trim, same embedder reasoning as `pawnRate` above: it
   *  is a dial a dev machine turns to A/B a weak link, and production keeps
   *  the default until the flinch edge has been watched. */
  trimPose?: boolean
}): HubConfig {
  return {
    defs,
    // A MATCH HAS NO ZOMBIES — friends and the map. Sandbox at zero bodies is
    // the ground and nothing on it: no Director, no field (content/modes/kit.ts
    // HORDE_SIZES says why 0 is a real rung). Solo keeps its modes; this is the
    // hub's world only, and the client never seeds a match itself.
    bootstrap: (s) => bootstrap(s, { mode: 'sandbox', horde: 0 }),
    pawnDef: 'pawn',
    protectedDefs: ['ground', 'platform'],
    // Everyone arrives ON THE PLATFORM — the match half of site/main.ts's
    // `spawnPos`, and the two have to agree or solo and match would be
    // different games. The stock hub spawn is a radius-8 ring, which is wider
    // than the 10 m deck; 3.4 seats a full lobby on it without anybody landing
    // on a gun (they are staged at radius ~1.8) or over the edge (the deck
    // reaches 5.0, and a pawn is ~0.32 wide). Golden-angle strides so two
    // joins in a row are never the same spot. See content/scenery/platform/entity.ts
    // for why y is 5.
    spawnPoint: (id: number): [number, number, number] => {
      const angle = (id * 2.399963) % (Math.PI * 2)
      return [3.4 * Math.cos(angle), 5, 3.4 * Math.sin(angle) + 6]
    },
    identity: humanoidIdentity,
    seed: SEED,
    worldHash: CONTENT,
    maxClients: MAX_PLAYERS,
    // Interest management rides the hub defaults (100/115 m — ADR 0028),
    // which ENCLOSE the shipped world's population band (hordeBand(100) =
    // 95 m). If the match population ever grows past ~200 the band passes
    // 100 m (√n growth) and this hub must pass matched radii via `interest`,
    // or every zombie lives at the filter boundary and churn eats the win —
    // the net bench's own measurement.
    ...over,
  }
}
