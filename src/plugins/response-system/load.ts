import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { ActionFamilyRule, ResponseDefinitions } from './types'

const RULE_KEYS = ['label', 'base', 'threshold', 'dimensions', 'traits'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isValidThreshold(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 100
}

/**
 * 先按原始层校验 families 结构：标量/数组直接交给 deepMerge 会被摊成
 * 字符索引对象，必须在合并前拒绝。
 */
function validateRawFamilies(rawTomlMap: RawTomlMap, modName: string): void {
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!(path.endsWith('/response.toml') || path === `/mods/${modName}/definitions/response.toml`)) continue
    const data = parseFile(path, raw) as Record<string, unknown>
    if (data.families !== undefined && !isPlainObject(data.families)) {
      throw new Error('response.toml: families 必须是表（对象）')
    }
  }
}

function parseNumberTable(
  value: unknown,
  fieldPath: string,
  ownerPath: string,
  fieldName: string,
): Record<string, number> | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`response.toml: ${ownerPath} 的 ${fieldName} 必须是表（对象）`)
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!isFiniteNumber(item)) {
      throw new Error(`response.toml: ${fieldPath}."${key}" 必须是有限数字`)
    }
    result[key] = item
  }
  return result
}

export function loadResponseDefinitions(rawTomlMap: RawTomlMap, modName: string): ResponseDefinitions {
  validateRawFamilies(rawTomlMap, modName)
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const rawFamilies = loadMerged<unknown>('response.toml', 'families')
  if (!isPlainObject(rawFamilies) || Object.keys(rawFamilies).length === 0) {
    throw new Error('response.toml: families 必须是非空表')
  }

  const families: Record<string, ActionFamilyRule> = {}
  for (const [familyId, rawRule] of Object.entries(rawFamilies)) {
    if (familyId.trim() === '') {
      throw new Error('response.toml: families 含空家族名')
    }
    if (!isPlainObject(rawRule)) {
      throw new Error(`response.toml: families."${familyId}" 必须是表（对象）`)
    }
    const ownerPath = `families."${familyId}"`
    for (const key of Object.keys(rawRule)) {
      if (!(RULE_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `response.toml: ${ownerPath} 含未知字段 '${key}'（仅支持 label/base/threshold/dimensions/traits）`,
        )
      }
    }

    const rule: ActionFamilyRule = {}
    if (rawRule.label !== undefined) {
      if (typeof rawRule.label !== 'string') {
        throw new Error(`response.toml: ${ownerPath} 的 label 必须是字符串`)
      }
      rule.label = rawRule.label
    }
    if (rawRule.base !== undefined) {
      if (!isFiniteNumber(rawRule.base)) {
        throw new Error(`response.toml: ${ownerPath} 的 base 必须是有限数字`)
      }
      rule.base = rawRule.base
    }
    if (rawRule.threshold !== undefined) {
      if (!isValidThreshold(rawRule.threshold)) {
        throw new Error(`response.toml: ${ownerPath} 的 threshold 必须是 0-100 的有限数字`)
      }
      rule.threshold = rawRule.threshold
    }

    const dimensions = parseNumberTable(
      rawRule.dimensions,
      `${ownerPath}.dimensions`,
      ownerPath,
      'dimensions',
    )
    if (dimensions) rule.dimensions = dimensions
    const traits = parseNumberTable(rawRule.traits, `${ownerPath}.traits`, ownerPath, 'traits')
    if (traits) rule.traits = traits

    families[familyId] = rule
  }

  return { families }
}

export function getResponseDefinitions(): ResponseDefinitions {
  const defs = getDefinition<ResponseDefinitions>('response')
  if (!defs) throw new Error('response 定义尚未加载（缺少 response.toml）')
  return defs
}
