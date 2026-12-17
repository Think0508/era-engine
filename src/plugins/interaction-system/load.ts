import { deepMerge } from '../../core/template'
import { parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import { compileScopedCondition } from '../../core/condition-engine'
import type { RawTomlMap } from '../../core/mod-types'
import type { EvaluationDefinitions } from '../evaluation-system/types'
import type { TraitDefinitions } from '../trait-system/types'
import type { EventIntent } from '../event-fact-system/types'
import { SITUATION_TYPES, type PropositionTruth, type SituationType } from '../event-fact-system/situation'
import { getSituationFieldRange, isKnownSituationField } from '../event-fact-system/situation-fields'
import {
  DEFAULT_INTERACTION_NARRATIVE_EVENT,
  INTERACTION_SCHEMA_VERSION,
  type InteractionActionRule,
  type InteractionConsideration,
  type InteractionDefinitions,
  type InteractionOutcome,
  type InteractionRulePack,
  type InteractionRulePackMatch,
  type InteractionScoreModifier,
  type InteractionTargetAggregate,
  type InteractionTargeting,
  type InteractionTargetingMode,
} from './types'

const TOP_LEVEL_KEYS = ['schema_version', 'rule_packs'] as const
const PACK_KEYS = ['label', 'situations', 'match', 'enabled', 'when', 'actions'] as const
const MATCH_KEYS = ['kinds', 'facets_all', 'facets_any', 'intents', 'roles', 'claim_truths'] as const
const ACTION_KEYS = [
  'label',
  'executor',
  'base',
  'threshold',
  'enabled',
  'when',
  'targeting',
  'outcome',
  'dimensions',
  'traits',
  'context',
  'considerations',
  'modifiers',
  'result_keys',
  'narrative_event',
] as const
const CONSIDERATION_KEYS = ['source', 'weight', 'range', 'when'] as const
const RANGE_KEYS = ['from', 'to'] as const
const MODIFIER_KEYS = ['when', 'add', 'mul'] as const
const TARGETING_KEYS = ['mode', 'aggregate', 'when'] as const
const TARGETING_MODES: readonly InteractionTargetingMode[] = ['self', 'single', 'all']
const TARGET_AGGREGATES: readonly InteractionTargetAggregate[] = ['max', 'mean', 'min', 'sum']
const OUTCOME_KEYS = ['kind', 'facets', 'visibility', 'perception', 'payload', 'results', 'reveals'] as const
const OUTCOME_VISIBILITIES = ['private', 'present', 'public', 'secret'] as const
const EVENT_INTENTS: readonly EventIntent[] = [
  'intentional',
  'accidental',
  'induced',
  'coerced',
  'unconscious',
]
const PROPOSITION_TRUTHS: readonly PropositionTruth[] = ['true', 'false', 'unknown']

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

interface InteractionLayer {
  path: string
  kind: 'default' | 'mod'
  data: Record<string, unknown>
}

function isModInteractionPath(path: string, modName: string): boolean {
  return path === `/mods/${modName}/definitions/interaction.toml`
}

function isInteractionTomlPath(path: string): boolean {
  return path.endsWith('/interaction.toml')
}

function pluginNameOfDefaultPath(path: string): string | null {
  const match = /^\/src\/plugins\/([^/]+)\/data\/default\/interaction\.toml$/.exec(path)
  return match ? match[1] : null
}

function collectLayers(rawTomlMap: RawTomlMap, modName: string): InteractionLayer[] {
  const defaults: Array<{ path: string; order: number }> = []
  let modPath: string | null = null
  for (const path of Object.keys(rawTomlMap)) {
    if (!isInteractionTomlPath(path)) continue
    if (isModInteractionPath(path, modName)) {
      modPath = path
      continue
    }
    if (path.startsWith('/mods/')) continue
    const pluginName = pluginNameOfDefaultPath(path)
    defaults.push({ path, order: pluginName === 'interaction-system' ? 0 : 1 })
  }
  defaults.sort((a, b) => a.order - b.order || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const layers: InteractionLayer[] = []
  for (const { path } of defaults) {
    const data = parseFile(path, rawTomlMap[path]) as unknown
    layers.push({ path, kind: 'default', data: data as Record<string, unknown> })
  }
  if (modPath !== null) {
    const data = parseFile(modPath, rawTomlMap[modPath]) as unknown
    layers.push({ path: modPath, kind: 'mod', data: data as Record<string, unknown> })
  }
  return layers
}

function validateLayerHeader(layer: InteractionLayer): Record<string, unknown> {
  const data = layer.data
  if (!isPlainObject(data)) {
    throw new Error(`interaction.toml: 顶层必须是表（对象）：${layer.path}`)
  }
  for (const key of Object.keys(data)) {
    if (!(TOP_LEVEL_KEYS as readonly string[]).includes(key)) {
      if (key === 'actions') {
        throw new Error(
          `interaction.toml: 含未知顶层字段 'actions'（旧 [actions] 格式已移除，请迁移到 [rule_packs.<id>.actions.<action>]）：${layer.path}`,
        )
      }
      throw new Error(
        `interaction.toml: 含未知顶层字段 '${key}'（仅支持 ${TOP_LEVEL_KEYS.join('/')}）：${layer.path}`,
      )
    }
  }
  const version = data.schema_version
  if (version === undefined) {
    throw new Error(
      `interaction.toml: 缺少 schema_version（当前支持 ${INTERACTION_SCHEMA_VERSION}）：${layer.path}`,
    )
  }
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new Error(
      `interaction.toml: schema_version 必须是整数（当前支持 ${INTERACTION_SCHEMA_VERSION}）：${layer.path}`,
    )
  }
  if (version !== INTERACTION_SCHEMA_VERSION) {
    const legacy = version === 1 || version === 2
      ? `；v${version} 规则包格式已移除，请迁移为 schema_version = ${INTERACTION_SCHEMA_VERSION}`
      : ''
    throw new Error(
      `interaction.toml: 不支持的 schema_version ${version}（当前支持 ${INTERACTION_SCHEMA_VERSION}${legacy}）：${layer.path}`,
    )
  }
  if (data.rule_packs !== undefined && !isPlainObject(data.rule_packs)) {
    throw new Error(`interaction.toml: rule_packs 必须是表（对象）：${layer.path}`)
  }
  if (data.rule_packs === undefined || !isPlainObject(data.rule_packs)) {
    throw new Error(`interaction.toml: rule_packs 必须是非空表：${layer.path}`)
  }
  const rawPacks = data.rule_packs
  if (Object.keys(rawPacks).length === 0) {
    throw new Error(`interaction.toml: rule_packs 必须是非空表：${layer.path}`)
  }
  for (const [packId, rawPack] of Object.entries(rawPacks)) {
    if (!isPlainObject(rawPack)) {
      throw new Error(`interaction.toml: rule_packs."${packId}" 必须是表（对象）：${layer.path}`)
    }
    if (rawPack.match !== undefined && !isPlainObject(rawPack.match)) {
      throw new Error(`interaction.toml: rule_packs."${packId}".match 必须是表（对象）：${layer.path}`)
    }
    if (rawPack.targeting !== undefined && !isPlainObject(rawPack.targeting)) {
      throw new Error(`interaction.toml: rule_packs."${packId}".targeting 必须是表（对象）：${layer.path}`)
    }
    if (rawPack.outcome !== undefined && !isPlainObject(rawPack.outcome)) {
      throw new Error(`interaction.toml: rule_packs."${packId}".outcome 必须是表（对象）：${layer.path}`)
    }
    if (rawPack.actions !== undefined) {
      if (!isPlainObject(rawPack.actions)) {
        throw new Error(`interaction.toml: rule_packs."${packId}".actions 必须是表（对象）：${layer.path}`)
      }
      for (const [actionId, rawAction] of Object.entries(rawPack.actions)) {
        if (!isPlainObject(rawAction)) {
          throw new Error(
            `interaction.toml: rule_packs."${packId}".actions."${actionId}" 必须是表（对象）：${layer.path}`,
          )
        }
        if (rawAction.targeting !== undefined && !isPlainObject(rawAction.targeting)) {
          throw new Error(
            `interaction.toml: rule_packs."${packId}".actions."${actionId}".targeting 必须是表（对象）：${layer.path}`,
          )
        }
        if (rawAction.outcome !== undefined && !isPlainObject(rawAction.outcome)) {
          throw new Error(
            `interaction.toml: rule_packs."${packId}".actions."${actionId}".outcome 必须是表（对象）：${layer.path}`,
          )
        }
      }
    }
  }
  return data as Record<string, unknown>
}

function parseStringArray(value: unknown, fieldPath: string): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是字符串数组`)
  }
  if (value.length === 0) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是非空字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (typeof item !== 'string' || item.trim() === '') {
      throw new Error(`interaction.toml: ${fieldPath}[${i}] 必须是非空字符串`)
    }
    const normalized = item.trim()
    if (!result.includes(normalized)) result.push(normalized)
  }
  return result
}

function parseNumberTable(
  value: unknown,
  fieldPath: string,
): Record<string, number> | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是表（对象）`)
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (key.trim() === '') {
      throw new Error(`interaction.toml: ${fieldPath} 含空键`)
    }
    if (!isFiniteNumber(item)) {
      throw new Error(`interaction.toml: ${fieldPath}."${key}" 必须是有限数字`)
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
    throw new Error(`interaction.toml: ${ownerPath} 的 context 必须是表（对象）`)
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    const dot = key.indexOf('.')
    if (dot <= 0 || dot === key.length - 1) {
      throw new Error(
        `interaction.toml: ${fieldPath}."${key}" 不是合法的 context 键（应为 <providerId>.<field>）`,
      )
    }
    if (!isFiniteNumber(item)) {
      throw new Error(`interaction.toml: ${fieldPath}."${key}" 必须是有限数字`)
    }
    result[key] = item
  }
  return result
}

