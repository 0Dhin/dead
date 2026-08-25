# 0049 — A wallet is the account, and gold has one database

**Status:** accepted · 2026-08-25 · extends the empty auth seam in
[0029](0029-a-match-is-a-durable-object.md) (`resolvePlayer`) without
replacing it

## Context

Dead had no accounts. `resolvePlayer` minted an anonymous UUID per match
join, and the gold that Axe players already hold lived in Axe's Postgres
(`player_points`, keyed `wallet:<solana-address>`). Two games, two
economies, unless Dead logs in as the same wallet and reads that row.

The UI is an in-scene canvas (ADR 0017). There is no DOM to mount a React
modal on. Privy was the named future of `resolvePlayer` and is the wrong
tool for a Solana NFT we already verify on Axe.

## Decision

**A Solana wallet is the account.** Sign-In-With-Solana, the same message
Axe already verifies: `Axe login <address> <epoch-ms>`. The prefix is
Axe's on purpose — a second prefix would be a second account, and the
gold database would not see it.

**anza-xyz/wallet-adapter, without React.** Same adapters WalletProvider
would have registered: Wallet Standard (every in-app / extension wallet),
Mobile Wallet Adapter (any MWA wallet on a phone — the Android chooser),
and the Phantom / Solflare legacy adapters (iOS universal-link browse).
The Account tab lists them as canvas rows; `adapter.connect()` is the
first `await` in the click path so the prompt stays a user gesture.

**Hybrid RPC is the on-chain path.** Port of Axe's `server/lib/rpcHybrid.js`
into `site/account/rpc.ts`. Reads race the fastest few endpoints; DAS
`searchAssets` (Schizodio collection
`EZDyWTdLNpZfuAsTnGFuHnCyBSmXrewaioFh5XZvsLdr`) rides the same pool, so
public nodes fail the method and Helius wins when `HELIUS_KEY` is set.

**Gold is read, never written, from Axe.** `POST https://axe.schizod.io/api/account/me`
with the same proof. Live Axe session if the player is in that game,
otherwise a fresh `player_points` read. Dead does not take a second
Postgres connection. Two writers on one balance is how gold disappears.

**`/account/*` is a second Worker path, not a match.**
`run_worker_first` grows `["/match/*", "/account/*"]`. The handler is
stateless: no KV, no Durable Object, every call re-verifies the
signature. A match is still a fresh world. Binding the socket to the
wallet is a later decision and still happens in `resolvePlayer`.

## Consequences

- Solo play on vite (`npm run dev`) has no Worker. The client falls back
  to Axe's origin directly for `/api/account/me`. Production talks
  same-origin `/account/*` and the Worker proxies the gold read.
- `HELIUS_KEY` is a Worker secret. Without it, holder reads false and
  gold still works.
- Login does not require the NFT. Axe does not either: the holder flag
  gates Axe's trickle, it does not refuse the wallet. The Account tab
  shows Holder / Not held.
- Matches stay anonymous. A wallet you logged in with does not follow
  you into `?match=` until `resolvePlayer` is taught to read the proof.
