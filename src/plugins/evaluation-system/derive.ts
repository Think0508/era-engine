import {
  compileScopedCondition,
  type ScopedConditionResolution,
  type ScopedConditionResolver,
} from '../../core/condition-engine'
import type { SituationSnapshot } from '../event-fact-system/situation'
import type { EvaluationDefinitions, EvaluationProfile } from './types'

export type TraitReader = (charId: string, role: string) => number | null

export interface TalentModifierValue {
  plus?: number
  multiply?: number
}

export type TalentModifierLookup = (dimensionId: string) => TalentModifierValue[]

export interface DeriveEvaluationInput {
  snapshot: SituationSnapshot
  charId: string
  counterpartId: string | null
  definitions: EvaluationDefinitions
  readTrait: TraitReader
  contextValues: Record<string, number>
  resolveCondition: (path: string) => ScopedConditionResolution
  getTalentModifiers?: TalentModifierLookup
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function deriveEvaluation(input: DeriveEvaluationInput): EvaluationProfile {
  const {
    snapshot,
    charId,
    counterpartId,
    definitions,
    readTrait,
    contextValues,
    resolveCondition,
    getTalentModifiers,
  } = input
  const dimensions: Record<string, number> = {}
  const missingTraits: string[] = []
  const missingTraitSet = new Set<string>()
  const missingContexts: string[] = []
  const missingContextSet = new Set<string>()
  const evidence: string[] = []
  const conditionResolver: ScopedConditionResolver = path => resolveCondition(path)
  const constraints = snapshot.constraints[charId] ?? {}

  function recordMissingContext(key: string): void {
    if (!missingContextSet.has(key)) {
      missingContextSet.add(key)
      missingContexts.push(key)
    }
  }

  for (const [dimId, rule] of Object.entries(definitions.dimensions)) {
    let score = rule.base ?? 0

    if (rule.facets) {
      for (const facet of snapshot.facets) {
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
          recordMissingContext(key)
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
      const rawConstraints = constraints as unknown as Record<string, unknown>
      for (const [key, weight] of Object.entries(rule.agency)) {
        if (rawConstraints[key] === true) {
          score += weight
          evidence.push(`${dimId}:agency:${key}`)
        }
      }
    }

    // 条件修正：先累加 add 再累乘 mul（与交互评分一致）
    let addTotal = 0
    let mulProduct = 1
    if (rule.modifiers) {
      for (let i = 0; i < rule.modifiers.length; i++) {
        const modifier = rule.modifiers[i]
        let applied = true
        if (modifier.when) {
          const result = compileScopedCondition(modifier.when).evaluate(conditionResolver)
          applied = result.pass
          for (const ref of result.missing) {
            recordMissingContext(ref)
          }
        }
        if (applied) {
          if (modifier.add !== undefined) addTotal += modifier.add
          if (modifier.mul !== undefined) mulProduct *= modifier.mul
        }
        evidence.push(
          `${dimId}:modifier[${i}]:add=${modifier.add ?? 0}:mul=${modifier.mul ?? 1}:applied=${applied}`,
        )
      }
    }
    score = (score + addTotal) * mulProduct

    if (getTalentModifiers) {
      const talentModifiers = getTalentModifiers(dimId)
      if (talentModifiers.length > 0) {
        let plusTotal = 0
        let multiplyTotal = 0
        for (const modifier of talentModifiers) {
          if (modifier.plus !== undefined) plusTotal += modifier.plus
          if (modifier.multiply !== undefined) multiplyTotal += modifier.multiply
        }
        score = (score + plusTotal) * (1 + multiplyTotal)
        evidence.push(`${dimId}:talent:plus=${plusTotal}:multiply=${multiplyTotal}`)
      }
    }

    dimensions[dimId] = clamp(Math.round(score), 0, 100)
  }

  return {
    situationId: snapshot.id,
    situationType: snapshot.type,
    characterId: charId,
    counterpartId,
    dimensions,
    missingTraits,
    missingContexts,
    evidence,
  }
}
