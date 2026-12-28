// TOML 地点/区域/边/布局的纯编译与校验（owner: map-system）。
// 不修改 mod，不依赖运行期状态；所有诊断显式携带文件、路径、原因与修复建议。
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import { MapCatalog } from './catalog'
import { NavigationGraph } from './graph'
import type {
  CompileMapOptions,
  CompileResult,
  CompiledMap,
  EdgeDef,
  MapDiagnostic,
  MapLayoutDef,
  MapLayoutLinkDef,
  MapLayoutNodeDef,
  MapNodeDef,
  PlaceDef,
  RegionDef,
} from './model'

const PLACE_FIELDS: ReadonlySet<string> = new Set(['id', 'name', 'type', 'tags', 'parent', 'access_condition'])
const REGION_FIELDS: ReadonlySet<string> = new Set(['id', 'name', 'type', 'tags', 'parent', 'default_entry'])
const EDGE_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'from',
  'to',
  'time_cost',
  'bidirectional',
  'condition',
  'blocked_message',
])
const LAYOUT_TOP_FIELDS: ReadonlySet<string> = new Set(['layout'])
const LAYOUT_FIELDS: ReadonlySet<string> = new Set(['background', 'zoom_levels', 'nodes', 'links'])
const LAYOUT_NODE_FIELDS: ReadonlySet<string> = new Set(['place', 'x', 'y', 'w', 'h', 'zoom'])
const LAYOUT_LINK_FIELDS: ReadonlySet<string> = new Set(['edge', 'points', 'zoom'])
const POINT_FIELDS: ReadonlySet<string> = new Set(['x', 'y'])
const LEGACY_PLACE_FIELDS: ReadonlySet<string> = new Set(['exits', 'edges', 'connections', 'neighbors'])

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pushError(diagnostics: MapDiagnostic[], file: string, path: string, message: string, suggestion: string): void {
  diagnostics.push({ severity: 'error', file, path, message, suggestion })
}

function readTimeCost(
  raw: unknown,
  file: string,
  path: string,
  fallback: number,
  diagnostics: MapDiagnostic[],
): number | null {
  if (raw === undefined) return fallback
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    pushError(diagnostics, file, path, `time_cost 必须是非负整数，收到 ${String(raw)}`, '改为 >= 0 的整数（分钟）')
    return null
  }
  return raw
}

function requireString(
  raw: unknown,
  field: string,
  file: string,
  path: string,
  diagnostics: MapDiagnostic[],
): string | null {
  if (raw === undefined) {
    pushError(diagnostics, file, path, `缺少必填字段 '${field}'`, `补写 ${field} = "..."`)
    return null
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    pushError(diagnostics, file, path, `${field} 必须是非空字符串，收到 ${String(raw)}`, `将 ${field} 改为非空字符串`)
    return null
  }
  return raw
}

function expandEdge(
  raw: Record<string, unknown>,
  file: string,
  index: number,
  defaultCost: number,
  diagnostics: MapDiagnostic[],
): EdgeDef[] {
  const path = `edges[${index}]`
  const id = requireString(raw.id, 'id', file, `${path}.id`, diagnostics)
  const from = requireString(raw.from, 'from', file, `${path}.from`, diagnostics)
  const to = requireString(raw.to, 'to', file, `${path}.to`, diagnostics)
  const timeCost = readTimeCost(raw.time_cost, file, `${path}.time_cost`, defaultCost, diagnostics)
  if (raw.bidirectional !== undefined && typeof raw.bidirectional !== 'boolean') {
    pushError(diagnostics, file, `${path}.bidirectional`, 'bidirectional 必须是 boolean', '改为 true 或删除该字段')
  }
  const bidirectional = raw.bidirectional === true
  const condition = typeof raw.condition === 'string' && raw.condition.trim() !== '' ? raw.condition : undefined
  if (raw.condition !== undefined && condition === undefined) {
    pushError(diagnostics, file, `${path}.condition`, 'condition 必须是非空字符串', '删除该字段或写合法条件表达式')
  }
  const blockedMessage = typeof raw.blocked_message === 'string' && raw.blocked_message.trim() !== ''
    ? raw.blocked_message
    : undefined
  if (raw.blocked_message !== undefined && blockedMessage === undefined) {
    pushError(diagnostics, file, `${path}.blocked_message`, 'blocked_message 必须是非空字符串', '删除该字段或写失败提示文本')
  }
  if (id === null || from === null || to === null || timeCost === null) return []
  if (raw.condition !== undefined && condition === undefined) return []
  if (raw.blocked_message !== undefined && blockedMessage === undefined) return []
  const extra = { ...(condition ? { condition } : {}), ...(blockedMessage ? { blockedMessage } : {}) }
  if (!bidirectional) return [{ id, from, to, timeCost, ...extra, file }]
  return [
    { id: `${id}:forward`, from, to, timeCost, ...extra, file },
    { id: `${id}:reverse`, from: to, to: from, timeCost, ...extra, file },
  ]
}

