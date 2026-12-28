// AI task pack builder for Map Studio: deterministic markdown containing size-aware raw map
// file excerpts, canonical structured summaries, neighbor graph, schema and strict rules.
import { parse as parseToml } from '@iarna/toml'
import { apiError, toJsonValue } from '../../tools/map-studio/shared/contracts'
import type {
  AiPackResponse,
  ApiErrorCode,
  CompiledEdgeDto,
  EdgeDeclarationEntry,
  EdgeDeclarationRecordDto,
  JsonValue,
  MapFileDto,
  PlaceEntry,
  PlaceRecordDto,
  RegionEntry,
  RegionRecordDto,
  StudioRouteDeps,
  StudioRouteRegistrar,
} from '../../tools/map-studio/shared/contracts'
import { serializeMapDoc } from './toml-serialize'
import { discoverMods, loadModWorkspace } from './workspace'

export class AiServiceError extends Error {
  readonly status: 400 | 404 | 422
  readonly code: ApiErrorCode
  readonly details?: JsonValue
  constructor(status: 400 | 404 | 422, code: ApiErrorCode, message: string, details?: JsonValue) {
    super(message)
    this.name = 'AiServiceError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export interface AiPackContext {
  rootDir: string
}

export const SUGGESTED_FILENAME = 'map-studio-task.md'
const FULL_RAW_FILE_LIMIT = 4000
const NEIGHBOR_LIST_LIMIT = 40
const TOML_BLOCK_HEADER = /^\s*\[\[(places|regions|edges)\]\]\s*$/

const NODE_SCHEMA: Record<string, JsonValue> = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'type'],
  properties: {
    id: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    type: { type: 'string', minLength: 1 },
    tags: { type: ['array', 'null'], items: { type: 'string' } },
    parent: { type: ['string', 'null'], minLength: 1 },
    access_condition: { type: ['string', 'null'], minLength: 1 },
  },
}

const REGION_SCHEMA: Record<string, JsonValue> = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'default_entry'],
  properties: {
    id: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    type: { type: ['string', 'null'], minLength: 1 },
    tags: { type: ['array', 'null'], items: { type: 'string' } },
    parent: { type: ['string', 'null'], minLength: 1 },
    default_entry: { type: 'string', minLength: 1 },
  },
}

const EDGE_SCHEMA: Record<string, JsonValue> = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'from', 'to'],
  properties: {
    id: { type: 'string', minLength: 1 },
    from: { type: 'string', minLength: 1 },
    to: { type: 'string', minLength: 1 },
    time_cost: { type: ['integer', 'null'], minimum: 0 },
    bidirectional: { type: ['boolean', 'null'] },
    condition: { type: ['string', 'null'], minLength: 1 },
    blocked_message: { type: ['string', 'null'], minLength: 1 },
  },
}

const ZOOM_SCHEMA: Record<string, JsonValue> = {
  type: ['array', 'null'],
  minItems: 2,
  maxItems: 2,
  items: { type: 'integer' },
}

const LAYOUT_SCHEMA: Record<string, JsonValue> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    background: { type: ['string', 'null'], minLength: 1 },
    zoom_levels: { type: 'integer', minimum: 1 },
    nodes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['place'],
        properties: {
          place: { type: 'string', minLength: 1 },
          x: { type: 'number' },
          y: { type: 'number' },
          w: { type: 'number' },
          h: { type: 'number' },
          zoom: ZOOM_SCHEMA,
        },
      },
    },
    links: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['edge'],
        properties: {
          edge: { type: 'string', minLength: 1 },
          points: {
            type: 'array',
            minItems: 2,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['x', 'y'],
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
              },
            },
          },
          zoom: ZOOM_SCHEMA,
        },
      },
    },
    removeNodePlaces: { type: 'array', items: { type: 'string', minLength: 1 } },
    removeLinkEdges: { type: 'array', items: { type: 'string', minLength: 1 } },
  },
}

