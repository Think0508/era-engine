import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    include: ['tools/map-studio/**/*.test.ts', 'scripts/map-studio/**/*.test.ts'],
    pool: 'forks',
    fileParallelism: false,
  },
})
