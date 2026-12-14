import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import type { EvaluationProfile } from '../evaluation-system/types'
import { deriveResponseOptions } from './derive'
import { getResponseDefinitions, loadResponseDefinitions } from './load'
import type { ResponseOptions } from './types'

interface EvaluationApi {
  evaluate: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`response.getOptions: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'response',
    owner: 'response-system',
    load: (raw, _mod, modName) => loadResponseDefinitions(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  const evaluation = ctx.api.bindSync<EvaluationApi>('evaluation')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  ctx.api.register('response', {
    getOptions: (characterId: string, eventId: string, counterpartId?: string): ResponseOptions => {
      const normalizedCharId = requireId(characterId, 'characterId')
      const normalizedEventId = requireId(eventId, 'eventId')
      let providedCounterpart: string | undefined
      if (counterpartId !== undefined) {
        providedCounterpart = requireId(counterpartId, 'counterpartId')
        if (providedCounterpart === normalizedCharId) {
          throw new Error('response.getOptions: counterpartId 不能与 characterId 相同')
        }
      }

      const definitions = getResponseDefinitions()
      const profile = evaluation.evaluate(normalizedEventId, normalizedCharId, providedCounterpart)
      return deriveResponseOptions(profile, definitions, (charId, role) => trait.get(charId, role))
    },
  })
}
