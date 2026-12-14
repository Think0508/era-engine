import type { EventFact } from '../event-fact-system/types'
import type { StakeProfile } from '../stake-system/types'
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
  stakeProfile: StakeProfile | null,
): EvaluationProfile {
  const dimensions: Record<string, number> = {}
  const missingTraits: string[] = []
  const missingSet = new Set<string>()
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
          if (!missingSet.has(role)) {
            missingSet.add(role)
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

    if (rule.stake && counterpartId !== null && stakeProfile !== null) {
      for (const [key, weight] of Object.entries(rule.stake)) {
        const raw = (stakeProfile as unknown as Record<string, unknown>)[key]
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
          throw new Error(`evaluation: stakeProfile.${key} 不是有限数字`)
        }
        score += weight * raw
        evidence.push(`${dimId}:stake:${key}=${raw}`)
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
    evidence,
  }
}
