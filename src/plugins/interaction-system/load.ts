import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { InteractionActionRule, InteractionDefinitions } from './types'

const RULE_KEYS = ['label', 'executor', 'base', 'threshold', 'dimensions', 'traits'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validateRawActions(rawTomlMap: RawTomlMap, modName: string): void {
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!(path.endsWith('/interaction.toml') || path === `/mods/${modName}/definitions/interaction.toml`)) continue
    const data = parseFile(path, raw) as Record<string, unknown>
    if (data.actions !== undefined && !isPlainObject(data.actions)) {
      throw new Error('interaction.toml: actions 必须是表（对象）')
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
    throw new Error(`interaction.toml: ${ownerPath} 的 ${fieldName} 必须是表（对象）`)
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!isFiniteNumber(item)) {
      throw new Error(`interaction.toml: ${fieldPath}."${key}" 必须是有限数字`)
    }
    result[key] = item
  }
  return result
}

export function loadInteractionDefinitions(rawTomlMap: RawTomlMap, modName: string): InteractionDefinitions {
  validateRawActions(rawTomlMap, modName)
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const rawActions = loadMerged<unknown>('interaction.toml', 'actions')
  if (!isPlainObject(rawActions) || Object.keys(rawActions).length === 0) {
    throw new Error('interaction.toml: actions 必须是非空表')
  }

  const actions: Record<string, InteractionActionRule> = {}
  for (const [actionId, rawRule] of Object.entries(rawActions)) {
    if (actionId.trim() === '') {
      throw new Error('interaction.toml: actions 含空行动名')
    }
    if (!isPlainObject(rawRule)) {
      throw new Error(`interaction.toml: actions."${actionId}" 必须是表（对象）`)
    }
    const ownerPath = `actions."${actionId}"`
    for (const key of Object.keys(rawRule)) {
      if (!(RULE_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `interaction.toml: ${ownerPath} 含未知字段 '${key}'（仅支持 ${RULE_KEYS.join('/')}）`,
        )
      }
    }

    if (typeof rawRule.executor !== 'string' || rawRule.executor.trim() === '') {
      throw new Error(`interaction.toml: ${ownerPath} 的 executor 必须是非空字符串`)
    }
    const rule: InteractionActionRule = { executor: rawRule.executor.trim() }

    if (rawRule.label !== undefined) {
      if (typeof rawRule.label !== 'string') {
        throw new Error(`interaction.toml: ${ownerPath} 的 label 必须是字符串`)
      }
      rule.label = rawRule.label
    }
    if (rawRule.base !== undefined) {
      if (!isFiniteNumber(rawRule.base)) {
        throw new Error(`interaction.toml: ${ownerPath} 的 base 必须是有限数字`)
      }
      rule.base = rawRule.base
    }
    if (rawRule.threshold !== undefined) {
      if (!isFiniteNumber(rawRule.threshold) || rawRule.threshold < 0 || rawRule.threshold > 100) {
        throw new Error(`interaction.toml: ${ownerPath} 的 threshold 必须是 0..100 的有限数字`)
      }
      rule.threshold = rawRule.threshold
    }
    const dimensions = parseNumberTable(rawRule.dimensions, `${ownerPath}.dimensions`, ownerPath, 'dimensions')
    if (dimensions) rule.dimensions = dimensions
    const traits = parseNumberTable(rawRule.traits, `${ownerPath}.traits`, ownerPath, 'traits')
    if (traits) rule.traits = traits

    actions[actionId] = rule
  }

  return { actions }
}

export function getInteractionDefinitions(): InteractionDefinitions {
  const defs = getDefinition<InteractionDefinitions>('interaction')
  if (!defs) throw new Error('interaction 定义尚未加载（缺少 interaction.toml）')
  return defs
}