export const OPERATION_JSON_SCHEMA: Record<string, JsonValue> = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Map Studio Operation',
  description:
    '地图操作联合类型。AI 只能提出 upsert_place、upsert_region、upsert_edge_declaration、delete_edge_declaration、move_item、update_layout；delete_node 以及任何 confirmImpact、级联、确认、权限字段均被禁止。',
  anyOf: [
    {
      title: 'upsert_place',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'targetFile', 'place'],
      properties: {
        op: { const: 'upsert_place' },
        targetFile: { type: 'string', minLength: 1 },
        place: NODE_SCHEMA,
      },
    },
    {
      title: 'upsert_region',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'targetFile', 'region'],
      properties: {
        op: { const: 'upsert_region' },
        targetFile: { type: 'string', minLength: 1 },
        region: REGION_SCHEMA,
      },
    },
    {
      title: 'upsert_edge_declaration',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'targetFile', 'edge'],
      properties: {
        op: { const: 'upsert_edge_declaration' },
        targetFile: { type: 'string', minLength: 1 },
        edge: EDGE_SCHEMA,
      },
    },
    {
      title: 'delete_node',
      description: 'AI 禁止使用：删除节点需要人类显式编辑。',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'nodeId', 'childDisposition', 'allowEdgeCascade'],
      properties: {
        op: { const: 'delete_node' },
        nodeId: { type: 'string', minLength: 1 },
        childDisposition: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind'],
              properties: { kind: { const: 'cascade' } },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'parentId'],
              properties: {
                kind: { const: 'reparent' },
                parentId: { type: ['string', 'null'], minLength: 1 },
              },
            },
          ],
        },
        allowEdgeCascade: { type: 'boolean' },
      },
    },
    {
      title: 'delete_edge_declaration',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'sourceFile', 'baseId'],
      properties: {
        op: { const: 'delete_edge_declaration' },
        sourceFile: { type: 'string', minLength: 1 },
        baseId: { type: 'string', minLength: 1 },
      },
    },
    {
      title: 'move_item',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'kind', 'declarationId', 'sourceFile', 'targetFile'],
      properties: {
        op: { const: 'move_item' },
        kind: { enum: ['place', 'region', 'edge_declaration'] },
        declarationId: { type: 'string', minLength: 1 },
        sourceFile: { type: 'string', minLength: 1 },
        targetFile: { type: 'string', minLength: 1 },
      },
    },
    {
      title: 'update_layout',
      type: 'object',
      additionalProperties: false,
      required: ['op', 'targetFile', 'layout'],
      properties: {
        op: { const: 'update_layout' },
        targetFile: { type: 'string', minLength: 1 },
        layout: LAYOUT_SCHEMA,
      },
    },
  ],
}

const EXAMPLE_OUTPUT: Record<string, JsonValue> = {
  summary: '在城镇新建广场并连接客栈',
  operations: [
    {
      op: 'upsert_place',
      targetFile: 'maps/places/town.toml',
      place: {
        id: 'square_new',
        name: '新广场',
        type: 'outdoor',
        tags: ['town'],
        parent: 'town',
        access_condition: null,
      },
    },
    {
      op: 'upsert_edge_declaration',
      targetFile: 'maps/edges/town_edges.toml',
      edge: {
        id: 'square_new_inn',
        from: 'square_new',
        to: 'inn',
        time_cost: 5,
        bidirectional: true,
        condition: 'traveler.factions.gumu != false',
        blocked_message: null,
      },
    },
  ],
}

interface ResolvedSelection {
  selectedNodeIds: string[]
  selectedEdgeIds: string[]
  scopeId: string | null
  includeRelatedEdges: boolean
  includeDiagnostics: boolean
}

