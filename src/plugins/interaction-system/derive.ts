import type { EvaluationProfile } from '../evaluation-system/types'
import type { ActionChoice, ActionScore, InteractionDefinitions } from './types'

export type TraitReader = (charId: string, role: string) => number | null

function clampScore(value: number): number {
  return Math.min(100, Math.max(0, value))
}

export function chooseReactionAction(
  profile: EvaluationProfile,
  definitions: InteractionDefinitions,
  readTrait: TraitReader,
): ActionChoice {
  const scores: ActionScore[] = []
  let best: { actionId: string; score: number; threshold: number } | null = null

  for (const [actionId, rule] of Object.entries(definitions.actions)) {
    let raw = rule.base ?? 0
    for (const [dimension, weight] of Object.entries(rule.dimensions ?? {})) {
      const value = profile.dimensions[dimension]
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`interaction: 行动 '${actionId}' 引用的评价维度 '${dimension}' 不存在或非法`)
      }
      raw += weight * value
    }
    for (const [role, weight] of Object.entries(rule.traits ?? {})) {
      if (weight === 0) continue
      const value = readTrait(profile.characterId, role)
      if (value === null) continue
      if (!Number.isFinite(value)) {
        throw new Error(`interaction: 语义角色 '${role}' 的读取值不是有限数字`)
      }
      raw += weight * value
    }
    const score = clampScore(Math.round(raw))
    const threshold = rule.threshold ?? 0
    const available = score >= threshold
    scores.push({ actionId, score, threshold, available })
    if (available && (best === null || score > best.score)) {
      best = { actionId, score, threshold }
    }
  }

  if (!best) {
    return { actionId: null, action: null, score: 0, scores }
  }
  return {
    actionId: best.actionId,
    action: definitions.actions[best.actionId],
    score: best.score,
    scores,
  }
}