function reportUnknownTopLevel(
  data: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  file: string,
  diagnostics: MapDiagnostic[],
): void {
  for (const key of Object.keys(data).sort(compareIds)) {
    if (allowed.has(key)) continue
    const path = key.trim() === '' ? '<root>' : key
    pushError(
      diagnostics,
      file,
      path,
      `未知顶层键 '${key}'`,
      `删除 ${path} 或改用受支持的顶层键：${[...allowed].join(', ')}`,
    )
  }
}

function reportUnknownFields(
  raw: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  file: string,
  pathPrefix: string,
  diagnostics: MapDiagnostic[],
  kind: 'place' | 'region' | 'edge' | 'layout' | 'node' | 'link' | 'point',
): void {
  for (const key of Object.keys(raw).sort(compareIds)) {
    if (allowed.has(key)) continue
    const path = `${pathPrefix}.${key}`
    let suggestion = `删除未知字段 '${key}'；允许的字段：${[...allowed].join(', ')}`
    if (kind === 'place' && LEGACY_PLACE_FIELDS.has(key)) {
      suggestion = `删除 ${path}，改用 maps/edges/*.toml 的 [[edges]] 显式声明通道`
    }
    pushError(diagnostics, file, path, `未知字段 '${key}'`, suggestion)
  }
}

function readTags(
  raw: Record<string, unknown>,
  file: string,
  pathPrefix: string,
  diagnostics: MapDiagnostic[],
): string[] {
  const value = raw.tags
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    pushError(diagnostics, file, `${pathPrefix}.tags`, 'tags 必须是字符串数组', '写为 tags = ["tag1", "tag2"] 或省略该字段')
    return []
  }
  const tags: string[] = []
  value.forEach((item, index) => {
    if (typeof item !== 'string') {
      pushError(
        diagnostics,
        file,
        `${pathPrefix}.tags[${index}]`,
        `tags 第 ${index + 1} 项必须是字符串，收到 ${String(item)}`,
        '将 tags 的所有元素改为字符串',
      )
      return
    }
    tags.push(item)
  })
  return tags
}

function readParent(
  raw: Record<string, unknown>,
  file: string,
  pathPrefix: string,
  diagnostics: MapDiagnostic[],
): string | null {
  const value = raw.parent
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.trim() === '') {
    pushError(
      diagnostics,
      file,
      `${pathPrefix}.parent`,
      `parent 必须是非空字符串或省略，收到 ${String(value)}`,
      '改写为已存在的 place/region id，或删除该字段',
    )
    return null
  }
  return value
}

function checkConditionExpression(
  expression: string,
  options: CompileMapOptions,
  file: string,
  path: string,
  diagnostics: MapDiagnostic[],
): boolean {
  if (!options.validateCondition) return true
  const check = options.validateCondition(expression)
  if (check.ok) return true
  const message = check.message && check.message.trim() !== ''
    ? check.message
    : `条件表达式不合法：${expression}`
  const suggestion = check.suggestion && check.suggestion.trim() !== ''
    ? check.suggestion
    : '修正条件表达式中的语法或字段引用'
  pushError(diagnostics, file, path, message, suggestion)
  return false
}

interface NodeDeclaration {
  def: MapNodeDef
  file: string
  entryPath: string
  excluded: boolean
}

function parsePlaceEntry(
  raw: Record<string, unknown>,
  file: string,
  index: number,
  options: CompileMapOptions,
  diagnostics: MapDiagnostic[],
): NodeDeclaration | null {
  const entryPath = `places[${index}]`
  reportUnknownFields(raw, PLACE_FIELDS, file, entryPath, diagnostics, 'place')
  const id = requireString(raw.id, 'id', file, `${entryPath}.id`, diagnostics)
  const name = requireString(raw.name, 'name', file, `${entryPath}.name`, diagnostics)
  const type = requireString(raw.type, 'type', file, `${entryPath}.type`, diagnostics)
  const tags = readTags(raw, file, entryPath, diagnostics)
  const parent = readParent(raw, file, entryPath, diagnostics)
  let accessCondition: string | undefined
  let excluded = false
  if (raw.access_condition !== undefined) {
    if (typeof raw.access_condition !== 'string' || raw.access_condition.trim() === '') {
      pushError(
        diagnostics,
        file,
        `${entryPath}.access_condition`,
        'access_condition 必须是非空字符串',
        '删除该字段或写合法条件表达式',
      )
      excluded = true
    } else {
      accessCondition = raw.access_condition
      if (!checkConditionExpression(accessCondition, options, file, `${entryPath}.access_condition`, diagnostics)) {
        excluded = true
      }
    }
  }
  if (id === null || name === null || type === null) return null
  const def: PlaceDef = {
    kind: 'place',
    id,
    name,
    type,
    tags,
    parent,
    ...(accessCondition !== undefined ? { accessCondition } : {}),
    file,
  }
  return { def, file, entryPath, excluded }
}

