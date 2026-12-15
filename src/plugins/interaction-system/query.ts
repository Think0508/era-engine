import { createInputScope, type InputScope } from '../../core/query-scope'
import { hasContextProvider } from '../../core/context-registry'
import type { ScopedConditionResolution } from '../../core/condition-engine'
import type { EvaluationProfile, EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import type { EventFact } from '../event-fact-system/types'
import {
  SITUATION_TYPES,
  createSituationSnapshot,
  type SituationRef,
  type SituationSnapshot,
  type SituationType,
} from '../event-fact-system/situation'
import { resolveSituationField } from '../event-fact-system/situation-fields'
import type { KnowerState } from '../proposition-system/types'
import { deriveInteractionOptions } from './derive'
import { getInteractionDefinitions } from './load'
import type {
  InteractionAppraisal,
  InteractionDecision,
  InteractionDecisionDetail,
  InteractionQueryOptions,
} from './types'

export interface InteractionQueryDeps {
  eventFact: { get(id: string): EventFact | null }
  observation: { getEventKnowledge(eventId: string, characterId: string): KnowerState | null }
  evaluation: {
    evaluate(subject: EvaluationSubject): EvaluationResult
  }
  trait: { get(charId: string, role: string): number | null }
}

export interface InteractionQueryService {
  evaluateSituation(raw: unknown, options?: InteractionQueryOptions): InteractionAppraisal
  decideSituation(raw: unknown, options?: InteractionQueryOptions): InteractionDecision
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireNonEmptyString(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function parseSituation(raw: unknown, prefix: string): SituationRef {
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: situation 必须是对象`)
  }
  const type = raw.type
  if (typeof type !== 'string' || !(SITUATION_TYPES as readonly string[]).includes(type)) {
    throw new Error(
      `${prefix}: situation.type '${String(type)}' 不支持（支持 ${SITUATION_TYPES.join('/')}）`,
    )
  }
  return {
    type: type as SituationType,
    eventId: requireNonEmptyString(raw.eventId, prefix, 'situation.eventId'),
  }
}

function parseCounterpartIds(raw: unknown, characterId: string, prefix: string): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error(`${prefix}: counterpartIds 必须是字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const id = requireNonEmptyString(raw[i], prefix, `counterpartIds[${i}]`)
    if (id === characterId) {
      throw new Error(`${prefix}: counterpartIds 不能包含 characterId 自身`)
    }
    if (!result.includes(id)) result.push(id)
  }
  return result
}

export interface ParsedInteractionQueryInput {
  situation: SituationRef
  characterId: string
  counterpartIds?: string[]
  contextValues?: Record<string, number>
}

function parseContextValues(raw: unknown, prefix: string): Record<string, number> | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: contextValues 必须是对象`)
  }
  const values: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key.trim() === '') {
      throw new Error(`${prefix}: contextValues 含空字段名`)
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${prefix}: contextValues['${key}'] 必须是有限数字`)
    }
    values[key] = value
  }
  return values
}

