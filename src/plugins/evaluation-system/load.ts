import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import { compileScopedCondition } from '../../core/condition-engine'
import type { DimensionRule, EvaluationDefinitions, EvaluationScoreModifier } from './types'

const RULE_KEYS = ['label', 'base', 'facets', 'traits', 'context', 'agency', 'modifiers'] as const
const MODIFIER_KEYS = ['when', 'add', 'mul'] as const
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

function parseContextTable(
  value: unknown,
  fieldPath: string,
  ownerPath: string,
): Record<string, number> | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`evaluation.toml: ${ownerPath} 的 context 必须是表（对象）`)
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    const dot = key.indexOf('.')
    if (dot <= 0 || dot === key.length - 1) {
      throw new Error(
        `evaluation.toml: ${fieldPath}."${key}" 不是合法的 context 键（应为 <providerId>.<field>）`,
      )
    }
    if (!isFiniteNumber(item)) {
      throw new Error(`evaluation.toml: ${fieldPath}."${key}" 必须是有限数字`)
    }
    result[key] = item
  }
  return result
}

function parseModifiers(value: unknown, fieldPath: string): EvaluationScoreModifier[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`evaluation.toml: ${fieldPath} 必须是非空数组`)
  }
  const result: EvaluationScoreModifier[] = []
  for (let i = 0; i < value.length; i++) {
    const raw = value[i]
    const itemPath = `${fieldPath}[${i}]`
    if (!isPlainObject(raw)) {
      throw new Error(`evaluation.toml: ${itemPath} 必须是表（对象）`)
    }
    for (const key of Object.keys(raw)) {
      if (!(MODIFIER_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `evaluation.toml: ${itemPath} 含未知字段 '${key}'（仅支持 ${MODIFIER_KEYS.join('/')}）`,
        )
      }
    }
    const modifier: EvaluationScoreModifier = {}
    if (raw.when !== undefined) {
      if (typeof raw.when !== 'string' || raw.when.trim() === '') {
        throw new Error(`evaluation.toml: ${itemPath}.when 必须是非空字符串`)
      }
      try {
        compileScopedCondition(raw.when.trim())
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        throw new Error(`evaluation.toml: ${itemPath}.when 非法：${reason}`, { cause: err })
      }
      modifier.when = raw.when.trim()
    }
    if (raw.add !== undefined) {
      if (!isFiniteNumber(raw.add)) {
        throw new Error(`evaluation.toml: ${itemPath}.add 必须是有限数字`)
      }
      modifier.add = raw.add
    }
    if (raw.mul !== undefined) {
      if (!isFiniteNumber(raw.mul) || raw.mul < 0) {
        throw new Error(`evaluation.toml: ${itemPath}.mul 必须是非负有限数字`)
      }
      modifier.mul = raw.mul
    }
    if (modifier.add === undefined && modifier.mul === undefined) {
      throw new Error(`evaluation.toml: ${itemPath} 必须至少写 add 或 mul 之一`)
    }
    result.push(modifier)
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
          `evaluation.toml: ${ownerPath} 含未知字段 '${key}'（仅支持 ${RULE_KEYS.join('/')}）`,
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
    const context = parseContextTable(rawRule.context, `${ownerPath}.context`, ownerPath)
    if (context) rule.context = context
    const agency = parseNumberTable(
      rawRule.agency,
      `${ownerPath}.agency`,
      ownerPath,
      'agency',
      AGENCY_BOOLEAN_KEYS,
    )
    if (agency) rule.agency = agency
    const modifiers = parseModifiers(rawRule.modifiers, `${ownerPath}.modifiers`)
    if (modifiers) rule.modifiers = modifiers

    dimensions[dimId] = rule
  }

  return { dimensions }
}

export function getEvaluationDefinitions(): EvaluationDefinitions {
  const defs = getDefinition<EvaluationDefinitions>('evaluation')
  if (!defs) throw new Error('evaluation 定义尚未加载（缺少 evaluation.toml）')
  return defs
}