function parseRegionEntry(
  raw: Record<string, unknown>,
  file: string,
  index: number,
  diagnostics: MapDiagnostic[],
): NodeDeclaration | null {
  const entryPath = `regions[${index}]`
  reportUnknownFields(raw, REGION_FIELDS, file, entryPath, diagnostics, 'region')
  const id = requireString(raw.id, 'id', file, `${entryPath}.id`, diagnostics)
  const name = requireString(raw.name, 'name', file, `${entryPath}.name`, diagnostics)
  const defaultEntry = requireString(raw.default_entry, 'default_entry', file, `${entryPath}.default_entry`, diagnostics)
  const tags = readTags(raw, file, entryPath, diagnostics)
  const parent = readParent(raw, file, entryPath, diagnostics)
  let type: string | undefined
  if (raw.type !== undefined) {
    if (typeof raw.type === 'string' && raw.type.trim() !== '') type = raw.type
    else {
      pushError(
        diagnostics,
        file,
        `${entryPath}.type`,
        `region 的 type 必须是非空字符串，收到 ${String(raw.type)}`,
        '删除该字段或写非空类型名',
      )
    }
  }
  if (id === null || name === null || defaultEntry === null) return null
  const def: RegionDef = {
    kind: 'region',
    id,
    name,
    ...(type !== undefined ? { type } : {}),
    tags,
    parent,
    defaultEntry,
    file,
  }
  return { def, file, entryPath, excluded: false }
}

function parseSafe(
  file: string,
  raw: string,
  diagnostics: MapDiagnostic[],
): Record<string, unknown> | null {
  try {
    const parsed = parseFile(file, raw)
    if (!isPlainRecord(parsed)) {
      pushError(diagnostics, file, '<root>', 'TOML 根必须是表', '将文件改为 TOML 表结构（如 [[places]]）')
      return null
    }
    return parsed
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const message = reason.startsWith('TOML 解析失败') ? reason : `TOML 解析失败：${reason}`
    pushError(diagnostics, file, '<root>', message, '检查并修正该文件的 TOML 语法')
    return null
  }
}

function collectFiles(rawTomlMap: RawTomlMap, modName: string, category: string): string[] {
  const prefix = `/mods/${modName}/maps/${category}/`
  return Object.keys(rawTomlMap)
    .filter(path => path.startsWith(prefix) && path.endsWith('.toml'))
    .sort(compareIds)
}

function reportLegacyMapPaths(rawTomlMap: RawTomlMap, modName: string, diagnostics: MapDiagnostic[]): void {
  interface LegacyEntry { file: string; suggestion: string; message: string }
  const prefix = `/mods/${modName}/maps/`
  const entries: LegacyEntry[] = []
  for (const file of Object.keys(rawTomlMap)) {
    if (!file.startsWith(prefix)) continue
    if (file.startsWith(`${prefix}locations/`) && file.endsWith('.toml')) {
      entries.push({
        file,
        message: '旧地图路径 maps/locations/*.toml 已停用，不再加载',
        suggestion: '将地点迁移到 maps/places/（区域改放 maps/regions/）；所有通行改由 maps/edges/*.toml 显式声明',
      })
    } else if (file.startsWith(`${prefix}graph/`) && file.endsWith('.toml')) {
      entries.push({
        file,
        message: '旧地图路径 maps/graph/*.toml 已停用，不再加载',
        suggestion: '将边迁移到 maps/edges/*.toml，并为每条边声明全局唯一 id（双向边用 bidirectional = true）',
      })
    } else if (file.startsWith(`${prefix}layout/`) && file.endsWith('.json')) {
      entries.push({
        file,
        message: '旧布局路径 maps/layout/*.json 已停用，不再加载',
        suggestion: '将视觉布局迁移到 maps/layout/*.toml（[layout] 段 + [[layout.nodes]] / [[layout.links]]）',
      })
    }
  }
  entries.sort((a, b) => compareIds(a.file, b.file))
  for (const entry of entries) {
    pushError(diagnostics, entry.file, '<root>', entry.message, entry.suggestion)
  }
}

function resolveDefaultEdgeCost(
  options: CompileMapOptions,
  modName: string,
  diagnostics: MapDiagnostic[],
): number {
  const raw = options.defaultEdgeTimeCost
  if (raw === undefined) return 10
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw
  pushError(
    diagnostics,
    `/mods/${modName}/move.toml`,
    'move.edge_default_time_cost',
    `defaultEdgeTimeCost 必须是非负整数，收到 ${String(raw)}，已回退为 10`,
    '将 move.toml 的 edge_default_time_cost 改为 >= 0 的整数',
  )
  return 10
}

