import type { EvaluationProfile } from '../evaluation-system/types'
import {
  ACCEPTANCE_LEVELS,
  EXTERNAL_DISPLAYS,
  SELF_AWARENESS_LEVELS,
  type AcceptanceLevel,
  type ActionOption,
  type ExternalDisplay,
  type ResponseDefinitions,
  type ResponseOptions,
  type ResponseStateRules,
  type ResponseStateValues,
  type SelfAwarenessLevel,
} from './types'

export type TraitReader = (charId: string, role: string) => number | null

const DEFAULT_BASE = 0
const DEFAULT_THRESHOLD = 50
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

function cloneEvaluation(profile: EvaluationProfile): EvaluationProfile {
  return {
    eventId: profile.eventId,
    characterId: profile.characterId,
    counterpartId: profile.counterpartId,
    dimensions: { ...profile.dimensions },
    missingTraits: [...profile.missingTraits],
    missingContexts: [...profile.missingContexts],
    evidence: [...profile.evidence],
  }
}

export function deriveResponseOptions(
  evaluation: EvaluationProfile,
  definitions: ResponseDefinitions,
  readTrait: TraitReader,
): ResponseOptions {
  const traitCache = new Map<string, number | null>()
  const readTraitCached = (charId: string, role: string): number | null => {
    if (!traitCache.has(role)) {
      const value = readTrait(charId, role)
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new Error(`response: 语义角色 '${role}' 的读取值不是有限数字`)
      }
      traitCache.set(role, value)
    }
    return traitCache.get(role) ?? null
  }

  const scored = Object.entries(definitions.families).map(([family, rule], index) => {
    let rawScore = rule.base ?? DEFAULT_BASE
    const evidence: string[] = []

    if (rule.dimensions) {
      for (const [dim, weight] of Object.entries(rule.dimensions)) {
        if (!Object.prototype.hasOwnProperty.call(evaluation.dimensions, dim)) {
          throw new Error(`response: 家族 '${family}' 引用的评价维度 '${dim}' 不存在`)
        }
        const value = evaluation.dimensions[dim]
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(`response: 评价维度 '${dim}' 的值不是有限数字`)
        }
        if (weight === 0) continue
        rawScore += weight * value
        evidence.push(`${family}:dimension:${dim}=${value}`)
      }
    }

    if (rule.traits) {
      for (const [role, weight] of Object.entries(rule.traits)) {
        if (weight === 0) continue
        const value = readTraitCached(evaluation.characterId, role)
        if (value === null) continue
        rawScore += weight * value
        evidence.push(`${family}:trait:${role}=${value}`)
      }
    }

    const score = clamp(Math.round(rawScore), 0, 100)
    const threshold = rule.threshold ?? DEFAULT_THRESHOLD
    const option: ActionOption = {
      family,
      label: rule.label ?? family,
      score,
      threshold,
      available: score >= threshold,
      evidence,
    }
    return { index, option }
  })

  scored.sort((a, b) => b.option.score - a.option.score || a.index - b.index)

  return {
    characterId: evaluation.characterId,
    eventId: evaluation.eventId,
    counterpartId: evaluation.counterpartId,
    evaluation: cloneEvaluation(evaluation),
    options: scored.map(item => item.option),
  }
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
