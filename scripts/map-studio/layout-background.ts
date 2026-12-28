// Read-only layout background endpoint: exposes only safe image assets under the
// current mod's assets/ directory, guarded by the existing /api/studio/* auth gate.
import { readFile, realpath, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import path from 'node:path'
import type { ServerResponse } from 'node:http'
import { apiError } from '../../tools/map-studio/shared/contracts'
import type {
  StudioRouteRegistrar,
  StudioRouteReply,
  StudioRouteRequest,
} from '../../tools/map-studio/shared/contracts'
import { discoverMods, loadModWorkspace } from './workspace'

const ALLOWED_BACKGROUND_MIME_TYPES: Readonly<Record<string, string>> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
}

const MAX_BACKGROUND_PATH_LENGTH = 1024

export type LayoutBackgroundResolution =
  | { ok: true; rel: string; contentType: string }
  | {
      ok: false
      status: 400 | 403
      code: 'bad_request' | 'forbidden'
      message: string
      suggestions: string[]
    }

function rejectBackground(message: string, suggestion: string): LayoutBackgroundResolution {
  return {
    ok: false,
    status: 403,
    code: 'forbidden',
    message,
    suggestions: [suggestion],
  }
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Normalizes a layout `background` value into a relative path under the mod's `assets/` root.
 * Accepts `assets/<rel>`, `/mods/<mod>/assets/<rel>` and `mods/<mod>/assets/<rel>`.
 */
export function resolveLayoutBackgroundRelative(
  background: string,
  modName: string,
): LayoutBackgroundResolution {
  if (typeof background !== 'string' || background.trim() === '') {
    return rejectBackground('layout.background 路径为空', '在 [layout] 写入 background = "assets/..."')
  }
  if (background.length > MAX_BACKGROUND_PATH_LENGTH) {
    return rejectBackground('layout.background 路径过长', '使用较短的 assets/ 相对路径')
  }
  if (background.includes('\\')) {
    return rejectBackground('layout.background 不允许包含反斜杠', '改用 / 分隔的 assets/ 相对路径')
  }
  if (hasControlCharacters(background)) {
    return rejectBackground('layout.background 不允许包含控制字符', '删除路径中的控制字符后重试')
  }
  if (background.includes(':')) {
    return rejectBackground('layout.background 不允许包含冒号或盘符', '使用模组内 assets/ 相对路径')
  }

  let restSegments: string[]
  if (background.startsWith('assets/')) {
    restSegments = background.slice('assets/'.length).split('/')
  } else if (background.startsWith('/mods/') || background.startsWith('mods/')) {
    const normalized = background.startsWith('/') ? background.slice(1) : background
    const segments = normalized.split('/')
    if (
      segments.length < 4
      || segments[0] !== 'mods'
      || segments[1] !== modName
      || segments[2] !== 'assets'
    ) {
      return rejectBackground(
        `layout.background 必须指向当前模组 ${modName} 的 assets/ 目录`,
        `改为 "assets/..." 或 "/mods/${modName}/assets/..."`,
      )
    }
    restSegments = segments.slice(3)
  } else {
    return rejectBackground(
      'layout.background 必须位于当前模组的 assets/ 目录下',
      '改为 "assets/<相对路径>" 形式',
    )
  }

  if (
    restSegments.length === 0
    || restSegments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return rejectBackground(
      'layout.background 包含空段、. 或 .. 路径段',
      '使用 assets/ 内的规范相对路径，不要包含空段或上跳目录',
    )
  }

  const rel = restSegments.join('/')
  const extension = path.posix.extname(rel).toLowerCase()
  const contentType = ALLOWED_BACKGROUND_MIME_TYPES[extension]
  if (contentType === undefined) {
    return rejectBackground(
      `layout.background 扩展名不受支持：${extension || '(无扩展名)'}`,
      '仅允许 .webp、.png、.jpg 或 .jpeg 图片',
    )
  }
  return { ok: true, rel, contentType }
}

function errnoCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function isStrictlyWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return (
    relative !== ''
    && relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
  )
}

// ---------------------------------------------------------------------------
// Binary reply support (keeps existing JSON reply handling untouched)
// ---------------------------------------------------------------------------

export interface StudioBinaryReply extends StudioRouteReply {
  readonly binaryReply: true
  body: Buffer
  contentType: string
  cacheControl?: string
  headers?: Readonly<Record<string, string>>
}

export function isStudioBinaryReply(reply: unknown): reply is StudioBinaryReply {
  if (typeof reply !== 'object' || reply === null) return false
  return (reply as { binaryReply?: unknown }).binaryReply === true
}

