// Map Studio local server lifecycle: port binding, production static bundle serving (default),
// optional Vite dev middleware integration, token injection, static path guard, Host/Origin gate
// and browser launch.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild, createServer as createViteServer } from 'vite'
import type { InlineConfig } from 'vite'
import {
  apiError,
  type StudioRouteRegistrarFactory,
} from '../../tools/map-studio/shared/contracts'
import { createStudioHttpHandler, sendJson } from './http-api'
import type { StudioHttpHandler } from './http-api'
import type { StudioFs } from './write-transaction'

export interface StudioViteServer {
  middlewares(req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void): void
  transformIndexHtml(url: string, html: string): Promise<string>
  close(): Promise<void>
}

export type StudioServeMode = 'static' | 'vite'
export type StudioViteBuild = (options?: unknown) => Promise<unknown>

export interface StudioViteModule {
  createServer(options: Record<string, unknown>): Promise<StudioViteServer>
  build?: StudioViteBuild
}

export interface StudioServerOptions {
  /** Mod-data root (`mods/`, `era-engine.config.toml`, ...), never the frontend code directory. */
  rootDir: string
  /** Frontend code/assets directory; defaults to the repository's `tools/map-studio`. */
  studioRoot?: string
  /** Defaults to `'static'` unless an explicit `vite` module is injected without `serveMode`. */
  serveMode?: StudioServeMode
  /** Injectable production builder used by static mode (tests can provide a fast fake). */
  buildStudio?: StudioViteBuild
  port?: number
  openBrowser?: boolean
  vite?: StudioViteModule
  extraHandlers?: readonly StudioRouteRegistrarFactory[]
  fs?: StudioFs
  clock?: () => number
}

export interface StudioServerHandle {
  url: string
  port: number
  token: string
  close(): Promise<void>
}

const DEFAULT_STUDIO_ROOT = path.resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  'tools',
  'map-studio',
)

function resolveViteClientDir(): string {
  const requireFromHere = createRequire(import.meta.url)
  return path.join(path.dirname(requireFromHere.resolve('vite/package.json')), 'dist', 'client')
}

/**
 * Converts the part after `/@fs/` back into an absolute path string.
 * POSIX Vite emits `/@fs/home/...` (leading slash absorbed by prefix), which `path.resolve`
 * would otherwise misinterpret relative to process.cwd(); Windows emits `C:/...` or `/C:/...`.
 */
export function normalizeViteFsTargetPath(rawAfterPrefix: string): string {
  let p = rawAfterPrefix
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1)
  if (/^[A-Za-z]:/.test(p)) return p
  return path.posix.resolve('/', p)
}

