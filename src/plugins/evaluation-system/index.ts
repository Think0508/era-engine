import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import type { EventFact } from '../event-fact-system/types'
import type { StakeProfile } from '../stake-system/types'
import { deriveEvaluation } from './derive'
import { getEvaluationDefinitions, loadEvaluationDefinitions } from './load'
import type { EvaluationProfile } from './types'

interface EventFactApi {
  get: (id: string) => EventFact | null
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

interface StakeApi {
  get: (charId: string, targetId: string) => StakeProfile
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`evaluation.evaluate: ${label} 必须是非空字符串`)
  }
  return value.trim()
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
  const stake = ctx.api.bindSync<StakeApi>('stake')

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

      const counterpart = providedCounterpart
        ?? event.participants.find(participant => participant.characterId !== normalizedCharId)?.characterId
        ?? null

      const definitions = getEvaluationDefinitions()
      const stakeProfile = counterpart === null ? null : stake.get(normalizedCharId, counterpart)

      return deriveEvaluation(
        event,
        normalizedCharId,
        counterpart,
        definitions,
        (id, role) => trait.get(id, role),
        stakeProfile,
      )
    },
  })
}
