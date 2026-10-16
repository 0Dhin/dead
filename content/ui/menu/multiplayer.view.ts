import type { MenuRow, TabModel } from './tabs.view'

/**
 * MULTIPLAYER — hosting and joining, from inside the game (ADR 0029).
 *
 * A match is a CODE. Hosting mints one and reloads into it; joining is
 * following a link somebody sent you. There is no lobby list and no
 * matchmaking on purpose — this is a game you play with people you know, and
 * a directory would be a service to run, keep consistent, and moderate.
 *
 * WHY RELOADING RATHER THAN SWITCHING IN PLACE: which Authority owns the
 * world is decided once, at boot (`createApp`), and solo deliberately never
 * even downloads the netcode. Hot-swapping a live world onto a hub would mean
 * a second way to enter a match — the one that runs rarely and breaks quietly.
 * A reload takes a second and uses the path every player already takes.
 *
 * WHAT THIS TAB DOES NOT DO: let you TYPE a code. The menu's row kinds are
 * info, note, control and action — there is no text field, and adding one
 * properly means an on-screen keyboard so a pad player can reach it too. Until
 * then a link is the join, which is what people paste to each other anyway.
 */

/**
 * The URL parameter that means "join this match". Defined HERE, in content,
 * and imported by site/main.ts rather than the other way round: content must
 * never depend on the site (P2), and one definition beats two that agree
 * until they do not.
 */
export const MATCH_PARAM = 'match'

/**
 * The alphabet codes are MINTED from — no I, no O, no 0, no 1, because a code
 * exists to be read out loud over voice chat. The worker ACCEPTS a wider set
 * (`[A-Z2-9]`, site/worker.ts) so a mistyped I still resolves somewhere
 * predictable instead of 400ing; generous in what you accept, narrow in what
 * you mint.
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/**
 * Six characters — 32⁶, about a billion. Four would be a million, and a
 * million is scannable: with no accounts, the code is the only thing between
 * a stranger and your match, so its length IS the privacy setting. Cheap
 * insurance until Privy makes it moot.
 */
const CODE_LEN = 6

/** A fresh match code. `crypto` rather than `Math.random` because this is the
 *  one number here that an adversary cares about. */
export function mintCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LEN))
  let out = ''
  // 256 % 32 === 0, so a plain modulo is uniform here — no rejection needed.
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

/** The shareable link for a code, against whatever origin is serving us. */
export function matchLink(code: string): string {
  return `${location.origin}/?${MATCH_PARAM}=${code}`
}

/** The code this tab is running in, or null when solo. */
export function currentCode(): string | null {
  const raw = new URLSearchParams(location.search).get(MATCH_PARAM)
  return raw ? raw.trim().toUpperCase() : null
}

/**
 * @param players Clients in the match INCLUDING US, or null when solo — the
 *   same number the Home tab shows as "N online". Named `peers` upstream,
 *   which reads like it excludes you and does not: the hub builds the welcome's
 *   peer list after adding the joiner, so a lone host sees 1. Verified against
 *   a live hub rather than assumed, because "peers" costing a `+ 1` is exactly
 *   the sort of thing that ships as a wrong number nobody can be bothered to
 *   report.
 * @param maxPlayers The hub's cap, or null if this site does not set one.
 *   Injected rather than imported: the cap is the SITE's (site/config.ts
 *   MAX_PLAYERS, which the hub's door enforces), and content that reached
 *   into the site would stop being copyable (P2). A site that leaves it null
 *   simply gets a count without a denominator.
 */
export function multiplayerTab(
  players: () => number | null,
  maxPlayers: () => number | null,
  /** Host IN PLACE (protocol v12) — a reload costs a phone its fullscreen
   *  and landscape lock. Absent = the old reload into a fresh code. */
  host?: () => Promise<void>,
): TabModel {
  // Sticky for the life of the tab, which is the whole design: the clipboard
  // write is the only thing on this page whose success the player cannot
  // otherwise see, and a hint that faded after a second would be a hint you
  // miss. Nothing clears it because leaving the match reloads the page.
  let copied: 'yes' | 'no' | null = null
  // The in-place host's state, shown on its row: a join takes a second or
  // two, and a failed one must say so rather than look like a dead button.
  let hosting: 'busy' | string | null = null

  const copy = (code: string): void => {
    // `navigator.clipboard` needs a secure context and can be refused. Rather
    // than pretend, the failure path leaves the link on screen in the row
    // below, where it can be read and retyped.
    navigator.clipboard?.writeText(matchLink(code)).then(
      () => (copied = 'yes'),
      () => (copied = 'no'),
    )
  }

  return {
    id: 'multiplayer',
    label: 'Multiplayer',
    rail: [],
    rows: (): readonly MenuRow[] => {
      const code = currentCode()
      const online = players()
      const cap = maxPlayers()

      if (code === null) {
        return [
          { kind: 'note', text: 'You are playing solo.' },
          {
            kind: 'action',
            label: 'Host a match',
            hint:
              hosting === 'busy'
                ? 'joining…'
                : hosting !== null
                  ? hosting
                  : cap === null
                    ? undefined
                    : `up to ${cap} players`,
            run: () => {
              if (!host) return location.assign(matchLink(mintCode()))
              if (hosting === 'busy') return
              hosting = 'busy'
              host().then(
                () => (hosting = null),
                (err: unknown) => (hosting = `couldn't join — ${err instanceof Error ? err.message : String(err)}`.slice(0, 48)),
              )
            },
          },
          { kind: 'note', text: 'To join somebody else, open the link they send you.' },
        ]
      }

      const rows: MenuRow[] = [
        { kind: 'info', label: 'Match code', value: code },
        {
          kind: 'info',
          label: 'Players',
          // null means the hub has not answered yet — say so rather than
          // showing 1/6, which would read as "nobody else has joined".
          value: online === null ? 'connecting…' : cap === null ? `${online}` : `${online} / ${cap}`,
        },
        {
          kind: 'action',
          label: 'Copy invite link',
          hint: copied === 'yes' ? 'copied' : copied === 'no' ? 'could not copy — link below' : undefined,
          run: () => copy(code),
        },
        { kind: 'info', label: 'Link', value: matchLink(code) },
        {
          kind: 'action',
          label: 'Leave the match',
          hint: 'back to solo',
          run: () => location.assign(location.origin + '/'),
        },
        { kind: 'note', text: 'The world ends when the last player leaves — a code you return to starts fresh.' },
      ]
      return rows
    },
  }
}