function parseDeclarations(
  rawTomlMap: RawTomlMap,
  modName: string,
  options: CompileMapOptions,
  diagnostics: MapDiagnostic[],
): NodeDeclaration[] {
  const declarations: NodeDeclaration[] = []

  for (const file of collectFiles(rawTomlMap, modName, 'places')) {
    const data = parseSafe(file, rawTomlMap[file], diagnostics)
    if (!data) continue
    reportUnknownTopLevel(data, new Set(['places']), file, diagnostics)
    if (data.places === undefined) continue
    if (!Array.isArray(data.places)) {
      pushError(diagnostics, file, 'places', 'places 必须是 [[places]] 表数组', '改写为 [[places]] 条目')
      continue
    }
    data.places.forEach((entry, index) => {
      if (!isPlainRecord(entry)) {
        pushError(diagnostics, file, `places[${index}]`, '地点条目必须是表（[[places]]）', '改写为 [[places]] 表')
        return
      }
      const declaration = parsePlaceEntry(entry, file, index, options, diagnostics)
      if (declaration) declarations.push(declaration)
    })
  }

  for (const file of collectFiles(rawTomlMap, modName, 'regions')) {
    const data = parseSafe(file, rawTomlMap[file], diagnostics)
    if (!data) continue
    reportUnknownTopLevel(data, new Set(['regions']), file, diagnostics)
    if (data.regions === undefined) continue
    if (!Array.isArray(data.regions)) {
      pushError(diagnostics, file, 'regions', 'regions 必须是 [[regions]] 表数组', '改写为 [[regions]] 条目')
      continue
    }
    data.regions.forEach((entry, index) => {
      if (!isPlainRecord(entry)) {
        pushError(diagnostics, file, `regions[${index}]`, '区域条目必须是表（[[regions]]）', '改写为 [[regions]] 表')
        return
      }
      const declaration = parseRegionEntry(entry, file, index, diagnostics)
      if (declaration) declarations.push(declaration)
    })
  }

  return declarations
}

function dedupeDeclarations(
  declarations: NodeDeclaration[],
  diagnostics: MapDiagnostic[],
): NodeDeclaration[] {
  const groups = new Map<string, NodeDeclaration[]>()
  for (const declaration of declarations) {
    const group = groups.get(declaration.def.id)
    if (group) group.push(declaration)
    else groups.set(declaration.def.id, [declaration])
  }
  const candidates: NodeDeclaration[] = []
  const acceptedIds = new Set<string>()
  for (const declaration of declarations) {
    const id = declaration.def.id
    const group = groups.get(id)!
    if (group.length > 1) {
      if (!acceptedIds.has(id)) {
        for (const member of group) {
          const others = group
            .filter(other => other !== member)
            .map(other => `${other.file} ${other.entryPath}`)
            .join('、')
          pushError(
            diagnostics,
            member.file,
            `${member.entryPath}.id`,
            `节点 id '${id}' 重复：同一 id 被声明 ${group.length} 次（另见 ${others}）`,
            '将 id 改为全局唯一值，并让引用指向保留下来的声明',
          )
        }
        acceptedIds.add(id)
        candidates.push(declaration)
      }
      continue
    }
    acceptedIds.add(id)
    candidates.push(declaration)
  }
  return candidates
}

