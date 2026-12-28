// Map Studio thin entry: testable createStudioServer factory loaded through Vite SSR, plus CLI main.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'

async function loadCliModule(rootDir) {
  const loader = await createViteServer({
    configFile: false,
    root: rootDir,
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    logLevel: 'silent',
  })
  try {
    const mod = await loader.ssrLoadModule('/scripts/map-studio/cli.ts')
    return { loader, mod }
  } catch (error) {
    await loader.close().catch(() => {})
    throw error
  }
}

export async function createStudioServer(options = {}) {
  const rootDir = options.rootDir ?? process.cwd()
  const { loader, mod } = await loadCliModule(path.resolve(rootDir))
  try {
    if (typeof mod.createStudioServer !== 'function') {
      throw new Error('Map Studio CLI module is missing createStudioServer')
    }
    return await mod.createStudioServer({ ...options, rootDir })
  } finally {
    await loader.close().catch(() => {})
  }
}

export async function main(argv = process.argv.slice(2)) {
  const rootDir = process.cwd()
  let loader
  let handle
  try {
    const loaded = await loadCliModule(rootDir)
    loader = loaded.loader
    const mod = loaded.mod
    if (typeof mod.runMapStudioCli !== 'function') {
      throw new Error('Map Studio CLI module is missing runMapStudioCli')
    }
    handle = await mod.runMapStudioCli(argv, {
      rootDir,
      stdout: () => {},
      stderr: (line) => console.error(line),
    })
  } catch (error) {
    if (loader) await loader.close().catch(() => {})
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }
  if (loader) await loader.close().catch(() => {})
  console.log(handle.url)
  const shutdown = async () => {
    try {
      await handle.close()
    } catch {
      process.exitCode = 1
    }
  }
  process.once('SIGINT', () => {
    void shutdown()
  })
  process.once('SIGTERM', () => {
    void shutdown()
  })
}

function isDirectRun() {
  if (!process.argv[1]) return false
  try {
    const entry = path.resolve(process.argv[1])
    const self = fileURLToPath(import.meta.url)
    if (process.platform === 'win32') return entry.toLowerCase() === self.toLowerCase()
    return entry === self
  } catch {
    return false
  }
}

if (isDirectRun()) {
  await main()
}
