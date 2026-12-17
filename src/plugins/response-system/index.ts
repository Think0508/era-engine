import type { PluginContext } from '../../core/types'
import { registerContextProvider } from '../../core/context-registry'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { registerResettable } from '../../core/runtime-registry'
import { registerGameStateProvider } from '../../core/save-system'
import type { EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import {
  deriveResponseStateValues,
  encodeResponseStateForContext,
  isResponseContextField,
  RESPONSE_CONTEXT_FIELDS,
} from './derive'
import { getResponseDefinitions, loadResponseDefinitions } from './load'
import {
  clearResponseStates,
  getResponseState,
  listResponseStates,
  restoreResponseStates,
  serializeResponseStates,
  setResponseState,
} from './state'
import type { ResponseState, ResponseStateInput, ResponseStateValues } from './types'

interface EvaluationApi {
  evaluate: (subject: EvaluationSubject) => EvaluationResult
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

  ctx.api.register('response', {
    deriveState: (raw: EvaluationSubject, overrides?: Partial<ResponseStateValues>): ResponseState => {
      const input = requireObject(raw, 'deriveState')
      requireId(input.characterId, 'deriveState', 'characterId')
      if (typeof input.situation !== 'object' || input.situation === null || Array.isArray(input.situation)) {
        throw new Error('response.deriveState: situation 必须是对象')
      }
      const definitions = getResponseDefinitions()
      const result = evaluation.evaluate(input as unknown as EvaluationSubject)
      if (result.profiles.length === 0) {
        throw new Error('response.deriveState: 评价未返回画像')
      }
      const profile = result.profiles.find(item => item.counterpartId !== null) ?? result.profiles[0]
      const values = deriveResponseStateValues(profile, definitions.state, overrides)
      return {
        characterId: profile.characterId,
        targetId: profile.counterpartId,
        sourceEventId: profile.situationId,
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

  registerContextProvider(
    'response',
    request => {
      if (!request.otherId) return null
      const state = getResponseState(request.subjectId, request.otherId)
      if (!state) return null
      return { ...encodeResponseStateForContext(state) }
    },
    {
      fields: RESPONSE_CONTEXT_FIELDS,
      validateField: field => isResponseContextField(field),
      describeField: field => (isResponseContextField(field) ? RESPONSE_CONTEXT_FIELDS[field] : null),
      resolveField: (request, field) => {
        if (!request.otherId) return null
        if (!isResponseContextField(field)) return null
        const state = getResponseState(request.subjectId, request.otherId)
        if (!state) return null
        return encodeResponseStateForContext(state)[field]
      },
    },
  )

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