function validateParentsAndCycles(
  candidates: NodeDeclaration[],
  diagnostics: MapDiagnostic[],
): { nodesById: Map<string, NodeDeclaration>; validity: Map<string, boolean> } {
  const nodesById = new Map<string, NodeDeclaration>()
  for (const candidate of candidates) nodesById.set(candidate.def.id, candidate)
  const directInvalidIds = new Set<string>()
  for (const candidate of candidates) {
    if (candidate.excluded) directInvalidIds.add(candidate.def.id)
  }

  for (const candidate of candidates) {
    const parent = candidate.def.parent
    if (parent !== null && !nodesById.has(parent)) {
      pushError(
        diagnostics,
        candidate.file,
        `${candidate.entryPath}.parent`,
        `parent 引用了不存在的地点或区域 '${parent}'`,
        '将 parent 改为已声明的 place/region id，或删除 parent 字段',
      )
      candidate.excluded = true
      directInvalidIds.add(candidate.def.id)
    }
  }

  const colors = new Map<string, 1 | 2>()
  const cycleIds = new Set<string>()
  const nodeIdsSorted = [...nodesById.keys()].sort(compareIds)
  for (const start of nodeIdsSorted) {
    if (colors.get(start) === 2) continue
    const stack: string[] = []
    const positions = new Map<string, number>()
    let cur: string | null = start
    while (cur !== null) {
      if (colors.get(cur) === 2) break
      if (colors.get(cur) === 1) {
        const idx = positions.get(cur)
        if (idx !== undefined) {
          const cycle = stack.slice(idx)
          const first = nodesById.get(cycle[0])!
          const chain = [...cycle, cycle[0]].join(' -> ')
          pushError(
            diagnostics,
            first.file,
            `${first.entryPath}.parent`,
            `parent 链成环：${chain}`,
            '断开环中任一节点的 parent 引用，使层级成为无环树',
          )
          for (const id of cycle) {
            cycleIds.add(id)
            directInvalidIds.add(id)
          }
          for (let memberIndex = 1; memberIndex < cycle.length; memberIndex++) {
            const member = nodesById.get(cycle[memberIndex])!
            pushError(
              diagnostics,
              member.file,
              `${member.entryPath}.parent`,
              `parent 链与 '${first.def.id}' 成环（${chain}），节点已排除出目录`,
              '断开环中任一节点的 parent 引用，使层级成为无环树',
            )
          }
        }
        break
      }
      colors.set(cur, 1)
      positions.set(cur, stack.length)
      stack.push(cur)
      const declaration: NodeDeclaration = nodesById.get(cur)!
      const parent: string | null = declaration.def.parent
      if (parent === null || !nodesById.has(parent)) {
        break
      }
      cur = parent
    }
    for (const id of stack) {
      colors.set(id, 2)
      positions.delete(id)
    }
  }

  const validity = new Map<string, boolean>()
  for (const id of nodeIdsSorted) {
    if (validity.has(id)) continue
    const path: string[] = []
    const seen = new Set<string>()
    let cur: string | null = id
    let outcome = true
    while (cur !== null) {
      const cached = validity.get(cur)
      if (cached !== undefined) {
        outcome = cached
        break
      }
      if (seen.has(cur)) {
        outcome = false
        break
      }
      const candidate = nodesById.get(cur)
      if (!candidate) {
        outcome = false
        break
      }
      if (candidate.excluded || cycleIds.has(cur)) {
        validity.set(cur, false)
        outcome = false
        break
      }
      const parent = candidate.def.parent
      if (parent === null) {
        validity.set(cur, true)
        outcome = true
        break
      }
      if (!nodesById.has(parent)) {
        validity.set(cur, false)
        outcome = false
        break
      }
      seen.add(cur)
      path.push(cur)
      cur = parent
    }
    for (const idOnPath of path) validity.set(idOnPath, outcome)
  }

  for (const candidate of candidates) {
    const id = candidate.def.id
    if (validity.get(id) === true || directInvalidIds.has(id)) continue
    let cur = candidate.def.parent
    const walked = new Set<string>()
    let causalId: string | null = null
    while (cur !== null) {
      if (walked.has(cur)) break
      walked.add(cur)
      if (directInvalidIds.has(cur)) {
        causalId = cur
        break
      }
      cur = nodesById.get(cur)?.def.parent ?? null
    }
    if (causalId !== null) {
      pushError(
        diagnostics,
        candidate.file,
        `${candidate.entryPath}.parent`,
        `parent 链经过已排除的祖先 '${causalId}'，节点已排除出目录`,
        `修复祖先 '${causalId}' 的校验错误，或将 parent 链改为指向有效的上级节点`,
      )
    } else {
      pushError(
        diagnostics,
        candidate.file,
        `${candidate.entryPath}.parent`,
        'parent 链无效，节点已排除出目录',
        '将 parent 链改为指向有效的上级节点',
      )
    }
  }

  return { nodesById, validity }
}

function requireFiniteNumber(
  raw: Record<string, unknown>,
  key: string,
  file: string,
  pathPrefix: string,
  diagnostics: MapDiagnostic[],
): number | null {
  const value = raw[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    pushError(
      diagnostics,
      file,
      `${pathPrefix}.${key}`,
      `${key} 必须是有限数字，收到 ${String(value)}`,
      `将 ${key} 改为有限数字`,
    )
    return null
  }
  return value
}

function readZoom(
  raw: Record<string, unknown>,
  file: string,
  pathPrefix: string,
  zoomLevels: number | null,
  diagnostics: MapDiagnostic[],
): readonly [number, number] | undefined {
  const value = raw.zoom
  if (value === undefined) return undefined
  if (
    !Array.isArray(value)
    || value.length !== 2
    || typeof value[0] !== 'number'
    || !Number.isFinite(value[0])
    || typeof value[1] !== 'number'
    || !Number.isFinite(value[1])
  ) {
    pushError(
      diagnostics,
      file,
      `${pathPrefix}.zoom`,
      'zoom 必须是 [min, max] 两个有限数字',
      '写为 [1, zoom_levels] 形式的两个数字',
    )
    return undefined
  }
  const min = value[0]
  const max = value[1]
  if (min < 1 || min > max || (zoomLevels !== null && max > zoomLevels)) {
    const upper = zoomLevels !== null ? `${zoomLevels}` : 'zoom_levels'
    pushError(
      diagnostics,
      file,
      `${pathPrefix}.zoom`,
      `zoom 必须满足 1 <= min <= max <= ${upper}，收到 [${min}, ${max}]`,
      '调整 min/max 至合法缩放层级范围',
    )
    return undefined
  }
  return [min, max]
}