interface NodeRecord {
  kind: 'place' | 'region'
  id: string
  name: string
  type: string | null
  tags: string[]
  parent: string | null
  accessCondition: string | null
  defaultEntry: string | null
  sourceFile: string
  sourceIndex: number
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function badRequest(path: string, reason: string): never {
  throw new AiServiceError(400, 'bad_request', reason, toJsonValue({ path, reason }))
}

function validateStringArray(
  value: unknown,
  path: string,
): string[] {
  if (!Array.isArray(value)) badRequest(path, '必须是字符串数组')
  const output: string[] = []
  for (let i = 0; i < value.length; i += 1) {
    const item: unknown = value[i]
    if (typeof item !== 'string' || item.trim() === '') {
      badRequest(`${path}[${i}]`, '必须是非空字符串')
    }
    output.push(item)
  }
  return output
}

function parsePackRequest(request: unknown): {
  modName: string
  userText: string
  selection: ResolvedSelection
} {
  if (!isPlainRecord(request)) badRequest('$', '请求体必须是 JSON 对象')
  const allowedTop = ['modName', 'userText', 'selection']
  for (const key of Object.keys(request)) {
    if (!allowedTop.includes(key)) badRequest(key, `未知字段 ${key}`)
  }
  const modName = request.modName
  if (typeof modName !== 'string' || modName.trim() === '') {
    badRequest('modName', 'modName 必须是非空字符串')
  }
  const userText = request.userText
  if (typeof userText !== 'string' || userText.trim() === '') {
    badRequest('userText', 'userText 必须是非空字符串')
  }
  const selectionRaw = request.selection
  if (!isPlainRecord(selectionRaw)) badRequest('selection', 'selection 必须是对象')

  const allowedSelection = [
    'selectedNodeIds',
    'selectedEdgeIds',
    'scopeId',
    'includeRelatedEdges',
    'includeDiagnostics',
  ]
  for (const key of Object.keys(selectionRaw)) {
    if (!allowedSelection.includes(key)) {
      badRequest(`selection.${key}`, `未知字段 ${key}`)
    }
  }
  const selectedNodeIds =
    hasOwn(selectionRaw, 'selectedNodeIds') && selectionRaw.selectedNodeIds !== undefined
      ? validateStringArray(selectionRaw.selectedNodeIds, 'selection.selectedNodeIds')
      : []
  const selectedEdgeIds =
    hasOwn(selectionRaw, 'selectedEdgeIds') && selectionRaw.selectedEdgeIds !== undefined
      ? validateStringArray(selectionRaw.selectedEdgeIds, 'selection.selectedEdgeIds')
      : []

  let scopeId: string | null = null
  if (hasOwn(selectionRaw, 'scopeId') && selectionRaw.scopeId !== undefined) {
    const value = selectionRaw.scopeId
    if (value !== null && typeof value !== 'string') {
      badRequest('selection.scopeId', 'scopeId 必须是字符串或 null')
    }
    scopeId = value
  }
  if (typeof selectionRaw.includeRelatedEdges !== 'boolean') {
    badRequest('selection.includeRelatedEdges', 'includeRelatedEdges 必须是布尔值')
  }
  if (typeof selectionRaw.includeDiagnostics !== 'boolean') {
    badRequest('selection.includeDiagnostics', 'includeDiagnostics 必须是布尔值')
  }

  return {
    modName,
    userText,
    selection: {
      selectedNodeIds,
      selectedEdgeIds,
      scopeId,
      includeRelatedEdges: selectionRaw.includeRelatedEdges,
      includeDiagnostics: selectionRaw.includeDiagnostics,
    },
  }
}

function nodeRecords(
  places: readonly PlaceRecordDto[],
  regions: readonly RegionRecordDto[],
): Map<string, NodeRecord> {
  const nodes = new Map<string, NodeRecord>()
  for (const place of places) {
    nodes.set(place.id, {
      kind: 'place',
      id: place.id,
      name: place.name,
      type: place.type,
      tags: [...place.tags],
      parent: place.parent,
      accessCondition: place.access_condition,
      defaultEntry: null,
      sourceFile: place.sourceFile,
      sourceIndex: place.sourceIndex,
    })
  }
  for (const region of regions) {
    nodes.set(region.id, {
      kind: 'region',
      id: region.id,
      name: region.name,
      type: region.type,
      tags: [...region.tags],
      parent: region.parent,
      accessCondition: null,
      defaultEntry: region.default_entry,
      sourceFile: region.sourceFile,
      sourceIndex: region.sourceIndex,
    })
  }
  return nodes
}

function collectDescendants(scopeId: string, nodes: Map<string, NodeRecord>): Set<string> {
  const included = new Set<string>([scopeId])
  let changed = true
  while (changed) {
    changed = false
    for (const node of nodes.values()) {
      if (node.parent !== null && included.has(node.parent) && !included.has(node.id)) {
        included.add(node.id)
        changed = true
      }
    }
  }
  return included
}

function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '-'
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function tagList(tags: readonly string[]): string {
  return tags.length === 0 ? '-' : tags.join(', ')
}

function lockedCell(file: MapFileDto | undefined): string {
  if (!file?.locked) return '否'
  const reason = file.lockedReason ? `：${file.lockedReason}` : ''
  return `已锁定${reason}`
}

function renderContext(
  selection: ResolvedSelection,
  includedNodeIds: readonly string[],
  includedEdgeIds: readonly string[],
  diagnostics: readonly { severity: string; category: string; file: string; path: string; message: string; suggestion: string }[],
  includeDiagnostics: boolean,
): string[] {
  const lines: string[] = ['## 范围与上下文', '']
  lines.push(`- 包含节点 ID：${includedNodeIds.length > 0 ? includedNodeIds.map((id) => `\`${id}\``).join('、') : '无'}`)
  lines.push(`- 包含边 ID：${includedEdgeIds.length > 0 ? includedEdgeIds.map((id) => `\`${id}\``).join('、') : '无'}`)
  lines.push(`- 选中节点 ID：${selection.selectedNodeIds.length > 0 ? selection.selectedNodeIds.join('、') : '无'}`)
  lines.push(`- 选中边 ID：${selection.selectedEdgeIds.length > 0 ? selection.selectedEdgeIds.join('、') : '无'}`)
  lines.push(`- 作用域：${selection.scopeId ?? '无'}`)
  lines.push(`- 包含相关通道：${selection.includeRelatedEdges ? '是' : '否'}`)
  lines.push(`- 包含校验诊断：${selection.includeDiagnostics ? '是' : '否'}`)
  if (includeDiagnostics) {
    lines.push('')
    lines.push(`### 校验诊断`)
    lines.push('')
    lines.push(`校验诊断数量：${diagnostics.length}`)
    if (diagnostics.length === 0) {
      lines.push('- 无')
    } else {
      for (const item of diagnostics) {
        lines.push(
          `- [${item.severity}] [${item.category}] \`${item.file}\` \`${item.path}\`：${item.message}（建议：${item.suggestion}）`,
        )
      }
    }
  }
  return lines
}

