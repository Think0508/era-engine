// Local-only HTTP API for Map Studio: strict security gate, route dispatch, preview/apply flow.
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { parse as parseToml } from '@iarna/toml'
import {
  apiError,
  parseStrictJson,
  toJsonValue,
  toRepoPath,
} from '../../tools/map-studio/shared/contracts'
import type {
  ApiErrorCode,
  ApplyResponse,
  BootstrapResponse,
  DiagnosticDto,
  FileChangeDto,
  ImpactRequiredResponse,
  InputManifest,
  JsonValue,
  ModWorkspaceResponse,
  Operation,
  PreviewReadyResponse,
  PreviewSummary,
  StudioHttpMethod,
  StudioRouteHandler,
  StudioRouteRegistrar,
  StudioRouteRegistrarFactory,
  StudioRouteReply,
  StudioRouteRequest,
} from '../../tools/map-studio/shared/contracts'
import { formatUnifiedDiff } from './diff'
import {
  isStudioBinaryReply,
  registerLayoutBackgroundRoute,
  sendStudioBinaryReply,
} from './layout-background'
import { applyOperations, hasBlockingImpact, validateAndNormalizeOperations } from './operations'
import { PreviewStore } from './preview-store'
import type { PreparedFileEntry } from './preview-store'
import { buildCandidateTomlMap } from './toml-serialize'
import { validateCandidateMap } from './validate'
import { compareManifests, createInputManifest, discoverMods, loadModWorkspace, sha256Hex } from './workspace'
import { ApplyLog, ModMutex, applyWriteTransaction, defaultStudioFs } from './write-transaction'
import type { StudioFs } from './write-transaction'

export interface StudioApiContext {
  rootDir: string
  token: string
  port: number
  clock: () => number
  fs?: StudioFs
  previewStore?: PreviewStore
  mutex?: ModMutex
  log?: ApplyLog
  extraHandlers?: readonly StudioRouteRegistrarFactory[]
}

export interface StudioHttpHandler {
  handle(req: IncomingMessage, res: ServerResponse): Promise<boolean>
}

const BODY_LIMIT_BYTES = 5 * 1024 * 1024

export function sendJson(res: ServerResponse, status: number, body: object): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function formatByteLimit(limitBytes: number): string {
  if (limitBytes >= 1024 * 1024 && limitBytes % (1024 * 1024) === 0) {
    return `${limitBytes / (1024 * 1024)} MB`
  }
  if (limitBytes >= 1024 && limitBytes % 1024 === 0) {
    return `${limitBytes / 1024} KB`
  }
  return `${limitBytes} 字节`
}

function parseFailureResult(details: JsonValue): StrictJsonBodyResult {
  return {
    ok: false,
    status: 400,
    code: 'bad_request',
    message: 'JSON 解析失败',
    details,
  }
}

export type StrictJsonBodyResult =
  | { ok: true; text: string; value: unknown }
  | { ok: false; status: 400 | 413; code: ApiErrorCode; message: string; details?: JsonValue }

export function readStrictJsonBody(
  req: IncomingMessage,
  limitBytes: number = BODY_LIMIT_BYTES,
): Promise<StrictJsonBodyResult> {
  return new Promise<StrictJsonBodyResult>((resolve) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const fallbackPosition = toJsonValue({ line: 1, column: 1, offset: 0 })

    const cleanup = (): void => {
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
      req.removeListener('aborted', onAborted)
    }
    const finish = (result: StrictJsonBodyResult): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }
    const onData = (chunk: Buffer | string): void => {
      try {
        const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
        total += buffer.length
        if (total > limitBytes) {
          req.pause()
          finish({
            ok: false,
            status: 413,
            code: 'payload_too_large',
            message: `请求体超过 ${formatByteLimit(limitBytes)} 限制`,
          })
          return
        }
        chunks.push(buffer)
      } catch {
        finish({ ok: false, status: 400, code: 'bad_request', message: '请求体读取失败' })
      }
    }
    const onEnd = (): void => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        const parsed = parseStrictJson(text)
        if (!parsed.ok) {
          finish({
            ok: false,
            status: 400,
            code: 'bad_request',
            message: `JSON 解析失败：${parsed.reason}`,
            details: toJsonValue({
              line: parsed.position.line,
              column: parsed.position.column,
              offset: parsed.position.offset,
            }),
          })
          return
        }
        finish({ ok: true, text, value: parsed.value })
      } catch {
        finish(parseFailureResult(fallbackPosition))
      }
    }
    const onError = (): void => {
      finish({ ok: false, status: 400, code: 'bad_request', message: '请求体读取失败' })
    }
    const onAborted = (): void => {
      finish({ ok: false, status: 400, code: 'bad_request', message: '请求体读取中断' })
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
  })
}