function parseMatch(value: unknown, fieldPath: string): InteractionRulePackMatch {
  if (!isPlainObject(value)) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是表（对象）`)
  }
  for (const key of Object.keys(value)) {
    if (!(MATCH_KEYS as readonly string[]).includes(key)) {
      throw new Error(`interaction.toml: ${fieldPath} 含未知字段 '${key}'（仅支持 ${MATCH_KEYS.join('/')}）`)
    }
  }
  const match: InteractionRulePackMatch = {}
  const kinds = parseStringArray(value.kinds, `${fieldPath}.kinds`)
  if (kinds) match.kinds = kinds
  const facetsAll = parseStringArray(value.facets_all, `${fieldPath}.facets_all`)
  if (facetsAll) match.facetsAll = facetsAll
  const facetsAny = parseStringArray(value.facets_any, `${fieldPath}.facets_any`)
  if (facetsAny) match.facetsAny = facetsAny
  if (value.intents !== undefined) {
    const intents = parseStringArray(value.intents, `${fieldPath}.intents`)!
    for (let i = 0; i < intents.length; i++) {
      if (!EVENT_INTENTS.includes(intents[i] as EventIntent)) {
        throw new Error(
          `interaction.toml: ${fieldPath}.intents[${i}] 含非法意图 '${intents[i]}'（仅支持 ${EVENT_INTENTS.join('/')}）`,
        )
      }
    }
    match.intents = intents as EventIntent[]
  }
  const roles = parseStringArray(value.roles, `${fieldPath}.roles`)
  if (roles) match.roles = roles
  if (value.claim_truths !== undefined) {
    const truths = parseStringArray(value.claim_truths, `${fieldPath}.claim_truths`)!
    for (let i = 0; i < truths.length; i++) {
      if (!PROPOSITION_TRUTHS.includes(truths[i] as PropositionTruth)) {
        throw new Error(
          `interaction.toml: ${fieldPath}.claim_truths[${i}] 含非法真值 '${truths[i]}'（仅支持 ${PROPOSITION_TRUTHS.join('/')}）`,
        )
      }
    }
    match.claimTruths = truths as PropositionTruth[]
  }
  return match
}

function parseResultKeys(value: unknown, fieldPath: string): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是非空字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (typeof item !== 'string' || item.trim() === '') {
      throw new Error(`interaction.toml: ${fieldPath}[${i}] 必须是非空字符串`)
    }
    const normalized = item.trim()
    if (result.includes(normalized)) {
      throw new Error(`interaction.toml: ${fieldPath} 含重复结果键 '${normalized}'`)
    }
    result.push(normalized)
  }
  return result
}

function parseBoolean(value: unknown, fieldPath: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new Error(`interaction.toml: ${fieldPath} 必须是布尔值`)
  }
  return value
}

function parseWhen(value: unknown, fieldPath: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`interaction.toml: ${fieldPath} 的 when 必须是非空字符串`)
  }
  const expression = value.trim()
  try {
    compileScopedCondition(expression)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`interaction.toml: ${fieldPath} 的 when 非法：${reason}`, { cause: err })
  }
  return expression
}

function parseRange(value: unknown, fieldPath: string): { from: number; to: number } | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是表（对象，含 from/to）`)
  }
  for (const key of Object.keys(value)) {
    if (!(RANGE_KEYS as readonly string[]).includes(key)) {
      throw new Error(`interaction.toml: ${fieldPath} 含未知字段 '${key}'（仅支持 ${RANGE_KEYS.join('/')}）`)
    }
  }
  if (!isFiniteNumber(value.from)) {
    throw new Error(`interaction.toml: ${fieldPath}.from 必须是有限数字`)
  }
  if (!isFiniteNumber(value.to)) {
    throw new Error(`interaction.toml: ${fieldPath}.to 必须是有限数字`)
  }
  if (value.from >= value.to) {
    throw new Error(`interaction.toml: ${fieldPath} 必须满足 from < to`)
  }
  return { from: value.from, to: value.to }
}

