import type { EvaluationProfile } from '../evaluation-system/types'
import {
  ACCEPTANCE_LEVELS,
  EXTERNAL_DISPLAYS,
  SELF_AWARENESS_LEVELS,
  type AcceptanceLevel,
  type ExternalDisplay,
  type ResponseStateRules,
  type ResponseStateValues,
  type SelfAwarenessLevel,
} from './types'

const STATE_SCORE_NAMES = ['pain', 'comfort', 'arousal'] as const
const STATE_VALUE_KEYS = [
  'pain',
  'comfort',
  'arousal',
  'acceptance',
  'selfAwareness',
  'externalDisplay',
] as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function deriveStateScore(
  name: (typeof STATE_SCORE_NAMES)[number],
  weightTable: unknown,
  evaluation: EvaluationProfile,
): number {
  if (!isPlainObject(weightTable)) {
    throw new Error(`response: 响应状态规则 '${name}' 必须是对象`)
  }
  let total = 0
  for (const [dim, weight] of Object.entries(weightTable)) {
    if (typeof weight !== 'number' || !Number.isFinite(weight)) {
      throw new Error(`response: 响应状态 '${name}' 的维度 '${dim}' 权重不是有限数字`)
    }
    const dimensions = evaluation.dimensions
    const hasDim =
      isPlainObject(dimensions) && Object.prototype.hasOwnProperty.call(dimensions, dim)
    const value = hasDim ? dimensions[dim] : undefined
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`response: 响应状态 '${name}' 引用的评价维度 '${dim}' 不存在/非法`)
    }
    if (weight === 0) continue
    total += weight * value
  }
  return clamp(Math.round(total), 0, 100)
}

function deriveAcceptance(score: number, thresholds: unknown): AcceptanceLevel {
  if (!isPlainObject(thresholds)) {
    throw new Error('response: 响应状态规则 acceptance 必须是对象')
  }
  const values = { encourage: 0, accept: 0, endure: 0 }
  for (const key of ['encourage', 'accept', 'endure'] as const) {
    const value = thresholds[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`response: 响应状态规则 acceptance.${key} 必须是有限数字`)
    }
    values[key] = value
  }
  if (!(values.encourage > values.accept && values.accept > values.endure)) {
    throw new Error('response: 响应状态规则 acceptance 必须满足 encourage > accept > endure')
  }
  if (score >= values.encourage) return 'encourage'
  if (score >= values.accept) return 'accept'
  if (score >= values.endure) return 'endure'
  return 'oppose'
}

function validateStateOverrides(
  overrides: Partial<ResponseStateValues> | undefined,
): Partial<ResponseStateValues> {
  if (overrides === undefined) return {}
  if (!isPlainObject(overrides)) {
    throw new Error('response: 状态覆盖必须是对象')
  }
  for (const key of Object.keys(overrides)) {
    if (!(STATE_VALUE_KEYS as readonly string[]).includes(key)) {
      throw new Error(`response: 状态覆盖含未知字段 '${key}'`)
    }
  }

  const validated: Partial<ResponseStateValues> = {}
  for (const key of STATE_VALUE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue
    const value = (overrides as Record<string, unknown>)[key]
    switch (key) {
      case 'pain':
      case 'comfort':
      case 'arousal':
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
          throw new Error(`response: 状态覆盖 ${key} 必须是 0..100 的有限数字`)
        }
        validated[key] = value
        break
      case 'acceptance':
        if (
          typeof value !== 'string' ||
          !(ACCEPTANCE_LEVELS as readonly string[]).includes(value)
        ) {
          throw new Error(`response: 状态覆盖 acceptance '${String(value)}' 非法`)
        }
        validated.acceptance = value as AcceptanceLevel
        break
      case 'selfAwareness':
        if (
          typeof value !== 'string' ||
          !(SELF_AWARENESS_LEVELS as readonly string[]).includes(value)
        ) {
          throw new Error(`response: 状态覆盖 selfAwareness '${String(value)}' 非法`)
        }
        validated.selfAwareness = value as SelfAwarenessLevel
        break
      case 'externalDisplay':
        if (
          typeof value !== 'string' ||
          !(EXTERNAL_DISPLAYS as readonly string[]).includes(value)
        ) {
          throw new Error(`response: 状态覆盖 externalDisplay '${String(value)}' 非法`)
        }
        validated.externalDisplay = value as ExternalDisplay
        break
    }
  }
  return validated
}

export function deriveResponseStateValues(
  evaluation: EvaluationProfile,
  rules: ResponseStateRules,
  overrides?: Partial<ResponseStateValues>,
): ResponseStateValues {
  if (!isPlainObject(rules)) {
    throw new Error('response: 响应状态规则必须是对象')
  }
  const validatedOverrides = validateStateOverrides(overrides)

  const derivedPain = deriveStateScore('pain', rules.pain, evaluation)
  const derivedComfort = deriveStateScore('comfort', rules.comfort, evaluation)
  const derivedArousal = deriveStateScore('arousal', rules.arousal, evaluation)
  const pain = validatedOverrides.pain ?? derivedPain
  const comfort = validatedOverrides.comfort ?? derivedComfort
  const arousal = validatedOverrides.arousal ?? derivedArousal
  const derivedAcceptance = deriveAcceptance(comfort - pain, rules.acceptance)
  return {
    pain,
    comfort,
    arousal,
    acceptance: validatedOverrides.acceptance ?? derivedAcceptance,
    selfAwareness: validatedOverrides.selfAwareness ?? 'unknown',
    externalDisplay: validatedOverrides.externalDisplay ?? 'unspoken',
  }
}

/** response 上下文提供者字段元数据：数值编码（枚举按声明顺序 0..n-1） */
export const RESPONSE_CONTEXT_FIELDS = {
  pain: { label: '痛苦', min: 0, max: 100 },
  comfort: { label: '安慰', min: 0, max: 100 },
  arousal: { label: '唤起', min: 0, max: 100 },
  acceptance: { label: '接受度(oppose=0,endure=1,accept=2,encourage=3)', min: 0, max: 3 },
  selfAwareness: { label: '自我认知(unknown=0,recognized=1,denied=2)', min: 0, max: 2 },
  externalDisplay: { label: '外在表现(unspoken=0,hint=1,deny=2,state=3)', min: 0, max: 3 },
} as const

export type ResponseContextField = keyof typeof RESPONSE_CONTEXT_FIELDS

export function encodeResponseStateForContext(
  state: ResponseStateValues,
): Record<ResponseContextField, number> {
  return {
    pain: state.pain,
    comfort: state.comfort,
    arousal: state.arousal,
    acceptance: ACCEPTANCE_LEVELS.indexOf(state.acceptance),
    selfAwareness: SELF_AWARENESS_LEVELS.indexOf(state.selfAwareness),
    externalDisplay: EXTERNAL_DISPLAYS.indexOf(state.externalDisplay),
  }
}

export function isResponseContextField(field: string): field is ResponseContextField {
  return Object.prototype.hasOwnProperty.call(RESPONSE_CONTEXT_FIELDS, field)
}
