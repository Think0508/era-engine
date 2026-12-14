import type { EvaluationProfile } from '../evaluation-system/types'
import type { ActionOption, ResponseDefinitions, ResponseOptions } from './types'

export type TraitReader = (charId: string, role: string) => number | null

const DEFAULT_BASE = 0
const DEFAULT_THRESHOLD = 50

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function cloneEvaluation(profile: EvaluationProfile): EvaluationProfile {
  return {
    eventId: profile.eventId,
    characterId: profile.characterId,
    counterpartId: profile.counterpartId,
    dimensions: { ...profile.dimensions },
    missingTraits: [...profile.missingTraits],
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