export function sendStudioBinaryReply(res: ServerResponse, reply: StudioBinaryReply): void {
  res.statusCode = reply.status
  res.setHeader('Content-Type', reply.contentType)
  res.setHeader('Cache-Control', reply.cacheControl ?? 'no-store')
  res.setHeader('Content-Length', String(reply.body.length))
  for (const [name, value] of Object.entries(reply.headers ?? {})) {
    res.setHeader(name, value)
  }
  res.end(reply.body)
}

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

interface StudioRequestWithQuery extends StudioRouteRequest {
  query?: URLSearchParams
}

export interface LayoutBackgroundRouteDeps {
  rootDir: string
  clock: () => number
  mutex?: {
    run<T>(modName: string, task: () => Promise<T>): Promise<T>
  }
}

function jsonReply(
  status: number,
  code: 'bad_request' | 'not_found' | 'forbidden',
  message: string,
  suggestions?: string[],
): StudioRouteReply {
  return { status, body: apiError(code, message, undefined, suggestions) }
}

async function handleLayoutBackground(
  request: StudioRouteRequest,
  deps: LayoutBackgroundRouteDeps,
): Promise<StudioRouteReply> {
  const modName = request.params.mod
  const query = (request as StudioRequestWithQuery).query
  const layoutId = query?.get('layoutId') ?? ''
  if (layoutId.trim() === '') {
    return jsonReply(400, 'bad_request', '缺少 layoutId 查询参数', [
      '请求 /api/studio/mods/<mod>/layout-background?layoutId=<布局 ID>',
    ])
  }
  if (!discoverMods(deps.rootDir).some((mod) => mod.modName === modName)) {
    return jsonReply(404, 'not_found', '未找到模组')
  }

  const run = async (): Promise<StudioRouteReply> => {
    const loaded = await loadModWorkspace(deps.rootDir, modName, { clock: deps.clock })
    const workspace = loaded.workspace
    const layout = workspace.layouts.find((entry) => entry.id === layoutId)
    if (layout === undefined) {
      return jsonReply(404, 'not_found', `未找到布局 '${layoutId}'`)
    }
    const background = layout.background
    if (typeof background !== 'string' || background.trim() === '') {
      return jsonReply(404, 'not_found', `布局 '${layoutId}' 未配置 background`)
    }

    const resolved = resolveLayoutBackgroundRelative(background, workspace.modName)
    if (!resolved.ok) {
      return jsonReply(resolved.status, resolved.code, resolved.message, resolved.suggestions)
    }

    const assetsRoot = path.resolve(deps.rootDir, 'mods', workspace.modName, 'assets')
    let realAssets: string
    try {
      realAssets = await realpath(assetsRoot)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return jsonReply(404, 'not_found', `模组 '${workspace.modName}' 的 assets 目录不存在`)
      }
      return jsonReply(403, 'forbidden', '无法解析模组 assets 目录')
    }

    const candidate = path.resolve(realAssets, resolved.rel)
    if (!isStrictlyWithin(realAssets, candidate)) {
      return jsonReply(403, 'forbidden', 'layout.background 路径超出模组 assets 目录')
    }

    let realCandidate: string
    try {
      realCandidate = await realpath(candidate)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return jsonReply(404, 'not_found', '底图文件不存在')
      }
      return jsonReply(403, 'forbidden', '底图路径无法解析')
    }
    if (!isStrictlyWithin(realAssets, realCandidate)) {
      return jsonReply(403, 'forbidden', '底图真实路径超出模组 assets 目录')
    }

    let candidateStat: Stats
    try {
      candidateStat = await stat(realCandidate)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return jsonReply(404, 'not_found', '底图文件不存在')
      }
      return jsonReply(403, 'forbidden', '无法读取底图文件信息')
    }
    if (!candidateStat.isFile()) {
      return jsonReply(404, 'not_found', '底图不是普通文件')
    }

    let bytes: Buffer
    try {
      bytes = await readFile(realCandidate)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return jsonReply(404, 'not_found', '底图文件不存在')
      }
      throw error
    }

    const reply: StudioBinaryReply = {
      status: 200,
      binaryReply: true,
      body: bytes,
      contentType: resolved.contentType,
      cacheControl: 'private, no-cache',
      headers: { 'X-Content-Type-Options': 'nosniff' },
    }
    return reply
  }

  return deps.mutex ? deps.mutex.run(modName, run) : run()
}

export function registerLayoutBackgroundRoute(
  registrar: StudioRouteRegistrar,
  deps: LayoutBackgroundRouteDeps,
): void {
  registrar.register('GET', '/api/studio/mods/:mod/layout-background', (request) =>
    handleLayoutBackground(request, deps))
}
