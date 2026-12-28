// Platform-neutral shared contracts for Map Studio.
// No Node/DOM/Vue/Pinia imports; consumed by both the Vite middleware server and the client.

// ---------------------------------------------------------------------------
// JSON & API error DTOs (spec §10.1)
// ---------------------------------------------------------------------------

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

export type ApiErrorCode =
  | 'bad_request'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'invalid_operations'
  | 'invalid_ai_format'
  | 'validation_failed'
  | 'preview_unavailable'
  | 'internal_error'

export interface ApiErrorResponse {
  ok: false
  code: ApiErrorCode
  message: string
  details?: JsonValue
  suggestions?: string[]
}

export interface InputHashEntry {
  file: string
  sha256: string | null
}
export interface InputDirectoryEntry {
  dir: string
  names: string[]
}
export interface InputManifest {
  files: InputHashEntry[]
  directories: InputDirectoryEntry[]
}

export type DiagnosticSeverity = 'error' | 'warning'
export type DiagnosticCategory =
  | 'compile'
  | 'condition_field'
  | 'condition_premise'
  | 'place_reference'
  | 'layout'
  | 'isolated'
  | 'meta'

export interface DiagnosticEntryRef {
  kind: 'place' | 'region' | 'edge_declaration' | 'layout' | 'layout_node' | 'layout_link' | 'file'
  id?: string
  index?: number
}

export interface DiagnosticDto {
  severity: DiagnosticSeverity
  category: DiagnosticCategory
  file: string
  path: string
  entry?: DiagnosticEntryRef
  message: string
  suggestion: string
}

export interface ImpactNode {
  id: string
  kind: 'place' | 'region'
  action: 'update' | 'delete' | 'reparent' | 'cascade-delete'
}
export interface ImpactEdge {
  sourceFile: string
  baseId: string
  expandedEdgeIds: string[]
  action: 'update' | 'delete' | 'cascade-delete'
}
export interface ImpactDefaultEntry {
  regionId: string
  placeId: string
  resolution: 'repoint-in-batch' | 'blocking'
}
export interface ImpactPlaceReference {
  source: 'meta.starting_location' | 'character.home_locations' | 'ai_work_type.place' | 'ai_entertainment_type.place'
  ownerId: string | null
  file: string
  path: string
  placeId: string
  resolution: 'blocking'
}
export interface ImpactLayoutReference {
  layoutFile: string
  kind: 'node' | 'link'
  targetId: string
  resolution: 'cleanup-in-batch' | 'blocking'
}
export interface ImpactReport {
  nodes: ImpactNode[]
  edges: ImpactEdge[]
  defaultEntries: ImpactDefaultEntry[]
  placeReferences: ImpactPlaceReference[]
  layoutReferences: ImpactLayoutReference[]
  requiresConfirmation: boolean
  suggestedCleanupOperations: Operation[]
}

export interface FileChangeDto {
  file: string
  status: 'added' | 'modified' | 'deleted'
  oldSha256: string | null
  newSha256: string | null
  oldText: string | null
  newText: string | null
  unifiedDiff: string
  canonicalized: boolean
}

export interface PreviewRequest {
  operations: Operation[]
  label?: string
  confirmImpact?: boolean
}
export interface PreviewSummary {
  operationCount: number
  addedFiles: number
  modifiedFiles: number
  deletedFiles: number
  errorCount: number
  warningCount: number
}
export interface ImpactRequiredResponse {
  ok: true
  status: 'impact_required'
  impact: ImpactReport
  diagnostics: DiagnosticDto[]
  previewId: null
}
export interface PreviewReadyResponse {
  ok: true
  status: 'ready'
  previewId: string
  expiresAt: number
  label: string | null
  operations: Operation[]
  summary: PreviewSummary
  impact: ImpactReport
  files: FileChangeDto[]
  diagnostics: DiagnosticDto[]
  manifest: InputManifest
}
export type PreviewResponse = ImpactRequiredResponse | PreviewReadyResponse

export interface ApplyRequest {
  previewId: string
}
export interface AppliedFileDto {
  file: string
  status: 'added' | 'modified' | 'deleted'
  sha256: string | null
}
export interface ApplyResponse {
  ok: true
  modName: string
  appliedAt: number
  files: AppliedFileDto[]
  backupId: string
  logId: string
  manifest: InputManifest
  workspace: ModWorkspaceDto
}

// ---------------------------------------------------------------------------
// Workspace DTOs (spec §10.2)
// ---------------------------------------------------------------------------

export interface ModSummaryDto {
  modName: string
  displayLabel: string
  metaId: string | null
  metaIdValid: boolean
  startingLocation: string | null
  hasMaps: boolean
}

export interface SessionInfoDto {
  apiVersion: 1
  port: number
  boundHost: '127.0.0.1'
}
export interface BootstrapResponse {
  ok: true
  activeMod: string | null
  mods: ModSummaryDto[]
  session: SessionInfoDto
}

export interface MapFileDto {
  file: string
  logicalPath: string
  category: 'places' | 'regions' | 'edges' | 'layout' | 'legacy-layout-json'
  sha256: string
  originalText: string
  locked: boolean
  lockedReason: string | null
}

export interface PlaceRecordDto {
  id: string
  name: string
  type: string
  tags: string[]
  parent: string | null
  access_condition: string | null
  sourceFile: string
  sourceIndex: number
}
export interface RegionRecordDto {
  id: string
  name: string
  type: string | null
  tags: string[]
  parent: string | null
  default_entry: string
  sourceFile: string
  sourceIndex: number
}
export interface EdgeDeclarationRecordDto {
  sourceFile: string
  sourceIndex: number
  id: string
  from: string
  to: string
  time_cost: number | null
  bidirectional: boolean
  condition: string | null
  blocked_message: string | null
  expandedEdgeIds: string[]
}