function schedulePayloadTooLargeTeardown(req: IncomingMessage, res: ServerResponse): void {
  const noop = (): void => {}
  req.on('error', noop)
  const internal = res as ServerResponse & { _last?: unknown; shouldKeepAlive?: boolean }
  try {
    if (typeof internal._last === 'boolean') {
      internal._last = false
      internal.shouldKeepAlive = true
    }
  } catch {
    // Fallback to the standard Connection: close teardown behavior.
  }

  let tornDown = false
  let graceTimer: NodeJS.Timeout | null = null
  let fallbackTimer: NodeJS.Timeout | null = null
  const clearTimers = (): void => {
    if (graceTimer) {
      clearTimeout(graceTimer)
      graceTimer = null
    }
    if (fallbackTimer) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
  }
  const teardown = (): void => {
    if (tornDown) return
    tornDown = true
    clearTimers()
    if (!req.destroyed) {
      try {
        req.destroy()
      } catch {
        // The socket may already be torn down.
      }
    }
  }
  const scheduleGraceTeardown = (): void => {
    if (tornDown) return
    if (graceTimer) clearTimeout(graceTimer)
    graceTimer = setTimeout(teardown, 25)
    graceTimer.unref()
  }
  fallbackTimer = setTimeout(teardown, 1000)
  fallbackTimer.unref()
  res.once('finish', scheduleGraceTeardown)
  res.once('close', () => {
    if (res.writableFinished) scheduleGraceTeardown()
    else teardown()
  })
  req.once('close', clearTimers)
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface RegisteredRoute {
  method: StudioHttpMethod
  segments: string[]
  literalCount: number
  order: number
  handler: StudioRouteHandler
  extra: boolean
}

class StudioRouter implements StudioRouteRegistrar {
  #routes: RegisteredRoute[] = []
  #order = 0
  #extraMode = false

  beginExtraRegistration(): void {
    this.#extraMode = true
  }

  register(method: StudioHttpMethod, routePath: `/api/${string}`, handler: StudioRouteHandler): void {
    const segments = routePath.slice(1).split('/')
    if (segments.length === 0 || segments[0] !== 'api') {
      throw new Error(`invalid route path: ${routePath}`)
    }
    let literalCount = 0
    for (const segment of segments) {
      if (!segment.startsWith(':')) literalCount += 1
    }
    this.#routes.push({
      method,
      segments,
      literalCount,
      order: this.#order,
      handler,
      extra: this.#extraMode,
    })
    this.#order += 1
  }

  match(
    method: StudioHttpMethod,
    pathSegments: readonly string[],
  ): { route: RegisteredRoute; params: Record<string, string> } | null {
    let best: { route: RegisteredRoute; params: Record<string, string> } | null = null
    for (const route of this.#routes) {
      if (route.method !== method) continue
      if (route.segments.length !== pathSegments.length) continue
      const params: Record<string, string> = {}
      let matched = true
      for (let i = 0; i < route.segments.length; i += 1) {
        const pattern = route.segments[i]
        if (pattern.startsWith(':')) {
          params[pattern.slice(1)] = pathSegments[i]
          continue
        }
        if (pattern !== pathSegments[i]) {
          matched = false
          break
        }
      }
      if (!matched) continue
      if (
        best === null
        || route.literalCount > best.route.literalCount
        || (route.literalCount === best.route.literalCount && route.order < best.route.order)
      ) {
        best = { route, params }
      }
    }
    return best
  }
}