type TomlBlockKind = 'places' | 'regions' | 'edges'

interface RawTomlBlock {
  kind: TomlBlockKind
  id: string | null
  text: string
}

interface FileSelectionSets {
  placeIds: Set<string>
  regionIds: Set<string>
  edgeIds: Set<string>
}

function splitRawBlocks(sourceText: string): RawTomlBlock[] {
  const lines = sourceText.split('\n')
  const headers: { index: number; kind: TomlBlockKind }[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const match = TOML_BLOCK_HEADER.exec(lines[index].replace(/\r$/, ''))
    if (match) headers.push({ index, kind: match[1] as TomlBlockKind })
  }
  if (headers.length === 0) return []
  const starts = headers.map((header) => {
    let start = header.index
    let cursor = header.index - 1
    while (cursor >= 0) {
      const candidate = lines[cursor].replace(/\r$/, '')
      if (/^\s*#/.test(candidate)) {
        start = cursor
        cursor -= 1
        continue
      }
      break
    }
    return start
  })
  const blocks: RawTomlBlock[] = []
  for (let index = 0; index < headers.length; index += 1) {
    const start = starts[index]
    const end = index + 1 < headers.length ? starts[index + 1] : lines.length
    const text = lines.slice(start, end).join('\n').replace(/\s+$/, '')
    if (text.trim() === '') continue
    blocks.push({ kind: headers[index].kind, id: extractBlockId(text, headers[index].kind), text })
  }
  return blocks
}

function extractBlockId(blockText: string, kind: TomlBlockKind): string | null {
  try {
    const parsed: unknown = parseToml(blockText)
    if (isPlainRecord(parsed)) {
      const entries = parsed[kind]
      if (Array.isArray(entries) && entries.length > 0) {
        const first: unknown = entries[0]
        if (isPlainRecord(first) && typeof first.id === 'string') return first.id
      }
    }
  } catch {
    // Fall through to exact line parsing for legacy/non-standard TOML blocks.
  }
  for (const rawLine of blockText.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    const doubleQuoted = /^\s*id\s*=\s*("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/.exec(line)
    if (doubleQuoted) {
      try {
        const value: unknown = JSON.parse(doubleQuoted[1])
        if (typeof value === 'string') return value
      } catch {
        // Keep scanning for a single-quoted id line.
      }
    }
    const singleQuoted = /^\s*id\s*=\s*'([^']*)'\s*(?:#.*)?$/.exec(line)
    if (singleQuoted) return singleQuoted[1]
  }
  return null
}