export interface LayoutNodeDto {
  place: string
  x: number
  y: number
  w: number
  h: number
  zoom?: [number, number]
}
export interface LayoutLinkDto {
  edge: string
  points: { x: number; y: number }[]
  zoom?: [number, number]
}
export interface LayoutDto {
  id: string
  file: string
  background?: string
  zoomLevels: number
  nodes: LayoutNodeDto[]
  links: LayoutLinkDto[]
}

export interface CompiledNodeDto {
  kind: 'place' | 'region'
  id: string
  name: string
  type?: string | null
  tags: string[]
  parent: string | null
  accessCondition?: string
  defaultEntry?: string
}
export interface CompiledEdgeDto {
  id: string
  from: string
  to: string
  timeCost: number
  condition?: string
  blockedMessage?: string
  sourceFile: string
  declarationId: string
  direction: 'single' | 'forward' | 'reverse'
}
export interface CompiledMapDto {
  nodes: CompiledNodeDto[]
  edges: CompiledEdgeDto[]
  layouts: LayoutDto[]
}

export interface ModWorkspaceDto {
  modName: string
  displayLabel: string
  metaId: string | null
  metaIdValid: boolean
  startingLocation: string | null
  version: string
  loadedAt: number
  mapFiles: MapFileDto[]
  places: PlaceRecordDto[]
  regions: RegionRecordDto[]
  edgeDeclarations: EdgeDeclarationRecordDto[]
  layouts: LayoutDto[]
  compiled: CompiledMapDto
  diagnostics: DiagnosticDto[]
  manifest: InputManifest
}
export interface ModWorkspaceResponse {
  ok: true
  workspace: ModWorkspaceDto
}

// ---------------------------------------------------------------------------
// Route & AI DTOs (spec §10.3)
// ---------------------------------------------------------------------------

export interface RouteRequestDto {
  modName: string
  from: string
  target: string
  atMinutes: number
  actorId?: string
  traveler?: Record<string, JsonValue> | null
  player?: Record<string, JsonValue> | null
}
export interface RouteLegDto {
  edgeId: string
  from: string
  fromName: string
  to: string
  toName: string
  timeCost: number
  condition?: string
  blockedMessage?: string
}
export interface RouteObstacleDto {
  edgeId: string
  destination: string
  destinationName: string
  condition: string
  message?: string
}
export interface RouteResultDto {
  ok: boolean
  actorId: string
  atMinutes: number
  from: string
  fromName: string | null
  target: string
  targetName: string | null
  destination?: string
  destinationName?: string
  totalMinutes?: number
  reason?: 'invalid_origin' | 'invalid_target' | 'no_route'
  legs?: RouteLegDto[]
  obstacles?: RouteObstacleDto[]
}
export interface RouteResponseDto {
  ok: true
  result: RouteResultDto
}

export interface AiContextSelection {
  selectedNodeIds?: string[]
  selectedEdgeIds?: string[]
  scopeId?: string | null
  includeRelatedEdges: boolean
  includeDiagnostics: boolean
}
export interface AiPackRequest {
  modName: string
  userText: string
  selection: AiContextSelection
}
export interface AiPackResponse {
  ok: true
  markdown: string
  suggestedFilename: string
  includedNodeIds: string[]
  includedEdgeIds: string[]
}

export interface AiParseRequest {
  text: string
}
export interface AiParseResponse {
  ok: true
  summary: string | null
  operations: Operation[]
  warnings: string[]
}

// ---------------------------------------------------------------------------
// Operation DTOs (spec §4.2)
// ---------------------------------------------------------------------------

export interface PlaceInput {
  id: string
  name: string
  type: string
  tags?: string[] | null
  parent?: string | null
  access_condition?: string | null
}

export interface RegionInput {
  id: string
  name: string
  type?: string | null
  tags?: string[] | null
  parent?: string | null
  default_entry: string
}

export interface EdgeDeclarationInput {
  id: string
  from: string
  to: string
  time_cost?: number | null
  bidirectional?: boolean | null
  condition?: string | null
  blocked_message?: string | null
}

export type ChildDisposition =
  | { kind: 'reparent'; parentId: string | null }
  | { kind: 'cascade' }

export interface LayoutNodePatch {
  place: string
  x?: number
  y?: number
  w?: number
  h?: number
  zoom?: [number, number] | null
}

export interface LayoutLinkPatch {
  edge: string
  points?: { x: number; y: number }[]
  zoom?: [number, number] | null
}

export interface LayoutPatch {
  background?: string | null
  zoom_levels?: number
  nodes?: LayoutNodePatch[]
  links?: LayoutLinkPatch[]
  removeNodePlaces?: string[]
  removeLinkEdges?: string[]
}

export type Operation =
  | { op: 'upsert_place'; targetFile: string; place: PlaceInput }
  | { op: 'upsert_region'; targetFile: string; region: RegionInput }
  | { op: 'upsert_edge_declaration'; targetFile: string; edge: EdgeDeclarationInput }
  | { op: 'delete_node'; nodeId: string; childDisposition: ChildDisposition; allowEdgeCascade: boolean }
  | { op: 'delete_edge_declaration'; sourceFile: string; baseId: string }
  | { op: 'move_item'; kind: 'place' | 'region' | 'edge_declaration'; declarationId: string; sourceFile: string; targetFile: string }
  | { op: 'update_layout'; targetFile: string; layout: LayoutPatch }

// ---------------------------------------------------------------------------
// Pure file model
// ---------------------------------------------------------------------------

export type MapFileKind = 'places' | 'regions' | 'edges' | 'layout'
export type FileStatus = 'clean' | 'modified' | 'added' | 'deleted' | 'locked'