function parseConsiderations(value: unknown, fieldPath: string): InteractionConsideration[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是非空数组`)
  }
  const result: InteractionConsideration[] = []
  for (let i = 0; i < value.length; i++) {
    const raw = value[i]
    const itemPath = `${fieldPath}[${i}]`
    if (!isPlainObject(raw)) {
      throw new Error(`interaction.toml: ${itemPath} 必须是表（对象）`)
    }
    for (const key of Object.keys(raw)) {
      if (!(CONSIDERATION_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `interaction.toml: ${itemPath} 含未知字段 '${key}'（仅支持 ${CONSIDERATION_KEYS.join('/')}）`,
        )
      }
    }
    if (typeof raw.source !== 'string' || raw.source.trim() === '') {
      throw new Error(`interaction.toml: ${itemPath}.source 必须是非空字符串`)
    }
    if (!isFiniteNumber(raw.weight)) {
      throw new Error(`interaction.toml: ${itemPath}.weight 必须是有限数字`)
    }
    const item: InteractionConsideration = {
      source: raw.source.trim(),
      weight: raw.weight,
    }
    const range = parseRange(raw.range, `${itemPath}.range`)
    if (range) item.range = range
    const when = parseWhen(raw.when, itemPath)
    if (when !== undefined) item.when = when
    result.push(item)
  }
  return result
}

function parseModifiers(value: unknown, fieldPath: string): InteractionScoreModifier[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是非空数组`)
  }
  const result: InteractionScoreModifier[] = []
  for (let i = 0; i < value.length; i++) {
    const raw = value[i]
    const itemPath = `${fieldPath}[${i}]`
    if (!isPlainObject(raw)) {
      throw new Error(`interaction.toml: ${itemPath} 必须是表（对象）`)
    }
    for (const key of Object.keys(raw)) {
      if (!(MODIFIER_KEYS as readonly string[]).includes(key)) {
        throw new Error(
          `interaction.toml: ${itemPath} 含未知字段 '${key}'（仅支持 ${MODIFIER_KEYS.join('/')}）`,
        )
      }
    }
    const modifier: InteractionScoreModifier = {}
    const when = parseWhen(raw.when, itemPath)
    if (when !== undefined) modifier.when = when
    if (raw.add !== undefined) {
      if (!isFiniteNumber(raw.add)) {
        throw new Error(`interaction.toml: ${itemPath}.add 必须是有限数字`)
      }
      modifier.add = raw.add
    }
    if (raw.mul !== undefined) {
      if (!isFiniteNumber(raw.mul) || raw.mul < 0) {
        throw new Error(`interaction.toml: ${itemPath}.mul 必须是非负有限数字`)
      }
      modifier.mul = raw.mul
    }
    if (modifier.add === undefined && modifier.mul === undefined) {
      throw new Error(`interaction.toml: ${itemPath} 必须至少写 add 或 mul 之一`)
    }
    result.push(modifier)
  }
  return result
}

