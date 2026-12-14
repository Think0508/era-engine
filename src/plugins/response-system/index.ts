import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { registerResettable } from '../../core/runtime-registry'
import { registerGameStateProvider } from '../../core/save-system'
import type { EvaluationProfile } from '../evaluation-system/types'
import type { EventFact, EventFactInput, EventVisibility } from '../event-fact-system/types'
import { deriveResponseOptions, deriveResponseStateValues } from './derive'
import { getResponseDefinitions, loadResponseDefinitions } from './load'
import {
  clearResponseStates,
  getResponseState,
  listResponseStates,
  normalizeResponseState,
  restoreResponseStates,
  serializeResponseStates,
  setResponseState,
} from './state'
import type {
  ActionResult,
  ChooseActionInput,
  ResponseDefinitions,
  ResponseOptions,
  ResponseState,
  ResponseStateInput,
  ResponseStateValues,
} from './types'

interface EvaluationApi {
  evaluate: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

interface EventFactApi {
  record: (input: EventFactInput) => EventFact
  nextId: (prefix: string) => string
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function requireId(value: unknown, method: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`response.${method}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function requireObject(value: unknown, method: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`response.${method}: input 必须是对象`)
  }
  return value as Record<string, unknown>
}

function requireOptionalId(value: unknown, method: string, label: string): string | null {
  if (value === undefined || value === null) return null
  return requireId(value, method, label)
}

function buildOptions(
  definitions: ResponseDefinitions,
  evaluation: EvaluationApi,
  trait: TraitApi,
  characterId: string,
  eventId: string,
  counterpartId?: string,
): ResponseOptions {
  const profile = evaluation.evaluate(eventId, characterId, counterpartId)
  return deriveResponseOptions(profile, definitions, (charId, role) => trait.get(charId, role))
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'response',
    owner: 'response-system',
    load: (raw, _mod, modName) => loadResponseDefinitions(raw, modName),
  })
  registerResettable({
    id: 'plugin:response-system',
    scopes: ['test'],
    reset: clearResponseStates,
  })
}

export function onEnable(ctx: PluginContext): void {
  const evaluation = ctx.api.bindSync<EvaluationApi>('evaluation')
  const eventFact = ctx.api.bindSync<EventFactApi>('event-fact')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  ctx.api.register('response', {
    getOptions: (characterId: string, eventId: string, counterpartId?: string): ResponseOptions => {
      const normalizedCharId = requireId(characterId, 'getOptions', 'characterId')
      const normalizedEventId = requireId(eventId, 'getOptions', 'eventId')
      let providedCounterpart: string | undefined
      if (counterpartId !== undefined) {
        providedCounterpart = requireId(counterpartId, 'getOptions', 'counterpartId')
        if (providedCounterpart === normalizedCharId) {
          throw new Error('response.getOptions: counterpartId 不能与 characterId 相同')
        }
      }

      const definitions = getResponseDefinitions()
      return buildOptions(
        definitions,
        evaluation,
        trait,
        normalizedCharId,
        normalizedEventId,
        providedCounterpart,
      )
    },

    choose: (input: ChooseActionInput): ActionResult => {
      const raw = requireObject(input, 'choose')
      const normalizedCharId = requireId(raw.characterId, 'choose', 'characterId')
      const normalizedEventId = requireId(raw.eventId, 'choose', 'eventId')
      const normalizedFamily = requireId(raw.actionFamily, 'choose', 'actionFamily')
      let providedCounterpart: string | undefined
      if (raw.counterpartId !== undefined) {
        providedCounterpart = requireId(raw.counterpartId, 'choose', 'counterpartId')
        if (providedCounterpart === normalizedCharId) {
          throw new Error('response.choose: counterpartId 不能与 characterId 相同')
        }
      }
      let explicitResultEventId: string | undefined
      if (raw.resultEventId !== undefined) {
        explicitResultEventId = requireId(raw.resultEventId, 'choose', 'resultEventId')
      }
      let normalizedSummary: string | undefined
      if (raw.summary !== undefined) {
        normalizedSummary = requireId(raw.summary, 'choose', 'summary')
      }

      const definitions = getResponseDefinitions()
      const options = buildOptions(
        definitions,
        evaluation,
        trait,
        normalizedCharId,
        normalizedEventId,
        providedCounterpart,
      )
      if (!Object.prototype.hasOwnProperty.call(definitions.families, normalizedFamily)) {
        throw new Error(`response.choose: 未定义行动家族 '${normalizedFamily}'`)
      }
      const option = options.options.find(item => item.family === normalizedFamily)
      if (!option) {
        throw new Error(`response.choose: 行动 '${normalizedFamily}' 当前不可用（缺少选项）`)
      }
      if (!option.available) {
        throw new Error(
          `response.choose: 行动 '${normalizedFamily}' 当前不可用（score ${option.score} < threshold ${option.threshold}）`,
        )
      }

      const stateValues = deriveResponseStateValues(
        options.evaluation,
        definitions.state,
        raw.state as Partial<ResponseStateValues> | undefined,
      )
      const resultEventId = explicitResultEventId ?? eventFact.nextId('action')
      const pendingState = normalizeResponseState({
        characterId: normalizedCharId,
        targetId: options.counterpartId,
        sourceEventId: resultEventId,
        ...stateValues,
      })
      const counterpartId = pendingState.targetId
      const participants = [{ characterId: normalizedCharId, role: 'actor' }]
      if (counterpartId !== null) {
        participants.push({ characterId: counterpartId, role: 'target' })
      }
      const actionEvent = eventFact.record({
        id: resultEventId,
        kind: 'action',
        summary: normalizedSummary ?? `action:${normalizedFamily}`,
        participants,
        visibility: (raw.visibility ?? { type: 'private' }) as EventVisibility,
        intent: 'intentional',
        facets: ['action', normalizedFamily],
        agency: {},
      })
      const state = setResponseState(pendingState)
      return {
        characterId: normalizedCharId,
        sourceEventId: normalizedEventId,
        actionFamily: normalizedFamily,
        counterpartId,
        actionEvent: clone(actionEvent),
        state,
      }
    },

    deriveState: (characterId: string, eventId: string, counterpartId?: string): ResponseState => {
      const normalizedCharId = requireId(characterId, 'deriveState', 'characterId')
      const normalizedEventId = requireId(eventId, 'deriveState', 'eventId')
      let providedCounterpart: string | undefined
      if (counterpartId !== undefined) {
        providedCounterpart = requireId(counterpartId, 'deriveState', 'counterpartId')
        if (providedCounterpart === normalizedCharId) {
          throw new Error('response.deriveState: counterpartId 不能与 characterId 相同')
        }
      }

      const definitions = getResponseDefinitions()
      const profile = evaluation.evaluate(normalizedEventId, normalizedCharId, providedCounterpart)
      const values = deriveResponseStateValues(profile, definitions.state)
      return {
        characterId: normalizedCharId,
        targetId: profile.counterpartId ?? null,
        sourceEventId: profile.eventId,
        ...values,
      }
    },

    setState: (input: ResponseStateInput): ResponseState => setResponseState(input),

    getState: (characterId: string, targetId?: string | null): ResponseState | null => {
      const normalizedCharId = requireId(characterId, 'getState', 'characterId')
      const normalizedTargetId = requireOptionalId(targetId, 'getState', 'targetId')
      return getResponseState(normalizedCharId, normalizedTargetId)
    },

    listStates: (characterId?: string): ResponseState[] => {
      if (characterId === undefined) return listResponseStates()
      const normalizedCharId = requireId(characterId, 'listStates', 'characterId')
      return listResponseStates(normalizedCharId)
    },
  })

  registerGameStateProvider({
    id: 'response-system',
    serialize: () => ({ states: serializeResponseStates() }),
    restore: (data: unknown) => {
      const payload = data !== null && typeof data === 'object'
        ? data as Record<string, unknown>
        : null
      if (!payload || payload.states === undefined) {
        clearResponseStates()
        return
      }
      restoreResponseStates(payload.states)
    },
  })
}
