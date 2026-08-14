import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@schizo/engine/net': r('../engine/src/net/index.ts'),
      '@schizo/engine': r('../engine/src/index.ts'),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
})