const defaultViteModule: StudioViteModule = {
  createServer: async (options) => {
    const server = await createViteServer(options as InlineConfig)
    return {
      middlewares: (req, res, next) => server.middlewares(req, res, next),
      transformIndexHtml: (url, html) => server.transformIndexHtml(url, html) as Promise<string>,
      close: () => server.close(),
    }
  },
  build: async (options) => {
    await viteBuild(options as InlineConfig)
  },
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function injectTokenMeta(html: string, token: string): string {
  const metaTag = `<meta name="map-studio-token" content="${escapeHtmlAttribute(token)}">`
  const existing = /<meta\s+name=["']map-studio-token["'][^>]*>/i
  if (existing.test(html)) {
    return html.replace(existing, metaTag)
  }
  if (/<head(\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(\s[^>]*)?>/i, (match) => `${match}\n    ${metaTag}`)
  }
  return `${metaTag}\n${html}`
}

function tokenPlugin(token: string): { name: string; transformIndexHtml(html: string): string } {
  return {
    name: 'map-studio-token',
    transformIndexHtml: (html: string) => injectTokenMeta(html, token),
  }
}

function isWithinOrEqual(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function parsePathname(url: string | undefined): string | null {
  try {
    return new URL(url ?? '/', 'http://127.0.0.1').pathname
  } catch {
    return null
  }
}

function isApiPathname(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

function sendPlainStatus(res: ServerResponse, status: number): void {
  res.statusCode = status
  res.setHeader('Cache-Control', 'no-store')
  res.end()
}

function encodeStaticPath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return null
  }
}

async function listenOnPort(
  port: number,
  requestListener: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<Server> {
  const server = createHttpServer(requestListener)
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.removeListener('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
  return server
}

function openBrowserBestEffort(url: string): void {
  try {
    let command: string
    let args: string[]
    if (process.platform === 'win32') {
      command = 'cmd'
      args = ['/c', 'start', '', url]
    } else if (process.platform === 'darwin') {
      command = 'open'
      args = [url]
    } else {
      command = 'xdg-open'
      args = [url]
    }
    const child = spawn(command, args, { detached: true, stdio: 'ignore' })
    child.on('error', () => {
      // Browser launch is best effort only.
    })
    child.unref()
  } catch {
    // Browser launch is best effort only.
  }
}

async function closeHttpServer(server: Server): Promise<void> {
  if (!server.listening) return
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, 3000)
    timer.unref?.()
    try {
      // Node contract: call server.close() before closeAllConnections() so it stops listening first
      // and its callback reliably fires; closeAllConnections() then destroys lingering keep-alive sockets.
      server.close(() => finish())
      server.closeAllConnections?.()
    } catch {
      finish()
    }
  })
}

async function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise.then(() => undefined, () => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function startStudioServer(options: StudioServerOptions): Promise<StudioServerHandle> {
  const rootDir = path.resolve(options.rootDir)
  const studioRoot = path.resolve(options.studioRoot ?? DEFAULT_STUDIO_ROOT)
  const studioDistDir = path.join(studioRoot, 'dist')
  const serveMode: StudioServeMode = options.serveMode ?? (options.vite ? 'vite' : 'static')
  const viteClientDir = resolveViteClientDir()
  const token = randomBytes(32).toString('base64url')
  const clock = options.clock ?? Date.now
  const fs = options.fs

  let actualPort = 0
  let apiHandler: StudioHttpHandler | null = null
  let viteServer: StudioViteServer | null = null

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const pathname = parsePathname(req.url)
      if (pathname === null) {
        sendPlainStatus(res, 400)
        return
      }
      const apiRequest = isApiPathname(pathname)
      const hostHeader = req.headers.host
      const allowedHosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]
      if (typeof hostHeader !== 'string' || !allowedHosts.includes(hostHeader)) {
        if (apiRequest) sendJson(res, 403, apiError('forbidden', '禁止访问'))
        else sendPlainStatus(res, 403)
        return
      }
      const originHeader = req.headers.origin
      if (originHeader !== undefined) {
        if (typeof originHeader !== 'string' || originHeader !== `http://${hostHeader}`) {
          if (apiRequest) sendJson(res, 403, apiError('forbidden', '禁止访问'))
          else sendPlainStatus(res, 403)
          return
        }
      }
      if (apiRequest) {
        if (!apiHandler) {
          sendJson(res, 503, apiError('internal_error', '服务尚未就绪'))
          return
        }
        await apiHandler.handle(req, res)
        return
      }
      if (req.method === 'OPTIONS') {
        sendPlainStatus(res, 403)
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendPlainStatus(res, 404)
        return
      }
      if (pathname === '/favicon.ico') {
        sendPlainStatus(res, 204)
        return
      }
      if (serveMode === 'static') {
        await handleStaticSiteRequest(req, res, req.method, studioDistDir, token)
        return
      }
      if (!viteServer) {
        sendPlainStatus(res, 503)
        return
      }
      if (pathname === '/' || pathname === '/index.html') {
        let template: string
        try {
          template = await readFile(path.join(studioRoot, 'index.html'), 'utf8')
        } catch {
          sendPlainStatus(res, 404)
          return
        }
        let html = await viteServer.transformIndexHtml('/', template)
        html = injectTokenMeta(html, token)
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        if (req.method === 'HEAD') res.end()
        else res.end(html)
        return
      }
      await handleStaticRequest(
        req,
        res,
        pathname,
        req.method,
        viteServer,
        studioRoot,
        viteClientDir,
      )
    } catch (error) {
      console.error(error)
      if (!res.headersSent) {
        const pathname = parsePathname(req.url)
        if (pathname !== null && isApiPathname(pathname)) {
          sendJson(res, 500, apiError('internal_error', '服务内部错误'))
        } else {
          sendPlainStatus(res, 500)
        }
      } else if (!res.writableEnded) {
        res.end()
      }
    }
  }

  const requestedPort = options.port ?? 5180
  const attemptCount = requestedPort === 0 ? 1 : 50
  let httpServer: Server | null = null
  let lastError: unknown = null
  for (let offset = 0; offset < attemptCount; offset += 1) {
    const candidate = requestedPort === 0 ? 0 : requestedPort + offset
    if (candidate > 65535) break
    try {
      httpServer = await listenOnPort(candidate, (req, res) => {
        void handleRequest(req, res)
      })
      break
    } catch (error) {
      lastError = error
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (requestedPort === 0 || code !== 'EADDRINUSE') throw error
    }
  }
  if (!httpServer) {
    throw lastError instanceof Error ? lastError : new Error('无法绑定本地端口')
  }
  const address = httpServer.address()
  actualPort = typeof address === 'object' && address !== null ? address.port : requestedPort

  try {
    if (serveMode === 'static') {
      const builder = options.buildStudio ?? options.vite?.build ?? defaultViteModule.build
      if (!builder) {
        throw new Error('Map Studio 静态模式缺少 Vite 构建器')
      }
      await builder({
        configFile: path.join(studioRoot, 'vite.config.ts'),
        root: studioRoot,
        logLevel: 'silent',
        build: { outDir: studioDistDir, emptyOutDir: true },
      })
    } else {
      const viteModule = options.vite ?? defaultViteModule
      viteServer = await viteModule.createServer({
        configFile: path.join(studioRoot, 'vite.config.ts'),
        root: studioRoot,
        appType: 'custom',
        logLevel: 'silent',
        server: {
          // Attach middleware mode and HMR WebSocket to the already-listening HTTP server so
          // dev mode reuses the same loopback port instead of a separate 24678 WebSocket port.
          middlewareMode: { server: httpServer },
          host: '127.0.0.1',
          port: actualPort,
          hmr: { server: httpServer },
          ws: { server: httpServer },
          // Allow exactly the Studio root and Vite's built-in client runtime directory
          // (node_modules/vite/dist/client): the Vite dev server injects and serves that
          // runtime through /@fs/ for its own client env/HMR modules. Never allow the
          // repository root or all of node_modules.
          fs: { allow: [studioRoot, viteClientDir], strict: true },
        },
        plugins: [tokenPlugin(token)],
      })
    }
    apiHandler = createStudioHttpHandler({
      rootDir,
      token,
      port: actualPort,
      clock,
      ...(fs ? { fs } : {}),
      ...(options.extraHandlers ? { extraHandlers: options.extraHandlers } : {}),
    })
  } catch (error) {
    await closeHttpServer(httpServer)
    throw error
  }

  const url = `http://127.0.0.1:${actualPort}`
  if (options.openBrowser !== false) {
    openBrowserBestEffort(url)
  }

  let closed = false
  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    if (httpServer) await closeHttpServer(httpServer)
    if (viteServer) {
      try {
        await withTimeout(Promise.resolve(viteServer.close()), 5000)
      } catch {
        // Tolerate an already closed or slow Vite server.
      }
    }
  }

  return {
    url,
    port: actualPort,
    token,
    close,
  }
}

