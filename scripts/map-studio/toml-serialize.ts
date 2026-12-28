// Server-side TOML codec, strict map document parser/renderer and candidate RawTomlMap builder.
// Uses the root @iarna/toml v2 codec only; layout files use a dedicated schema renderer with
// inline points and safeNumber so root v2 parse round-trips every emitted file.
import { parse as parseToml, stringify as stringifyToml } from '@iarna/toml'
import type { RawTomlMap } from '../../src/core/mod-types'
import type {
  DiagnosticDto,
  EdgesDoc,
  FileRecord,
  LayoutDoc,
  LayoutEntry,
  MapFileDoc,
  MapFileKind,
  PlacesDoc,
  RegionsDoc,
} from '../../tools/map-studio/shared/contracts'

export function safeNumber(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`数值必须是有限数字，收到 ${String(value)}`)
  }
  if (value === 0) return '0'
  if (Number.isInteger(value)) return String(value)
  const rounded = Number(value.toPrecision(12))
  let text = (rounded === value ? rounded : value).toString()
  if (/[eE]/.test(text)) text = expandExponent(text)
  if (/[eE]/.test(text) || Number(text) !== value) {
    throw new RangeError(`无法安全序列化数字 ${String(value)}`)
  }
  return text
}

function expandExponent(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text)
  if (!match) return text
  const [, sign, intPart, fracPart = '', expText] = match
  const digits = intPart + fracPart
  const point = intPart.length + Number(expText)
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

function tomlString(value: string): string {
  return stringifyToml.value(value)
}

function tomlZoom(zoom: readonly [number, number], label: string): string {
  if (!Number.isInteger(zoom[0]) || !Number.isInteger(zoom[1])) {
    throw new RangeError(`${label} 必须是整数数组`)
  }
  return `[${safeNumber(zoom[0])}, ${safeNumber(zoom[1])}]`
}

