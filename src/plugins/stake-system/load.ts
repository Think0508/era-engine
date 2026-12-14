import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { StakeDefinitions, StakeThresholds, StakeTypeRule } from './types'

const RULE_KEYS = ['partner', 'exclusive', 'romantic', 'sexual'] as const

function validThreshold(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 校验 relation_types 表结构（表 → 每项为表 → 仅允许四个布尔键）。 */
function validateRelationTypes(value: unknown): asserts value is Record<string, StakeTypeRule> {
  if (!isPlainObject(value)) {
    throw new Error('stake.toml: relation_types 必须是表（对象）')
  }
  for (const [typeName, rule] of Object.entries(value)) {
    if (!isPlainObject(rule)) {
      throw new Error(`stake.toml: relation_types."${typeName}" 必须是表（对象）`)
    }
    for (const key of Object.keys(rule)) {
      if (!(RULE_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `stake.toml: relation_types."${typeName}" 含未知字段 '${key}'（仅支持 partner/exclusive/romantic/sexual）`,
        )
      }
    }
    for (const key of RULE_KEYS) {
      if (rule[key] !== undefined && typeof rule[key] !== 'boolean') {
        throw new Error(`stake.toml: relation_types."${typeName}" 的 ${key} 必须是布尔值`)
      }
    }
  }
}

/**
 * 先按原始层校验 relation_types 结构：标量/数组若直接交给 deepMerge 会被摊成
 * 字符索引对象或静默吞掉，必须在合并前拒绝。
 */
function validateRawRelationTypes(rawTomlMap: RawTomlMap, modName: string): void {
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!(path.endsWith('/stake.toml') || path === `/mods/${modName}/definitions/stake.toml`)) continue
    const data = parseFile(path, raw) as Record<string, unknown>
    if (data.relation_types !== undefined) {
      validateRelationTypes(data.relation_types)
    }
  }
}

export function loadStakeDefinitions(rawTomlMap: RawTomlMap, modName: string): StakeDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const values = loadMerged<StakeDefinitions['values']>('stake.toml', 'values')
  const thresholds = loadMerged<StakeThresholds>('stake.toml', 'thresholds')

  if (!values || typeof values.affection !== 'string' || typeof values.desire !== 'string') {
    throw new Error('stake.toml: [values] 必须定义字符串 affection 与 desire')
  }
  if (!thresholds || !validThreshold(thresholds.affection) || !validThreshold(thresholds.desire)) {
    throw new Error('stake.toml: [thresholds] 的 affection/desire 必须是 0-100 的数字')
  }

  validateRawRelationTypes(rawTomlMap, modName)
  const relationTypes: unknown = loadMerged<unknown>('stake.toml', 'relation_types') ?? {}
  validateRelationTypes(relationTypes)
  return { values, thresholds, relationTypes }
}

export function getStakeDefinitions(): StakeDefinitions {
  const defs = getDefinition<StakeDefinitions>('stake')
  if (!defs) throw new Error('stake 定义尚未加载（缺少 stake.toml）')
  return defs
}