export async function createStudioServer(
  options: StudioServerOptions & { now?: () => number },
): Promise<StudioServerHandle> {
  const { now, ...rest } = options
  return startStudioServer({
    ...rest,
    clock: options.clock ?? now ?? Date.now,
  })
}

const STATIC_ASSET_MIME_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

const SAFE_STATIC_ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function mimeTypeForAsset(fileName: string): string {
  return STATIC_ASSET_MIME_TYPES[path.extname(fileName).toLowerCase()] ?? 'application/octet-stream'
}

function decodeRawRequestPath(url: string | undefined): string | null {
  const raw = url ?? '/'
  if (!raw.startsWith('/')) {
    const parsed = parsePathname(raw)
    return parsed === null ? null : encodeStaticPath(parsed)
  }
  const queryIndex = raw.search(/[?#]/)
  const rawPath = queryIndex === -1 ? raw : raw.slice(0, queryIndex)
  return encodeStaticPath(rawPath)
}

async function handleStaticSiteRequest(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  distDir: string,
  token: string,
): Promise<void> {
  const decoded = decodeRawRequestPath(req.url)
  if (decoded === null) {
    sendPlainStatus(res, 400)
    return
  }
  if (decoded.includes('\0') || decoded.includes('\\') || hasControlCharacters(decoded)) {
    sendPlainStatus(res, 403)
    return
  }
  const segments = decoded.split('/').filter((segment) => segment !== '')
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    sendPlainStatus(res, 403)
    return
  }
  if (decoded === '/' || decoded === '/index.html') {
    let template: string
    try {
      template = await readFile(path.join(distDir, 'index.html'), 'utf8')
    } catch (error) {
      console.error(
        `[map-studio] 无法读取静态构建产物 ${path.join(distDir, 'index.html')}，请检查 Vite 构建是否成功`,
        error,
      )
      sendPlainStatus(res, 500)
      return
    }
    const html = injectTokenMeta(template, token)
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    if (method === 'HEAD') res.end()
    else res.end(html)
    return
  }
  if (decoded.startsWith('/assets/')) {
    await serveStaticAsset(res, decoded.slice('/assets/'.length), method, distDir)
    return
  }
  const firstSegment = segments[0]?.toLowerCase() ?? ''
  const blockedPrefixes = ['mods', 'src', 'scripts', 'node_modules']
  const blocked =
    decoded.startsWith('/@') ||
    blockedPrefixes.includes(firstSegment) ||
    segments.some(
      (segment) =>
        segment.startsWith('.') ||
        segment.toLowerCase() === 'package.json' ||
        segment.includes(':'),
    )
  sendPlainStatus(res, blocked ? 403 : 404)
}

async function serveStaticAsset(
  res: ServerResponse,
  assetName: string,
  method: string,
  distDir: string,
): Promise<void> {
  if (assetName === '') {
    sendPlainStatus(res, 404)
    return
  }
  if (
    assetName.includes('/') ||
    assetName.includes('\\') ||
    assetName.includes('..') ||
    assetName.includes(':') ||
    assetName.includes('\0') ||
    hasControlCharacters(assetName)
  ) {
    sendPlainStatus(res, 403)
    return
  }
  if (!SAFE_STATIC_ASSET_NAME.test(assetName)) {
    sendPlainStatus(res, 403)
    return
  }
  const assetsDir = path.join(distDir, 'assets')
  const realDistDir = await realpath(distDir).catch(() => null)
  const realAssetsDir = await realpath(assetsDir).catch(() => null)
  if (
    realDistDir === null ||
    realAssetsDir === null ||
    !isWithinOrEqual(realDistDir, realAssetsDir) ||
    realAssetsDir === realDistDir
  ) {
    sendPlainStatus(res, 404)
    return
  }
  const candidate = path.join(assetsDir, assetName)
  if (!isWithinOrEqual(assetsDir, candidate)) {
    sendPlainStatus(res, 403)
    return
  }
  const realCandidate = await realpath(candidate).catch(() => null)
  if (
    realCandidate === null ||
    !isWithinOrEqual(realAssetsDir, realCandidate) ||
    realCandidate === realAssetsDir
  ) {
    sendPlainStatus(res, 404)
    return
  }
  const candidateStat = await stat(realCandidate).catch(() => null)
  if (!candidateStat || !candidateStat.isFile()) {
    sendPlainStatus(res, 404)
    return
  }
  const content = await readFile(realCandidate)
  res.statusCode = 200
  res.setHeader('Content-Type', mimeTypeForAsset(assetName))
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  if (method === 'HEAD') res.end()
  else res.end(content)
}

const ALLOWED_VITE_PREFIXES = [
  '/src/',
  '/shared/',
  '/@vite/',
  '/@id/',
  '/node_modules/.vite/',
]

const MAX_VITE_VIRTUAL_ID_URL_LENGTH = 4096

async function handleStaticRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  method: string,
  viteServer: StudioViteServer,
  studioRoot: string,
  viteClientDir: string,
): Promise<void> {
  const decoded = encodeStaticPath(pathname)
  if (decoded === null) {
    sendPlainStatus(res, 400)
    return
  }
  if (decoded.includes('\0') || decoded.includes('\\') || hasControlCharacters(decoded)) {
    sendPlainStatus(res, 403)
    return
  }
  if (decoded.startsWith('/@id/')) {
    // Vite virtual modules (e.g. plugin-vue's \0plugin-vue:export-helper) are
    // served under /@id/ and may legitimately contain ':' in plugin virtual IDs.
    // Validate the URL shape strictly and let Vite's own resolver middleware
    // handle it; Windows ADS colon blocking only applies to filesystem candidates.
    const rawUrl = req.url ?? decoded
    const virtualSegments = decoded.slice('/@id/'.length).split('/')
    if (
      rawUrl.length > MAX_VITE_VIRTUAL_ID_URL_LENGTH ||
      decoded.includes('\\') ||
      hasControlCharacters(decoded) ||
      virtualSegments.some((segment) => segment === '' || segment === '.' || segment === '..')
    ) {
      sendPlainStatus(res, 403)
      return
    }
    await runViteMiddleware(req, res, method, viteServer)
    return
  }
  const rawSegments = decoded.slice(1).split('/')
  if (rawSegments.some((segment) => segment === '' || segment === '.' || segment === '..' || segment.includes(':'))) {
    // Collapse repeated slashes only for non-@fs paths; @fs is handled separately below.
    if (!decoded.startsWith('/@fs/')) {
      sendPlainStatus(res, 404)
      return
    }
  }
  const firstSegment = rawSegments[0]?.toLowerCase() ?? ''
  if (firstSegment === 'mods' || firstSegment === 'scripts' || firstSegment === '.git') {
    sendPlainStatus(res, 403)
    return
  }

  const realStudioRoot = await realpath(studioRoot).catch(() => null)
  if (realStudioRoot === null) {
    sendPlainStatus(res, 404)
    return
  }

  if (decoded === '/@fs' || decoded.startsWith('/@fs/')) {
    if (!decoded.startsWith('/@fs/')) {
      sendPlainStatus(res, 403)
      return
    }
    const fsTarget = normalizeViteFsTargetPath(decoded.slice('/@fs/'.length))
    const withoutDrive = fsTarget.replace(/^[A-Za-z]:/, '')
    if (withoutDrive.includes(':')) {
      sendPlainStatus(res, 403)
      return
    }
    const targetAbs = path.resolve(fsTarget)
    const realTarget = await realpath(targetAbs).catch(() => null)
    const realViteClientRoot = await realpath(viteClientDir).catch(() => null)
    // /@fs/ is limited to exactly two roots: the Studio root and Vite's built-in
    // client runtime directory (node_modules/vite/dist/client), which the Vite dev
    // server requires for its own client env/HMR modules served through /@fs/.
    // The repo root, mods/, and all other node_modules packages stay forbidden.
    const allowedFsRoots = [realStudioRoot, realViteClientRoot]
    if (
      realTarget === null ||
      !allowedFsRoots.some(
        (allowedRoot) =>
          allowedRoot !== null && isWithinOrEqual(allowedRoot, realTarget) && realTarget !== allowedRoot,
      )
    ) {
      sendPlainStatus(res, 403)
      return
    }
    await runViteMiddleware(req, res, method, viteServer)
    return
  }

  if (ALLOWED_VITE_PREFIXES.some((prefix) => decoded.startsWith(prefix))) {
    await runViteMiddleware(req, res, method, viteServer)
    return
  }

  const segments = rawSegments.filter((segment) => segment !== '')
  if (segments.length === 0) {
    sendPlainStatus(res, 404)
    return
  }
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes(':') || segment.includes('\0')) {
      sendPlainStatus(res, 403)
      return
    }
  }
  const candidate = path.join(studioRoot, ...segments)
  if (candidate === studioRoot || !isWithinOrEqual(studioRoot, candidate)) {
    sendPlainStatus(res, 404)
    return
  }
  const realCandidate = await realpath(candidate).catch(() => null)
  if (realCandidate === null || !isWithinOrEqual(realStudioRoot, realCandidate)) {
    sendPlainStatus(res, 404)
    return
  }
  const candidateStat = await stat(realCandidate).catch(() => null)
  if (!candidateStat || !candidateStat.isFile()) {
    sendPlainStatus(res, 404)
    return
  }
  await runViteMiddleware(req, res, method, viteServer)
}

async function runViteMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  viteServer: StudioViteServer,
): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      res.removeListener('finish', finish)
      res.removeListener('close', finish)
      resolve()
    }
    res.once('finish', finish)
    res.once('close', finish)
    const next = (error?: unknown): void => {
      if (error) console.error(error)
      if (!res.writableEnded) {
        if (!res.headersSent) sendPlainStatus(res, 404)
        else res.end()
      }
      finish()
    }
    try {
      if (method === 'HEAD') {
        // Vite middleware handles HEAD like GET; no special handling required.
      }
      viteServer.middlewares(req, res, next)
    } catch (error) {
      console.error(error)
      if (!res.headersSent) sendPlainStatus(res, 500)
      else if (!res.writableEnded) res.end()
      finish()
    }
  })
}