function parseTargeting(value: unknown, fieldPath: string): InteractionTargeting | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是表（对象）`)
  }
  for (const key of Object.keys(value)) {
    if (!(TARGETING_KEYS as readonly string[]).includes(key)) {
      throw new Error(`interaction.toml: ${fieldPath} 含未知字段 '${key}'（仅支持 ${TARGETING_KEYS.join('/')}）`)
    }
  }
  if (typeof value.mode !== 'string' || !(TARGETING_MODES as readonly string[]).includes(value.mode)) {
    throw new Error(
      `interaction.toml: ${fieldPath}.mode '${String(value.mode)}' 非法（仅支持 ${TARGETING_MODES.join('/')}）`,
    )
  }
  const targeting: InteractionTargeting = { mode: value.mode as InteractionTargetingMode }
  if (value.aggregate !== undefined) {
    if (
      typeof value.aggregate !== 'string' ||
      !(TARGET_AGGREGATES as readonly string[]).includes(value.aggregate)
    ) {
      throw new Error(
        `interaction.toml: ${fieldPath}.aggregate '${String(value.aggregate)}' 非法（仅支持 ${TARGET_AGGREGATES.join('/')}）`,
      )
    }
    if (value.mode !== 'all') {
      throw new Error(`interaction.toml: ${fieldPath}.aggregate 仅支持 mode = "all"`)
    }
    targeting.aggregate = value.aggregate as InteractionTargetAggregate
  }
  const when = parseWhen(value.when, fieldPath)
  if (when !== undefined) targeting.when = when
  return targeting
}

function parseOutcome(value: unknown, fieldPath: string): InteractionOutcome | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是表（对象）`)
  }
  for (const key of Object.keys(value)) {
    if (!(OUTCOME_KEYS as readonly string[]).includes(key)) {
      throw new Error(`interaction.toml: ${fieldPath} 含未知字段 '${key}'（仅支持 ${OUTCOME_KEYS.join('/')}）`)
    }
  }
  const outcome: InteractionOutcome = {}
  if (value.kind !== undefined) {
    if (typeof value.kind !== 'string' || value.kind.trim() === '') {
      throw new Error(`interaction.toml: ${fieldPath}.kind 必须是非空字符串`)
    }
    outcome.kind = value.kind.trim()
  }
  const facets = parseStringArray(value.facets, `${fieldPath}.facets`)
  if (facets) outcome.facets = facets
  if (value.visibility !== undefined) {
    if (
      typeof value.visibility !== 'string' ||
      !(OUTCOME_VISIBILITIES as readonly string[]).includes(value.visibility)
    ) {
      throw new Error(
        `interaction.toml: ${fieldPath}.visibility '${String(value.visibility)}' 非法（仅支持 ${OUTCOME_VISIBILITIES.join('/')}）`,
      )
    }
    outcome.visibility = value.visibility as InteractionOutcome['visibility']
  }
  if (value.perception !== undefined) {
    if (!isPlainObject(value.perception)) {
      throw new Error(`interaction.toml: ${fieldPath}.perception 必须是表（对象）`)
    }
    for (const key of Object.keys(value.perception)) {
      if (key !== 'difficulty') {
        throw new Error(`interaction.toml: ${fieldPath}.perception 含未知字段 '${key}'（仅支持 difficulty）`)
      }
    }
    const perception: { difficulty?: number } = {}
    if (value.perception.difficulty !== undefined) {
      if (
        !isFiniteNumber(value.perception.difficulty) ||
        value.perception.difficulty < 0 ||
        value.perception.difficulty > 100
      ) {
        throw new Error(`interaction.toml: ${fieldPath}.perception.difficulty 必须是 0..100 的有限数字`)
      }
      perception.difficulty = value.perception.difficulty
    }
    outcome.perception = perception
  }
  if (value.payload !== undefined) {
    if (!isPlainObject(value.payload)) {
      throw new Error(`interaction.toml: ${fieldPath}.payload 必须是表（对象）`)
    }
    outcome.payload = JSON.parse(JSON.stringify(value.payload)) as Record<string, unknown>
  }
  if (value.results !== undefined) {
    if (!isPlainObject(value.results)) {
      throw new Error(`interaction.toml: ${fieldPath}.results 必须是表（对象）`)
    }
    outcome.results = JSON.parse(JSON.stringify(value.results)) as Record<string, unknown>
  }
  if (value.reveals !== undefined) {
    if (!isPlainObject(value.reveals)) {
      throw new Error(`interaction.toml: ${fieldPath}.reveals 必须是表（对象）`)
    }
    for (const key of Object.keys(value.reveals)) {
      if (key !== 'source_event') {
        throw new Error(`interaction.toml: ${fieldPath}.reveals 含未知字段 '${key}'（仅支持 source_event）`)
      }
    }
    const reveals: NonNullable<InteractionOutcome['reveals']> = {}
    if (value.reveals.source_event !== undefined) {
      if (typeof value.reveals.source_event !== 'boolean') {
        throw new Error(`interaction.toml: ${fieldPath}.reveals.source_event 必须是布尔值`)
      }
      reveals.sourceEvent = value.reveals.source_event
    }
    outcome.reveals = reveals
  }
  return outcome
}

