// @vitest-environment node
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createStudioServer, normalizeViteFsTargetPath, startStudioServer } from './server'
import type { StudioViteModule, StudioViteServer } from './server'

const roots: string[] = []
const blockers: Server[] = []

afterEach(async () => {
  for (const server of blockers.splice(0)) {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function makeRoot(withIndex = true): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-server-'))
  roots.push(root)
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/regions'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/edges'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/layout'), { recursive: true })
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(path.join(root, 'src/plugins/map-system/data/default/move.toml'), '[move]\nedge_default_time_cost = 10\n')
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\nstarting_location = "a"\n')
  await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n')
  if (withIndex) {
    await mkdir(path.join(root, 'tools/map-studio'), { recursive: true })
    await writeFile(
      path.join(root, 'tools/map-studio/index.html'),
      '<!doctype html><html><head><title>Map Studio</title></head><body><div id="app"></div></body></html>',
    )
  }
  return root
}

interface FakeViteController {
  module: StudioViteModule
  options: Record<string, unknown>[]
  server: StudioViteServer
  closedCount(): number
  middlewareUrls: string[]
}

function makeFakeVite(behavior: 'middleware-ok' | 'next' = 'next'): FakeViteController {
  let closed = 0
  const optionsList: Record<string, unknown>[] = []
  const middlewareUrls: string[] = []
  const server: StudioViteServer = {
    middlewares: (req, res, next) => {
      middlewareUrls.push(req.url ?? '')
      if (behavior === 'middleware-ok') {
        res.statusCode = 200
        res.end('MIDDLEWARE')
        return
      }
      next()
    },
    transformIndexHtml: async (_url, html) => html,
    close: async () => {
      closed += 1
    },
  }
  const module: StudioViteModule = {
    createServer: async (options) => {
      optionsList.push(options)
      return server
    },
  }
  return {
    module,
    options: optionsList,
    server,
    closedCount: () => closed,
    middlewareUrls,
  }
}

interface SimpleResponse {
  status: number
  headers: IncomingHttpHeaders
  text: string
  json: unknown
}

function request(
  port: number,
  requestPath: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<SimpleResponse> {
  return new Promise((resolve, reject) => {
    const provided = options.headers ?? {}
    const hasHost = Object.keys(provided).some((key) => key.toLowerCase() === 'host')
    const headers: Record<string, string> = hasHost
      ? { ...provided }
      : { Host: `127.0.0.1:${port}`, ...provided }
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: requestPath,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json: unknown
          try {
            json = text === '' ? null : JSON.parse(text)
          } catch {
            json = null
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json })
        })
      },
    )
    req.on('error', reject)
    if (options.body !== undefined) req.end(options.body)
    else req.end()
  })
}

async function listenBlocker(port: number): Promise<Server> {
  const server = createServer((_req, res) => res.end())
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
  return server
}

async function closeBlocker(server: Server): Promise<void> {
  server.closeAllConnections?.()
  if (!server.listening) return
  await new Promise<void>((resolve) => server.close(() => resolve()))
}

/**
 * Binds two consecutive ports and returns the lower one. Another process may already occupy
 * any fixed candidate, so each attempt obtains an ephemeral OS-assigned port and verifies that
 * the next port is also free; both servers stay open so the retry loop sees an occupied run.
 */
async function startConsecutiveBlockers(): Promise<number> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const first = await listenBlocker(0)
    const base = (first.address() as AddressInfo).port
    if (base > 65533) {
      await closeBlocker(first)
      continue
    }
    try {
      const second = await listenBlocker(base + 1)
      blockers.push(first, second)
      return base
    } catch {
      await closeBlocker(first)
    }
  }
  throw new Error('unable to bind two consecutive blocker ports')
}

