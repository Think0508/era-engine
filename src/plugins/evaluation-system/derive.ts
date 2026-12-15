import type { EventFact } from '../event-fact-system/types'
import type { EvaluationDefinitions, EvaluationProfile } from './types'

export type TraitReader = (charId: string, role: string) => number | null

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function deriveEvaluation(
  event: EventFact,
  charId: string,
  counterpartId: string | null,
  definitions: EvaluationDefinitions,
  readTrait: TraitReader,
  contextValues: Record<string, number>,
): EvaluationProfile {
  const dimensions: Record<string, number> = {}
  const missingTraits: string[] = []
  const missingTraitSet = new Set<string>()
  const missingContexts: string[] = []
  const missingContextSet = new Set<string>()
  const evidence: string[] = []

  for (const [dimId, rule] of Object.entries(definitions.dimensions)) {
    let score = rule.base ?? 0

    if (rule.facets) {
      for (const facet of event.facets) {
        if (!Object.prototype.hasOwnProperty.call(rule.facets, facet)) continue
        score += rule.facets[facet]
        evidence.push(`${dimId}:facet:${facet}`)
      }
    }

    if (rule.traits) {
      for (const [role, weight] of Object.entries(rule.traits)) {
        const value = readTrait(charId, role)
        if (value === null) {
          if (!missingTraitSet.has(role)) {
            missingTraitSet.add(role)
            missingTraits.push(role)
          }
          continue
        }
        if (!Number.isFinite(value)) {
          throw new Error(`evaluation: 语义角色 '${role}' 的读取值不是有限数字`)
        }
        score += weight * value
        evidence.push(`${dimId}:trait:${role}=${value}`)
      }
    }

    if (rule.context) {
      for (const [key, weight] of Object.entries(rule.context)) {
        if (!Object.prototype.hasOwnProperty.call(contextValues, key)) {
          if (!missingContextSet.has(key)) {
            missingContextSet.add(key)
            missingContexts.push(key)
          }
          continue
        }
        const value = contextValues[key]
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(`evaluation: 上下文键 '${key}' 的值不是有限数字`)
        }
        score += weight * value
        evidence.push(`${dimId}:context:${key}=${value}`)
      }
    }

    if (rule.agency) {
      const agency = event.agency as unknown as Record<string, unknown>
      for (const [key, weight] of Object.entries(rule.agency)) {
        if (agency[key] === true) {
          score += weight
          evidence.push(`${dimId}:agency:${key}`)
        }
      }
    }

    dimensions[dimId] = clamp(Math.round(score), 0, 100)
  }

  return {
    eventId: event.id,
    characterId: charId,
    counterpartId,
    dimensions,
    missingTraits,
    missingContexts,
    evidence,
  }
}