function renderTomlFence(content: string): string[] {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const body = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  let longestBacktickRun = 0
  for (const match of body.matchAll(/`+/g)) {
    longestBacktickRun = Math.max(longestBacktickRun, match[0].length)
  }
  const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1))
  return [`${fence}toml`, body, fence]
}

function canonicalPlaceSnippet(node: NodeRecord): string {
  const entry: PlaceEntry = {
    id: node.id,
    name: node.name,
    type: node.type ?? '',
    tags: [...node.tags],
    parent: node.parent,
    access_condition: node.accessCondition,
  }
  return serializeMapDoc({ kind: 'places', entries: [entry] }).trimEnd()
}

function canonicalRegionSnippet(node: NodeRecord): string {
  const entry: RegionEntry = {
    id: node.id,
    name: node.name,
    type: node.type,
    tags: [...node.tags],
    parent: node.parent,
    default_entry: node.defaultEntry ?? '',
  }
  return serializeMapDoc({ kind: 'regions', entries: [entry] }).trimEnd()
}

function canonicalEdgeSnippet(declaration: EdgeDeclarationRecordDto): string {
  const entry: EdgeDeclarationEntry = {
    id: declaration.id,
    from: declaration.from,
    to: declaration.to,
    time_cost: declaration.time_cost,
    bidirectional: declaration.bidirectional,
    condition: declaration.condition,
    blocked_message: declaration.blocked_message,
  }
  return serializeMapDoc({ kind: 'edges', entries: [entry] }).trimEnd()
}

function fileSelectionSets(
  includedNodes: readonly NodeRecord[],
  declarations: readonly EdgeDeclarationRecordDto[],
): Map<string, FileSelectionSets> {
  const byFile = new Map<string, FileSelectionSets>()
  const getEntry = (file: string): FileSelectionSets => {
    let entry = byFile.get(file)
    if (!entry) {
      entry = { placeIds: new Set<string>(), regionIds: new Set<string>(), edgeIds: new Set<string>() }
      byFile.set(file, entry)
    }
    return entry
  }
  for (const node of includedNodes) {
    const entry = getEntry(node.sourceFile)
    if (node.kind === 'place') entry.placeIds.add(node.id)
    else entry.regionIds.add(node.id)
  }
  for (const declaration of declarations) {
    getEntry(declaration.sourceFile).edgeIds.add(declaration.id)
  }
  return byFile
}

function renderRawFiles(
  files: readonly MapFileDto[],
  includedNodes: readonly NodeRecord[],
  declarations: readonly EdgeDeclarationRecordDto[],
): string[] {
  const lines: string[] = ['## 原始文件原文（小文件全文）与相关条目原文片段', '']
  if (files.length === 0) {
    lines.push('（无相关地图文件）')
    return lines
  }
  const selectionsByFile = fileSelectionSets(includedNodes, declarations)
  for (const file of files) {
    const locked = file.locked
      ? `【已锁定${file.lockedReason ? `：${file.lockedReason}` : ''}】`
      : ''
    if (file.originalText.length <= FULL_RAW_FILE_LIMIT) {
      lines.push(`### ${file.file}（原始文件原文，小文件全文）${locked}`)
      lines.push('')
      lines.push(...renderTomlFence(file.originalText))
      lines.push('')
      continue
    }

    lines.push(`### ${file.file}（相关条目原文片段）${locked}`)
    lines.push('')
    lines.push('> 文件较大，仅摘录所选条目原文以节省上下文')
    lines.push('')

    const selection = selectionsByFile.get(file.file) ?? {
      placeIds: new Set<string>(),
      regionIds: new Set<string>(),
      edgeIds: new Set<string>(),
    }
    const matched = {
      places: new Set<string>(),
      regions: new Set<string>(),
      edges: new Set<string>(),
    }
    const excerpts: string[] = []
    for (const block of splitRawBlocks(file.originalText)) {
      if (block.id === null) continue
      const target =
        block.kind === 'places'
          ? selection.placeIds
          : block.kind === 'regions'
            ? selection.regionIds
            : selection.edgeIds
      if (!target.has(block.id)) continue
      matched[block.kind].add(block.id)
      excerpts.push(block.text)
    }

    const fallbacks: string[] = []
    for (const node of includedNodes) {
      if (node.sourceFile !== file.file) continue
      const kindKey = node.kind === 'place' ? 'places' : 'regions'
      if (matched[kindKey].has(node.id)) continue
      fallbacks.push(node.kind === 'place' ? canonicalPlaceSnippet(node) : canonicalRegionSnippet(node))
    }
    for (const declaration of declarations) {
      if (declaration.sourceFile !== file.file) continue
      if (matched.edges.has(declaration.id)) continue
      fallbacks.push(canonicalEdgeSnippet(declaration))
    }

    const sections = [...excerpts]
    if (fallbacks.length > 0) {
      sections.push('# 规范回退片段：以下选中条目未匹配到原文块，由当前规范条目生成')
      sections.push(...fallbacks)
    }
    if (sections.length === 0) {
      lines.push('（未找到所选条目的原文块）')
      lines.push('')
      continue
    }
    lines.push(...renderTomlFence(sections.join('\n\n')))
    lines.push('')
  }
  return lines
}

function renderStructuredSummary(
  nodes: readonly NodeRecord[],
  declarations: readonly EdgeDeclarationRecordDto[],
  defaultEdgeTimeCost: number,
  mapFilesByRepo: Map<string, MapFileDto>,
): string[] {
  const lines: string[] = ['## 规范结构化摘要', '']
  lines.push(`默认有效耗时：${defaultEdgeTimeCost}`)
  lines.push('')
  lines.push('### 节点（按 ID 排序）')
  lines.push('')
  lines.push(
    '| ID | 类型 | 名称 | type | tags | parent | 来源文件 | access_condition | default_entry | 锁定 |',
  )
  lines.push('|---|---|---|---|---|---|---|---|---|---|')
  if (nodes.length === 0) {
    lines.push('| - | - | - | - | - | - | - | - | - | - |')
  } else {
    for (const node of nodes) {
      lines.push(
        `| ${cell(node.id)} | ${cell(node.kind)} | ${cell(node.name)} | ${cell(node.type)} | ${cell(tagList(node.tags))} | ${cell(node.parent)} | ${cell(node.sourceFile)} | ${cell(node.accessCondition)} | ${cell(node.defaultEntry)} | ${lockedCell(mapFilesByRepo.get(node.sourceFile))} |`,
      )
    }
  }
  lines.push('')
  lines.push('### 边声明（按 base id 排序）')
  lines.push('')
  lines.push(
    '| base id | 展开 ID | from | to | 原始 time_cost | 有效耗时 | bidirectional | condition | blocked_message | 来源文件 | 锁定 |',
  )
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|')
  if (declarations.length === 0) {
    lines.push('| - | - | - | - | - | - | - | - | - | - | - |')
  } else {
    for (const declaration of declarations) {
      const rawCost = declaration.time_cost === null ? '默认' : String(declaration.time_cost)
      const effectiveCost = declaration.time_cost ?? defaultEdgeTimeCost
      lines.push(
        `| ${cell(declaration.id)} | ${cell(declaration.expandedEdgeIds.join(', '))} | ${cell(declaration.from)} | ${cell(declaration.to)} | ${cell(rawCost)} | ${cell(effectiveCost)} | ${cell(declaration.bidirectional ? 'true' : 'false')} | ${cell(declaration.condition)} | ${cell(declaration.blocked_message)} | ${cell(declaration.sourceFile)} | ${lockedCell(mapFilesByRepo.get(declaration.sourceFile))} |`,
      )
    }
  }
  lines.push('')
  return lines
}

