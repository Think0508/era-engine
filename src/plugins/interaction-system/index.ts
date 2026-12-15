import type { PluginContext } from '../../core/types'
import { apiSystem } from '../../core/api'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { registerGameStateProvider } from '../../core/save-system'
import { registerResettable } from '../../core/runtime-registry'
import type { EvaluationProfile } from '../evaluation-system/types'
import type { EventFact, EventFactInput } from '../event-fact-system/types'
import type { LearnEventInput, PerceiveCueInput, PerceiveCueResult } from '../observation-system/types'
import type { KnowerState, Proposition, PropositionInput } from '../proposition-system/types'
import { createInteractionKernel, type InteractionKernel } from './kernel'
import { loadInteractionDefinitions } from './load'
import {
  clearPending,
  restorePending,
  serializePending,
} from './state'
import type {
  InteractionActionExecutor,
  InteractionAttemptInput,
  InteractionAttemptResult,
  PendingReaction,
  PendingReactionFilter,
} from './types'

interface EventFactApi {
  record: (input: EventFactInput) => EventFact
  get: (id: string) => EventFact | null
  nextId: (prefix: string) => string
}

interface ObservationApi {
  perceiveCue: (input: PerceiveCueInput) => PerceiveCueResult
  learnEvent: (input: LearnEventInput) => { propositionId: string; knower: KnowerState }
  getEventKnowledge: (eventId: string, charId: string) => KnowerState | null
}

interface EvaluationApi {
  evaluate: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

interface PropositionApi {
  get: (id: string) => Proposition | null
  upsert: (input: PropositionInput) => Proposition
  setKnower: (id: string, charId: string, state: KnowerState) => boolean
}

let kernel: InteractionKernel | null = null

function getKernel(): InteractionKernel {
  if (!kernel) throw new Error('interaction: 交互内核尚未初始化')
  return kernel
}

async function emitReactionNarrative(input: {
  actorId: string
  targetId: string | null
  actionId: string
  actionLabel: string
  sourceEventId: string
  outcomeEventId: string
  extraParams?: Record<string, unknown>
}): Promise<void> {
  if (!apiSystem.has('narrative', 'emit')) return
  const params: Record<string, unknown> = {
    actionId: input.actionId,
    actionLabel: input.actionLabel,
    sourceEventId: input.sourceEventId,
    outcomeEventId: input.outcomeEventId,
    ...(input.extraParams ?? {}),
  }
  const payload: Record<string, unknown> = { actor: input.actorId, params }
  if (input.targetId !== null) payload.target = input.targetId
  await apiSystem.call('narrative', 'emit', 'interaction:reaction', payload)
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'interaction',
    owner: 'interaction-system',
    load: (raw, _mod, modName) => loadInteractionDefinitions(raw, modName),
  })
  registerResettable({
    id: 'plugin:interaction-system',
    scopes: ['test'],
    reset: clearPending,
  })
  effectTypeRegistry.register('interaction_attempt', async (params: any, execCtx: any) => {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('interaction_attempt: params 必须是对象')
    }
    const actorId = params.actorId ?? execCtx?.sourceId ?? undefined
    await apiSystem.call('interaction', 'attempt', { ...params, actorId })
    return true
  })
}

export function onEnable(ctx: PluginContext): void {
  const eventFact = ctx.api.bindSync<EventFactApi>('event-fact')
  const observation = ctx.api.bindSync<ObservationApi>('observation')
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')
  const evaluation = ctx.api.bindSync<EvaluationApi>('evaluation')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  kernel = createInteractionKernel({
    eventFact,
    observation,
    proposition,
    evaluation,
    trait,
    emitReactionNarrative,
  })

  ctx.api.register('interaction', {
    attempt: (input: InteractionAttemptInput): InteractionAttemptResult => getKernel().attempt(input),

    listPending: (filter?: PendingReactionFilter): PendingReaction[] => getKernel().listPending(filter),

    registerExecutor: (id: string, executor: InteractionActionExecutor): void => {
      getKernel().registerExecutor(id, executor)
    },
  })

  ctx.events.on('game:time_advanced', async () => {
    await getKernel().processDue()
  }, 100)
  ctx.events.on('location:enter', async () => {
    await getKernel().processDue()
  }, 100)

  registerGameStateProvider({
    id: 'interaction-system',
    serialize: () => ({ pending: serializePending() }),
    restore: (data: unknown) => {
      const payload = data !== null && typeof data === 'object'
        ? data as Record<string, unknown>
        : null
      if (!payload || payload.pending === undefined) {
        clearPending()
        return
      }
      restorePending(payload.pending)
    },
  })
}
