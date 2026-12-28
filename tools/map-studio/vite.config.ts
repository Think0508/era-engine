import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const studioRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)))
// Vite's dev server serves its own built-in client runtime (dist/client/env.mjs)
// through /@fs/; allow exactly that directory alongside the Studio root, never
// the repository root or all of node_modules.
const viteClientDir = path.join(
  path.dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'dist',
  'client',
)

export default defineConfig({
  appType: 'custom',
  root: studioRoot,
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    fs: { allow: [studioRoot, viteClientDir], strict: true },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('index.html', import.meta.url)) },
  },
})