function layoutIdFromPath(file: string): string {
  const slash = file.lastIndexOf('/')
  const base = slash >= 0 ? file.slice(slash + 1) : file
  return base.endsWith('.toml') ? base.slice(0, -5) : base
}

function parseLayoutFile(
  data: Record<string, unknown>,
  file: string,
  catalog: MapCatalog,
  graph: NavigationGraph,
  diagnostics: MapDiagnostic[],
): MapLayoutDef | null {
  const before = diagnostics.length
  reportUnknownTopLevel(data, LAYOUT_TOP_FIELDS, file, diagnostics)
  const layoutRaw = data.layout
  if (layoutRaw === undefined) {
    pushError(diagnostics, file, 'layout', '缺少 [layout] 定义', '添加 [layout] 段并声明 zoom_levels')
    return null
  }
  if (!isPlainRecord(layoutRaw)) {
    pushError(diagnostics, file, 'layout', '[layout] 必须是表', '改写为 [layout] 表')
    return null
  }
  reportUnknownFields(layoutRaw, LAYOUT_FIELDS, file, 'layout', diagnostics, 'layout')

  let background: string | undefined
  if (layoutRaw.background !== undefined) {
    if (typeof layoutRaw.background === 'string' && layoutRaw.background.trim() !== '') {
      background = layoutRaw.background
    } else {
      pushError(
        diagnostics,
        file,
        'layout.background',
        `layout.background 必须是非空字符串，收到 ${String(layoutRaw.background)}`,
        '删除该字段或写素材路径',
      )
    }
  }

  let zoomLevels: number | null = null
  const rawZoomLevels = layoutRaw.zoom_levels
  if (typeof rawZoomLevels !== 'number' || !Number.isInteger(rawZoomLevels) || rawZoomLevels <= 0) {
    pushError(
      diagnostics,
      file,
      'layout.zoom_levels',
      `zoom_levels 必须是正整数，收到 ${String(rawZoomLevels)}`,
      '写为 >= 1 的整数',
    )
  } else {
    zoomLevels = rawZoomLevels
  }

  const nodes: MapLayoutNodeDef[] = []
  const rawNodes = layoutRaw.nodes
  if (rawNodes !== undefined) {
    if (!Array.isArray(rawNodes)) {
      pushError(diagnostics, file, 'layout.nodes', 'nodes 必须是 [[layout.nodes]] 表数组', '改用 [[layout.nodes]] 条目')
    } else {
      rawNodes.forEach((rawNode, index) => {
        const path = `layout.nodes[${index}]`
        if (!isPlainRecord(rawNode)) {
          pushError(diagnostics, file, path, '布局节点必须是表', '改写为 [[layout.nodes]] 表')
          return
        }
        reportUnknownFields(rawNode, LAYOUT_NODE_FIELDS, file, path, diagnostics, 'node')
        const place = requireString(rawNode.place, 'place', file, `${path}.place`, diagnostics)
        if (place !== null) {
          const target = catalog.getNode(place)
          if (target === null) {
            pushError(
              diagnostics,
              file,
              `${path}.place`,
              `布局节点引用了不存在的地点 '${place}'`,
              '改为已声明的 place id',
            )
          } else if (target.kind !== 'place') {
            pushError(
              diagnostics,
              file,
              `${path}.place`,
              `布局节点不能引用 region '${place}'，必须指向 place`,
              '改为已声明的 place id',
            )
          }
        }
        const x = requireFiniteNumber(rawNode, 'x', file, path, diagnostics)
        const y = requireFiniteNumber(rawNode, 'y', file, path, diagnostics)
        const w = requireFiniteNumber(rawNode, 'w', file, path, diagnostics)
        const h = requireFiniteNumber(rawNode, 'h', file, path, diagnostics)
        const zoom = readZoom(rawNode, file, path, zoomLevels, diagnostics)
        if (place !== null && x !== null && y !== null && w !== null && h !== null) {
          nodes.push({ place, x, y, w, h, ...(zoom !== undefined ? { zoom } : {}) })
        }
      })
    }
  }

  const links: MapLayoutLinkDef[] = []
  const rawLinks = layoutRaw.links
  if (rawLinks !== undefined) {
    if (!Array.isArray(rawLinks)) {
      pushError(diagnostics, file, 'layout.links', 'links 必须是 [[layout.links]] 表数组', '改用 [[layout.links]] 条目')
    } else {
      rawLinks.forEach((rawLink, index) => {
        const path = `layout.links[${index}]`
        if (!isPlainRecord(rawLink)) {
          pushError(diagnostics, file, path, '布局连线必须是表', '改写为 [[layout.links]] 表')
          return
        }
        reportUnknownFields(rawLink, LAYOUT_LINK_FIELDS, file, path, diagnostics, 'link')
        const edge = requireString(rawLink.edge, 'edge', file, `${path}.edge`, diagnostics)
        if (edge !== null && graph.getEdge(edge) === null) {
          pushError(
            diagnostics,
            file,
            `${path}.edge`,
            `布局连线引用了不存在的边 '${edge}'`,
            '引用 maps/edges/*.toml 中已声明的边 id（双向边使用 :forward 或 :reverse）',
          )
        }
        let points: { x: number; y: number }[] | null = null
        const rawPoints = rawLink.points
        if (!Array.isArray(rawPoints)) {
          pushError(
            diagnostics,
            file,
            `${path}.points`,
            'points 必须是坐标点数组',
            '写为 points = [{ x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 }]',
          )
        } else {
          if (rawPoints.length < 2) {
            pushError(diagnostics, file, `${path}.points`, 'points 至少需要 2 个坐标点', '补充至少 2 个坐标点')
          }
          const parsedPoints: { x: number; y: number }[] = []
          rawPoints.forEach((rawPoint, pointIndex) => {
            const pointPath = `${path}.points[${pointIndex}]`
            if (!isPlainRecord(rawPoint)) {
              pushError(diagnostics, file, pointPath, '坐标点必须是表 { x, y }', '写为 { x = 0.1, y = 0.2 }')
              return
            }
            reportUnknownFields(rawPoint, POINT_FIELDS, file, pointPath, diagnostics, 'point')
            const x = requireFiniteNumber(rawPoint, 'x', file, pointPath, diagnostics)
            const y = requireFiniteNumber(rawPoint, 'y', file, pointPath, diagnostics)
            if (x !== null && y !== null) parsedPoints.push({ x, y })
          })
          if (rawPoints.length >= 2 && parsedPoints.length === rawPoints.length) points = parsedPoints
        }
        const zoom = readZoom(rawLink, file, path, zoomLevels, diagnostics)
        if (edge !== null && points !== null) {
          links.push({ edge, points, ...(zoom !== undefined ? { zoom } : {}) })
        }
      })
    }
  }

  if (diagnostics.length > before) return null
  return {
    id: layoutIdFromPath(file),
    ...(background !== undefined ? { background } : {}),
    zoomLevels: zoomLevels ?? 1,
    nodes,
    links,
    file,
  }
}