function edgeDetails(edge: CompiledEdgeDto): string {
  return `timeCost=${edge.timeCost}，declarationId=${edge.declarationId}，direction=${edge.direction}，condition=${edge.condition ?? '无'}，blockedMessage=${edge.blockedMessage ?? '无'}`
}

function dedupeEdgesById(edges: readonly CompiledEdgeDto[]): CompiledEdgeDto[] {
  const seen = new Set<string>()
  const result: CompiledEdgeDto[] = []
  for (const edge of edges) {
    if (seen.has(edge.id)) continue
    seen.add(edge.id)
    result.push(edge)
  }
  return result
}

function appendNeighborLines(
  lines: string[],
  edges: readonly CompiledEdgeDto[],
  format: (edge: CompiledEdgeDto) => string,
): void {
  if (edges.length === 0) {
    lines.push('  - 无')
    return
  }
  for (const edge of edges.slice(0, NEIGHBOR_LIST_LIMIT)) {
    lines.push(`  - ${format(edge)}`)
  }
  if (edges.length > NEIGHBOR_LIST_LIMIT) {
    lines.push(`  - …其余 ${edges.length - NEIGHBOR_LIST_LIMIT} 条见规范摘要`)
  }
}

function renderNeighbors(
  nodes: readonly NodeRecord[],
  declarations: readonly EdgeDeclarationRecordDto[],
  compiledEdges: readonly CompiledEdgeDto[],
): string[] {
  const lines: string[] = ['## 邻接摘要', '']
  if (nodes.length === 0) {
    lines.push('### 节点')
    lines.push('')
    lines.push('（无）')
  }
  for (const node of nodes) {
    lines.push(`### 节点 ${node.id}（${node.kind}，${node.name}）`)
    lines.push('')
    lines.push(`- parent：${node.parent ?? '无'}`)
    if (node.kind === 'region') lines.push(`- region default_entry：${node.defaultEntry ?? '无'}`)
    if (node.kind === 'place') lines.push(`- place access_condition：${node.accessCondition ?? '无'}`)
    lines.push(`- 来源文件：${node.sourceFile}`)
    const outgoing = dedupeEdgesById(compiledEdges.filter((edge) => edge.from === node.id))
    const incoming = dedupeEdgesById(compiledEdges.filter((edge) => edge.to === node.id))
    lines.push('- 出边（compiled）：')
    appendNeighborLines(lines, outgoing, (edge) => `${edge.id} → ${edge.to}（${edgeDetails(edge)}）`)
    lines.push('- 入边（compiled）：')
    appendNeighborLines(lines, incoming, (edge) => `${edge.id} ← ${edge.from}（${edgeDetails(edge)}）`)
    lines.push('')
  }
  lines.push('### 包含的边声明（compiled 展开方向）')
  lines.push('')
  if (declarations.length === 0) {
    lines.push('（无）')
  } else {
    for (const declaration of declarations) {
      lines.push(`#### ${declaration.id}`)
      lines.push('')
      const expanded = new Set(declaration.expandedEdgeIds)
      const related = dedupeEdgesById(
        compiledEdges.filter((edge) => edge.declarationId === declaration.id || expanded.has(edge.id)),
      ).sort((a, b) => compareStrings(a.id, b.id))
      if (related.length === 0) {
        lines.push('- 无已编译方向')
      } else {
        for (const edge of related) {
          lines.push(`- ${edge.id}: ${edge.from} → ${edge.to}（${edgeDetails(edge)}）`)
        }
      }
      lines.push('')
    }
  }
  return lines
}