export function serializeLayoutDoc(doc: LayoutDoc): string {
  const layout = doc.layout
  if (!Number.isInteger(layout.zoom_levels) || layout.zoom_levels <= 0) {
    throw new RangeError('layout.zoom_levels 必须是正整数')
  }
  const lines: string[] = ['[layout]']
  if (layout.background !== null) lines.push(`background = ${tomlString(layout.background)}`)
  lines.push(`zoom_levels = ${safeNumber(layout.zoom_levels)}`, '')
  for (const node of layout.nodes) {
    lines.push('[[layout.nodes]]')
    lines.push(`place = ${tomlString(node.place)}`)
    lines.push(`x = ${safeNumber(node.x)}`, `y = ${safeNumber(node.y)}`, `w = ${safeNumber(node.w)}`, `h = ${safeNumber(node.h)}`)
    if (node.zoom) lines.push(`zoom = ${tomlZoom(node.zoom, 'layout.nodes.zoom')}`)
    lines.push('')
  }
  for (const link of layout.links) {
    if (link.points.length < 2) throw new RangeError('layout.links.points 至少需要 2 个点')
    lines.push('[[layout.links]]')
    lines.push(`edge = ${tomlString(link.edge)}`)
    // Same syntax as stringify.value(points), but each coordinate goes through safeNumber.
    lines.push(`points = [ ${link.points.map((p) => `{ x = ${safeNumber(p.x)}, y = ${safeNumber(p.y)} }`).join(', ')} ]`)
    if (link.zoom) lines.push(`zoom = ${tomlZoom(link.zoom, 'layout.links.zoom')}`)
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function serializeMapDoc(doc: MapFileDoc): string {
  if (doc.kind === 'layout') return serializeLayoutDoc(doc)
  if (doc.entries.length === 0) {
    throw new RangeError(`Refusing to serialize an empty ${doc.kind} array; deletion must remove the file instead`)
  }
  let root: Record<string, unknown>
  if (doc.kind === 'places') {
    root = { places: doc.entries.map((entry) => canonicalPlace(entry)) }
  } else if (doc.kind === 'regions') {
    root = { regions: doc.entries.map((entry) => canonicalRegion(entry)) }
  } else {
    root = { edges: doc.entries.map((entry) => canonicalEdge(entry)) }
  }
  return stringifyToml(root as unknown as Parameters<typeof stringifyToml>[0])
}

function canonicalPlace(entry: PlacesDoc['entries'][number]): Record<string, unknown> {
  const out: Record<string, unknown> = { id: entry.id, name: entry.name, type: entry.type }
  if (entry.tags.length > 0) out.tags = [...entry.tags]
  if (entry.parent !== null) out.parent = entry.parent
  if (entry.access_condition !== null) out.access_condition = entry.access_condition
  return out
}

function canonicalRegion(entry: RegionsDoc['entries'][number]): Record<string, unknown> {
  const out: Record<string, unknown> = { id: entry.id, name: entry.name }
  if (entry.type !== null) out.type = entry.type
  if (entry.tags.length > 0) out.tags = [...entry.tags]
  if (entry.parent !== null) out.parent = entry.parent
  out.default_entry = entry.default_entry
  return out
}

function canonicalEdge(entry: EdgesDoc['entries'][number]): Record<string, unknown> {
  const out: Record<string, unknown> = { id: entry.id, from: entry.from, to: entry.to }
  if (entry.time_cost !== null) out.time_cost = entry.time_cost
  if (entry.bidirectional) out.bidirectional = true
  if (entry.condition !== null) out.condition = entry.condition
  if (entry.blocked_message !== null) out.blocked_message = entry.blocked_message
  return out
}

class StrictLockError extends Error {}

function lock(reason: string): never {
  throw new StrictLockError(reason)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)
}

function containsDate(value: unknown): boolean {
  if (value instanceof Date) return true
  if (Array.isArray(value)) return value.some((item) => containsDate(item))
  if (typeof value === 'object' && value !== null) {
    return Object.values(value as Record<string, unknown>).some((item) => containsDate(item))
  }
  return false
}

const PLACE_FIELDS: ReadonlySet<string> = new Set(['id', 'name', 'type', 'tags', 'parent', 'access_condition'])
const REGION_FIELDS: ReadonlySet<string> = new Set(['id', 'name', 'type', 'tags', 'parent', 'default_entry'])
const EDGE_FIELDS: ReadonlySet<string> = new Set([
  'id', 'from', 'to', 'time_cost', 'bidirectional', 'condition', 'blocked_message',
])
const LAYOUT_FIELDS: ReadonlySet<string> = new Set(['background', 'zoom_levels', 'nodes', 'links'])
const LAYOUT_NODE_FIELDS: ReadonlySet<string> = new Set(['place', 'x', 'y', 'w', 'h', 'zoom'])
const LAYOUT_LINK_FIELDS: ReadonlySet<string> = new Set(['edge', 'points', 'zoom'])
const POINT_FIELDS: ReadonlySet<string> = new Set(['x', 'y'])
const POINTS_TABLE_HEADER = /^\s*\[\[\s*layout\s*\.\s*links\s*\.\s*points\s*\]\]\s*(?:#.*)?$/m

function checkAllowedKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>, location: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) lock(`未知字段 '${key}'（位于 ${location}）`)
  }
}

function requireString(obj: Record<string, unknown>, key: string, location: string): string {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) lock(`缺少必填字段 '${key}'（位于 ${location}）`)
  const value = obj[key]
  if (typeof value !== 'string' || value.trim() === '') {
    lock(`字段 '${key}' 必须是非空字符串（位于 ${location}）`)
  }
  return value
}

function optionalString(obj: Record<string, unknown>, key: string, location: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return null
  const value = obj[key]
  if (typeof value !== 'string' || value.trim() === '') {
    lock(`字段 '${key}' 必须是非空字符串（位于 ${location}）`)
  }
  return value
}

function readTags(obj: Record<string, unknown>, location: string): string[] {
  if (!Object.prototype.hasOwnProperty.call(obj, 'tags')) return []
  const value = obj.tags
  if (!Array.isArray(value)) lock(`tags 必须是字符串数组（位于 ${location}）`)
  const tags: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') lock(`tags 必须是字符串数组（位于 ${location}）`)
    tags.push(item)
  }
  return tags
}

function readBoolean(obj: Record<string, unknown>, key: string, location: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return false
  const value = obj[key]
  if (typeof value !== 'boolean') lock(`字段 '${key}' 必须是布尔值（位于 ${location}）`)
  return value
}