function parseSituations(value: unknown, fieldPath: string, legacySituation: unknown): SituationType[] {
  if (value === undefined && legacySituation !== undefined) {
    throw new Error(
      `interaction.toml: ${fieldPath} 含旧字段 'situation'（schema_version = ${INTERACTION_SCHEMA_VERSION} 请改用 situations = [...]）`,
    )
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`interaction.toml: ${fieldPath} 必须是非空字符串数组`)
  }
  const situations: SituationType[] = []
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (typeof item !== 'string' || !(SITUATION_TYPES as readonly string[]).includes(item)) {
      throw new Error(
        `interaction.toml: ${fieldPath}[${i}] '${String(item)}' 不支持（当前支持 ${SITUATION_TYPES.join('/')}）`,
      )
    }
    if (!situations.includes(item as SituationType)) situations.push(item as SituationType)
  }
  return situations
}

export function loadInteractionDefinitions(
  rawTomlMap: RawTomlMap,
  modName: string,
): InteractionDefinitions {
  const layers = collectLayers(rawTomlMap, modName)
  if (layers.length === 0) {
    throw new Error('interaction.toml: 缺少规则包定义')
  }
  const mergedPacks: Record<string, unknown> = {}
  const packOwners = new Map<string, string>()
  const actionOwners = new Map<string, { packId: string; path: string }>()

  for (const layer of layers) {
    const data = validateLayerHeader(layer)
    const rawPacks = data.rule_packs as Record<string, Record<string, unknown>>
    if (layer.kind === 'default') {
      for (const [packId, rawPack] of Object.entries(rawPacks)) {
        const existingPack = packOwners.get(packId)
        if (existingPack !== undefined) {
          throw new Error(
            `interaction.toml: 规则包 '${packId}' 在默认层 '${existingPack}' 与 '${layer.path}' 中重复（跨默认层规则包 id 必须唯一）`,
          )
        }
        packOwners.set(packId, layer.path)
        if (isPlainObject(rawPack.actions)) {
          for (const actionId of Object.keys(rawPack.actions)) {
            const existingAction = actionOwners.get(actionId)
            if (existingAction !== undefined) {
              throw new Error(
                `interaction.toml: 行动 id '${actionId}' 在规则包 '${existingAction.packId}'（${existingAction.path}）与 '${packId}'（${layer.path}）中重复（跨默认层行动 id 必须唯一，域包请使用前缀）`,
              )
            }
            actionOwners.set(actionId, { packId, path: layer.path })
          }
        }
      }
    }
    const merged = deepMerge(mergedPacks, rawPacks) as Record<string, unknown>
    for (const key of Object.keys(mergedPacks)) delete mergedPacks[key]
    Object.assign(mergedPacks, merged)
  }

  const rulePacks: Record<string, InteractionRulePack> = {}
  const finalActionOwners = new Map<string, string>()
  for (const [packId, rawPack] of Object.entries(mergedPacks)) {
    if (packId.trim() === '') {
      throw new Error('interaction.toml: rule_packs 含空规则包名')
    }
    if (!isPlainObject(rawPack)) {
      throw new Error(`interaction.toml: rule_packs."${packId}" 必须是表（对象）`)
    }
    const packPath = `rule_packs."${packId}"`
    for (const key of Object.keys(rawPack)) {
      if (!(PACK_KEYS as readonly string[]).includes(key)) {
        if (key === 'situation') {
          throw new Error(
            `interaction.toml: ${packPath} 含旧字段 'situation'（schema_version = ${INTERACTION_SCHEMA_VERSION} 请改用 situations = [...]）`,
          )
        }
        throw new Error(
          `interaction.toml: ${packPath} 含未知字段 '${key}'（仅支持 ${PACK_KEYS.join('/')}）`,
        )
      }
    }

    const pack: InteractionRulePack = {
      situations: parseSituations(rawPack.situations, `${packPath}.situations`, rawPack.situation),
      actions: {},
    }
    if (rawPack.label !== undefined) {
      if (typeof rawPack.label !== 'string') {
        throw new Error(`interaction.toml: ${packPath} 的 label 必须是字符串`)
      }
      pack.label = rawPack.label
    }
    if (rawPack.match !== undefined) {
      pack.match = parseMatch(rawPack.match, `${packPath}.match`)
    }
    const enabled = parseBoolean(rawPack.enabled, `${packPath}.enabled`)
    if (enabled !== undefined) pack.enabled = enabled
    const packWhen = parseWhen(rawPack.when, packPath)
    if (packWhen !== undefined) pack.when = packWhen
    if (!isPlainObject(rawPack.actions) || Object.keys(rawPack.actions).length === 0) {
      throw new Error(`interaction.toml: ${packPath} 的 actions 必须是非空表`)
    }

    for (const [actionId, rawAction] of Object.entries(rawPack.actions)) {
      if (actionId.trim() === '') {
        throw new Error(`interaction.toml: ${packPath}.actions 含空行动名`)
      }
      if (!isPlainObject(rawAction)) {
        throw new Error(
          `interaction.toml: ${packPath}.actions."${actionId}" 必须是表（对象）`,
        )
      }
      const existingOwner = finalActionOwners.get(actionId)
      if (existingOwner !== undefined) {
        throw new Error(
          `interaction.toml: 行动 id '${actionId}' 在规则包 '${existingOwner}' 与 '${packId}' 中重复`,
        )
      }
      finalActionOwners.set(actionId, packId)

      const actionPath = `${packPath}.actions."${actionId}"`
      for (const key of Object.keys(rawAction)) {
        if (!(ACTION_KEYS as readonly string[]).includes(key)) {
          throw new Error(
            `interaction.toml: ${actionPath} 含未知字段 '${key}'（仅支持 ${ACTION_KEYS.join('/')}）`,
          )
        }
      }
      if (typeof rawAction.executor !== 'string' || rawAction.executor.trim() === '') {
        throw new Error(`interaction.toml: ${actionPath} 的 executor 必须是非空字符串`)
      }
      const rule: InteractionActionRule = { executor: rawAction.executor.trim() }

      if (rawAction.label !== undefined) {
        if (typeof rawAction.label !== 'string') {
          throw new Error(`interaction.toml: ${actionPath} 的 label 必须是字符串`)
        }
        rule.label = rawAction.label
      }
      if (rawAction.base !== undefined) {
        if (!isFiniteNumber(rawAction.base)) {
          throw new Error(`interaction.toml: ${actionPath} 的 base 必须是有限数字`)
        }
        rule.base = rawAction.base
      }
      if (rawAction.threshold !== undefined) {
        if (!isFiniteNumber(rawAction.threshold) || rawAction.threshold < 0 || rawAction.threshold > 100) {
          throw new Error(`interaction.toml: ${actionPath} 的 threshold 必须是 0..100 的有限数字`)
        }
        rule.threshold = rawAction.threshold
      }
      const actionEnabled = parseBoolean(rawAction.enabled, `${actionPath}.enabled`)
      if (actionEnabled !== undefined) rule.enabled = actionEnabled
      const actionWhen = parseWhen(rawAction.when, actionPath)
      if (actionWhen !== undefined) rule.when = actionWhen
      const targeting = parseTargeting(rawAction.targeting, `${actionPath}.targeting`)
      if (targeting) rule.targeting = targeting
      const outcome = parseOutcome(rawAction.outcome, `${actionPath}.outcome`)
      if (outcome) rule.outcome = outcome
      const dimensions = parseNumberTable(rawAction.dimensions, `${actionPath}.dimensions`)
      if (dimensions) rule.dimensions = dimensions
      const traits = parseNumberTable(rawAction.traits, `${actionPath}.traits`)
      if (traits) rule.traits = traits
      const context = parseContextTable(rawAction.context, `${actionPath}.context`, actionPath)
      if (context) rule.context = context
      const considerations = parseConsiderations(rawAction.considerations, `${actionPath}.considerations`)
      if (considerations) rule.considerations = considerations
      const modifiers = parseModifiers(rawAction.modifiers, `${actionPath}.modifiers`)
      if (modifiers) rule.modifiers = modifiers
      const resultKeys = parseResultKeys(rawAction.result_keys, `${actionPath}.result_keys`)
      if (resultKeys) rule.resultKeys = resultKeys
      if (rawAction.narrative_event !== undefined) {
        if (typeof rawAction.narrative_event !== 'string' || rawAction.narrative_event.trim() === '') {
          throw new Error(`interaction.toml: ${actionPath} 的 narrative_event 必须是非空字符串`)
        }
        rule.narrativeEvent = rawAction.narrative_event.trim()
      }

      pack.actions[actionId] = rule
    }
    rulePacks[packId] = pack
  }

  return { schemaVersion: INTERACTION_SCHEMA_VERSION, rulePacks }
}