function renderRules(): string[] {
  const schemaJson = JSON.stringify(OPERATION_JSON_SCHEMA, null, 2) ?? ''
  const exampleJson = JSON.stringify(EXAMPLE_OUTPUT, null, 2) ?? ''
  return [
    '## 操作规则与 DTO',
    '',
    '1. **place 与 region 的区别**：place 是具体地点，没有 default_entry；region 是区域，必须有 default_entry。region 的 default_entry 必须属于该 region（默认入口 place 必须存在，且其 parent 祖先链包含该 region）。',
    '2. **parent 不创建通路**：`parent` 只表示层级归属，不会在节点之间生成可通行的边；通路必须显式用边声明表达。',
    '3. **边端点**：边的 `from` 与 `to` 必须是已存在的 place，不能指向 region。',
    '4. **bidirectional 简写**：`bidirectional: true` 会展开为 `<id>:forward` 与 `<id>:reverse` 两个方向；单向边保持 base id。引用边时可以使用 base id 或展开 ID。',
    '5. **ID 规范**：使用稳定、可读的英文/拼音 ID（例如 `square`、`inn`），不要使用随机 ID 或纯中文 ID。',
    '6. **time_cost**：必须是非负整数或省略/null，允许 0；省略时使用默认有效耗时。',
    '7. **条件字段域**：`condition` / `access_condition` 是合法字符串，可使用 `traveler.id`、`traveler.factions.<slug>`（值必须是非空字符串或 `!= false`）、`player.*`、`origin.*`、`destination.*`、`game.time.*`。合法条件字符串不是确认/权限标记。',
    '8. **锁定文件**：锁定（locked）文件不可更改；不要对锁定文件提出任何操作。',
    '9. **摘要权威性与原文参考**：规范结构化摘要与邻接摘要为权威依据（精确且完整）；重写文件后注释与格式可能被规范化为标准 TOML（canonicalized）。原始文件原文（小文件全文）与相关条目原文片段仅用于参考上下文，不得据此修改或复制规范摘要未包含的其他条目。',
    '10. **upsert 完整替换语义**：`upsert_place` / `upsert_region` / `upsert_edge_declaration` 是完整替换语义；省略的可选字段或 `null` 会清空既有值。',
    '11. **禁止确认字段**：禁止 `confirmImpact`；禁止任何 cascade / confirmation / permission 类确认字段（如 `confirm`、`confirmation`、`cascadeChildren`、`allowEdgeCascade`、`permission`、`permissions`、`force`）。',
    '12. **禁止删除节点**：禁止 `delete_node`；AI 只能提出 `upsert_place`、`upsert_region`、`upsert_edge_declaration`、`delete_edge_declaration`、`move_item`、`update_layout`。',
    '13. **不要编造占位内容**：不要创建职业、工作地点、娱乐地点等非地图占位记录，也不要发明任何未在 DTO 中定义的字段。',
    '14. **返回格式**：只返回 `{ "summary"?: string, "operations": Operation[] }` 形式的纯 JSON 对象，不要附带其他字段或额外说明。',
    '',
    '### Operation JSON Schema',
    '',
    '```json',
    schemaJson,
    '```',
    '',
    '### 示例对象',
    '',
    '```json',
    exampleJson,
    '```',
    '',
  ]
}

function renderForbidden(): string[] {
  return [
    '## 禁止事项',
    '',
    '- 不得直接写文件或修改磁盘；只能返回操作 JSON，由 Map Studio 预览并经人类确认后应用。',
    '- 不得修改非地图数据（meta、角色、职业、工作地点、娱乐地点、插件配置等）。',
    '- 不得发明字段、权限、条件域或确认/级联标记，不得输出 `confirmImpact` 或任何 cascade / confirmation / permission 字段。',
    '- 不得输出 `delete_node`。',
    '- 不得输出多个 JSON 代码块，也不得在最终 JSON 前后添加说明文字或额外内容。',
    '- 不得编造职业、工作地点等非地图占位内容。',
    '',
  ]
}

function renderOutputFormat(): string[] {
  return [
    '## 输出格式',
    '',
    '只输出一个 JSON 对象，结构为 `{ "summary"?: string, "operations": Operation[] }`；`summary` 可选，必须为字符串，`operations` 为操作数组。',
    '',
    '```json',
    JSON.stringify(EXAMPLE_OUTPUT, null, 2) ?? '',
    '```',
    '',
  ]
}

