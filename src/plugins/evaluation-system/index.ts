import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { resolveContextProvider } from '../../core/context-registry'
import type { EventFact } from '../event-fact-system/types'
import { deriveEvaluation } from './derive'
import { getEvaluationDefinitions, loadEvaluationDefinitions } from './load'
import type { EvaluationDefinitions, EvaluationProfile } from './types'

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

function referencedContextKeys(definitions: EvaluationDefinitions): string[] {
  const keys = new Set<string>()
  for (const rule of Object.values(definitions.dimensions)) {
    for (const key of Object.keys(rule.context ?? {})) keys.add(key)
  }
  return [...keys]
}

function resolveContextValues(
  event: EventFact,
  characterId: string,
  counterpartId: string | null,
  definitions: EvaluationDefinitions,
): Record<string, number> {
  const values: Record<string, number> = {}
  const cache = new Map<string, Record<string, number> | null>()

  for (const key of referencedContextKeys(definitions)) {
    const dot = key.indexOf('.')
    if (dot <= 0 || dot === key.length - 1) {
      throw new Error(`evaluation: 非法上下文键 '${key}'`)
    }
    const providerId = key.slice(0, dot)
    const field = key.slice(dot + 1)

    let providerValues: Record<string, number> | null
    if (cache.has(providerId)) {
      providerValues = cache.get(providerId) ?? null
    } else {
      try {
        providerValues = resolveContextProvider(providerId, {
          subjectId: characterId,
          otherId: counterpartId,
          situation: event,
        })
      } catch (err) {
        throw new Error(
          `evaluation: 上下文提供者 '${providerId}' 执行失败：${err instanceof Error ? err.message : String(err)}`,
        )
      }
      cache.set(providerId, providerValues)
    }

    if (providerValues && Object.prototype.hasOwnProperty.call(providerValues, field)) {
      values[key] = providerValues[field]
    }
  }

  return values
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
    evaluate: (eventId: string, characterId: string, counterpartId?: string): EvaluationProfile => {
      const normalizedEventId = requireId(eventId, 'eventId')
      const normalizedCharId = requireId(characterId, 'characterId')
      let providedCounterpart: string | undefined
      if (counterpartId !== undefined) {
        providedCounterpart = requireId(counterpartId, 'counterpartId')
        if (providedCounterpart === normalizedCharId) {
          throw new Error('evaluation.evaluate: counterpartId 不能与 characterId 相同')
        }
      }

      const event = eventFact.get(normalizedEventId)
      if (!event) {
        throw new Error(`evaluation.evaluate: 事件 '${normalizedEventId}' 不存在`)
      }

      const definitions = getEvaluationDefinitions()
      const counterpart = providedCounterpart
        ?? event.participants.find(participant => participant.characterId !== normalizedCharId)?.characterId
        ?? null
      const contextValues = resolveContextValues(event, normalizedCharId, counterpart, definitions)

      return deriveEvaluation(
        event,
        normalizedCharId,
        counterpart,
        definitions,
        (id, role) => trait.get(id, role),
        contextValues,
      )
    },
  })
}
