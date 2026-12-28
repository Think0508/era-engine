// @vitest-environment node
import { request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createStudioServer, startStudioServer } from './server'
import type { StudioServerHandle } from './server'

const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const handles: StudioServerHandle[] = []

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close()
  }
})

async function startRealStudio(rootDir = repoRoot): Promise<StudioServerHandle> {
  const handle = await createStudioServer({
    rootDir,
    port: 0,
    openBrowser: false,
    serveMode: 'vite',
  })
  handles.push(handle)
  return handle
}

function isLikelyModuleSpecifier(specifier: string): boolean {
  if (specifier === '' || specifier.includes('${')) return false
  if (/[\s"'`<>\\]/.test(specifier)) return false
  if (/^(?:https?:)?\/\//i.test(specifier) || /^data:/i.test(specifier)) return false
  return true
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()
  const patterns = [
    /(?<![.\w$-])from\s*(['"])([^'"\n]+)\1/g,
    /(?<![.\w$-])import\s*(['"])([^'"\n]+)\1/g,
    /(?<![.\w$-])import\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (isLikelyModuleSpecifier(match[2])) specifiers.add(match[2])
    }
  }
  return [...specifiers]
}

function extractModuleScriptSrcs(html: string): string[] {
  const srcs: string[] = []
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
    const tag = match[0]
    if (!/\btype\s*=\s*["']module["']/i.test(tag)) continue
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)
    if (src) srcs.push(src[1])
  }
  return srcs
}

interface CrawledModule {
  status: number
  contentType: string
  body: string
}

async function crawlModuleGraph(
  baseUrl: string,
  html: string,
): Promise<Map<string, CrawledModule>> {
  const queue = extractModuleScriptSrcs(html).map((src) => new URL(src, baseUrl).href)
  expect(queue.length).toBeGreaterThan(0)
  const visited = new Map<string, CrawledModule>()
  while (queue.length > 0) {
    const current = queue.shift()!
    if (visited.has(current)) continue
    const response = await fetch(current)
    const body = await response.text()
    const contentType = response.headers.get('content-type') ?? ''
    visited.set(current, { status: response.status, contentType, body })
    expect(response.status, `module ${current} returned ${response.status}: ${body.slice(0, 200)}`).toBe(
      200,
    )
    expect(contentType, `module ${current} content-type`).toContain('javascript')
    expect(body.trim().length, `module ${current} body`).toBeGreaterThan(0)
    for (const specifier of extractImportSpecifiers(body)) {
      let next: string
      try {
        next = new URL(specifier, current).href
      } catch {
        continue
      }
      if (new URL(next).origin !== new URL(baseUrl).origin) continue
      if (!visited.has(next)) queue.push(next)
    }
  }
  return visited
}

interface RawResponse {
  status: number
  headers: IncomingHttpHeaders
  text: string
}

function rawRequest(port: number, requestPath: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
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

describe('Map Studio real Vite module serving', () => {
  it('crawls the full ES module graph from / without 403/404 assets', async () => {
    const handle = await startRealStudio()
    const rootResponse = await fetch(`${handle.url}/`)
    const html = await rootResponse.text()
    expect(rootResponse.status).toBe(200)
    expect(rootResponse.headers.get('content-type')).toContain('text/html')
    expect(rootResponse.headers.get('cache-control')).toBe('no-store')
    expect(html).toContain(`<meta name="map-studio-token" content="${handle.token}">`)
    expect(html).toContain('<script type="module" src="/src/main.ts">')

    const visited = await crawlModuleGraph(handle.url, html)
    const paths = [...visited.keys()].map((url) => decodeURIComponent(new URL(url).pathname))
    expect(paths.some((pathname) => pathname === '/src/main.ts')).toBe(true)
    expect(paths.some((pathname) => pathname === '/src/App.vue')).toBe(true)
    expect(
      paths.some((pathname) => pathname.startsWith('/@id/') && pathname.includes('plugin-vue:export-helper')),
    ).toBe(true)
    expect(
      paths.some(
        (pathname) => pathname.startsWith('/@fs/') && pathname.endsWith('/node_modules/vite/dist/client/env.mjs'),
      ),
    ).toBe(true)
    expect(visited.size).toBeGreaterThan(10)
  }, 60000)

  it('blocks raw repo/secret/traversal paths while serving virtual /@id/ modules', async () => {
    const handle = await startRealStudio()
    const studioRoot = path.join(repoRoot, 'tools', 'map-studio')
    const blockedPaths = [
      '/mods/test-mod/meta.toml',
      `/@fs/${path.join(repoRoot, 'package.json').replace(/\\/g, '/')}`,
      `/@fs/${path.join(repoRoot, '.env').replace(/\\/g, '/')}`,
      `/@fs/${path.join(studioRoot, '..', '..', 'package.json').replace(/\\/g, '/')}`,
      '/src/../mods/test-mod/meta.toml',
      '/src/%2e%2e/mods/test-mod/meta.toml',
      '/@id/../package.json',
      '/@id/%2e%2e/package.json',
      '/@id/%00plugin',
      '/@id/bad%5Cpath',
      '%2e%2e/package.json',
    ]
    for (const blocked of blockedPaths) {
      const response = await rawRequest(handle.port, blocked)
      expect([400, 403, 404], `${blocked} returned ${response.status}`).toContain(response.status)
      expect(response.text).not.toContain('era-engine')
    }

    const virtualModule = await rawRequest(handle.port, '/@id/__x00__plugin-vue:export-helper')
    expect(virtualModule.status).toBe(200)
    expect(virtualModule.headers['content-type']).toContain('javascript')
    expect(virtualModule.text.length).toBeGreaterThan(0)
  }, 60000)

  it('passes the Vite client runtime root into inline server.fs.allow', async () => {
    const viteClientDir = path.join(
      path.dirname(
        (await import('node:module')).createRequire(import.meta.url).resolve('vite/package.json'),
      ),
      'dist',
      'client',
    )
    const studioRoot = path.join(repoRoot, 'tools', 'map-studio')
    const optionsSeen: Record<string, unknown>[] = []
    const handle = await startStudioServer({
      rootDir: repoRoot,
      port: 0,
      openBrowser: false,
      serveMode: 'vite',
      vite: {
        createServer: async (options) => {
          optionsSeen.push(options)
          return {
            middlewares: (_req, res) => res.end(),
            transformIndexHtml: async (_url, html) => html,
            close: async () => {},
          }
        },
      },
    })
    handles.push(handle)
    expect(optionsSeen).toHaveLength(1)
    expect(optionsSeen[0]).toMatchObject({
      configFile: path.join(studioRoot, 'vite.config.ts'),
      root: studioRoot,
      server: {
        host: '127.0.0.1',
        port: handle.port,
        middlewareMode: { server: expect.anything() },
        hmr: { server: expect.anything() },
        fs: {
          strict: true,
          allow: expect.arrayContaining([studioRoot, viteClientDir]),
        },
      },
    })
  })
})