export interface PlaceEntry {
  id: string
  name: string
  type: string
  tags: string[]
  parent: string | null
  access_condition: string | null
}
export interface RegionEntry {
  id: string
  name: string
  type: string | null
  tags: string[]
  parent: string | null
  default_entry: string
}
export interface EdgeDeclarationEntry {
  id: string
  from: string
  to: string
  time_cost: number | null
  bidirectional: boolean
  condition: string | null
  blocked_message: string | null
}
export interface LayoutNodeEntry {
  place: string
  x: number
  y: number
  w: number
  h: number
  zoom?: [number, number]
}
export interface LayoutLinkEntry {
  edge: string
  points: { x: number; y: number }[]
  zoom?: [number, number]
}
export interface LayoutEntry {
  background: string | null
  zoom_levels: number
  nodes: LayoutNodeEntry[]
  links: LayoutLinkEntry[]
}
export type PlacesDoc = { kind: 'places'; entries: PlaceEntry[] }
export type RegionsDoc = { kind: 'regions'; entries: RegionEntry[] }
export type EdgesDoc = { kind: 'edges'; entries: EdgeDeclarationEntry[] }
export type LayoutDoc = { kind: 'layout'; layout: LayoutEntry }
export type MapFileDoc = PlacesDoc | RegionsDoc | EdgesDoc | LayoutDoc
export type StudioFileDoc = MapFileDoc

export interface FileRecord {
  path: string
  kind: MapFileKind
  originalText: string
  originalHash: string
  originalExists: boolean
  doc: MapFileDoc | null
  lockedReason: string | null
  status: FileStatus
}

export interface ExternalPlaceReference {
  source: 'meta.starting_location' | 'character.home_locations' | 'ai_work_type.place' | 'ai_entertainment_type.place'
  ownerId: string | null
  file: string
  path: string
  placeId: string
}

export interface StudioDocumentModel {
  modName: string
  files: FileRecord[]
  externalPlaceReferences: ExternalPlaceReference[]
}

export interface OperationValidationIssue {
  operationIndex?: number
  path: string
  reason: string
  line?: number
  column?: number
  offset?: number
}
export type OperationValidationResult =
  | { ok: true; operations: Operation[] }
  | { ok: false; issues: OperationValidationIssue[] }

export interface OperationApplySuccess {
  ok: true
  model: StudioDocumentModel
  changedFiles: string[]
  impact: ImpactReport
}
export interface OperationApplyFailure {
  ok: false
  issues: OperationValidationIssue[]
}
export type OperationApplyResult = OperationApplySuccess | OperationApplyFailure

// ---------------------------------------------------------------------------
// Routing contracts
// ---------------------------------------------------------------------------

export type StudioHttpMethod = 'GET' | 'POST'
export interface StudioRouteRequest {
  params: Readonly<Record<string, string>>
  body: unknown
}
export interface StudioRouteReply {
  status: number
  body: object
}
export type StudioRouteHandler = (request: StudioRouteRequest) => Promise<StudioRouteReply> | StudioRouteReply
export interface StudioRouteRegistrar {
  register(method: StudioHttpMethod, path: `/api/${string}`, handler: StudioRouteHandler): void
}
export interface StudioRouteDeps {
  rootDir: string
  clock: () => number
}
export type StudioRouteRegistrarFactory = (
  registrar: StudioRouteRegistrar,
  deps: StudioRouteDeps,
) => void

// ---------------------------------------------------------------------------
// Strict JSON AST / offsets contract
// ---------------------------------------------------------------------------

export interface StrictJsonPosition {
  line: number
  column: number
  offset: number
}
export interface StrictJsonObjectEntry {
  key: string
  keyStart: number
  keyEnd: number
  value: StrictJsonNode
}
export type StrictJsonNode =
  | { type: 'null'; start: number; end: number }
  | { type: 'boolean'; value: boolean; start: number; end: number }
  | { type: 'number'; value: number; start: number; end: number }
  | { type: 'string'; value: string; start: number; end: number }
  | { type: 'array'; start: number; end: number; items: StrictJsonNode[] }
  | { type: 'object'; start: number; end: number; entries: StrictJsonObjectEntry[] }
export type StrictJsonParseResult =
  | { ok: true; node: StrictJsonNode; value: JsonValue }
  | { ok: false; reason: string; position: StrictJsonPosition }

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function apiError(
  code: ApiErrorCode,
  message: string,
  details?: JsonValue,
  suggestions?: string[],
): ApiErrorResponse {
  return {
    ok: false,
    code,
    message,
    ...(details !== undefined ? { details } : {}),
    ...(suggestions && suggestions.length > 0 ? { suggestions } : {}),
  }
}

export function toJsonValue(value: unknown): JsonValue {
  const seen = new WeakSet<object>()
  const convert = (input: unknown): JsonValue => {
    if (input === null) return null
    if (typeof input === 'string' || typeof input === 'boolean') return input
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) throw new TypeError('toJsonValue: non-finite number')
      return input
    }
    if (typeof input !== 'object') {
      throw new TypeError(`toJsonValue: unsupported value type ${typeof input}`)
    }
    if (seen.has(input)) throw new TypeError('toJsonValue: cycle detected')
    seen.add(input)
    try {
      if (Array.isArray(input)) return input.map((item) => convert(item))
      const prototype = Object.getPrototypeOf(input)
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError('toJsonValue: non-plain object')
      }
      const output: { [key: string]: JsonValue } = {}
      for (const key of Object.keys(input)) {
        Object.defineProperty(output, key, {
          value: convert((input as Record<string, unknown>)[key]),
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
      return output
    } finally {
      seen.delete(input)
    }
  }
  return convert(value)
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const ASCII_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const MAP_FOLDER: Record<MapFileKind, string> = {
  places: 'places',
  regions: 'regions',
  edges: 'edges',
  layout: 'layout',
}

function hasUnsafeSegment(segment: string): boolean {
  if (segment === '' || segment === '.' || segment === '..') return true
  if (segment.endsWith('.') || segment.endsWith(' ') || segment.includes(':')) return true
  return WINDOWS_RESERVED.test(segment)
}
function hasControlOrSeparator(value: string): boolean {
  // eslint-disable-next-line no-control-regex -- normative spec §2.1 path validation (U+0000–U+001F, U+007F, backslash)
  return /[\u0000-\u001f\u007f\\]/.test(value)
}

export function isSafeMapLogicalPath(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || hasControlOrSeparator(value) || /^[A-Za-z]:/.test(value)) return false
  const segments = value.split('/')
  if (segments.length < 3 || segments[0] !== 'maps') return false
  if (!['places', 'regions', 'edges', 'layout'].includes(segments[1])) return false
  if (!segments[segments.length - 1].endsWith('.toml')) return false
  return segments.every((segment) => !hasUnsafeSegment(segment))
}