function readTimeCost(obj: Record<string, unknown>, location: string): number | null {
  if (!Object.prototype.hasOwnProperty.call(obj, 'time_cost')) return null
  const value = obj.time_cost
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    lock(`time_cost 必须是非负整数（位于 ${location}）`)
  }
  return value
}

function requireFiniteNumber(obj: Record<string, unknown>, key: string, location: string): number {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) lock(`缺少必填字段 '${key}'（位于 ${location}）`)
  const value = obj[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    lock(`字段 '${key}' 必须是有限数字（位于 ${location}）`)
  }
  return value
}

function readZoom(
  obj: Record<string, unknown>,
  location: string,
  zoomLevels: number,
): [number, number] | undefined {
  if (!Object.prototype.hasOwnProperty.call(obj, 'zoom')) return undefined
  const value = obj.zoom
  if (
    !Array.isArray(value)
    || value.length !== 2
    || typeof value[0] !== 'number'
    || !Number.isFinite(value[0])
    || !Number.isInteger(value[0])
    || typeof value[1] !== 'number'
    || !Number.isFinite(value[1])
    || !Number.isInteger(value[1])
  ) {
    lock(`zoom 必须是 [min, max] 两个整数（位于 ${location}）`)
  }
  const min = value[0]
  const max = value[1]
  if (min < 1 || min > max || max > zoomLevels) {
    lock(`zoom 必须满足 1 <= min <= max <= zoom_levels（位于 ${location}）`)
  }
  return [min, max]
}

function parsePlacesDoc(parsed: Record<string, unknown>): PlacesDoc {
  checkAllowedKeys(parsed, new Set(['places']), 'places 顶层')
  const raw = parsed.places
  if (raw === undefined) return { kind: 'places', entries: [] }
  if (!Array.isArray(raw)) lock('places 必须是 [[places]] 表数组')
  if (raw.length === 0) lock('places 数组不能为空；删除最后条目时应删除文件')
  const entries = raw.map((item, index) => {
    const location = `places[${index}]`
    if (!isPlainRecord(item)) lock(`${location} 必须是表`)
    checkAllowedKeys(item, PLACE_FIELDS, location)
    return {
      id: requireString(item, 'id', location),
      name: requireString(item, 'name', location),
      type: requireString(item, 'type', location),
      tags: readTags(item, location),
      parent: optionalString(item, 'parent', location),
      access_condition: optionalString(item, 'access_condition', location),
    }
  })
  return { kind: 'places', entries }
}

function parseRegionsDoc(parsed: Record<string, unknown>): RegionsDoc {
  checkAllowedKeys(parsed, new Set(['regions']), 'regions 顶层')
  const raw = parsed.regions
  if (raw === undefined) return { kind: 'regions', entries: [] }
  if (!Array.isArray(raw)) lock('regions 必须是 [[regions]] 表数组')
  if (raw.length === 0) lock('regions 数组不能为空；删除最后条目时应删除文件')
  const entries = raw.map((item, index) => {
    const location = `regions[${index}]`
    if (!isPlainRecord(item)) lock(`${location} 必须是表`)
    checkAllowedKeys(item, REGION_FIELDS, location)
    return {
      id: requireString(item, 'id', location),
      name: requireString(item, 'name', location),
      type: optionalString(item, 'type', location),
      tags: readTags(item, location),
      parent: optionalString(item, 'parent', location),
      default_entry: requireString(item, 'default_entry', location),
    }
  })
  return { kind: 'regions', entries }
}

function parseEdgesDoc(parsed: Record<string, unknown>): EdgesDoc {
  checkAllowedKeys(parsed, new Set(['edges']), 'edges 顶层')
  const raw = parsed.edges
  if (raw === undefined) return { kind: 'edges', entries: [] }
  if (!Array.isArray(raw)) lock('edges 必须是 [[edges]] 表数组')
  if (raw.length === 0) lock('edges 数组不能为空；删除最后条目时应删除文件')
  const entries = raw.map((item, index) => {
    const location = `edges[${index}]`
    if (!isPlainRecord(item)) lock(`${location} 必须是表`)
    checkAllowedKeys(item, EDGE_FIELDS, location)
    return {
      id: requireString(item, 'id', location),
      from: requireString(item, 'from', location),
      to: requireString(item, 'to', location),
      time_cost: readTimeCost(item, location),
      bidirectional: readBoolean(item, 'bidirectional', location),
      condition: optionalString(item, 'condition', location),
      blocked_message: optionalString(item, 'blocked_message', location),
    }
  })
  return { kind: 'edges', entries }
}

