import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { NtrDefinitions, NtrInvolvementConfig } from './types'

export const NTR_SCHEMA_VERSION = 1

const TOP_KEYS = new Set(['schema_version', 'involvement'])
const INVOLVEMENT_KEYS = new Set(['realized_facets', 'attempt_facets', 'roles'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function layerPaths(rawTomlMap: RawTomlMap, modName: string): string[] {
  return Object.keys(rawTomlMap).filter(
    path => path.endsWith('/ntr.toml') || path === `/mods/${modName}/definitions/ntr.toml`,
  )
}

function parseStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`ntr.toml: ${label} 必须是字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < value.length; i++) {
    const raw = value[i]
    if (typeof raw !== 'string' || raw.trim() === '') {
      throw new Error(`ntr.toml: ${label}[${i}] 必须是非空字符串`)
    }
    const item = raw.trim()
    if (!result.includes(item)) result.push(item)
  }
  return result
}

function validateRawLayers(rawTomlMap: RawTomlMap, modName: string): void {
  const paths = layerPaths(rawTomlMap, modName)
  if (paths.length === 0) {
    throw new Error('ntr.toml: 缺少定义文件（需要 ntr.toml）')
  }
  for (const path of paths) {
    const data = parseFile(path, rawTomlMap[path]) as unknown
    if (!isPlainObject(data)) {
      throw new Error(`ntr.toml: 顶层必须是表（对象）：${path}`)
    }
    for (const key of Object.keys(data)) {
      if (!TOP_KEYS.has(key)) {
        throw new Error(`ntr.toml: 含未知顶层字段 '${key}'（仅支持 schema_version/involvement）`)
      }
    }
    if (data.schema_version !== undefined && data.schema_version !== NTR_SCHEMA_VERSION) {
      throw new Error(
        `ntr.toml: schema_version 必须为 ${NTR_SCHEMA_VERSION}（实际：${String(data.schema_version)}）`,
      )
    }
    if (data.involvement === undefined) continue
    if (!isPlainObject(data.involvement)) {
      throw new Error('ntr.toml: involvement 必须是表（对象）')
    }
    for (const key of Object.keys(data.involvement)) {
      if (!INVOLVEMENT_KEYS.has(key)) {
        throw new Error(
          `ntr.toml: involvement 含未知字段 '${key}'（仅支持 realized_facets/attempt_facets/roles）`,
        )
      }
    }
    for (const key of INVOLVEMENT_KEYS) {
      if (data.involvement[key] !== undefined) {
        parseStringList(data.involvement[key], `involvement.${key}`)
      }
    }
  }
}

export function loadNtrDefinitions(rawTomlMap: RawTomlMap, modName: string): NtrDefinitions {
  validateRawLayers(rawTomlMap, modName)
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const schemaHolder = loadMerged<{ schema_version?: unknown }>('ntr.toml', 'schema_version', true)
  const schemaVersion = schemaHolder?.schema_version
  if (schemaVersion !== NTR_SCHEMA_VERSION) {
    throw new Error(
      `ntr.toml: schema_version 必须为 ${NTR_SCHEMA_VERSION}（实际：${String(schemaVersion ?? '缺失')}）`,
    )
  }
  const rawInvolvement = loadMerged<unknown>('ntr.toml', 'involvement')
  if (!isPlainObject(rawInvolvement)) {
    throw new Error('ntr.toml: involvement 必须是表（对象）')
  }
  for (const key of INVOLVEMENT_KEYS) {
    if (rawInvolvement[key] === undefined) {
      throw new Error(`ntr.toml: involvement.${key} 必须定义`)
    }
  }
  const involvement: NtrInvolvementConfig = {
    realizedFacets: parseStringList(rawInvolvement.realized_facets, 'involvement.realized_facets'),
    attemptFacets: parseStringList(rawInvolvement.attempt_facets, 'involvement.attempt_facets'),
    roles: parseStringList(rawInvolvement.roles, 'involvement.roles'),
  }
  if (involvement.realizedFacets.length === 0) {
    throw new Error('ntr.toml: involvement.realized_facets 至少需要一个 facet')
  }
  return { schemaVersion, involvement }
}

export function getNtrDefinitions(): NtrDefinitions {
  const defs = getDefinition<NtrDefinitions>('ntr')
  if (!defs) throw new Error('ntr 定义尚未加载（缺少 ntr.toml）')
  return defs
}
