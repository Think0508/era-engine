import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

const studioRoot = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  appType: 'custom',
  root: studioRoot,
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    fs: { allow: [studioRoot], strict: true },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('index.html', import.meta.url)) },
  },
})
