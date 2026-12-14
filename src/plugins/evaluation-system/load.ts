import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { DimensionRule, EvaluationDefinitions } from './types'

const RULE_KEYS = ['label', 'base', 'facets', 'traits', 'stake', 'agency'] as const
const STAKE_KEYS = ['romantic', 'sexual', 'partner', 'exclusiveExpectation', 'investment'] as const
const AGENCY_BOOLEAN_KEYS = [
  'couldPrevent',
  'couldLeave',
  'attemptedPrevent',
  'knewCouldPrevent',
  'coerced',
  'concealed',
  'restricted',
] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * 先按原始层校验 dimensions 结构：若标量/数组直接交给 deepMerge 会被摊成
 * 字符索引对象，必须在合并前拒绝。
 */
function validateRawDimensions(rawTomlMap: RawTomlMap, modName: string): void {
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!(path.endsWith('/evaluation.toml') || path === `/mods/${modName}/definitions/evaluation.toml`)) continue
    const data = parseFile(path, raw) as Record<string, unknown>
    if (data.dimensions !== undefined && !isPlainObject(data.dimensions)) {
      throw new Error('evaluation.toml: dimensions 必须是表（对象）')
    }
  }
}

function parseNumberTable(
  value: unknown,
  fieldPath: string,
  ownerPath: string,
  fieldName: string,
  allowedKeys?: readonly string[],
): Record<string, number> | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`evaluation.toml: ${ownerPath} 的 ${fieldName} 必须是表（对象）`)
  }
  if (allowedKeys) {
    for (const key of Object.keys(value)) {
      if (!allowedKeys.includes(key)) {
        throw new Error(
          `evaluation.toml: ${fieldPath} 含未知键 '${key}'（仅支持 ${allowedKeys.join('/')}）`,
        )
      }
    }
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!isFiniteNumber(item)) {
      throw new Error(`evaluation.toml: ${fieldPath}."${key}" 必须是有限数字`)
    }
    result[key] = item
  }
  return result
}

export function loadEvaluationDefinitions(rawTomlMap: RawTomlMap, modName: string): EvaluationDefinitions {
  validateRawDimensions(rawTomlMap, modName)
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const rawDimensions = loadMerged<unknown>('evaluation.toml', 'dimensions')
  if (!isPlainObject(rawDimensions) || Object.keys(rawDimensions).length === 0) {
    throw new Error('evaluation.toml: dimensions 必须是非空表')
  }

  const dimensions: Record<string, DimensionRule> = {}
  for (const [dimId, rawRule] of Object.entries(rawDimensions)) {
    if (dimId.trim() === '') {
      throw new Error('evaluation.toml: dimensions 含空维度名')
    }
    if (!isPlainObject(rawRule)) {
      throw new Error(`evaluation.toml: dimensions."${dimId}" 必须是表（对象）`)
    }
    const ownerPath = `dimensions."${dimId}"`
    for (const key of Object.keys(rawRule)) {
      if (!(RULE_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `evaluation.toml: ${ownerPath} 含未知字段 '${key}'（仅支持 label/base/facets/traits/stake/agency）`,
        )
      }
    }

    const rule: DimensionRule = {}
    if (rawRule.label !== undefined) {
      if (typeof rawRule.label !== 'string') {
        throw new Error(`evaluation.toml: ${ownerPath} 的 label 必须是字符串`)
      }
      rule.label = rawRule.label
    }
    if (rawRule.base !== undefined) {
      if (!isFiniteNumber(rawRule.base)) {
        throw new Error(`evaluation.toml: ${ownerPath} 的 base 必须是有限数字`)
      }
      rule.base = rawRule.base
    }

    const facets = parseNumberTable(rawRule.facets, `${ownerPath}.facets`, ownerPath, 'facets')
    if (facets) rule.facets = facets
    const traits = parseNumberTable(rawRule.traits, `${ownerPath}.traits`, ownerPath, 'traits')
    if (traits) rule.traits = traits
    const stake = parseNumberTable(rawRule.stake, `${ownerPath}.stake`, ownerPath, 'stake', STAKE_KEYS)
    if (stake) rule.stake = stake
    const agency = parseNumberTable(
      rawRule.agency,
      `${ownerPath}.agency`,
      ownerPath,
      'agency',
      AGENCY_BOOLEAN_KEYS,
    )
    if (agency) rule.agency = agency

    dimensions[dimId] = rule
  }

  return { dimensions }
}

export function getEvaluationDefinitions(): EvaluationDefinitions {
  const defs = getDefinition<EvaluationDefinitions>('evaluation')
  if (!defs) throw new Error('evaluation 定义尚未加载（缺少 evaluation.toml）')
  return defs
}