export function isValidNewMapFilePath(value: string, kind: MapFileKind): boolean {
  if (!isSafeMapLogicalPath(value)) return false
  const segments = value.split('/')
  if (segments[1] !== MAP_FOLDER[kind]) return false
  if (!value.endsWith('.toml') || value.endsWith('.TOML')) return false
  return segments.every((segment) => ASCII_SEGMENT.test(segment))
}

export function toRepoPath(modName: string, logicalPath: string): string {
  return `mods/${modName}/${logicalPath.replace(/^\/+/, '')}`
}

export function toModLogicalPath(modName: string, repoPath: string): string | null {
  const prefix = `mods/${modName}/`
  return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : null
}

export function sourcePositionAt(text: string, offset: number): StrictJsonPosition {
  const clamped = Math.max(0, Math.min(offset, text.length))
  let line = 1
  let lastNewline = -1
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1
      lastNewline = i
    }
  }
  return { line, column: clamped - lastNewline, offset: clamped }
}

class StrictJsonFailure {
  reason: string
  position: StrictJsonPosition
  constructor(reason: string, position: StrictJsonPosition) {
    this.reason = reason
    this.position = position
  }
}

export function parseStrictJson(
  source: string,
  options?: { baseOffset?: number; sourceText?: string },
): StrictJsonParseResult {
  const baseOffset = options?.baseOffset ?? 0
  const sourceText = options?.sourceText ?? source
  let pos = 0

  const fail = (localOffset: number, reason: string): never => {
    throw new StrictJsonFailure(reason, sourcePositionAt(sourceText, baseOffset + localOffset))
  }
  const skipWs = (): void => {
    while (pos < source.length) {
      const ch = source.charCodeAt(pos)
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) pos += 1
      else break
    }
  }

  interface ParsedValue {
    node: StrictJsonNode
    value: JsonValue
  }

  const parseStringToken = (): { value: string; start: number; end: number } => {
    const start = pos
    if (source[pos] !== '"') fail(pos, '期望字符串')
    pos += 1
    while (pos < source.length) {
      const ch = source[pos]
      if (ch === '"') {
        pos += 1
        const raw = source.slice(start, pos)
        let value: string
        try {
          value = JSON.parse(raw) as string
        } catch {
          return fail(start, '字符串包含无效转义')
        }
        return { value, start, end: pos }
      }
      if (ch === '\\') {
        pos += 1
        if (pos >= source.length) fail(pos, '字符串转义未完成')
        const esc = source[pos]
        if (esc === 'u') {
          for (let i = 1; i <= 4; i += 1) {
            const hex = source[pos + i]
            if (hex === undefined || !/[0-9a-fA-F]/.test(hex)) fail(pos + i, '无效的 Unicode 转义')
          }
          pos += 5
        } else if ('"\\/bfnrt'.includes(esc)) {
          pos += 1
        } else {
          fail(pos, '无效的字符串转义')
        }
        continue
      }
      if (ch.charCodeAt(0) < 0x20) fail(pos, '字符串包含未转义的控制字符')
      pos += 1
    }
    return fail(pos, '字符串未闭合')
  }

  const parseNumber = (): ParsedValue => {
    const start = pos
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(source.slice(pos))
    if (!match) return fail(pos, '无效的数字')
    const token = match[0]
    pos += token.length
    const value = Number(token)
    if (!Number.isFinite(value)) fail(start, '数字必须是有限值')
    return {
      node: { type: 'number', value, start: baseOffset + start, end: baseOffset + pos },
      value,
    }
  }

  const parseLiteral = (word: string, value: boolean | null, type: 'boolean' | 'null'): ParsedValue => {
    const start = pos
    if (!source.startsWith(word, pos)) return fail(pos, `无效的字面量，期望 ${word}`)
    pos += word.length
    if (type === 'boolean') {
      return {
        node: { type: 'boolean', value: value as boolean, start: baseOffset + start, end: baseOffset + pos },
        value: value as boolean,
      }
    }
    return {
      node: { type: 'null', start: baseOffset + start, end: baseOffset + pos },
      value: null,
    }
  }

  const parseObject = (): ParsedValue => {
    const start = pos
    pos += 1
    const entries: StrictJsonObjectEntry[] = []
    const output: { [key: string]: JsonValue } = {}
    skipWs()
    if (source[pos] === '}') {
      pos += 1
      return {
        node: { type: 'object', start: baseOffset + start, end: baseOffset + pos, entries },
        value: output,
      }
    }
    for (;;) {
      skipWs()
      if (pos >= source.length) return fail(pos, '对象未闭合')
      if (source[pos] !== '"') return fail(pos, '对象的键必须是字符串')
      const key = parseStringToken()
      skipWs()
      if (source[pos] !== ':') return fail(pos, '对象键后缺少冒号')
      pos += 1
      skipWs()
      const parsed = parseValue()
      entries.push({
        key: key.value,
        keyStart: baseOffset + key.start,
        keyEnd: baseOffset + key.end,
        value: parsed.node,
      })
      Object.defineProperty(output, key.value, {
        value: parsed.value,
        enumerable: true,
        configurable: true,
        writable: true,
      })
      skipWs()
      const ch = source[pos]
      if (ch === ',') {
        pos += 1
        skipWs()
        if (source[pos] === '}') fail(pos, '对象不允许尾随逗号')
        continue
      }
      if (ch === '}') {
        pos += 1
        return {
          node: { type: 'object', start: baseOffset + start, end: baseOffset + pos, entries },
          value: output,
        }
      }
      return fail(pos, '对象成员之间缺少逗号')
    }
  }

  const parseArray = (): ParsedValue => {
    const start = pos
    pos += 1
    const items: StrictJsonNode[] = []
    const values: JsonValue[] = []
    skipWs()
    if (source[pos] === ']') {
      pos += 1
      return {
        node: { type: 'array', start: baseOffset + start, end: baseOffset + pos, items },
        value: values,
      }
    }
    for (;;) {
      skipWs()
      if (pos >= source.length) return fail(pos, '数组未闭合')
      const parsed = parseValue()
      items.push(parsed.node)
      values.push(parsed.value)
      skipWs()
      const ch = source[pos]
      if (ch === ',') {
        pos += 1
        skipWs()
        if (source[pos] === ']') fail(pos, '数组不允许尾随逗号')
        continue
      }
      if (ch === ']') {
        pos += 1
        return {
          node: { type: 'array', start: baseOffset + start, end: baseOffset + pos, items },
          value: values,
        }
      }
      return fail(pos, '数组元素之间缺少逗号')
    }
  }

  function parseValue(): ParsedValue {
    skipWs()
    if (pos >= source.length) return fail(pos, '意外的输入结束')
    const ch = source[pos]
    if (ch === '{') return parseObject()
    if (ch === '[') return parseArray()
    if (ch === '"') {
      const token = parseStringToken()
      return {
        node: { type: 'string', value: token.value, start: baseOffset + token.start, end: baseOffset + token.end },
        value: token.value,
      }
    }
    if (ch === 't') return parseLiteral('true', true, 'boolean')
    if (ch === 'f') return parseLiteral('false', false, 'boolean')
    if (ch === 'n') return parseLiteral('null', null, 'null')
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber()
    return fail(pos, `意外的字符 ${JSON.stringify(ch)}`)
  }

  try {
    skipWs()
    if (pos >= source.length) fail(pos, '输入为空')
    const parsed = parseValue()
    skipWs()
    if (pos < source.length) fail(pos, 'JSON 值后存在多余内容')
    return { ok: true, node: parsed.node, value: parsed.value }
  } catch (error) {
    if (error instanceof StrictJsonFailure) {
      return { ok: false, reason: error.reason, position: error.position }
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// Operation shape validation (structural only)
// ---------------------------------------------------------------------------

const AI_FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  'confirmImpact',
  'confirm',
  'confirmed',
  'confirmation',
  'cascadeChildren',
  'allowEdgeCascade',
  'permission',
  'permissions',
  'canConfirm',
  'allowCascade',
  'force',
])