function parseLayoutDoc(parsed: Record<string, unknown>, text: string): LayoutDoc {
  checkAllowedKeys(parsed, new Set(['layout']), 'layout 顶层')
  const rawLayout = parsed.layout
  if (rawLayout === undefined) lock('缺少 [layout] 定义')
  if (!isPlainRecord(rawLayout)) lock('[layout] 必须是表')
  if (POINTS_TABLE_HEADER.test(text)) {
    lock('layout.links.points 必须使用内联表数组，不允许 [[layout.links.points]] 子表')
  }
  checkAllowedKeys(rawLayout, LAYOUT_FIELDS, 'layout')

  const background = optionalString(rawLayout, 'background', 'layout')
  if (!Object.prototype.hasOwnProperty.call(rawLayout, 'zoom_levels')) {
    lock('缺少必填字段 zoom_levels（位于 layout）')
  }
  const rawZoomLevels = rawLayout.zoom_levels
  if (typeof rawZoomLevels !== 'number' || !Number.isFinite(rawZoomLevels) || !Number.isInteger(rawZoomLevels) || rawZoomLevels <= 0) {
    lock('layout.zoom_levels 必须是正整数')
  }
  const zoomLevels = rawZoomLevels

  const rawNodes = rawLayout.nodes
  if (rawNodes !== undefined && !Array.isArray(rawNodes)) lock('layout.nodes 必须是 [[layout.nodes]] 表数组')
  const nodes = (rawNodes ?? []).map((item, index) => {
    const location = `layout.nodes[${index}]`
    if (!isPlainRecord(item)) lock(`${location} 必须是表`)
    checkAllowedKeys(item, LAYOUT_NODE_FIELDS, location)
    const place = requireString(item, 'place', location)
    const x = requireFiniteNumber(item, 'x', location)
    const y = requireFiniteNumber(item, 'y', location)
    const w = requireFiniteNumber(item, 'w', location)
    const h = requireFiniteNumber(item, 'h', location)
    const zoom = readZoom(item, location, zoomLevels)
    return { place, x, y, w, h, ...(zoom !== undefined ? { zoom } : {}) }
  })

  const rawLinks = rawLayout.links
  if (rawLinks !== undefined && !Array.isArray(rawLinks)) lock('layout.links 必须是 [[layout.links]] 表数组')
  const links = (rawLinks ?? []).map((item, index) => {
    const location = `layout.links[${index}]`
    if (!isPlainRecord(item)) lock(`${location} 必须是表`)
    checkAllowedKeys(item, LAYOUT_LINK_FIELDS, location)
    const edge = requireString(item, 'edge', location)
    if (!Object.prototype.hasOwnProperty.call(item, 'points')) {
      lock(`缺少必填字段 'points'（位于 ${location}）`)
    }
    const rawPoints = item.points
    if (!Array.isArray(rawPoints)) {
      lock(`layout.links.points 必须是内联表数组（位于 ${location}）`)
    }
    if (rawPoints.length < 2) {
      lock(`layout.links.points 至少需要 2 个坐标点（位于 ${location}）`)
    }
    const points = rawPoints.map((point, pointIndex) => {
      const pointLocation = `${location}.points[${pointIndex}]`
      if (!isPlainRecord(point)) lock(`${pointLocation} 必须是内联表 { x, y }`)
      checkAllowedKeys(point, POINT_FIELDS, pointLocation)
      const x = requireFiniteNumber(point, 'x', pointLocation)
      const y = requireFiniteNumber(point, 'y', pointLocation)
      return { x, y }
    })
    const zoom = readZoom(item, location, zoomLevels)
    return { edge, points, ...(zoom !== undefined ? { zoom } : {}) }
  })

  const layout: LayoutEntry = { background, zoom_levels: zoomLevels, nodes, links }
  return { kind: 'layout', layout }
}

