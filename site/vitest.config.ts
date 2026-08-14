import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  // Run from the repo root (`vitest run -c site/vitest.config.ts`) but
  // root HERE, so the include globs stay relative to site/.
  root: r('.'),
  resolve: {
    alias: {
      // Subpath before the barrel: the wire lives at @schizo/engine/net.
      '@schizo/engine/net': r('../packages/engine/src/net/index.ts'),
      '@schizo/engine': r('../packages/engine/src/index.ts'),
      '@schizo/client/net/predict': r('../packages/client/src/net/predict.ts'),
      '@schizo/client/def': r('../packages/client/src/def.ts'),
      '@schizo/client/anim': r('../packages/client/src/anim.ts'),
      '@schizo/client/config': r('../packages/client/src/config.ts'),
      '@schizo/client/materials': r('../packages/client/src/materials.ts'),
      '@schizo/client/moves': r('../packages/client/src/moves.ts'),
      '@schizo/client': r('../packages/client/src/index.ts'),
      // Subpaths before the barrel — must not fall through to the pawn index.
      '@schizo/body/identity': r('../packages/body/src/identity.ts'),
      '@schizo/body/tuning': r('../packages/body/src/tuning.ts'),
      '@schizo/body': r('../packages/body/src/index.ts'),
      '@schizo/server/testkit': r('../packages/server/src/testkit.ts'),
      '@schizo/server': r('../packages/server/src/index.ts'),
      '@schizo/ui': r('../packages/ui/src/index.ts'),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
