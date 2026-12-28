// Map Studio local server lifecycle: port binding, Vite middleware integration, token injection,
// static path guard, Host/Origin gate and browser launch.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createServer as createViteServer } from 'vite'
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

export interface StudioViteModule {
  createServer(options: Record<string, unknown>): Promise<StudioViteServer>
}

export interface StudioServerOptions {
  rootDir: string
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

function resolveViteClientDir(): string {
  const requireFromHere = createRequire(import.meta.url)
  return path.join(path.dirname(requireFromHere.resolve('vite/package.json')), 'dist', 'client')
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
    try {
      server.closeAllConnections?.()
      server.close(() => resolve())
    } catch {
      resolve()
    }
  })
}

export async function startStudioServer(options: StudioServerOptions): Promise<StudioServerHandle> {
  const rootDir = path.resolve(options.rootDir)
  const studioRoot = path.join(rootDir, 'tools', 'map-studio')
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
    const viteModule = options.vite ?? defaultViteModule
    viteServer = await viteModule.createServer({
      configFile: path.join(rootDir, 'tools/map-studio/vite.config.ts'),
      root: studioRoot,
      appType: 'custom',
      logLevel: 'silent',
      server: {
        middlewareMode: true,
        hmr: false,
        // Allow exactly the Studio root and Vite's built-in client runtime directory
        // (node_modules/vite/dist/client): the Vite dev server injects and serves that
        // runtime through /@fs/ for its own client env/HMR modules. Never allow the
        // repository root or all of node_modules.
        fs: { allow: [studioRoot, viteClientDir], strict: true },
      },
      plugins: [tokenPlugin(token)],
    })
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
        await viteServer.close()
      } catch {
        // Tolerate an already closed Vite server.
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
    let fsTarget = decoded.slice('/@fs/'.length)
    if (/^\/[A-Za-z]:/.test(fsTarget)) fsTarget = fsTarget.slice(1)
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
