import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { StakeDefinitions, StakeRoleRule, StakeThresholds } from './types'

const RULE_KEYS = ['partner', 'exclusive', 'romantic', 'sexual'] as const
const AXIS_ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/

function validThreshold(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateRoleRules(value: unknown): asserts value is Record<string, StakeRoleRule> {
  if (!isPlainObject(value)) {
    throw new Error('stake.toml: roles 必须是表（对象）')
  }
  for (const [roleId, rule] of Object.entries(value)) {
    if (!isPlainObject(rule)) {
      throw new Error(`stake.toml: roles."${roleId}" 必须是表（对象）`)
    }
    for (const key of Object.keys(rule)) {
      if (!(RULE_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `stake.toml: roles."${roleId}" 含未知字段 '${key}'（仅支持 partner/exclusive/romantic/sexual）`,
        )
      }
    }
    for (const key of RULE_KEYS) {
      if (rule[key] !== undefined && typeof rule[key] !== 'boolean') {
        throw new Error(`stake.toml: roles."${roleId}" 的 ${key} 必须是布尔值`)
      }
    }
  }
}

function validateRawRoleRules(rawTomlMap: RawTomlMap, modName: string): void {
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!(path.endsWith('/stake.toml') || path === `/mods/${modName}/definitions/stake.toml`)) continue
    const data = parseFile(path, raw) as Record<string, unknown>
    if (data.roles !== undefined) validateRoleRules(data.roles)
  }
}

export function loadStakeDefinitions(rawTomlMap: RawTomlMap, modName: string): StakeDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const values = loadMerged<StakeDefinitions['values']>('stake.toml', 'values')
  const thresholds = loadMerged<StakeThresholds>('stake.toml', 'thresholds')

  if (
    !values
    || typeof values.affection !== 'string'
    || typeof values.desire !== 'string'
    || !AXIS_ID_RE.test(values.affection)
    || !AXIS_ID_RE.test(values.desire)
  ) {
    throw new Error('stake.toml: [values] 必须定义关系轴 ID 字符串 affection 与 desire')
  }
  if (!thresholds || !validThreshold(thresholds.affection) || !validThreshold(thresholds.desire)) {
    throw new Error('stake.toml: [thresholds] 的 affection/desire 必须是 0-100 的数字')
  }

  validateRawRoleRules(rawTomlMap, modName)
  const roles: unknown = loadMerged<unknown>('stake.toml', 'roles') ?? {}
  validateRoleRules(roles)
  return { values, thresholds, roles }
}

export function getStakeDefinitions(): StakeDefinitions {
  const defs = getDefinition<StakeDefinitions>('stake')
  if (!defs) throw new Error('stake 定义尚未加载（缺少 stake.toml）')
  return defs
}
