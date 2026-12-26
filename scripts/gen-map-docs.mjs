import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
})
try {
  const mod = await server.ssrLoadModule('/scripts/map-docs/cli.ts')
  const code = mod.runMapDocsCli(process.argv.slice(2), { rootDir: process.cwd() })
  process.exitCode = code
} finally {
  await server.close()
}