describe('startStudioServer', () => {
  it('returns url/port/token, injects token meta, passes Vite options and serves secured HTML', async () => {
    const root = await makeRoot()
    const fake = makeFakeVite()
    const handle = await startStudioServer({
      rootDir: root,
      port: 0,
      openBrowser: false,
      vite: fake.module,
      clock: () => 123,
    })
    try {
      expect(handle.port).toBeGreaterThan(0)
      expect(handle.url).toBe(`http://127.0.0.1:${handle.port}`)
      expect(handle.url).not.toContain(handle.token)
      expect(handle.token.length).toBeGreaterThanOrEqual(32)

      expect(fake.options).toHaveLength(1)
      const options = fake.options[0]
      const studioRoot = path.join(process.cwd(), 'tools', 'map-studio')
      expect(options).toMatchObject({
        configFile: path.join(studioRoot, 'vite.config.ts'),
        root: studioRoot,
        appType: 'custom',
        logLevel: 'silent',
        server: {
          host: '127.0.0.1',
          port: handle.port,
          middlewareMode: { server: expect.anything() },
          hmr: { server: expect.anything() },
          ws: { server: expect.anything() },
          fs: { strict: true, allow: expect.arrayContaining([studioRoot]) },
        },
      })
      const serverOptions = options.server as {
        middlewareMode: { server: Server }
        hmr: { server: Server }
        ws: { server: Server }
      }
      expect(serverOptions.hmr.server).toBe(serverOptions.middlewareMode.server)
      expect(serverOptions.ws.server).toBe(serverOptions.hmr.server)
      const boundAddress = serverOptions.hmr.server.address()
      expect(typeof boundAddress === 'object' && boundAddress !== null ? boundAddress.port : null).toBe(
        handle.port,
      )
      const plugins = options.plugins as { transformIndexHtml?: (html: string) => string }[]
      expect(plugins).toHaveLength(1)
      const pluginHtml = plugins[0].transformIndexHtml?.('<html><head></head><body></body></html>') ?? ''
      expect(pluginHtml).toContain(`<meta name="map-studio-token" content="${handle.token}">`)

      const html = await request(handle.port, '/')
      expect(html.status).toBe(200)
      expect(html.headers['content-type']).toContain('text/html')
      expect(html.headers['cache-control']).toBe('no-store')
      expect(html.text).toContain(`<meta name="map-studio-token" content="${handle.token}">`)
      expect((html.text.match(/name="map-studio-token"/g) ?? []).length).toBe(1)

      const noToken = await request(handle.port, '/api/studio/bootstrap')
      expect(noToken.status).toBe(403)
      expect(noToken.json).toMatchObject({ ok: false, code: 'forbidden' })

      const withToken = await request(handle.port, '/api/studio/bootstrap', {
        headers: { 'X-Map-Studio-Token': handle.token },
      })
      expect(withToken.status).toBe(200)
      expect(withToken.json).toMatchObject({ ok: true, activeMod: 'demo' })

      const wrongHost = await request(handle.port, '/', { headers: { Host: 'evil.test' } })
      expect(wrongHost.status).toBe(403)

      const wrongHostApi = await request(handle.port, '/api/studio/bootstrap', {
        headers: { Host: 'evil.test', 'X-Map-Studio-Token': handle.token },
      })
      expect(wrongHostApi.status).toBe(403)
      expect(wrongHostApi.json).toMatchObject({ ok: false, code: 'forbidden' })

      const badOrigin = await request(handle.port, '/api/studio/bootstrap', {
        headers: { Origin: 'http://evil.test', 'X-Map-Studio-Token': handle.token },
      })
      expect(badOrigin.status).toBe(403)
    } finally {
      await handle.close()
    }
    expect(fake.closedCount()).toBe(1)
    // close is idempotent enough / awaitable
    await handle.close()
  })

  it('blocks raw repo prefixes and escaping /@fs requests while allowing studio module paths', async () => {
    const root = await makeRoot()
    const fake = makeFakeVite('middleware-ok')
    const handle = await startStudioServer({
      rootDir: root,
      port: 0,
      openBrowser: false,
      vite: fake.module,
    })
    try {
      const outside = await mkdtemp(path.join(tmpdir(), 'map-studio-outside-'))
      roots.push(outside)
      await writeFile(path.join(outside, 'secret.txt'), 'SECRET')
      const blockedPaths = [
        '/mods/demo/meta.toml',
        '/scripts/map-studio/server.ts',
        '/.git/config',
        `/@fs/${encodeURIComponent(path.join(outside, 'secret.txt'))}`,
        '/src/%5C..%5Cmods%5Cdemo%5Cmeta.toml',
      ]
      for (const blocked of blockedPaths) {
        const response = await request(handle.port, blocked)
        expect(response.status, blocked).not.toBe(200)
        expect(response.text, blocked).not.toContain('SECRET')
      }
      expect(fake.middlewareUrls.some((url) => url.startsWith('/mods'))).toBe(false)
      expect(fake.middlewareUrls.some((url) => url.startsWith('/scripts'))).toBe(false)

      const allowed = await request(handle.port, '/src/main.ts')
      expect(allowed.status).toBe(200)
      expect(allowed.text).toBe('MIDDLEWARE')
      expect(fake.middlewareUrls).toContain('/src/main.ts')

      const missing = await request(handle.port, '/does-not-exist')
      expect(missing.status).toBe(404)
    } finally {
      await handle.close()
    }
  })

  it('retries the next ports on EADDRINUSE until the first free port after an occupied run', async () => {
    const root = await makeRoot()
    const basePort = await startConsecutiveBlockers()
    const fake = makeFakeVite()
    const handle = await startStudioServer({
      rootDir: root,
      port: basePort,
      openBrowser: false,
      vite: fake.module,
    })
    try {
      // Another OS process may legitimately claim basePort + 2 between blocker setup and
      // listen(); the retry contract is to skip every occupied port in the blocked run.
      expect(handle.port).toBeGreaterThan(basePort + 1)
      expect(handle.port).toBeLessThanOrEqual(65535)
      expect(handle.url).toBe(`http://127.0.0.1:${handle.port}`)
      const html = await request(handle.port, '/')
      expect(html.status).toBe(200)
      expect(html.headers['content-type']).toContain('text/html')
      expect(html.text).toContain(`<meta name="map-studio-token" content="${handle.token}">`)
    } finally {
      await handle.close()
    }
  })

  it('createStudioServer aliases clock from now and forwards extra handlers', async () => {
    const root = await makeRoot()
    const fake = makeFakeVite()
    const handle = await createStudioServer({
      rootDir: root,
      port: 0,
      openBrowser: false,
      now: () => 777,
      vite: fake.module,
      extraHandlers: [
        (registrar, deps) => {
          registrar.register('GET', '/api/studio/test-clock', () => ({
            status: 200,
            body: { ok: true, clock: deps.clock(), rootMatched: deps.rootDir === root },
          }))
        },
      ],
    })
    try {
      const response = await request(handle.port, '/api/studio/test-clock', {
        headers: { 'X-Map-Studio-Token': handle.token },
      })
      expect(response.status).toBe(200)
      expect(response.json).toEqual({ ok: true, clock: 777, rootMatched: true })
    } finally {
      await handle.close()
    }
  })
})