function conditionReferences(expression: string | undefined): string[] {
  if (expression === undefined) return []
  return [...compileScopedCondition(expression).references]
}

function allConditionReferences(rule: InteractionActionRule): string[] {
  const refs: string[] = []
  for (const ref of conditionReferences(rule.when)) refs.push(ref)
  for (const ref of conditionReferences(rule.targeting?.when)) refs.push(ref)
  for (const item of rule.considerations ?? []) {
    for (const ref of conditionReferences(item.when)) refs.push(ref)
  }
  for (const modifier of rule.modifiers ?? []) {
    for (const ref of conditionReferences(modifier.when)) refs.push(ref)
  }
  return refs
}

function referenceError(
  packId: string,
  actionId: string | undefined,
  ref: string,
  evaluation: EvaluationDefinitions | undefined,
  trait: TraitDefinitions | undefined,
): string | null {
  const owner = actionId === undefined
    ? `规则包 '${packId}'`
    : `规则包 '${packId}' 的行动 '${actionId}'`
  const dot = ref.indexOf('.')
  if (dot <= 0 || dot === ref.length - 1) {
    return `interaction.toml: ${owner} 的条件引用 '${ref}' 非法（应为 situation.* / dim.* / trait.* 或 <provider>.<field>）`
  }
  const head = ref.slice(0, dot)
  const rest = ref.slice(dot + 1)
  if (head === 'situation') {
    if (!isKnownSituationField(rest)) {
      return `interaction.toml: ${owner} 的条件引用了未知情境字段 '${ref}'`
    }
    return null
  }
  if (head === 'dim') {
    if (!evaluation || !Object.prototype.hasOwnProperty.call(evaluation.dimensions, rest)) {
      return `interaction.toml: ${owner} 的条件引用了未定义的评价维度 '${ref}'`
    }
    return null
  }
  if (head === 'trait') {
    if (trait && !Object.prototype.hasOwnProperty.call(trait.roles, rest)) {
      return `interaction.toml: ${owner} 的条件引用了未定义的语义角色 '${ref}'`
    }
    return null
  }
  return null
}