export function compileMap(
  rawTomlMap: RawTomlMap,
  modName: string,
  options: CompileMapOptions = {},
): CompileResult {
  const diagnostics: MapDiagnostic[] = []
  reportLegacyMapPaths(rawTomlMap, modName, diagnostics)
  const defaultCost = resolveDefaultEdgeCost(options, modName, diagnostics)

  const declarations = parseDeclarations(rawTomlMap, modName, options, diagnostics)
  const candidates = dedupeDeclarations(declarations, diagnostics)
  const { validity } = validateParentsAndCycles(candidates, diagnostics)

  const finalNodes: MapNodeDef[] = []
  for (const candidate of candidates) {
    if (validity.get(candidate.def.id) === true) finalNodes.push(candidate.def)
  }
  const catalog = new MapCatalog(finalNodes)

  for (const candidate of candidates) {
    if (candidate.def.kind !== 'region') continue
    if (validity.get(candidate.def.id) !== true) continue
    const region = candidate.def
    const path = `${candidate.entryPath}.default_entry`
    const target = catalog.getNode(region.defaultEntry)
    if (target === null) {
      pushError(
        diagnostics,
        candidate.file,
        path,
        `区域 '${region.id}' 的 default_entry '${region.defaultEntry}' 不存在或未通过校验`,
        '将 default_entry 改为归属该区域的已声明 place id',
      )
      continue
    }
    if (target.kind !== 'place') {
      pushError(
        diagnostics,
        candidate.file,
        path,
        `区域 '${region.id}' 的 default_entry '${region.defaultEntry}' 必须指向 place，不能指向 region`,
        '将 default_entry 改为归属该区域的 place id',
      )
      continue
    }
    const belongs = catalog.ancestorsOf(target.id).some(node => node.id === region.id)
    if (!belongs) {
      pushError(
        diagnostics,
        candidate.file,
        path,
        `区域 '${region.id}' 的 default_entry '${region.defaultEntry}' 未通过 parent 链归属该区域`,
        `将 '${target.id}' 的 parent 链指向 '${region.id}'，或改用归属该区域的 place 作为 default_entry`,
      )
    }
  }

  const edges: EdgeDef[] = []
  const edgeIdOwners = new Map<string, { file: string; index: number }>()
  for (const file of collectFiles(rawTomlMap, modName, 'edges')) {
    const data = parseSafe(file, rawTomlMap[file], diagnostics)
    if (!data) continue
    reportUnknownTopLevel(data, new Set(['edges']), file, diagnostics)
    if (data.edges === undefined) continue
    if (!Array.isArray(data.edges)) {
      pushError(diagnostics, file, 'edges', 'edges 必须是 [[edges]] 表数组', '改写为 [[edges]] 条目')
      continue
    }
    for (let index = 0; index < data.edges.length; index++) {
      const raw = data.edges[index]
      if (!isPlainRecord(raw)) {
        pushError(diagnostics, file, `edges[${index}]`, '边条目必须是表（[[edges]]）', '改写为 [[edges]] 表')
        continue
      }
      reportUnknownFields(raw, EDGE_FIELDS, file, `edges[${index}]`, diagnostics, 'edge')
      const expanded = expandEdge(raw, file, index, defaultCost, diagnostics)
      const rawId = typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id : null
      const declaredIds = rawId === null
        ? []
        : raw.bidirectional === true
          ? [rawId, `${rawId}:forward`, `${rawId}:reverse`]
          : [rawId]
      let idConflict = false
      for (const declaredId of declaredIds) {
        const owner = edgeIdOwners.get(declaredId)
        if (owner) {
          idConflict = true
          pushError(
            diagnostics,
            file,
            `edges[${index}].id`,
            `边 id '${declaredId}' 与已有声明冲突（${owner.file} edges[${owner.index}]；双向边展开为 :forward 与 :reverse）`,
            '修改边 id，避免与已声明边及双向展开后的 id 重名',
          )
        } else {
          edgeIdOwners.set(declaredId, { file, index })
        }
      }
      if (expanded.length === 0) continue
      const condition = expanded[0].condition
      if (
        condition !== undefined
        && !checkConditionExpression(condition, options, file, `edges[${index}].condition`, diagnostics)
      ) {
        continue
      }
      const from = expanded[0].from
      const to = expanded[0].to
      let endpointsOk = true
      if (!catalog.placeMap.has(from)) {
        const node = catalog.getNode(from)
        const message = node?.kind === 'region'
          ? `边起点必须是 place，不能使用 region '${from}'`
          : `边起点 '${from}' 不存在或已被校验排除`
        pushError(diagnostics, file, `edges[${index}].from`, message, '改为已声明且通过校验的 place id')
        endpointsOk = false
      }
      if (!catalog.placeMap.has(to)) {
        const node = catalog.getNode(to)
        const message = node?.kind === 'region'
          ? `边终点必须是 place，不能使用 region '${to}'`
          : `边终点 '${to}' 不存在或已被校验排除`
        pushError(diagnostics, file, `edges[${index}].to`, message, '改为已声明且通过校验的 place id')
        endpointsOk = false
      }
      if (!endpointsOk) continue
      if (idConflict) continue
      for (const edge of expanded) edges.push(edge)
    }
  }

  const graph = new NavigationGraph(edges)

  const layouts = new Map<string, MapLayoutDef>()
  const layoutFilesById = new Map<string, string>()
  for (const file of collectFiles(rawTomlMap, modName, 'layout')) {
    const layoutId = layoutIdFromPath(file)
    const existingFile = layoutFilesById.get(layoutId)
    if (existingFile !== undefined) {
      pushError(
        diagnostics,
        file,
        'layout',
        `布局 id '${layoutId}' 重复：'${existingFile}' 与 '${file}' 使用相同文件名`,
        `重命名布局文件使去掉 .toml 后的 id 唯一（当前与 '${existingFile}' 冲突）`,
      )
      continue
    }
    layoutFilesById.set(layoutId, file)
    const data = parseSafe(file, rawTomlMap[file], diagnostics)
    if (!data) continue
    const layout = parseLayoutFile(data, file, catalog, graph, diagnostics)
    if (layout !== null) layouts.set(layout.id, layout)
  }

  const connected = new Set<string>()
  for (const edge of graph.edges()) {
    connected.add(edge.from)
    connected.add(edge.to)
  }
  for (const candidate of candidates) {
    if (candidate.def.kind !== 'place') continue
    if (validity.get(candidate.def.id) !== true) continue
    if (connected.has(candidate.def.id)) continue
    diagnostics.push({
      severity: 'warning',
      file: candidate.file,
      path: candidate.entryPath,
      message: `地点 '${candidate.def.id}' 没有任何入边或出边`,
      suggestion: '如非故意孤立，在 maps/edges/*.toml 中添加连接该地点的 [[edges]]',
    })
  }

  const map: CompiledMap = { catalog, graph, layouts }
  return { map, diagnostics }
}