describe('scripts/map-studio.mjs entry', () => {
  it('exports createStudioServer and main without auto-starting on import', async () => {
    const entryUrl = pathToFileURL(path.join(process.cwd(), 'scripts/map-studio.mjs')).href
    const mod = await import(entryUrl) as {
      createStudioServer?: (options: Record<string, unknown>) => Promise<{
        url: string
        port: number
        token: string
        close(): Promise<void>
      }>
      main?: unknown
    }
    expect(typeof mod.createStudioServer).toBe('function')
    expect(typeof mod.main).toBe('function')
    const fake = makeFakeVite()
    const handle = await mod.createStudioServer!({
      rootDir: process.cwd(),
      port: 0,
      openBrowser: false,
      now: () => 123,
      vite: fake.module,
    })
    try {
      expect(handle.url).toBe(`http://127.0.0.1:${handle.port}`)
      expect(handle.url).not.toContain(handle.token)
      const response = await request(handle.port, '/api/studio/bootstrap', {
        headers: { 'X-Map-Studio-Token': handle.token },
      })
      expect(response.status).toBe(200)
      expect(response.json).toMatchObject({ ok: true })
    } finally {
      await handle.close()
    }
  }, 30000)

  it('normalizes POSIX and Windows /@fs/ target paths back to absolute paths', () => {
    expect(
      normalizeViteFsTargetPath('home/runner/work/repo/node_modules/vite/dist/client/env.mjs'),
    ).toBe('/home/runner/work/repo/node_modules/vite/dist/client/env.mjs')
    expect(normalizeViteFsTargetPath('/home/runner/x/env.mjs')).toBe('/home/runner/x/env.mjs')
    expect(normalizeViteFsTargetPath('/C:/Users/runner/x/env.mjs')).toBe('C:/Users/runner/x/env.mjs')
    expect(normalizeViteFsTargetPath('C:/Users/runner/x/env.mjs')).toBe('C:/Users/runner/x/env.mjs')
  })

  it('closes quickly even when a keep-alive socket stays open after a failed request', async () => {
    const root = await makeRoot()
    const fake = makeFakeVite()
    const handle = await createStudioServer({
      rootDir: root,
      port: 0,
      openBrowser: false,
      vite: fake.module,
    })
    // Open a keep-alive HTTP connection and leave the socket open without closing it
    const socket = await new Promise<import('node:net').Socket>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: handle.port,
          method: 'GET',
          path: '/',
          headers: { Host: `127.0.0.1:${handle.port}`, Connection: 'keep-alive' },
        },
        (res) => {
          res.resume()
          res.on('end', () => {
            if (req.socket) resolve(req.socket as import('node:net').Socket)
          })
        },
      )
      req.on('error', reject)
      req.end()
    })
    try {
      const outcome = await Promise.race([
        handle.close().then(() => 'closed' as const),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 2000)),
      ])
      expect(outcome).toBe('closed')
    } finally {
      socket.destroy()
      await handle.close()
    }
  }, 10000)
})