const DYNAMIC_NUMERIC_SITUATION_PREFIXES = ['payload.', 'claim.', 'offer.', 'threat.', 'deception.'] as const

function considerationSourceError(
  packId: string,
  actionId: string,
  source: string,
  explicitRange: boolean,
  evaluation: EvaluationDefinitions | undefined,
  trait: TraitDefinitions | undefined,
): string | null {
  const owner = `规则包 '${packId}' 的行动 '${actionId}'`
  if (source.startsWith('situation.')) {
    const rest = source.slice('situation.'.length)
    if (!isKnownSituationField(rest)) {
      return `interaction.toml: ${owner} 的考虑项引用了未知情境字段 '${source}'`
    }
    if (getSituationFieldRange(rest) === undefined) {
      const isDynamic = DYNAMIC_NUMERIC_SITUATION_PREFIXES.some(prefix => rest.startsWith(prefix))
      if (!(isDynamic && explicitRange)) {
        return `interaction.toml: ${owner} 的考虑项来源 '${source}' 不是数值字段`
      }
    }
    return null
  }
  if (source.startsWith('dim.')) {
    const dim = source.slice('dim.'.length)
    if (!dim) return `interaction.toml: ${owner} 的考虑项来源 '${source}' 非法`
    if (!evaluation || !Object.prototype.hasOwnProperty.call(evaluation.dimensions, dim)) {
      return `interaction.toml: ${owner} 的考虑项引用了未定义的评价维度 '${source}'`
    }
    return null
  }
  if (source.startsWith('trait.')) {
    const role = source.slice('trait.'.length)
    if (!role) return `interaction.toml: ${owner} 的考虑项来源 '${source}' 非法`
    if (trait && !Object.prototype.hasOwnProperty.call(trait.roles, role)) {
      return `interaction.toml: ${owner} 的考虑项引用了未定义的语义角色 '${source}'`
    }
    return null
  }
  if (source.indexOf('.') <= 0 || source.endsWith('.')) {
    return `interaction.toml: ${owner} 的考虑项来源 '${source}' 非法（应为 <provider>.<field> / dim.* / trait.* / situation.*）`
  }
  return null
}

/** 跨定义校验：评价维度、语义角色、situation 字段与条件引用（post-definition 阶段调用） */
export function validateInteractionCrossReferences(
  definitions: InteractionDefinitions,
  evaluation: EvaluationDefinitions | undefined,
  trait: TraitDefinitions | undefined,
): void {
  for (const [packId, pack] of Object.entries(definitions.rulePacks)) {
    for (const ref of conditionReferences(pack.when)) {
      const message = referenceError(packId, undefined, ref, evaluation, trait)
      if (message) throw new Error(message)
    }
    for (const [actionId, rule] of Object.entries(pack.actions)) {
      for (const dimension of Object.keys(rule.dimensions ?? {})) {
        if (!evaluation || !Object.prototype.hasOwnProperty.call(evaluation.dimensions, dimension)) {
          throw new Error(
            `interaction.toml: 规则包 '${packId}' 的行动 '${actionId}' 引用了未定义的评价维度 '${dimension}'`,
          )
        }
      }
      for (const role of Object.keys(rule.traits ?? {})) {
        if (!trait || !Object.prototype.hasOwnProperty.call(trait.roles, role)) {
          throw new Error(
            `interaction.toml: 规则包 '${packId}' 的行动 '${actionId}' 引用了未定义的语义角色 '${role}'`,
          )
        }
      }
      for (const item of rule.considerations ?? []) {
        const message = considerationSourceError(
          packId,
          actionId,
          item.source,
          item.range !== undefined,
          evaluation,
          trait,
        )
        if (message) throw new Error(message)
      }
      for (const ref of allConditionReferences(rule)) {
        const message = referenceError(packId, actionId, ref, evaluation, trait)
        if (message) throw new Error(message)
      }
    }
  }
}

export interface InteractionRuntimeReferences {
  hasExecutor(id: string): boolean
  /** null/undefined = narrative 系统未启用，跳过叙事事件存在性校验 */
  narrativeEventIds?: ReadonlySet<string> | null
  hasContextProvider(id: string): boolean
  /** 字段是否存在（可选；提供后做字段级校验） */
  hasContextField?(providerId: string, field: string): boolean
  /** provider 字段是否声明了 min/max 归一化区间（可选；用于考虑项 range 校验） */
  hasFieldRange?(providerId: string, field: string): boolean
}