function pushIssue(
  issues: OperationValidationIssue[],
  operationIndex: number,
  path: string,
  reason: string,
): void {
  issues.push({ operationIndex, path, reason })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function fieldPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  base: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): boolean {
  let hasUnknown = false
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      hasUnknown = true
      pushIssue(issues, operationIndex, fieldPath(base, key), `未知字段 ${key}`)
    }
  }
  return hasUnknown
}

function readRequiredString(
  obj: Record<string, unknown>,
  key: string,
  base: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): string {
  const value = obj[key]
  const path = fieldPath(base, key)
  if (value === undefined) {
    pushIssue(issues, operationIndex, path, `缺少必填字段 ${key}`)
    return ''
  }
  if (typeof value !== 'string' || value.trim() === '') {
    pushIssue(issues, operationIndex, path, `${key} 必须是非空字符串`)
    return ''
  }
  return value
}

function readOptionalNullableString(
  obj: Record<string, unknown>,
  key: string,
  base: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): string | null {
  const value = obj[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.trim() === '') {
    pushIssue(issues, operationIndex, fieldPath(base, key), `${key} 必须是非空字符串或 null`)
    return null
  }
  return value
}

function readMapLogicalPath(
  obj: Record<string, unknown>,
  key: string,
  base: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): string {
  const value = obj[key]
  const path = fieldPath(base, key)
  if (value === undefined) {
    pushIssue(issues, operationIndex, path, `缺少必填字段 ${key}`)
    return ''
  }
  if (typeof value !== 'string' || !isSafeMapLogicalPath(value)) {
    pushIssue(issues, operationIndex, path, `${key} 必须是安全的 maps/... 逻辑路径`)
    return ''
  }
  return value
}

function readPlainObject(
  obj: Record<string, unknown>,
  key: string,
  base: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): Record<string, unknown> | null {
  const value = obj[key]
  const path = fieldPath(base, key)
  if (value === undefined) {
    pushIssue(issues, operationIndex, path, `缺少必填字段 ${key}`)
    return null
  }
  if (!isPlainObject(value)) {
    pushIssue(issues, operationIndex, path, `${key} 必须是对象`)
    return null
  }
  return value
}

function validateTags(
  value: unknown,
  path: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    pushIssue(issues, operationIndex, path, 'tags 必须是字符串数组')
    return []
  }
  const tags: string[] = []
  for (let i = 0; i < value.length; i += 1) {
    const tag: unknown = value[i]
    if (typeof tag !== 'string') {
      pushIssue(issues, operationIndex, `${path}[${i}]`, '标签必须是字符串')
    } else {
      tags.push(tag)
    }
  }
  return tags
}

function validateZoom(
  value: unknown,
  path: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) {
    pushIssue(issues, operationIndex, path, 'zoom 必须是 [min,max] 整数数组')
    return null
  }
  const min: unknown = value[0]
  const max: unknown = value[1]
  if (
    typeof min !== 'number' ||
    typeof max !== 'number' ||
    !Number.isInteger(min) ||
    !Number.isInteger(max)
  ) {
    pushIssue(issues, operationIndex, path, 'zoom 必须是整数数组')
    return null
  }
  if (min < 1 || max < min) {
    pushIssue(issues, operationIndex, path, 'zoom 必须满足 1 <= min <= max')
    return null
  }
  return [min, max]
}

