# School lossless load experiment — 2026-09-13

User requested the faster-loading School version in Dead, with a before/after
startup comparison. Based on 47cf9de in a separate worktree and branch,
`codex/school-fast-load`; the existing Dead checkout has unrelated Safari work.

## Change

Compress the existing Dead School glTF with EXT_meshopt_compression, using
Three r185's bundled decoder. All 4,031 decoded buffer views are byte-identical
to the original, as are all 320 image files and the glTF nodes, meshes,
accessors, materials and texture definitions. Index order is preserved using
the INDICES mode. No simplification, texture recompression, room streaming,
collision, controller, weapons or animation changes.

Geometry buffers: 103,888,312 -> 55,415,276 bytes. Four content-addressed files
replace seven; each is under the existing host limit. The uri-less buffer is
the extension's required fallback placeholder, not an extra network request.

Dead already uses opening-view graphics preparation. The Portals renderer and
wardrobe changes therefore do not belong here. The only runtime edit is to
the School content loader; the assets and their validation test necessarily
live under the existing `site/public/school` and `site/test` integration seams.
No framework, network or simulation changes; CONTENT stamp is unchanged.

## Reproduce

Preserve an original checkout or asset snapshot. Obtain the official
Meshoptimizer npm package as a build tool outside the game's runtime bundle.

```powershell
node docs/compress-school-assets.mjs path/to/original/school.gltf site/public/school/school.gltf path/to/meshoptimizer/meshopt_encoder.js
node docs/verify-school-compression.mjs path/to/original/school.gltf site/public/school/school.gltf
```

The output directory must retain the original external images. Remove only
the original geometry files no longer referenced by the new glTF. The script
does not delete source files and refuses input already using compression.
The verification reads the final written artifact and uses the actual game's
decoder, rather than trusting encoder-only round trips.

## Validation

- Independent decode/compare: 4,031 geometry views and 320 images unchanged.
- All 25 targeted School integration, lighting and scooter animation tests pass.
- Site TypeScript check and engine determinism/CONTENT check pass.
- Both production builds succeed, with the same pre-existing optional VRM
  `tslFn` import and large-chunk warnings.
- Browser: both builds reach the daylight school entrance with the original
  Dead avatar, weapons, scooter and textures. No browser errors captured.

The local comparison serves separate production builds on ports 5211 (before)
and 5212 (after), with identical `?map=school&play&horde=0&gfx=low` settings.
The server injects a DOM boot observer and resource/long-task recording into
both test pages; no measurement code is included in game source. Assets use
`Cache-Control: no-store`. Browser/GPU shader caches are not reset, so runs
alternate versions. One Dead tab is active at a time. No network throttling.
The first baseline overlaps automated checks and is excluded from the matched
comparison. Timing ends when Dead dismisses its existing loading cover.

Local build outputs and raw results live in the sibling `dead-diagnostics`
directory: `school-load-before-0913/`, `school-load-after-0913/`,
`school-load-compare-0913.mjs`, and `school-load-results-0913.jsonl`.

## Measured results

Windows, Codex in-app Chromium/WebGPU, NVIDIA Ampere adapter, Low preset,
same viewport and map spawn, no hidden-tab events in the measurements:

| Run | Before | After |
| --- | ---: | ---: |
| 1 (baseline overlaps tests; excluded) | 47.762 s | 41.702 s |
| 2 | 42.199 s | 42.889 s |
| 3 | 44.187 s | 41.838 s |
| Mean of matched runs 2–3 | 43.193 s | 42.364 s |

The 0.83-second mean difference is small relative to run variation and is not
evidence of a reliable local startup speedup. School resource response bodies
total 156,563,879 versus 108,558,474 bytes (30.7% less). The school folder itself
contains 107,535,846 bytes after compression. Geometry savings are 48,473,036
bytes; extension metadata adds some JSON. The smaller download should be useful
on bandwidth-limited connections, but no throttled or remote timing is claimed.

Both builds prepare 566 render pipelines in the measured opening. The matched
runs spend approximately 27–30 seconds preparing graphics and 12 seconds in
the existing final reveal settlement; local resource responses finish in about
1.1–1.2 seconds. Compression does not remove that GPU preparation or reduce
resident geometry after decoding. No change to the readiness conditions was
made merely to make the measured loading screen shorter.

Before preview: http://127.0.0.1:5211/?map=school&play&horde=0&gfx=low

After preview: http://127.0.0.1:5212/?map=school&play&horde=0&gfx=low

These are local previews. No GitHub push, merge or deployment was performed.