export function parseStrictMapFile(
  kind: MapFileKind,
  text: string,
): { ok: true; doc: MapFileDoc } | { ok: false; lockedReason: string } {
  let parsed: unknown
  try {
    parsed = parseToml(text)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, lockedReason: `TOML 解析失败：${reason}` }
  }
  try {
    if (!isPlainRecord(parsed)) lock('TOML 根必须是表')
    if (containsDate(parsed)) lock('不支持 TOML 日期时间值')
    if (kind === 'places') return { ok: true, doc: parsePlacesDoc(parsed) }
    if (kind === 'regions') return { ok: true, doc: parseRegionsDoc(parsed) }
    if (kind === 'edges') return { ok: true, doc: parseEdgesDoc(parsed) }
    return { ok: true, doc: parseLayoutDoc(parsed, text) }
  } catch (error) {
    if (error instanceof StrictLockError) return { ok: false, lockedReason: error.message }
    throw error
  }
}

export interface CandidateTomlInput {
  modName: string
  files: readonly FileRecord[]
  baseRawTomlMap: RawTomlMap
}

export interface CandidateTomlResult {
  ok: boolean
  rawTomlMap: RawTomlMap
  textByLogicalPath: Record<string, string>
  diagnostics: DiagnosticDto[]
}

function isManagedMapTomlKey(key: string, modName: string): boolean {
  const prefix = `/mods/${modName}/maps/`
  if (!key.startsWith(prefix) || !key.endsWith('.toml')) return false
  const category = key.slice(prefix.length).split('/')[0]
  return category === 'places' || category === 'regions' || category === 'edges' || category === 'layout'
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false
    }
    return true
  }
  const aRecord = a as Record<string, unknown>
  const bRecord = b as Record<string, unknown>
  const aKeys = Object.keys(aRecord).filter((key) => aRecord[key] !== undefined)
  const bKeys = Object.keys(bRecord).filter((key) => bRecord[key] !== undefined)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bRecord, key)) return false
    if (!deepEqual(aRecord[key], bRecord[key])) return false
  }
  return true
}

export function buildCandidateTomlMap(input: CandidateTomlInput): CandidateTomlResult {
  const { modName, files, baseRawTomlMap } = input
  const rawTomlMap: RawTomlMap = { ...baseRawTomlMap }
  for (const key of Object.keys(rawTomlMap)) {
    if (isManagedMapTomlKey(key, modName)) delete rawTomlMap[key]
  }
  const textByLogicalPath: Record<string, string> = {}
  const diagnostics: DiagnosticDto[] = []
  let ok = true

  const fail = (path: string, message: string): void => {
    ok = false
    diagnostics.push({
      severity: 'error',
      category: 'compile',
      file: `mods/${modName}/${path}`,
      path: '<root>',
      message,
      suggestion: '检查操作字段与 TOML 序列化约束',
    })
  }

  for (const record of files) {
    if (record.status === 'deleted') continue
    const key = `/mods/${modName}/${record.path}`
    if (record.status === 'clean' || record.status === 'locked') {
      rawTomlMap[key] = record.originalText
      textByLogicalPath[record.path] = record.originalText
      continue
    }
    if (record.status !== 'added' && record.status !== 'modified') continue
    if (!record.doc) {
      fail(record.path, '缺少文档模型，无法序列化')
      continue
    }
    if (record.doc.kind !== record.kind) {
      fail(record.path, `文档类型 '${record.doc.kind}' 与文件类型 '${record.kind}' 不一致`)
      continue
    }
    let generatedText: string
    try {
      generatedText = serializeMapDoc(record.doc)
    } catch (error) {
      fail(record.path, error instanceof Error ? error.message : String(error))
      continue
    }
    const reparsed = parseStrictMapFile(record.kind, generatedText)
    if (!reparsed.ok) {
      fail(record.path, `候选 TOML 回读失败：${reparsed.lockedReason}`)
      continue
    }
    if (!deepEqual(reparsed.doc, record.doc)) {
      fail(record.path, '候选 TOML 回读结果与操作文档不一致')
      continue
    }
    rawTomlMap[key] = generatedText
    textByLogicalPath[record.path] = generatedText
  }

  return { ok, rawTomlMap, textByLogicalPath, diagnostics }
}