function validateLayoutPatch(
  layout: Record<string, unknown>,
  base: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
): LayoutPatch {
  checkAllowedKeys(
    layout,
    ['background', 'zoom_levels', 'nodes', 'links', 'removeNodePlaces', 'removeLinkEdges'],
    base,
    operationIndex,
    issues,
  )
  const result: LayoutPatch = {}

  if (hasOwn(layout, 'background') && layout.background !== undefined) {
    const value = layout.background
    if (value === null) result.background = null
    else if (typeof value === 'string' && value.trim() !== '') result.background = value
    else pushIssue(issues, operationIndex, `${base}.background`, 'background 必须是非空字符串或 null')
  }

  if (hasOwn(layout, 'zoom_levels') && layout.zoom_levels !== undefined) {
    const value = layout.zoom_levels
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1) result.zoom_levels = value
    else pushIssue(issues, operationIndex, `${base}.zoom_levels`, 'zoom_levels 必须是正整数')
  }

  if (hasOwn(layout, 'nodes') && layout.nodes !== undefined) {
    const value = layout.nodes
    if (!Array.isArray(value)) {
      pushIssue(issues, operationIndex, `${base}.nodes`, 'nodes 必须是数组')
    } else {
      const nodes: LayoutNodePatch[] = []
      for (let i = 0; i < value.length; i += 1) {
        const item: unknown = value[i]
        const itemPath = `${base}.nodes[${i}]`
        if (!isPlainObject(item)) {
          pushIssue(issues, operationIndex, itemPath, '布局节点必须是对象')
          continue
        }
        checkAllowedKeys(item, ['place', 'x', 'y', 'w', 'h', 'zoom'], itemPath, operationIndex, issues)
        const place = readRequiredString(item, 'place', itemPath, operationIndex, issues)
        const node: LayoutNodePatch = { place }
        for (const coord of ['x', 'y', 'w', 'h'] as const) {
          if (!hasOwn(item, coord) || item[coord] === undefined) continue
          const numberValue: unknown = item[coord]
          if (typeof numberValue === 'number' && Number.isFinite(numberValue)) node[coord] = numberValue
          else pushIssue(issues, operationIndex, `${itemPath}.${coord}`, `${coord} 必须是有限数字`)
        }
        if (hasOwn(item, 'zoom') && item.zoom !== undefined) {
          if (item.zoom === null) {
            node.zoom = null
          } else {
            const zoom = validateZoom(item.zoom, `${itemPath}.zoom`, operationIndex, issues)
            if (zoom) node.zoom = zoom
          }
        }
        nodes.push(node)
      }
      result.nodes = nodes
    }
  }

  if (hasOwn(layout, 'links') && layout.links !== undefined) {
    const value = layout.links
    if (!Array.isArray(value)) {
      pushIssue(issues, operationIndex, `${base}.links`, 'links 必须是数组')
    } else {
      const links: LayoutLinkPatch[] = []
      for (let i = 0; i < value.length; i += 1) {
        const item: unknown = value[i]
        const itemPath = `${base}.links[${i}]`
        if (!isPlainObject(item)) {
          pushIssue(issues, operationIndex, itemPath, '布局连线必须是对象')
          continue
        }
        checkAllowedKeys(item, ['edge', 'points', 'zoom'], itemPath, operationIndex, issues)
        const edge = readRequiredString(item, 'edge', itemPath, operationIndex, issues)
        const link: LayoutLinkPatch = { edge }
        if (hasOwn(item, 'points') && item.points !== undefined) {
          const pointsValue = item.points
          const pointsPath = `${itemPath}.points`
          if (!Array.isArray(pointsValue)) {
            pushIssue(issues, operationIndex, pointsPath, 'points 必须是坐标数组')
          } else if (pointsValue.length < 2) {
            pushIssue(issues, operationIndex, pointsPath, 'points 至少需要 2 个坐标')
          } else {
            const points: { x: number; y: number }[] = []
            let valid = true
            for (let j = 0; j < pointsValue.length; j += 1) {
              const point: unknown = pointsValue[j]
              const pointPath = `${pointsPath}[${j}]`
              if (!isPlainObject(point)) {
                pushIssue(issues, operationIndex, pointPath, '坐标点必须是对象')
                valid = false
                continue
              }
              if (checkAllowedKeys(point, ['x', 'y'], pointPath, operationIndex, issues)) valid = false
              const x: unknown = point.x
              const y: unknown = point.y
              const xValid = typeof x === 'number' && Number.isFinite(x)
              const yValid = typeof y === 'number' && Number.isFinite(y)
              if (!xValid) {
                pushIssue(issues, operationIndex, `${pointPath}.x`, 'x 必须是有限数字')
                valid = false
              }
              if (!yValid) {
                pushIssue(issues, operationIndex, `${pointPath}.y`, 'y 必须是有限数字')
                valid = false
              }
              if (xValid && yValid) points.push({ x: x as number, y: y as number })
            }
            if (valid) link.points = points
          }
        }
        if (hasOwn(item, 'zoom') && item.zoom !== undefined) {
          if (item.zoom === null) {
            link.zoom = null
          } else {
            const zoom = validateZoom(item.zoom, `${itemPath}.zoom`, operationIndex, issues)
            if (zoom) link.zoom = zoom
          }
        }
        links.push(link)
      }
      result.links = links
    }
  }

  for (const key of ['removeNodePlaces', 'removeLinkEdges'] as const) {
    if (!hasOwn(layout, key) || layout[key] === undefined) continue
    const value = layout[key]
    if (!Array.isArray(value)) {
      pushIssue(issues, operationIndex, `${base}.${key}`, `${key} 必须是字符串数组`)
      continue
    }
    const seen = new Set<string>()
    const output: string[] = []
    for (let i = 0; i < value.length; i += 1) {
      const item: unknown = value[i]
      const itemPath = `${base}.${key}[${i}]`
      if (typeof item !== 'string' || item.trim() === '') {
        pushIssue(issues, operationIndex, itemPath, `${key} 项必须是非空字符串`)
        continue
      }
      if (seen.has(item)) {
        pushIssue(issues, operationIndex, itemPath, `${key} 不得包含重复项`)
        continue
      }
      seen.add(item)
      output.push(item)
    }
    result[key] = output
  }

  return result
}