export interface InteractionRuntimeValidationIssue {
  kind: 'executor' | 'narrative_event' | 'context_provider' | 'context_field' | 'range'
  packId: string
  actionId?: string
  ref: string
  message: string
}

function builtinSource(source: string): boolean {
  return source.startsWith('situation.') || source.startsWith('dim.') || source.startsWith('trait.')
}

function parseProviderRef(ref: string): { providerId: string; field: string } | null {
  const dot = ref.indexOf('.')
  if (dot <= 0 || dot === ref.length - 1) return null
  return { providerId: ref.slice(0, dot), field: ref.slice(dot + 1) }
}

/** 引用校验：执行器 / 叙事事件 / 上下文 provider、字段与考虑项归一化范围（plugins_loaded 阶段） */
export function validateInteractionRuntimeReferences(
  definitions: InteractionDefinitions,
  refs: InteractionRuntimeReferences,
): InteractionRuntimeValidationIssue[] {
  const issues: InteractionRuntimeValidationIssue[] = []
  const seen = new Set<string>()

  function push(issue: InteractionRuntimeValidationIssue, dedupeKey?: string): void {
    const key = dedupeKey ?? `${issue.kind}|${issue.packId}|${issue.actionId ?? ''}|${issue.ref}`
    if (seen.has(key)) return
    seen.add(key)
    issues.push(issue)
  }

  function checkProviderKey(
    packId: string,
    actionId: string | undefined,
    ref: string,
    allowBuiltin: boolean,
    requireRange: boolean,
  ): void {
    if (allowBuiltin && builtinSource(ref)) {
      if (requireRange && ref.startsWith('situation.')) {
        const field = ref.slice('situation.'.length)
        if (getSituationFieldRange(field) === undefined) {
          push({
            kind: 'range',
            packId,
            ...(actionId !== undefined ? { actionId } : {}),
            ref,
            message: `interaction: ${actionId ? `规则包 '${packId}' 的行动 '${actionId}'` : `规则包 '${packId}'`} 的考虑项来源 '${ref}' 不是数值字段`,
          })
        }
      }
      return
    }
    const parsed = parseProviderRef(ref)
    if (!parsed) return
    if (!refs.hasContextProvider(parsed.providerId)) {
      push({
        kind: 'context_provider',
        packId,
        ...(actionId !== undefined ? { actionId } : {}),
        ref,
        message: `interaction: ${actionId ? `规则包 '${packId}' 的行动 '${actionId}'` : `规则包 '${packId}'`} 引用了未注册的上下文提供者 '${parsed.providerId}'（'${ref}'）`,
      }, `context_provider|${packId}|${actionId ?? ''}|${parsed.providerId}`)
      return
    }
    if (refs.hasContextField && !refs.hasContextField(parsed.providerId, parsed.field)) {
      push({
        kind: 'context_field',
        packId,
        ...(actionId !== undefined ? { actionId } : {}),
        ref,
        message: `interaction: ${actionId ? `规则包 '${packId}' 的行动 '${actionId}'` : `规则包 '${packId}'`} 引用了未声明的上下文字段 '${ref}'`,
      }, `context_field|${packId}|${actionId ?? ''}|${ref}`)
      return
    }
    if (requireRange && refs.hasFieldRange && !refs.hasFieldRange(parsed.providerId, parsed.field)) {
      push({
        kind: 'range',
        packId,
        ...(actionId !== undefined ? { actionId } : {}),
        ref,
        message: `interaction: ${actionId ? `规则包 '${packId}' 的行动 '${actionId}'` : `规则包 '${packId}'`} 的考虑项来源 '${ref}' 缺少归一化范围（请显式写 range，或让 provider 声明字段 min/max）`,
      })
    }
  }

  for (const [packId, pack] of Object.entries(definitions.rulePacks)) {
    for (const ref of conditionReferences(pack.when)) {
      checkProviderKey(packId, undefined, ref, true, false)
    }
    for (const [actionId, rule] of Object.entries(pack.actions)) {
      if (!refs.hasExecutor(rule.executor)) {
        push({
          kind: 'executor',
          packId,
          actionId,
          ref: rule.executor,
          message: `interaction: 规则包 '${packId}' 的行动 '${actionId}' 引用了未注册执行器 '${rule.executor}'`,
        })
      }
      const narrativeEvent = rule.narrativeEvent ?? DEFAULT_INTERACTION_NARRATIVE_EVENT
      if (refs.narrativeEventIds != null && !refs.narrativeEventIds.has(narrativeEvent)) {
        push({
          kind: 'narrative_event',
          packId,
          actionId,
          ref: narrativeEvent,
          message: `interaction: 规则包 '${packId}' 的行动 '${actionId}' 引用了未声明的叙事事件 '${narrativeEvent}'`,
        })
      }
      for (const key of Object.keys(rule.context ?? {})) {
        checkProviderKey(packId, actionId, key, false, false)
      }
      for (const item of rule.considerations ?? []) {
        checkProviderKey(packId, actionId, item.source, true, item.range === undefined)
      }
      for (const ref of allConditionReferences(rule)) {
        checkProviderKey(packId, actionId, ref, true, false)
      }
    }
  }
  return issues
}

export function getInteractionDefinitions(): InteractionDefinitions {
  const defs = getDefinition<InteractionDefinitions>('interaction')
  if (!defs) throw new Error('interaction 定义尚未加载（缺少 interaction.toml）')
  return defs
}
