import type { PluginContext } from '../../core/types'
import { apiSystem } from '../../core/api'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { compileScopedCondition } from '../../core/condition-engine'
import { createInputScope, type InputScope } from '../../core/query-scope'
import type { EventFact } from '../event-fact-system/types'
import {
  SITUATION_TYPES,
  createSituationSnapshot,
  type SituationRef,
  type SituationSnapshot,
  type SituationType,
} from '../event-fact-system/situation'
import { resolveSituationField } from '../event-fact-system/situation-fields'
import {
  deriveEvaluation,
  type TalentModifierLookup,
  type TalentModifierValue,
} from './derive'
import { getEvaluationDefinitions, loadEvaluationDefinitions } from './load'
import type {
  EvaluationDefinitions,
  EvaluationProfile,
  EvaluationResult,
  EvaluationSubject,
} from './types'

interface EventFactApi {
  get: (id: string) => EventFact | null
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`evaluation.evaluate: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function isProviderConditionRef(ref: string): boolean {
  return !(
    ref.startsWith('situation.') ||
    ref.startsWith('dim.') ||
    ref.startsWith('trait.')
  )
}

function referencedContextKeys(definitions: EvaluationDefinitions): string[] {
  const keys = new Set<string>()
  for (const rule of Object.values(definitions.dimensions)) {
    for (const key of Object.keys(rule.context ?? {})) keys.add(key)
    for (const modifier of rule.modifiers ?? []) {
      if (!modifier.when) continue
      for (const ref of compileScopedCondition(modifier.when).references) {
        if (isProviderConditionRef(ref)) keys.add(ref)
      }
    }
  }
  return [...keys]
}

function parseSituation(raw: unknown): SituationRef {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('evaluation.evaluate: situation 必须是对象')
  }
  const obj = raw as Record<string, unknown>
  const type = obj.type
  if (typeof type !== 'string' || !(SITUATION_TYPES as readonly string[]).includes(type)) {
    throw new Error(
      `evaluation.evaluate: situation.type '${String(type)}' 不支持（仅支持 ${SITUATION_TYPES.join('/')}）`,
    )
  }
  if (typeof obj.eventId !== 'string' || obj.eventId.trim() === '') {
    throw new Error('evaluation.evaluate: situation.eventId 必须是非空字符串')
  }
  return { type: type as SituationType, eventId: obj.eventId.trim() }
}

function parseCounterpartIds(raw: unknown, characterId: string): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error('evaluation.evaluate: counterpartIds 必须是字符串数组')
  }
  const result: string[] = []
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== 'string' || raw[i].trim() === '') {
      throw new Error(`evaluation.evaluate: counterpartIds[${i}] 必须是非空字符串`)
    }
    const id = raw[i].trim()
    if (id === characterId) {
      throw new Error('evaluation.evaluate: counterpartId 不能与 characterId 相同')
    }
    if (!result.includes(id)) result.push(id)
  }
  return result
}

function parseContextValues(raw: unknown): Record<string, number> | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('evaluation.evaluate: contextValues 必须是对象')
  }
  const values: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key.trim() === '') {
      throw new Error('evaluation.evaluate: contextValues 含空字段名')
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`evaluation.evaluate: contextValues['${key}'] 必须是有限数字`)
    }
    values[key] = value
  }
  return values
}

function createEvaluationScope(
  snapshot: SituationSnapshot,
  characterId: string,
  counterpartId: string | null,
  trait: TraitApi,
  contextValues?: Record<string, number>,
): InputScope {
  return createInputScope({
    request: { subjectId: characterId, otherId: counterpartId, situation: snapshot },
    errorPrefix: 'evaluation',
    ...(contextValues ? { contextValues } : {}),
    builtin: path => {
      if (path.startsWith('situation.')) {
        const resolved = resolveSituationField(snapshot, path.slice('situation.'.length), {
          subjectId: characterId,
          otherId: counterpartId,
        })
        return resolved.found ? { found: true, value: resolved.value } : { found: false }
      }
      if (path.startsWith('trait.')) {
        const role = path.slice('trait.'.length)
        if (!role) return { found: false }
        const value = trait.get(characterId, role)
        if (value === null) return { found: false }
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(`evaluation: 语义角色 '${role}' 的读取值不是有限数字`)
        }
        return { found: true, value }
      }
      if (path.startsWith('dim.')) return { found: false }
      return undefined
    },
  })
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'evaluation',
    owner: 'evaluation-system',
    load: (raw, _mod, modName) => loadEvaluationDefinitions(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  const eventFact = ctx.api.bindSync<EventFactApi>('event-fact')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  ctx.api.register('evaluation', {
    evaluate: (rawSubject: EvaluationSubject): EvaluationResult => {
      if (typeof rawSubject !== 'object' || rawSubject === null || Array.isArray(rawSubject)) {
        throw new Error('evaluation.evaluate: subject 必须是对象')
      }
      const subjectRecord = rawSubject as unknown as Record<string, unknown>
      const situation = parseSituation(subjectRecord.situation)
      const characterId = requireId(subjectRecord.characterId, 'characterId')
      const providedCounterparts = parseCounterpartIds(subjectRecord.counterpartIds, characterId)
      const extraContext = parseContextValues(subjectRecord.contextValues)

      const event = eventFact.get(situation.eventId)
      if (!event) {
        throw new Error(`evaluation.evaluate: 事件 '${situation.eventId}' 不存在`)
      }
      const snapshot = createSituationSnapshot(event, situation.type)

      let counterparts: Array<string | null>
      if (providedCounterparts !== undefined) {
        counterparts = providedCounterparts.length === 0 ? [null] : providedCounterparts
      } else {
        const derived: string[] = []
        for (const actor of snapshot.actors) {
          if (actor.characterId === characterId) continue
          if (!derived.includes(actor.characterId)) derived.push(actor.characterId)
        }
        counterparts = derived.length === 0 ? [null] : derived
      }

      const definitions = getEvaluationDefinitions()
      const contextKeys = referencedContextKeys(definitions)
      const profiles: EvaluationProfile[] = []

      for (const counterpartId of counterparts) {
        const scope = createEvaluationScope(snapshot, characterId, counterpartId, trait, extraContext)
        const contextValues: Record<string, number> = {}
        for (const key of contextKeys) {
          const resolved = scope.resolveNumber(key)
          if (resolved.found && typeof resolved.value === 'number') {
            contextValues[key] = resolved.value
          }
        }
        const talentLookup: TalentModifierLookup | undefined = apiSystem.has('talents', 'getModifiers')
          ? dimensionId => apiSystem.callSync(
              'talents',
              'getModifiers',
              characterId,
              `evaluation.${dimensionId}`,
              { facets: snapshot.facets },
            ) as TalentModifierValue[]
          : undefined
        profiles.push(deriveEvaluation({
          snapshot,
          charId: characterId,
          counterpartId,
          definitions,
          readTrait: (id, role) => trait.get(id, role),
          contextValues,
          resolveCondition: path => scope.resolveValue(path),
          getTalentModifiers: talentLookup,
        }))
      }

      return { situation, characterId, profiles }
    },
  })
}
