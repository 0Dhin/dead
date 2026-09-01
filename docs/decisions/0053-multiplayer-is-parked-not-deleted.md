# 0053 — Multiplayer is parked, not deleted

**Status:** accepted, 2026-08-25 (branch `dhin`)
**Supersedes nothing. Suspends:** the player-facing half of
[0029](0029-a-match-is-a-durable-object.md).

## Context

Multiplayer works in the tests and does not work in the game. The focus for
the next stretch is the single-player run, and every hour spent keeping the
match path *feeling* right is an hour not spent there. But "we may come back
to it" is the actual plan, not a politeness — so the question is not whether
to remove multiplayer, it is **what shape "off" takes**.

Three shapes were available:

1. **Delete it.** Rip out `packages/server`, the netcode, the Durable Object,
   the `*-online.test.ts` files. Smallest repo, and the only option that
   actually reduces what has to be maintained.
2. **Branch it.** Park the work on a branch and take it off `dhin`/`main`.
3. **Flag it.** One constant, three read sites, nothing removed.

## Decision

**A single `MULTIPLAYER: boolean` in `site/config.ts`, and nothing deleted.**

False parks it in three places, and only three:

| Where | What it does |
|---|---|
| `site/main.ts` | forces `net = 'solo'`; refuses `?net=match` and `?match=CODE` |
| `content/ui/hud/hud.view.ts` | drops the Multiplayer tab (`menuTabs`) and the Home tab's Session row |
| — | there is no third. That is the point. |

### Why a flag and not a deletion

**The `*-online.test.ts` suite is the asset, and it is the thing a deletion
would actually destroy.** Ten-odd files in `site/test/` — `zombie-online`,
`horde-online`, `wisp-online`,[^wisp] `director-online`, `predict-online`,
`corpse-remote`, `reload-remote`, `net-latency`, `horde-net-bench`,
`match-world` — assert that the sim replicates:

[^wisp]: Gone since 2026-09-01: the level cleanup deleted the wisp, and its
    e2e went with it. It was the hub-driven lane's only DEDICATED proof, so
    that lane is now covered incidentally by `director-online` (the claim)
    and `horde-online` (the stream). Recorded rather than quietly dropped,
    because this list is the argument for keeping the netcode and it should
    stay honest about what is actually in the tree. `docs/netcode.md` carries
    the same note. that a zombie, a corpse, a
reload and a vehicle look the same on a client as in the hub. They run
headlessly, they do not read this flag, and they stay green while multiplayer
is off. That is what makes un-parking a flag flip instead of a re-derivation
of everything ADRs 0028–0040 learned the hard way.

Deleting the netcode would have deleted those tests with it, and a year from
now "turn multiplayer back on" would mean rebuilding the interest filter, the
op margin, the puppet lead and the contact lane from their ADRs. The repo
costs nothing to carry them; it would cost months to re-earn them.

### Why not a branch

Same objection, slower: a branch that is not built is a branch that rots. The
CONTENT stamp alone guarantees divergence — every sim edit on `main` moves it,
and a parked multiplayer branch would be permanently one merge behind a
world it can no longer host. Carried in-tree and tested on every run, the
match path stays *true* for free.

### Why not a third `NET` mode

`NET` answers "where does authority live for a tab that boots normally".
`MULTIPLAYER` answers "is that question even askable". Folding them would make
`NET: 'match'` mean two different things depending on a second constant —
exactly the shape that ships a game with a dead Host button.

### Why the type annotation is load-bearing

`export const MULTIPLAYER: boolean = false`, not `= false`. Inferred, the
literal type `false` narrows `net` to `'solo'` at every read site, and every
`net === 'match'` in the codebase becomes a *"no overlap"* compile error. The
parked branches must keep type-checking — half of what makes this reversible
is that the compiler still walks them. `NET` is annotated for the same reason.

## What is deliberately NOT closed

**`/match/*` still routes to the Durable Object.** The client cannot be talked
into dialling it by any URL, so the door opens onto a room nobody can reach.
Shutting it properly would mean dropping `MatchDO` from `wrangler.jsonc`, and
that needs a `deleted_classes` migration now plus another to re-add later —
real friction, to save nothing. Workers bills what runs; nothing runs.

`npm run dev:server`, `site/server.ts` and `packages/server` are likewise
untouched. `npm run dev:server` + `?net=match` is still a working local match
loop for anyone picking the work back up — the flag stops the *deployed game*
from offering multiplayer, not the developer from testing it.

## Consequences

- **Conditionals go dead but stay correct.** `net !== 'match'` in the wave
  policy (`site/main.ts`), the solo-only refusals for `?mode` and `?horde`,
  `inMatch()` in `content/ui/settings/schema.view.ts`. All unreachable, all
  still right, none removed — removing them *is* the un-parking cost.
- **`?match=` links in the wild fall to solo with a notice.** deadaxe.com has
  been live; somebody is holding an invite. `hud.bootNotice` puts one line
  under the reticle for the first nine seconds. A console warning would have
  been consistent with `?mode`, and invisible to the person who clicked.
- **The Multiplayer tab is hidden, not marked.** This breaks the house rule in
  `content/ui/menu/tabs.view.ts` — "empty tabs are built and MARKED rather
  than hidden", because a tab that appears later moves every tab beside it.
  The rule is about features that have not landed yet; this one landed and was
  switched off, and a tab whose only content is an apology is worse than one
  tab fewer. `site/test/multiplayer-off.test.ts` asserts the absence in both
  directions, because an exception to a house rule earns a test that says so.
- **No CONTENT re-stamp.** The digest covers non-view `content/` +
  `manifest.sim.ts` + the packages' sim paths. Views, `config.ts`, `main.ts`
  and `worker.ts` are all outside it.
- **No bundle saving.** Solo already never fetched the netcode — it is behind
  a dynamic `import()` in `createApp.ts`. This changes what is offered, not
  what is downloaded.
- **It follows the branch.** `main` deploys deadaxe.com. Multiplayer is only
  public-off once this reaches `main`.

## Un-parking

1. `MULTIPLAYER = true` in `site/config.ts`.
2. `npm run green`.
3. Play a real match — `npm run preview`, two tabs at `?match=TEST`. The
   tests prove replication; they do not prove it *feels* right, which is the
   half that was not working.