function collectAiForbiddenKeys(
  value: unknown,
  path: string,
  operationIndex: number,
  issues: OperationValidationIssue[],
  seen: WeakSet<object>,
): void {
  if (typeof value !== 'object' || value === null) return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectAiForbiddenKeys(value[i], `${path}[${i}]`, operationIndex, issues, seen)
    }
    return
  }
  for (const key of Object.keys(value)) {
    const childPath = fieldPath(path, key)
    if (AI_FORBIDDEN_KEYS.has(key)) {
      pushIssue(issues, operationIndex, childPath, `AI 操作不允许字段 ${key}`)
    }
    collectAiForbiddenKeys((value as Record<string, unknown>)[key], childPath, operationIndex, issues, seen)
  }
}

function validatePlaceFields(
  place: Record<string, unknown>,
  operationIndex: number,
  issues: OperationValidationIssue[],
): PlaceInput {
  checkAllowedKeys(
    place,
    ['id', 'name', 'type', 'tags', 'parent', 'access_condition'],
    'place',
    operationIndex,
    issues,
  )
  return {
    id: readRequiredString(place, 'id', 'place', operationIndex, issues),
    name: readRequiredString(place, 'name', 'place', operationIndex, issues),
    type: readRequiredString(place, 'type', 'place', operationIndex, issues),
    tags: validateTags(place.tags, 'place.tags', operationIndex, issues),
    parent: readOptionalNullableString(place, 'parent', 'place', operationIndex, issues),
    access_condition: readOptionalNullableString(place, 'access_condition', 'place', operationIndex, issues),
  }
}

function validateRegionFields(
  region: Record<string, unknown>,
  operationIndex: number,
  issues: OperationValidationIssue[],
): RegionInput {
  checkAllowedKeys(
    region,
    ['id', 'name', 'type', 'tags', 'parent', 'default_entry'],
    'region',
    operationIndex,
    issues,
  )
  return {
    id: readRequiredString(region, 'id', 'region', operationIndex, issues),
    name: readRequiredString(region, 'name', 'region', operationIndex, issues),
    type: readOptionalNullableString(region, 'type', 'region', operationIndex, issues),
    tags: validateTags(region.tags, 'region.tags', operationIndex, issues),
    parent: readOptionalNullableString(region, 'parent', 'region', operationIndex, issues),
    default_entry: readRequiredString(region, 'default_entry', 'region', operationIndex, issues),
  }
}

function validateEdgeFields(
  edge: Record<string, unknown>,
  operationIndex: number,
  issues: OperationValidationIssue[],
): EdgeDeclarationInput {
  checkAllowedKeys(
    edge,
    ['id', 'from', 'to', 'time_cost', 'bidirectional', 'condition', 'blocked_message'],
    'edge',
    operationIndex,
    issues,
  )
  const id = readRequiredString(edge, 'id', 'edge', operationIndex, issues)
  const from = readRequiredString(edge, 'from', 'edge', operationIndex, issues)
  const to = readRequiredString(edge, 'to', 'edge', operationIndex, issues)

  let timeCost: number | null = null
  if (edge.time_cost !== undefined && edge.time_cost !== null) {
    const value = edge.time_cost
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) timeCost = value
    else pushIssue(issues, operationIndex, 'edge.time_cost', 'time_cost 必须是非负整数或 null')
  }

  let bidirectional = false
  if (edge.bidirectional !== undefined && edge.bidirectional !== null) {
    const value = edge.bidirectional
    if (typeof value === 'boolean') bidirectional = value === true
    else pushIssue(issues, operationIndex, 'edge.bidirectional', 'bidirectional 必须是布尔值或 null')
  }

  return {
    id,
    from,
    to,
    time_cost: timeCost,
    bidirectional,
    condition: readOptionalNullableString(edge, 'condition', 'edge', operationIndex, issues),
    blocked_message: readOptionalNullableString(edge, 'blocked_message', 'edge', operationIndex, issues),
  }
}