export async function buildAiPack(
  request: unknown,
  context: AiPackContext,
): Promise<AiPackResponse> {
  const parsed = parsePackRequest(request)
  const mod = discoverMods(context.rootDir).find((item) => item.modName === parsed.modName)
  if (!mod) {
    throw new AiServiceError(404, 'not_found', `模组不存在：${parsed.modName}`)
  }
  const loaded = await loadModWorkspace(context.rootDir, parsed.modName)
  const workspace = loaded.workspace
  const nodes = nodeRecords(workspace.places, workspace.regions)

  const includedNodeSet = new Set<string>()
  for (const id of parsed.selection.selectedNodeIds) {
    if (nodes.has(id)) includedNodeSet.add(id)
  }
  if (parsed.selection.scopeId !== null) {
    const scopeId = parsed.selection.scopeId
    if (!nodes.has(scopeId)) {
      badRequest('selection.scopeId', '作用域节点不存在')
    }
    for (const id of collectDescendants(scopeId, nodes)) includedNodeSet.add(id)
  }
  const includedNodeIds = [...includedNodeSet].sort(compareStrings)

  const declarationKey = (declaration: EdgeDeclarationRecordDto): string =>
    `${declaration.sourceFile}\u0000${declaration.id}`
  const resolvedEdges = new Map<string, EdgeDeclarationRecordDto>()
  for (const rawId of parsed.selection.selectedEdgeIds) {
    for (const declaration of workspace.edgeDeclarations) {
      if (declaration.id === rawId || declaration.expandedEdgeIds.includes(rawId)) {
        resolvedEdges.set(declarationKey(declaration), declaration)
      }
    }
  }
  if (parsed.selection.includeRelatedEdges) {
    for (const declaration of workspace.edgeDeclarations) {
      const touchesIncluded =
        includedNodeSet.has(declaration.from) || includedNodeSet.has(declaration.to)
      const selectedExpanded = declaration.expandedEdgeIds.some((id) =>
        parsed.selection.selectedEdgeIds.includes(id),
      )
      if (touchesIncluded || selectedExpanded) {
        resolvedEdges.set(declarationKey(declaration), declaration)
      }
    }
  }
  const declarations = [...resolvedEdges.values()].sort((a, b) => {
    const byId = compareStrings(a.id, b.id)
    if (byId !== 0) return byId
    const byFile = compareStrings(a.sourceFile, b.sourceFile)
    if (byFile !== 0) return byFile
    return a.sourceIndex - b.sourceIndex
  })
  const includedEdgeIds = [...new Set(declarations.flatMap((declaration) => declaration.expandedEdgeIds))].sort(
    compareStrings,
  )

  const mapFilesByRepo = new Map<string, MapFileDto>()
  for (const file of workspace.mapFiles) mapFilesByRepo.set(file.file, file)

  const sourceFileSet = new Set<string>()
  for (const id of includedNodeIds) {
    const node = nodes.get(id)
    if (node) sourceFileSet.add(node.sourceFile)
  }
  for (const declaration of declarations) sourceFileSet.add(declaration.sourceFile)
  const rawFiles: MapFileDto[] = []
  for (const repoFile of [...sourceFileSet].sort(compareStrings)) {
    const dto = mapFilesByRepo.get(repoFile)
    if (dto) rawFiles.push(dto)
  }

  const includedNodes = includedNodeIds
    .map((id) => nodes.get(id))
    .filter((node): node is NodeRecord => node !== undefined)

  const lines: string[] = []
  lines.push('# Map Studio AI 任务包')
  lines.push('')
  lines.push(`- 目标模组：${workspace.modName}`)
  lines.push(`- 显示名称：${workspace.displayLabel}`)
  lines.push(
    `- 上下文大小提示：已按条目精确截取大文件内容以节省 token（选中 ${includedNodeIds.length} 个节点、${declarations.length} 条边声明）`,
  )
  lines.push('')
  lines.push('## 用户原话')
  lines.push('')
  lines.push(parsed.userText)
  lines.push('')
  lines.push(
    ...renderContext(
      parsed.selection,
      includedNodeIds,
      includedEdgeIds,
      workspace.diagnostics,
      parsed.selection.includeDiagnostics,
    ),
  )
  lines.push('')
  lines.push(...renderRawFiles(rawFiles, includedNodes, declarations))
  lines.push(...renderStructuredSummary(includedNodes, declarations, loaded.defaultEdgeTimeCost, mapFilesByRepo))
  lines.push(...renderNeighbors(includedNodes, declarations, workspace.compiled.edges))
  lines.push(...renderRules())
  lines.push(...renderForbidden())
  lines.push(...renderOutputFormat())

  const markdown = lines.join('\n')
  return {
    ok: true,
    markdown,
    suggestedFilename: SUGGESTED_FILENAME,
    includedNodeIds,
    includedEdgeIds,
  }
}

export function registerAiPackRoute(registrar: StudioRouteRegistrar, deps: StudioRouteDeps): void {
  registrar.register('POST', '/api/studio/ai/pack', async (request) => {
    try {
      const pack = await buildAiPack(request.body, { rootDir: deps.rootDir })
      return { status: 200, body: pack }
    } catch (error) {
      if (error instanceof AiServiceError) {
        return {
          status: error.status,
          body: apiError(
            error.code,
            error.message,
            error.details !== undefined ? toJsonValue(error.details) : undefined,
          ),
        }
      }
      throw error
    }
  })
}
