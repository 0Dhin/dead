# 0129 — A dropped socket is a hiccup, not a new game

*(0128 was the reverted WebGL port; the number stays retired.)*

**Status:** accepted, 2026-10-16 · protocol v12

## What was wrong

Measured on akuma.deadaxe.com with raw soak clients and a decoder, not guessed:

1. **Every disconnect reloaded the page.** `createApp`'s `onClosed` did
   `location.reload()`. On a phone a navigation always drops fullscreen and
   the landscape lock, so each hiccup flipped the game to portrait, and the
   player came back as a NEW pawn.
2. **The hub dropped a client after 8 s of silence.** That is a screen dim,
   an app switch, or a phone compiling shaders on join. The soak showed the
   server itself never dropped a client that was talking (3 min, 2 clients,
   clean).
3. **Hosting from the title was a navigation** (`location.assign`). That's the
   same portrait flip, on purpose, every time.
4. **An empty match cost ~210 kB/s per client.** 20 packets/s of ~9.4 kB.
   ~7.7 kB of each was the warehouse: two motorised ceiling fans at parts
   133–146 kept it awake, the trims only cut the TAIL, and fixed bodies never
   count as settled, so all 133 walls, floors and shelves shipped at 20 Hz.

## What we do now

- **Resume (the rejoin model of Source's reconnect, Photon's rejoin and
  Colyseus's `allowReconnection`).** The welcome carries a `resume` token. A
  socket close or a 15 s silence puts the client AWAY: the seat, pawn and holds
  are kept, and the pawn stands on neutral input for `RESUME_GRACE_MS` (40 s).
  A hello presenting the token rebinds the same client id and pawn and gets a
  full welcome. A deliberate `bye` still drops at once. The connection that
  owns a client is tracked (`link`), so a stale socket's late close cannot
  drop a resumed client.
- **The client resumes in place.** On close, or after 5 s of silence in a
  visible tab (a half-open socket after a network hop may never report
  `close`), the session reconnects with backoff, imports the welcome over the
  live world through the resync path, and carries on. `onReconnecting` drives
  a banner. `onClosed`, and with it the reload, fires only when resuming is
  impossible: the grace ran out, the match was rebuilt, or the build changed.
- **The Durable Object holds an emptied match for 45 s** instead of ending it
  on the last close, so a lone player's hiccup does not destroy the world they
  are coming back to.
- **Joining a match needs no reload.** `SchizoApp.joinMatch(url)` connects with
  `connectOnline(…, { world })`, imports the hub's snapshot over the running
  solo world and swaps the Authority. The address bar is rewritten with
  `history.replaceState`, not followed. The title's Multiplayer row and the
  menu's "Host a match" both use it.
- **Fixed parts are never news.** They count as settled at the tail, and a
  leading run of them is skipped, with the packet's per-entity `first` field
  saying where the list starts. `applyEntityState` re-states the skipped
  parts from the replica's own copy, so the positional contract downstream is
  untouched. Pawns and vehicles have no fixed parts, so the predictor never
  sees a non-zero `first`. The idle match packet is pinned under 6 kB
  (`site/test/match-wire.test.ts`).

## Verified

- `packages/server/test/resume.test.ts`: same id and pawn back, the pawn held
  through the grace, a stale close is harmless, expiry frees the seat, and a
  `bye` is immediate.
- End to end, against the real node hub through a TCP proxy, with the shipped
  `connectOnline`: a severed link AND a frozen (half-open) one each resumed as
  the same client and pawn, with no `onClosed`.

## Not verified

Feel on a real phone, and the in-place solo→match swap on a real GPU. The swap
relies on `importState`'s live-world teardown, the same path the resync lane
has always used mid-match.

**Leave the match** still reloads (going back to solo needs a fresh local
world). It is the one remaining navigation.

## Addendum, same day: the second player killed the match

Found while verifying resume live, and present on production (deadaxe.com,
protocol 11) too: **any second join to a running match closed every socket
with 1006.** The first player's welcome went out at hub boot, when the world
was still ~700 pending ops (829 B of state). Any later welcome, resync or
resume exported the running world, and its Rapier snapshot is ~28 MB: the
terrain's 131k-triangle mesh is ~18.5 MB and the 914 rock hulls ~8.7 MB. That
is 38 MB of JSON, 1.2 s of CPU and 200+ MB of heap, so the Durable Object
(128 MB) died with every player on it. This is the "multiplayer keeps
disconnecting" report.

`SimWorld.exportStateLite()` is now the hub's wire state. It carries the
entity layer plus, per part, either `null` (a fixed part exactly where
spawning puts it) or its live pose, velocity and runtime flags, and an EMPTY
Rapier snapshot. `importState` rebuilds a lite entity by spawning it at the
recorded root, laying the recorded parts, and re-making the def joints and
runtime world joints. Measured after 10 s of play: 360 kB in 26 ms. A fresh
replica rebuilt all 698 entities and 1,791 bodies at zero position error. A
real late join against the node hub took 550 ms. Saves keep the full
snapshot. `site/test/match-wire.test.ts` pins the late welcome under 1 MB.

## Addendum: a teammate's gun was frozen

Reported: "when shooting guns he doesn't even point out the gun and hold
correctly". The rig was always built to pose a REMOTE gun off the gun's own
replicated lane: the POINT / RELOAD / LIGHT flags, the swing and stance
flags, and the fire action's sequence that drives remote recoil, muzzle flash
and tracer. But a held gun's script runs only on its holder, and since the v4
authoritative hub ignores client streams, that lane never left the holder's
phone. Measured: the hub's rifle stayed at flags 0, seq 0 through aim, fire,
hip-fire and reload.

`heldAnim` (client → hub, on change) carries a held, unpossessed entity's
flags, action and sequence. The hub checks `authHolder`, stamps its copy,
wakes the bodies so the change rides the next snapshot, and the ordinary
stream does the rest. `site/test/held-anim-online.test.ts` pins B seeing A's
point, shots and reload.

Movement was measured the same way (walk, sprint, jump, land, crouch, idle):
B sees the hub's identical state/flag sequence, 0.14–0.2 m behind while moving
and exact at rest.
