# Bundled assets — what they are and where they came from

Every binary file committed to this repo, so nobody has to guess what they
may reuse. Source files (`.ts`, `.md`) are covered by the repo's own terms;
this file is only about the assets that came from somewhere.

## The avatar

| File | Size | Provenance |
|---|---|---|
| `content/pawn/body.vrm` | 3.3 MB | **NOT YET RECORDED — owner to fill in.** Swapped in on 2026-08-13; the pawn's live avatar (`content/pawn/view.ts` imports it). Nobody but the owner knows where it came from, so nothing is claimed for it here. |
| `content/pawn/body-dhin.vrm` | 744 KB | "SeedonHusk" — the avatar that was `body.vrm` until 2026-08-13, kept under a new name and **byte-identical** to the old file (sha256 `9fe428e2…`). **The repo owner holds the rights to include and distribute this file.** Currently unreferenced by any code. |

⚠ **The row above is the one that needs an owner.** This file exists so nobody
has to guess what they may reuse, and a blank provenance is a truthful entry
where an invented one would be worse. The repo is private today, so shipping it
is not distribution — but the line has to be filled in before that changes.

⚠ **Read this before auditing the SeedonHusk file's metadata.** The VRM's embedded
`meta` block says `licenseName: "Redistribution_Prohibited"`,
`commercialUssageName: "Disallow"`, and `author: "undefined"` — defaults left
in place by the exporter (`saturday06_blender_vrm_exporter_experimental`),
not a grant anyone negotiated. Those fields do **not** describe the terms this
repo ships under; the line above does. If you fork this repo and intend to
redistribute the avatar, confirm the position with the owner rather than
reading it off the file.

Swapping it out is a content-only change: drop a different `.vrm` in
`content/pawn/`, point `content/pawn/view.ts`'s `avatarUrl` import at it, and
re-stamp CONTENT. Per-tab override without editing anything: `?avatar=/x.vrm`
(see `site/public/README.md`). The renderer degrades to prim bones if the file
is missing (`packages/client/src/render/avatar.ts`), so removing it entirely
leaves a playable game.

## Audio

All seven are 16-bit mono PCM at 22.05 kHz and carry no embedded metadata.

| File | Provenance |
|---|---|
| `content/pawn/hurt.wav` | Synthesized placeholder (stated in `content/pawn/view.ts`) |
| `content/weapons/deagle/fire.wav` | Synthesized placeholder — crack + body + thump |
| `content/weapons/deagle/reload.wav` | Synthesized placeholder |
| `content/weapons/rifle/fire.wav` | Synthesized placeholder |
| `content/weapons/rifle/reload.wav` | Synthesized placeholder |
| ~~`content/vehicles/truck/screech.wav`~~ | Synthesized placeholder — **deleted 2026-08-12**: the wrong sound, and silence beat it. In git history if it is ever wanted back. |
| ~~`content/vehicles/truck/engine-loop.wav`~~ | Never documented in code; same format and vintage as the others, so almost certainly synthesized alongside them (inference, not a record). **Deleted 2026-08-12** with the screech — the truck ships silent until real recordings land. |

The generator scripts were not kept. All seven are meant to be replaced by
real recordings; `docs/combat-feel.md` ranks that as the single biggest
available win for gun feel.

## Not committed

`.vrm` files under `site/public/` are gitignored — that folder is the drop
spot for trying licensed avatars you have not cleared for redistribution.
