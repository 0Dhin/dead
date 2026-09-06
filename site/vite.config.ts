import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { studioWrite } from './studio-write.ts'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  // Dev-only, and `apply: 'serve'` inside it says so structurally: the one
  // endpoint the studio writes through (`/studio/world/` →
  // `content/world/layout.ts`). See `site/studio-write.ts` for why it replaces
  // LINES rather than writing a file, and why it shells out to the real
  // `npm run check` instead of computing a stamp of its own.
  plugins: [studioWrite()],
  resolve: {
    alias: {
      // Subpath before the barrel: the wire lives at @schizo/engine/net.
      '@schizo/engine/net': r('../packages/engine/src/net/index.ts'),
      '@schizo/engine': r('../packages/engine/src/index.ts'),
      '@schizo/client/def': r('../packages/client/src/def.ts'),
      '@schizo/client/anim': r('../packages/client/src/anim.ts'),
      '@schizo/client/moves': r('../packages/client/src/moves.ts'),
      '@schizo/client/config': r('../packages/client/src/config.ts'),
      '@schizo/client/materials': r('../packages/client/src/materials.ts'),
      '@schizo/client': r('../packages/client/src/index.ts'),
      // Subpaths before the barrel — the env-neutral identity/tuning modules
      // must not fall through to the pawn index.
      '@schizo/body/identity': r('../packages/body/src/identity.ts'),
      '@schizo/body/tuning': r('../packages/body/src/tuning.ts'),
      '@schizo/body': r('../packages/body/src/index.ts'),
      // Dev-only: the studio stages the same scenarios the goldens do. Nothing
      // in the game entry reaches it, so it never enters the build.
      '@schizo/stage': r('../packages/stage/src/index.ts'),
      // The in-scene UI mechanism. Content builds its look on top of this.
      '@schizo/ui': r('../packages/ui/src/index.ts'),
    },
    // One three instance, always — two break `instanceof` checks and double
    // the bundle. Required wherever @schizo/client is bundled.
    dedupe: ['three'],
  },
  build: {
    // The floor the output is compiled down to. Every browser that can run
    // this game has WebGPU, and WebGPU shipped years after top-level await,
    // `Object.hasOwn` and class static blocks — so anything older than es2022
    // is a browser that cannot draw a frame here regardless. Transpiling for
    // it only costs bytes on the browsers that can.
    target: 'es2022',
    rolldownOptions: {
      output: {
        // rolldown's spelling of `manualChunks`. `three` is ~1.9 MB that
        // changes a few times a year while the game changes daily; split, a
        // content edit re-downloads the app chunk and the renderer stays
        // cached — the bargain `_headers`' `immutable` rule collects on. The
        // trailing separator keeps `three` from claiming `three-mesh-bvh`.
        codeSplitting: {
          groups: [{ name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ }],
        },
      },
    },
  },
  server: {
    fs: { allow: [r('..')] },
    // Dev-only: unlocks the JS self-profiling API (`new Profiler(...)`) so a
    // live frame can be sampled in-page without DevTools. Never shipped — the
    // build is static and production sends its own headers.
    headers: { 'Document-Policy': 'js-profiling' },
  },
})
