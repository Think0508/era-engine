// @vitest-environment node
import { request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startStudioServer } from './server'
import type { StudioServerHandle, StudioViteModule } from './server'

const tempDirs: string[] = []
const handles: StudioServerHandle[] = []

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close()
  }
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-static-root-'))
  tempDirs.push(root)
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/regions'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/edges'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/layout'), { recursive: true })
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\n')
  await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n')
  return root
}

async function makeStudioRoot(): Promise<string> {
  const studioRoot = await mkdtemp(path.join(tmpdir(), 'map-studio-static-ui-'))
  tempDirs.push(studioRoot)
  return studioRoot
}

interface SimpleResponse {
  status: number
  headers: IncomingHttpHeaders
  text: string
}

function rawRequest(port: number, requestPath: string, method = 'GET'): Promise<SimpleResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path: requestPath,
        headers: { Host: `127.0.0.1:${port}` },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

interface RecordedBuildOptions {
  configFile?: string
  root?: string
  logLevel?: string
  build?: { outDir?: string; emptyOutDir?: boolean }
}

function makeStaticBuilder(studioRoot: string): {
  calls: RecordedBuildOptions[]
  build: (options?: unknown) => Promise<unknown>
} {
  const calls: RecordedBuildOptions[] = []
  const build = async (options?: unknown): Promise<unknown> => {
    const recorded = options as RecordedBuildOptions
    calls.push(recorded)
    const distDir = path.join(studioRoot, 'dist')
    const assetsDir = path.join(distDir, 'assets')
    await mkdir(assetsDir, { recursive: true })
    await writeFile(
      path.join(distDir, 'index.html'),
      [
        '<!doctype html>',
        '<html lang="zh-CN">',
        '<head>',
        '  <meta charset="UTF-8">',
        '  <title>Map Studio</title>',
        '  <script type="module" crossorigin src="/assets/index-abc123.js"></script>',
        '  <link rel="stylesheet" crossorigin href="/assets/index-abc123.css">',
        '</head>',
        '<body><div id="app"></div></body>',
        '</html>',
      ].join('\n'),
    )
    await writeFile(path.join(assetsDir, 'index-abc123.js'), 'console.log("studio-static")\n')
    await writeFile(path.join(assetsDir, 'index-abc123.css'), 'body{margin:0}\n')
    await writeFile(path.join(assetsDir, 'glyph-abc123.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n')
    await writeFile(path.join(assetsDir, 'logo-abc123.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    await writeFile(path.join(assetsDir, 'photo-abc123.webp'), Buffer.from('RIFF0000WEBP'))
    await writeFile(path.join(assetsDir, 'font-abc123.woff2'), Buffer.from('wOF2'))
    return { ok: true }
  }
  return { calls, build }
}

describe('Map Studio static production serving', () => {
  it('builds once at startup and serves only dist/index.html and hashed assets', async () => {
    const root = await makeRoot()
    const studioRoot = await makeStudioRoot()
    const builder = makeStaticBuilder(studioRoot)
    const handle = await startStudioServer({
      rootDir: root,
      studioRoot,
      port: 0,
      openBrowser: false,
      buildStudio: builder.build,
    })
    handles.push(handle)

    const expectedBuildOptions = {
      configFile: path.join(studioRoot, 'vite.config.ts'),
      root: studioRoot,
      logLevel: 'silent',
      build: { outDir: path.join(studioRoot, 'dist'), emptyOutDir: true },
    }
    expect(builder.calls).toHaveLength(1)
    expect(builder.calls[0]).toMatchObject(expectedBuildOptions)

    const index = await rawRequest(handle.port, '/')
    expect(index.status).toBe(200)
    expect(index.headers['content-type']).toContain('text/html')
    expect(index.headers['cache-control']).toBe('no-store')
    expect(index.text).toContain(`<meta name="map-studio-token" content="${handle.token}">`)
    expect(index.text).not.toContain('@vite/client')
    expect(index.text).not.toContain('/@vite')

    const indexAlias = await rawRequest(handle.port, '/index.html')
    expect(indexAlias.status).toBe(200)
    expect(indexAlias.headers['cache-control']).toBe('no-store')
    expect(indexAlias.text).toBe(index.text)

    const scriptSources = [...index.text.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)].map(
      (match) => match[1],
    )
    const stylesheetHrefs = [...index.text.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)]
      .map((match) => match[1])
      .filter((href) => !href.startsWith('data:'))
    expect(scriptSources.length).toBeGreaterThan(0)
    expect(stylesheetHrefs.length).toBeGreaterThan(0)

    for (const scriptSrc of scriptSources) {
      expect(scriptSrc.startsWith('/assets/')).toBe(true)
      const asset = await rawRequest(handle.port, scriptSrc)
      expect(asset.status).toBe(200)
      expect(asset.headers['content-type']).toContain('text/javascript')
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(asset.text).toContain('studio-static')
      expect(asset.text).not.toContain('@vite/client')
    }
    for (const href of stylesheetHrefs) {
      expect(href.startsWith('/assets/')).toBe(true)
      const asset = await rawRequest(handle.port, href)
      expect(asset.status).toBe(200)
      expect(asset.headers['content-type']).toContain('text/css')
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    }

    const mimeExpectations: [string, string][] = [
      ['/assets/glyph-abc123.svg', 'image/svg+xml'],
      ['/assets/logo-abc123.png', 'image/png'],
      ['/assets/photo-abc123.webp', 'image/webp'],
      ['/assets/font-abc123.woff2', 'font/woff2'],
    ]
    for (const [assetPath, mime] of mimeExpectations) {
      const asset = await rawRequest(handle.port, assetPath)
      expect(asset.status, assetPath).toBe(200)
      expect(asset.headers['content-type'], assetPath).toContain(mime)
      expect(asset.headers['cache-control'], assetPath).toBe('public, max-age=31536000, immutable')
    }

    const blockedPaths = [
      '/src/main.ts',
      '/@id/__x00__plugin-vue:export-helper',
      '/@fs/C:/Windows/win.ini',
      '/@vite/client',
      '/mods/demo/meta.toml',
      '/scripts/map-studio/server.ts',
      '/.git/config',
      '/.env',
      '/package.json',
      '/assets/',
      '/assets/sub/file.js',
      '/assets/../server.ts',
      '/assets/%2e%2e/server.ts',
      '/assets/%2e%2e%2fserver.ts',
      '/assets/%2e%2e',
      '/assets/..%5cserver.ts',
      '/assets/index-abc123.js%00.txt',
      '/assets/%25',
      '/assets/C:%5cWindows%5cwin.ini',
    ]
    for (const blocked of blockedPaths) {
      const response = await rawRequest(handle.port, blocked)
      expect([400, 403, 404], `${blocked} returned ${response.status}`).toContain(response.status)
      expect(response.text, blocked).not.toContain('starting_location')
    }

    const favicon = await rawRequest(handle.port, '/favicon.ico')
    expect([200, 204]).toContain(favicon.status)

    const metadata = await rawRequest(handle.port, '/api/studio/bootstrap', 'GET')
    expect(metadata.status).toBe(403)
  })

  it('never creates a Vite dev server in explicit static mode, even when a vite module is injected', async () => {
    const root = await makeRoot()
    const studioRoot = await makeStudioRoot()
    const builder = makeStaticBuilder(studioRoot)
    let createServerCalls = 0
    let moduleBuildCalls = 0
    const vite: StudioViteModule = {
      createServer: async () => {
        createServerCalls += 1
        throw new Error('static mode must not create a Vite dev server')
      },
      build: async () => {
        moduleBuildCalls += 1
      },
    }
    const handle = await startStudioServer({
      rootDir: root,
      studioRoot,
      serveMode: 'static',
      port: 0,
      openBrowser: false,
      vite,
      buildStudio: builder.build,
    })
    handles.push(handle)

    expect(createServerCalls).toBe(0)
    expect(moduleBuildCalls).toBe(0)
    expect(builder.calls).toHaveLength(1)
    const index = await rawRequest(handle.port, '/')
    expect(index.status).toBe(200)
    expect(index.text).not.toContain('@vite/client')
  })

  it('returns a clean 500 and logs when built dist/index.html is missing after build', async () => {
    const root = await makeRoot()
    const studioRoot = await makeStudioRoot()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handle = await startStudioServer({
      rootDir: root,
      studioRoot,
      port: 0,
      openBrowser: false,
      buildStudio: async () => undefined,
    })
    handles.push(handle)
    try {
      const response = await rawRequest(handle.port, '/')
      expect(response.status).toBe(500)
      expect(response.text).not.toContain('<script')
      expect(
        errorSpy.mock.calls.some((call) => call.map(String).join(' ').includes('index.html')),
      ).toBe(true)
    } finally {
      errorSpy.mockRestore()
    }
  })
})