function dedupeSortDiagnostics(diagnostics: readonly DiagnosticDto[]): DiagnosticDto[] {
  const seen = new Set<string>()
  const output: DiagnosticDto[] = []
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.severity}|${diagnostic.category}|${diagnostic.file}|${diagnostic.path}|${diagnostic.message}`
    if (seen.has(key)) continue
    seen.add(key)
    output.push(diagnostic)
  }
  return output.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
    return (
      compareStrings(a.category, b.category)
      || compareStrings(a.file, b.file)
      || compareStrings(a.path, b.path)
      || compareStrings(a.message, b.message)
    )
  })
}

function mergePreviewManifest(base: InputManifest, addedRepoFiles: readonly string[]): InputManifest {
  const fileMap = new Map(base.files.map((entry) => [entry.file, entry]))
  for (const file of addedRepoFiles) {
    fileMap.set(file, { file, sha256: null })
  }
  const files = [...fileMap.values()].sort((a, b) => compareStrings(a.file, b.file))
  const directories = base.directories.map((entry) => ({
    dir: entry.dir,
    names: [...entry.names],
  }))
  return { files, directories }
}

function readActiveMod(rootDir: string, mods: readonly { modName: string }[]): string | null {
  const fallback = mods.length > 0 ? mods[0].modName : null
  try {
    const configPath = path.join(rootDir, 'era-engine.config.toml')
    const parsed = parseToml(readFileSync(configPath, 'utf8')) as unknown
    if (isPlainRecord(parsed)) {
      const active = parsed.active_mod
      if (typeof active === 'string' && active.length > 0 && mods.some((mod) => mod.modName === active)) {
        return active
      }
    }
  } catch {
    // Missing or invalid config falls back to the first discovered mod.
  }
  return fallback
}

function isJsonContentType(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const parts = value.split(';')
  if (parts.length > 2) return false
  if (parts[0].trim().toLowerCase() !== 'application/json') return false
  if (parts.length === 1) return true
  const parameter = parts[1].trim()
  return /^charset\s*=\s*"?utf-8"?$/i.test(parameter)
}

function summarizeValidationIssues(issues: readonly { reason: string }[]): string[] {
  const suggestions: string[] = []
  const seen = new Set<string>()
  for (const issue of issues) {
    if (seen.has(issue.reason)) continue
    seen.add(issue.reason)
    suggestions.push(issue.reason)
    if (suggestions.length >= 20) break
  }
  return suggestions
}

function invalidPreviewField(pathValue: string, reason: string): StudioRouteReply {
  return {
    status: 422,
    body: apiError('invalid_operations', `请求字段无效：${pathValue}`, toJsonValue({ path: pathValue, reason })),
  }
}

interface ParsedPreviewRequest {
  operations: Operation[]
  label: string | null
  confirmImpact: boolean
}

function parsePreviewRequest(
  body: unknown,
): { ok: true; request: ParsedPreviewRequest } | { ok: false; reply: StudioRouteReply } {
  if (!isPlainRecord(body)) {
    return { ok: false, reply: invalidPreviewField('body', '请求体必须是 JSON 对象') }
  }
  const allowed = new Set(['operations', 'label', 'confirmImpact'])
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      return { ok: false, reply: invalidPreviewField(key, `未知字段 ${key}`) }
    }
  }
  if (!Array.isArray(body.operations)) {
    return {
      ok: false,
      reply: invalidPreviewField(
        'operations',
        body.operations === undefined ? '缺少必填字段 operations' : 'operations 必须是数组',
      ),
    }
  }
  if (body.label !== undefined && typeof body.label !== 'string') {
    return { ok: false, reply: invalidPreviewField('label', 'label 必须是字符串') }
  }
  if (body.confirmImpact !== undefined && typeof body.confirmImpact !== 'boolean') {
    return { ok: false, reply: invalidPreviewField('confirmImpact', 'confirmImpact 必须是布尔值') }
  }
  const validated = validateAndNormalizeOperations(body.operations)
  if (!validated.ok) {
    const first = validated.issues[0]
    const suggestions = summarizeValidationIssues(validated.issues)
    return {
      ok: false,
      reply: {
        status: 422,
        body: apiError(
          'invalid_operations',
          `操作校验失败：共 ${validated.issues.length} 项问题`,
          toJsonValue(first),
          suggestions,
        ),
      },
    }
  }
  return {
    ok: true,
    request: {
      operations: validated.operations,
      label: body.label ?? null,
      confirmImpact: body.confirmImpact === true,
    },
  }
}

function parseApplyRequest(
  body: unknown,
): { ok: true; previewId: string } | { ok: false; reply: StudioRouteReply } {
  const fail = (pathValue: string, reason: string): { ok: false; reply: StudioRouteReply } => ({
    ok: false,
    reply: {
      status: 422,
      body: apiError('validation_failed', '应用请求格式无效', toJsonValue({ path: pathValue, reason })),
    },
  })
  if (!isPlainRecord(body)) return fail('previewId', '请求体必须是 JSON 对象')
  for (const key of Object.keys(body)) {
    if (key !== 'previewId') return fail(key, `未知字段 ${key}`)
  }
  const previewId = body.previewId
  if (typeof previewId !== 'string' || previewId.trim() === '') {
    return fail('previewId', 'previewId 必须是非空字符串')
  }
  return { ok: true, previewId }
}

export function createStudioHttpHandler(context: StudioApiContext): StudioHttpHandler {
  const router = new StudioRouter()
  const previewStore = context.previewStore ?? new PreviewStore(context.clock)
  const mutex = context.mutex ?? new ModMutex()
  const log = context.log ?? new ApplyLog()
  const fs = context.fs ?? defaultStudioFs
  const rootDir = context.rootDir
  const clock = context.clock

  const handleBootstrap = (): StudioRouteReply => {
    const mods = discoverMods(rootDir)
    const activeMod = readActiveMod(rootDir, mods)
    const body: BootstrapResponse = {
      ok: true,
      activeMod,
      mods,
      session: {
        apiVersion: 1,
        port: context.port,
        boundHost: '127.0.0.1',
      },
    }
    return { status: 200, body }
  }

  const handleGetMod = async (modName: string): Promise<StudioRouteReply> => {
    const mods = discoverMods(rootDir)
    if (!mods.some((mod) => mod.modName === modName)) {
      return { status: 404, body: apiError('not_found', '未找到模组') }
    }
    return mutex.run(modName, async (): Promise<StudioRouteReply> => {
      const loaded = await loadModWorkspace(rootDir, modName, { clock })
      const body: ModWorkspaceResponse = { ok: true, workspace: loaded.workspace }
      return { status: 200, body }
    })
  }

  const handlePreview = async (modName: string, body: unknown): Promise<StudioRouteReply> => {
    const parsed = parsePreviewRequest(body)
    if (!parsed.ok) return parsed.reply
    const request = parsed.request
    const mods = discoverMods(rootDir)
    if (!mods.some((mod) => mod.modName === modName)) {
      return { status: 404, body: apiError('not_found', '未找到模组') }
    }
    return mutex.run(modName, async (): Promise<StudioRouteReply> => {
    const workspace = await loadModWorkspace(rootDir, modName, { clock })
    const applied = applyOperations(workspace.model, request.operations)
    if (!applied.ok) {
      const first = applied.issues[0]
      return {
        status: 422,
        body: apiError(
          'invalid_operations',
          `操作应用失败：共 ${applied.issues.length} 项问题`,
          toJsonValue(first),
        ),
      }
    }
    const candidate = buildCandidateTomlMap({
      modName,
      files: applied.model.files,
      baseRawTomlMap: workspace.rawTomlMap,
    })
    if (!candidate.ok) {
      const first = candidate.diagnostics[0]
      const details = first
        ? { file: first.file, path: first.path, reason: first.message }
        : { file: `mods/${modName}/maps`, path: '<root>', reason: '候选 TOML 回读失败' }
      return {
        status: 422,
        body: apiError('validation_failed', '候选 TOML 回读失败', toJsonValue(details)),
      }
    }
    const validated = validateCandidateMap({
      modName,
      rawTomlMap: candidate.rawTomlMap,
      defaultEdgeTimeCost: workspace.defaultEdgeTimeCost,
      placeReferences: workspace.placeReferences,
      options: workspace.validationOptions,
    })
    const metaDiagnostics = workspace.workspace.diagnostics.filter((item) => item.category === 'meta')
    const diagnostics = dedupeSortDiagnostics([...validated.diagnostics, ...metaDiagnostics])

    const finalByPath = new Map(applied.model.files.map((file) => [file.path, file]))
    const fileEntries: PreparedFileEntry[] = []
    const files: FileChangeDto[] = []
    const addedRepoFiles: string[] = []
    for (const logicalPath of applied.changedFiles) {
      const finalRecord = finalByPath.get(logicalPath)
      if (!finalRecord) continue
      const status = finalRecord.status
      if (status !== 'added' && status !== 'modified' && status !== 'deleted') continue
      const originalRecord = workspace.files[logicalPath]
      const originalText = originalRecord?.originalText ?? finalRecord.originalText
      const oldText = status === 'added' ? null : originalText
      const repoFile = toRepoPath(modName, logicalPath)
      let newText: string | null
      if (status === 'deleted') {
        newText = null
      } else {
        const serializedText = candidate.textByLogicalPath[logicalPath]
        if (typeof serializedText !== 'string') {
          return {
            status: 422,
            body: apiError(
              'validation_failed',
              '候选文件缺少序列化文本',
              toJsonValue({ file: repoFile, path: '<root>', reason: '候选文件缺少序列化文本' }),
            ),
          }
        }
        newText = serializedText
      }
      const newBytes = newText === null ? null : Buffer.from(newText, 'utf8')
      const existed = status !== 'added'
      const canonicalized = status === 'added' || (status === 'modified' && newText !== originalText)
      const oldSha256 = status === 'added' ? null : originalRecord?.originalHash ?? finalRecord.originalHash
      const newSha256 = status === 'deleted' || newBytes === null ? null : sha256Hex(newBytes)
      const fileChange: FileChangeDto = {
        file: repoFile,
        status,
        oldSha256,
        newSha256,
        oldText,
        newText,
        unifiedDiff: formatUnifiedDiff(repoFile, oldText, newText),
        canonicalized,
      }
      files.push(fileChange)
      fileEntries.push({
        logicalPath,
        repoFile,
        status,
        oldText,
        newText,
        newBytes,
        existed,
        canonicalized,
      })
      if (status === 'added') addedRepoFiles.push(repoFile)
    }

    const manifest = mergePreviewManifest(workspace.manifest, addedRepoFiles)

    if (
      ((applied.impact.requiresConfirmation || hasBlockingImpact(applied.impact)) && !request.confirmImpact)
      || (request.confirmImpact && hasBlockingImpact(applied.impact))
    ) {
      const impactRequired: ImpactRequiredResponse = {
        ok: true,
        status: 'impact_required',
        impact: applied.impact,
        diagnostics,
        previewId: null,
      }
      return { status: 200, body: impactRequired }
    }

    const summary: PreviewSummary = {
      operationCount: request.operations.length,
      addedFiles: fileEntries.filter((entry) => entry.status === 'added').length,
      modifiedFiles: fileEntries.filter((entry) => entry.status === 'modified').length,
      deletedFiles: fileEntries.filter((entry) => entry.status === 'deleted').length,
      errorCount: diagnostics.filter((item) => item.severity === 'error').length,
      warningCount: diagnostics.filter((item) => item.severity === 'warning').length,
    }
    const created = previewStore.create({
      modName,
      operations: request.operations,
      label: request.label,
      manifest,
      fileEntries,
      summary,
      impact: applied.impact,
      diagnostics,
      files,
    })
    const ready: PreviewReadyResponse = {
      ok: true,
      status: 'ready',
      previewId: created.previewId,
      expiresAt: created.expiresAt,
      label: request.label,
      operations: request.operations,
      summary,
      impact: applied.impact,
      files,
      diagnostics,
      manifest,
    }
    return { status: 200, body: ready }
    })
  }

  const handleApply = async (modName: string, body: unknown): Promise<StudioRouteReply> => {
    const parsed = parseApplyRequest(body)
    if (!parsed.ok) return parsed.reply
    const snapshot = previewStore.consume(parsed.previewId)
    const mods = discoverMods(rootDir)
    if (!mods.some((mod) => mod.modName === modName)) {
      return { status: 404, body: apiError('not_found', '未找到模组') }
    }
    if (!snapshot) {
      return { status: 409, body: apiError('preview_unavailable', '预览不存在、已过期或已使用') }
    }
    if (snapshot.modName !== modName) {
      return { status: 409, body: apiError('preview_unavailable', '预览不存在、已过期或已使用') }
    }
    return mutex.run(snapshot.modName, async (): Promise<StudioRouteReply> => {
      const expectedAbsentFiles = snapshot.fileEntries
        .filter((entry) => !entry.existed)
        .map((entry) => entry.repoFile)
      const currentManifest = createInputManifest(rootDir, snapshot.modName, { expectedAbsentFiles })
      const conflictFiles = compareManifests(snapshot.manifest, currentManifest)
      if (conflictFiles.length > 0) {
        return {
          status: 409,
          body: apiError(
            'conflict',
            '输入文件已发生变化，请重新加载并预览',
            toJsonValue({ conflictFiles }),
          ),
        }
      }
      if (snapshot.diagnostics.some((item) => item.severity === 'error')) {
        return {
          status: 422,
          body: apiError(
            'validation_failed',
            '候选校验存在错误，无法写入',
            toJsonValue({ diagnostics: snapshot.diagnostics }),
          ),
        }
      }
      const transaction = await applyWriteTransaction({
        rootDir,
        modName: snapshot.modName,
        manifest: snapshot.manifest,
        entries: snapshot.fileEntries,
        fs,
        clock,
        log,
        onError: (error) => {
          console.error('[map-studio] write transaction failed', error)
        },
      })
      if (!transaction.ok) {
        if (transaction.kind === 'conflict') {
          return {
            status: 409,
            body: apiError(
              'conflict',
              '输入文件已发生变化，请重新加载并预览',
              toJsonValue({ conflictFiles: transaction.conflictFiles }),
            ),
          }
        }
        return {
          status: 500,
          body: apiError(
            'internal_error',
            transaction.message,
            toJsonValue({
              originalError: transaction.originalError,
              rollbackErrors: transaction.rollbackErrors,
            }),
          ),
        }
      }
      const fresh = await loadModWorkspace(rootDir, snapshot.modName, { clock })
      const response: ApplyResponse = {
        ok: true,
        modName: snapshot.modName,
        appliedAt: transaction.appliedAt,
        files: transaction.files,
        backupId: transaction.backupId,
        logId: transaction.logId,
        manifest: transaction.manifest,
        workspace: fresh.workspace,
      }
      return { status: 200, body: response }
    })
  }

  router.register('GET', '/api/studio/bootstrap', () => handleBootstrap())
  router.register('GET', '/api/studio/mods/:mod', (request) => handleGetMod(request.params.mod))
  router.register('POST', '/api/studio/mods/:mod/preview', (request) =>
    handlePreview(request.params.mod, request.body))
  router.register('POST', '/api/studio/mods/:mod/apply', (request) =>
    handleApply(request.params.mod, request.body))
  registerLayoutBackgroundRoute(router, { rootDir, clock, mutex })

  router.beginExtraRegistration()
  for (const factory of context.extraHandlers ?? []) {
    factory(router, { rootDir, clock })
  }

  const forbidden = (res: ServerResponse): void => {
    sendJson(res, 403, apiError('forbidden', '禁止访问'))
  }

  const handleInternalError = (res: ServerResponse, error: unknown): void => {
    console.error(error)
    if (!res.headersSent) {
      sendJson(res, 500, apiError('internal_error', '服务内部错误'))
    } else if (!res.writableEnded) {
      res.end()
    }
  }

  type StudioRouteInvocation = StudioRouteRequest & { query: URLSearchParams }

  const dispatch = async (
    route: RegisteredRoute,
    request: StudioRouteInvocation,
    res: ServerResponse,
  ): Promise<void> => {
    try {
      let reply: StudioRouteReply
      if (route.extra) {
        const paramsModName = request.params.modName
        const bodyModName = isPlainRecord(request.body) ? request.body.modName : undefined
        const lockModName = typeof paramsModName === 'string' && paramsModName !== ''
          ? paramsModName
          : typeof bodyModName === 'string' && bodyModName !== ''
            ? bodyModName
            : null
        reply = lockModName !== null
          ? await mutex.run(lockModName, async () => route.handler(request))
          : await route.handler(request)
      } else {
        reply = await route.handler(request)
      }
      if (isStudioBinaryReply(reply)) {
        sendStudioBinaryReply(res, reply)
      } else {
        sendJson(res, reply.status, reply.body)
      }
    } catch (error) {
      handleInternalError(res, error)
    }
  }

  const handleApi = async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> => {
    const hostHeader = req.headers.host
    const allowedHosts = [`127.0.0.1:${context.port}`, `localhost:${context.port}`]
    if (typeof hostHeader !== 'string' || !allowedHosts.includes(hostHeader)) {
      forbidden(res)
      return
    }
    const originHeader = req.headers.origin
    if (originHeader !== undefined) {
      if (typeof originHeader !== 'string' || originHeader !== `http://${hostHeader}`) {
        forbidden(res)
        return
      }
    }
    if (req.method === 'OPTIONS') {
      forbidden(res)
      return
    }
    const tokenHeader = req.headers['x-map-studio-token']
    if (typeof tokenHeader !== 'string') {
      forbidden(res)
      return
    }
    const expected = Buffer.from(context.token, 'utf8')
    const actual = Buffer.from(tokenHeader, 'utf8')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      forbidden(res)
      return
    }
    const method = req.method ?? ''
    if (method !== 'GET' && method !== 'POST') {
      res.setHeader('Connection', 'close')
      sendJson(res, 404, apiError('not_found', '未找到接口'))
      return
    }
    let bodyValue: unknown = undefined
    if (method === 'POST') {
      if (!isJsonContentType(req.headers['content-type'])) {
        sendJson(res, 400, apiError('bad_request', 'Content-Type 必须为 application/json'))
        return
      }
      const bodyResult = await readStrictJsonBody(req)
      if (!bodyResult.ok) {
        if (bodyResult.status === 413) {
          res.setHeader('Connection', 'close')
          sendJson(res, 413, apiError('payload_too_large', bodyResult.message))
          schedulePayloadTooLargeTeardown(req, res)
          return
        }
        sendJson(res, 400, apiError('bad_request', bodyResult.message, bodyResult.details))
        return
      }
      bodyValue = bodyResult.value
    }

    const rawSegments = pathname.slice(1).split('/')
    let decodedSegments: string[]
    try {
      decodedSegments = rawSegments.map((segment) => decodeURIComponent(segment))
    } catch {
      sendJson(res, 400, apiError('bad_request', '请求路径编码无效'))
      return
    }
    const matched = router.match(method, decodedSegments)
    if (!matched) {
      sendJson(res, 404, apiError('not_found', '未找到接口'))
      return
    }
    const query = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
    await dispatch(
      matched.route,
      { params: matched.params, body: bodyValue, query },
      res,
    )
  }

  return {
    async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      let pathname: string
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        pathname = url.pathname
      } catch {
        if ((req.url ?? '').startsWith('/api')) {
          try {
            sendJson(res, 400, apiError('bad_request', '请求路径无效'))
          } catch (error) {
            handleInternalError(res, error)
          }
          return true
        }
        return false
      }
      if (!(pathname === '/api' || pathname.startsWith('/api/'))) return false
      try {
        await handleApi(req, res, pathname)
      } catch (error) {
        handleInternalError(res, error)
      }
      return true
    },
  }
}