export function parseInteractionQueryInput(raw: unknown, prefix: string): ParsedInteractionQueryInput {
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: input 必须是对象`)
  }
  const situation = parseSituation(raw.situation, prefix)
  const characterId = requireNonEmptyString(raw.characterId, prefix, 'characterId')
  const counterpartIds = parseCounterpartIds(raw.counterpartIds, characterId, prefix)
  const contextValues = parseContextValues(raw.contextValues, prefix)
  return {
    situation,
    characterId,
    ...(counterpartIds !== undefined ? { counterpartIds } : {}),
    ...(contextValues !== undefined ? { contextValues } : {}),
  }
}

function parseDetail(options: InteractionQueryOptions | undefined, prefix: string): InteractionDecisionDetail {
  if (options === undefined) return 'full'
  if (!isPlainObject(options)) throw new Error(`${prefix}: options 必须是对象`)
  if (options.detail === undefined) return 'full'
  if (options.detail !== 'summary' && options.detail !== 'full') {
    throw new Error(`${prefix}: options.detail 必须是 'summary' 或 'full'`)
  }
  return options.detail
}

export function createInteractionScope(input: {
  snapshot: SituationSnapshot
  profile: EvaluationProfile
  characterId: string
  counterpartId: string | null
  trait: { get(charId: string, role: string): number | null }
  contextValues?: Record<string, number>
}): InputScope {
  const { snapshot, profile, characterId, counterpartId, trait, contextValues } = input
  return createInputScope({
    request: { subjectId: characterId, otherId: counterpartId, situation: snapshot },
    errorPrefix: 'interaction',
    ...(contextValues ? { contextValues } : {}),
    builtin: (path: string): ScopedConditionResolution | undefined => {
      if (path.startsWith('situation.')) {
        const resolved = resolveSituationField(snapshot, path.slice('situation.'.length), {
          subjectId: characterId,
          otherId: counterpartId,
        })
        return resolved.found ? { found: true, value: resolved.value } : { found: false }
      }
      if (path.startsWith('dim.')) {
        const dim = path.slice('dim.'.length)
        if (!Object.prototype.hasOwnProperty.call(profile.dimensions, dim)) return { found: false }
        const value = profile.dimensions[dim]
        if (typeof value !== 'number' || !Number.isFinite(value)) return { found: false }
        return { found: true, value }
      }
      if (path.startsWith('trait.')) {
        if (hasContextProvider('trait')) return undefined
        const role = path.slice('trait.'.length)
        if (!role) return { found: false }
        const value = trait.get(characterId, role)
        if (value === null || value === undefined) return { found: false }
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(`interaction: 语义角色 '${role}' 的读取值不是有限数字`)
        }
        return { found: true, value }
      }
      return undefined
    },
  })
}

export function createInteractionQuery(deps: InteractionQueryDeps): InteractionQueryService {
  function loadSituation(raw: unknown, prefix: string) {
    const input = parseInteractionQueryInput(raw, prefix)
    const event = deps.eventFact.get(input.situation.eventId)
    if (!event) {
      throw new Error(`${prefix}: 情境事件 '${input.situation.eventId}' 不存在`)
    }
    const snapshot = createSituationSnapshot(event, input.situation.type)
    return { situation: input.situation, event, snapshot, input }
  }

  function appraise(parsed: {
    situation: SituationRef
    event: EventFact
    snapshot: SituationSnapshot
    input: ParsedInteractionQueryInput
  }): InteractionAppraisal {
    const { situation, snapshot, input } = parsed
    const known = deps.observation.getEventKnowledge(snapshot.id, input.characterId) !== null

    const baseResult = deps.evaluation.evaluate({
      situation,
      characterId: input.characterId,
      counterpartIds: [],
      ...(input.contextValues ? { contextValues: input.contextValues } : {}),
    })
    const baseProfile = baseResult.profiles[0]
    if (!baseProfile) {
      throw new Error('interaction: evaluation 未返回主体评价画像')
    }

    let targetIds: string[]
    if (input.counterpartIds !== undefined) {
      targetIds = [...input.counterpartIds]
    } else {
      targetIds = []
      for (const actor of snapshot.actors) {
        if (actor.characterId === input.characterId) continue
        if (!targetIds.includes(actor.characterId)) targetIds.push(actor.characterId)
      }
    }

    const counterparts: InteractionAppraisal['counterparts'] = []
    if (targetIds.length > 0) {
      const result = deps.evaluation.evaluate({
        situation,
        characterId: input.characterId,
        counterpartIds: targetIds,
        ...(input.contextValues ? { contextValues: input.contextValues } : {}),
      })
      const profileMap = new Map(result.profiles.map(profile => [profile.counterpartId, profile]))
      for (const targetId of targetIds) {
        const profile = profileMap.get(targetId)
        if (!profile) {
          throw new Error(`interaction: evaluation 未返回目标 '${targetId}' 的评价画像`)
        }
        counterparts.push({ counterpartId: targetId, profile, known })
      }
    }

    return {
      situation,
      situationSnapshot: clone(snapshot),
      characterId: input.characterId,
      known,
      profile: baseProfile,
      counterparts,
      trace: { situationSnapshot: clone(snapshot) },
    }
  }

  function evaluateSituation(raw: unknown, options?: InteractionQueryOptions): InteractionAppraisal {
    const parsed = loadSituation(raw, 'interaction.evaluate')
    parseDetail(options, 'interaction.evaluate')
    return appraise(parsed)
  }

  function decideSituation(raw: unknown, options?: InteractionQueryOptions): InteractionDecision {
    const prefix = 'interaction.decide'
    const parsed = loadSituation(raw, prefix)
    const detail = parseDetail(options, prefix)
    const definitions = getInteractionDefinitions()
    const appraisal = appraise(parsed)
    const targetProfiles = new Map<string, EvaluationProfile>()
    for (const counterpart of appraisal.counterparts) {
      targetProfiles.set(counterpart.counterpartId, counterpart.profile)
    }
    const baseScope = createInteractionScope({
      snapshot: parsed.snapshot,
      profile: appraisal.profile,
      characterId: appraisal.characterId,
      counterpartId: null,
      trait: deps.trait,
      contextValues: parsed.input.contextValues,
    })
    const targetScopes = new Map<string, InputScope>()
    for (const [targetId, profile] of targetProfiles) {
      targetScopes.set(targetId, createInteractionScope({
        snapshot: parsed.snapshot,
        profile,
        characterId: appraisal.characterId,
        counterpartId: targetId,
        trait: deps.trait,
        contextValues: parsed.input.contextValues,
      }))
    }
    const derived = deriveInteractionOptions({
      snapshot: parsed.snapshot,
      baseProfile: appraisal.profile,
      targetProfiles,
      candidateTargetIds: appraisal.counterparts.map(item => item.counterpartId),
      definitions,
      baseScope,
      targetScopes,
      detail,
    })
    return {
      appraisal,
      options: derived.options,
      recommended: derived.recommended,
      trace: {
        missingContexts: derived.missingContexts,
        rejectedPacks: derived.rejectedPacks,
        rejectedActions: derived.rejectedActions,
        detail,
      },
    }
  }

  return { evaluateSituation, decideSituation }
}
