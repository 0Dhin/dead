import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      // Subpath before the barrel: the wire lives at @schizo/engine/net.
      '@schizo/engine/net': r('../engine/src/net/index.ts'),
      '@schizo/engine': r('../engine/src/index.ts'),
      // Order matters: the '/def' subpath must match before the bare package.
      // Subpath BEFORE the barrel, or '@schizo/client' swallows it.
      '@schizo/client/moves': r('../client/src/moves.ts'),
      '@schizo/client/def': r('../client/src/def.ts'),
      '@schizo/client': r('../client/src/index.ts'),
      '@schizo/body/identity': r('../body/src/identity.ts'),
      // The offline scenario harness — shared by the goldens and the studio.
      '@schizo/stage': r('../stage/src/index.ts'),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