function validateOperation(
  operation: Record<string, unknown>,
  operationIndex: number,
  issues: OperationValidationIssue[],
): Operation | null {
  const op = operation.op
  if (typeof op !== 'string') {
    pushIssue(issues, operationIndex, 'op', '缺少或无效的 op 字段')
    return null
  }

  switch (op) {
    case 'upsert_place': {
      checkAllowedKeys(operation, ['op', 'targetFile', 'place'], '', operationIndex, issues)
      const targetFile = readMapLogicalPath(operation, 'targetFile', '', operationIndex, issues)
      const placeRaw = readPlainObject(operation, 'place', '', operationIndex, issues)
      const place: PlaceInput = placeRaw
        ? validatePlaceFields(placeRaw, operationIndex, issues)
        : { id: '', name: '', type: '', tags: [], parent: null, access_condition: null }
      return { op: 'upsert_place', targetFile, place }
    }
    case 'upsert_region': {
      checkAllowedKeys(operation, ['op', 'targetFile', 'region'], '', operationIndex, issues)
      const targetFile = readMapLogicalPath(operation, 'targetFile', '', operationIndex, issues)
      const regionRaw = readPlainObject(operation, 'region', '', operationIndex, issues)
      const region: RegionInput = regionRaw
        ? validateRegionFields(regionRaw, operationIndex, issues)
        : { id: '', name: '', type: null, tags: [], parent: null, default_entry: '' }
      return { op: 'upsert_region', targetFile, region }
    }
    case 'upsert_edge_declaration': {
      checkAllowedKeys(operation, ['op', 'targetFile', 'edge'], '', operationIndex, issues)
      const targetFile = readMapLogicalPath(operation, 'targetFile', '', operationIndex, issues)
      const edgeRaw = readPlainObject(operation, 'edge', '', operationIndex, issues)
      const edge: EdgeDeclarationInput = edgeRaw
        ? validateEdgeFields(edgeRaw, operationIndex, issues)
        : { id: '', from: '', to: '', time_cost: null, bidirectional: false, condition: null, blocked_message: null }
      return { op: 'upsert_edge_declaration', targetFile, edge }
    }
    case 'delete_node': {
      checkAllowedKeys(
        operation,
        ['op', 'nodeId', 'childDisposition', 'allowEdgeCascade'],
        '',
        operationIndex,
        issues,
      )
      const nodeId = readRequiredString(operation, 'nodeId', '', operationIndex, issues)
      let disposition: ChildDisposition = { kind: 'cascade' }
      const dispositionRaw = operation.childDisposition
      if (dispositionRaw === undefined) {
        pushIssue(issues, operationIndex, 'childDisposition', '缺少必填字段 childDisposition')
      } else if (!isPlainObject(dispositionRaw)) {
        pushIssue(issues, operationIndex, 'childDisposition', 'childDisposition 必须是对象')
      } else if (dispositionRaw.kind === 'cascade') {
        checkAllowedKeys(dispositionRaw, ['kind'], 'childDisposition', operationIndex, issues)
        disposition = { kind: 'cascade' }
      } else if (dispositionRaw.kind === 'reparent') {
        checkAllowedKeys(dispositionRaw, ['kind', 'parentId'], 'childDisposition', operationIndex, issues)
        if (!hasOwn(dispositionRaw, 'parentId')) {
          pushIssue(issues, operationIndex, 'childDisposition.parentId', '缺少必填字段 parentId')
        } else {
          const parentId = dispositionRaw.parentId
          if (parentId === null) disposition = { kind: 'reparent', parentId: null }
          else if (typeof parentId === 'string' && parentId.trim() !== '') {
            disposition = { kind: 'reparent', parentId }
          } else {
            pushIssue(
              issues,
              operationIndex,
              'childDisposition.parentId',
              'parentId 必须是非空字符串或 null',
            )
          }
        }
      } else {
        pushIssue(
          issues,
          operationIndex,
          'childDisposition.kind',
          'childDisposition.kind 必须是 reparent 或 cascade',
        )
      }
      let allowEdgeCascade = false
      if (typeof operation.allowEdgeCascade !== 'boolean') {
        pushIssue(issues, operationIndex, 'allowEdgeCascade', 'allowEdgeCascade 必须是布尔值')
      } else {
        allowEdgeCascade = operation.allowEdgeCascade
      }
      return { op: 'delete_node', nodeId, childDisposition: disposition, allowEdgeCascade }
    }
    case 'delete_edge_declaration': {
      checkAllowedKeys(
        operation,
        ['op', 'sourceFile', 'baseId'],
        '',
        operationIndex,
        issues,
      )
      const sourceFile = readMapLogicalPath(operation, 'sourceFile', '', operationIndex, issues)
      const baseId = readRequiredString(operation, 'baseId', '', operationIndex, issues)
      return { op: 'delete_edge_declaration', sourceFile, baseId }
    }
    case 'move_item': {
      checkAllowedKeys(
        operation,
        ['op', 'kind', 'declarationId', 'sourceFile', 'targetFile'],
        '',
        operationIndex,
        issues,
      )
      let kind: 'place' | 'region' | 'edge_declaration' = 'place'
      if (
        operation.kind === 'place' ||
        operation.kind === 'region' ||
        operation.kind === 'edge_declaration'
      ) {
        kind = operation.kind
      } else {
        pushIssue(
          issues,
          operationIndex,
          'kind',
          'kind 必须是 place、region 或 edge_declaration',
        )
      }
      const declarationId = readRequiredString(operation, 'declarationId', '', operationIndex, issues)
      const sourceFile = readMapLogicalPath(operation, 'sourceFile', '', operationIndex, issues)
      const targetFile = readMapLogicalPath(operation, 'targetFile', '', operationIndex, issues)
      return { op: 'move_item', kind, declarationId, sourceFile, targetFile }
    }
    case 'update_layout': {
      checkAllowedKeys(operation, ['op', 'targetFile', 'layout'], '', operationIndex, issues)
      const targetFile = readMapLogicalPath(operation, 'targetFile', '', operationIndex, issues)
      const layoutRaw = readPlainObject(operation, 'layout', '', operationIndex, issues)
      const layout = layoutRaw
        ? validateLayoutPatch(layoutRaw, 'layout', operationIndex, issues)
        : {}
      return { op: 'update_layout', targetFile, layout }
    }
    default: {
      pushIssue(issues, operationIndex, 'op', `未知操作类型 ${op}`)
      return null
    }
  }
}

export function validateOperationShape(
  input: unknown,
  options?: { aiMode?: boolean },
): OperationValidationResult {
  const issues: OperationValidationIssue[] = []
  if (!Array.isArray(input)) {
    return { ok: false, issues: [{ path: '$', reason: '操作列表必须是数组' }] }
  }
  const aiMode = options?.aiMode === true
  const operations: Operation[] = []
  for (let i = 0; i < input.length; i += 1) {
    const raw: unknown = input[i]
    if (!isPlainObject(raw)) {
      pushIssue(issues, i, '$', '操作必须是对象')
      continue
    }
    if (aiMode) {
      collectAiForbiddenKeys(raw, '', i, issues, new WeakSet<object>())
      if (raw.op === 'delete_node') {
        pushIssue(issues, i, 'op', 'AI 操作不允许 delete_node（删除需要人类显式编辑）')
        continue
      }
    }
    const normalized = validateOperation(raw, i, issues)
    if (normalized) operations.push(normalized)
  }
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, operations }
}
