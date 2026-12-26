import type { PluginContext } from '../../core/types'
import { apiSystem } from '../../core/api'
import { getContextFieldMeta, hasContextField, hasContextProvider } from '../../core/context-registry'
import { getDefinition, registerDefinitionLoader, registerPostDefinitionValidator } from '../../core/definition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { errorReporter } from '../../core/error-reporter'
import { registerGameStateProvider } from '../../core/save-system'
import { registerResettable } from '../../core/runtime-registry'
import { entitySystem } from '../../core/entity-system'
import type { EvaluationDefinitions, EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import type { EventFact, EventFactFilter, EventFactInput } from '../event-fact-system/types'
import type { LearnEventInput, PerceiveEventOptions, PerceiveEventResult } from '../observation-system/types'
import type { KnowerState, Proposition, PropositionInput } from '../proposition-system/types'
import type { TraitDefinitions } from '../trait-system/types'
import { createInteractionKernel, type InteractionKernel, type ReactionNarrativeInput } from './kernel'
import {
  loadInteractionDefinitions,
  validateInteractionCrossReferences,
  validateInteractionRuntimeReferences,
} from './load'
import {
  clearPending,
  restorePending,
  serializePending,
} from './state'
import type {
  InteractionActionExecutor,
  InteractionAppraisal,
  InteractionAttemptInput,
  InteractionAttemptResult,
  InteractionDecision,
  InteractionDefinitions,
  InteractionExecuteInput,
  InteractionExecuteResult,
  InteractionIngestInput,
  InteractionQueryInput,
  InteractionQueryOptions,
  PendingReaction,
  PendingReactionFilter,
} from './types'

interface EventFactApi {
  record: (input: EventFactInput) => EventFact
  get: (id: string) => EventFact | null
  list: (filter?: EventFactFilter) => EventFact[]
  nextId: (prefix: string) => string
}

interface ObservationApi {
  perceiveEvent: (eventId: string, observerId: string, options?: PerceiveEventOptions) => PerceiveEventResult
  learnEvent: (input: LearnEventInput) => { propositionId: string; knower: KnowerState }
  getEventKnowledge: (eventId: string, charId: string) => KnowerState | null
}

interface EvaluationApi {
  evaluate: (subject: EvaluationSubject) => EvaluationResult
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
let runtimeValidationListenerRegistered = false

function getKernel(): InteractionKernel {
  if (!kernel) throw new Error('interaction: 交互内核尚未初始化')
  return kernel
}

async function emitReactionNarrative(input: ReactionNarrativeInput): Promise<void> {
  if (!apiSystem.has('narrative', 'emit')) return
  const params: Record<string, unknown> = {
    actionId: input.actionId,
    actionLabel: input.actionLabel,
    sourceEventId: input.sourceEventId,
    outcomeEventId: input.outcomeEventId,
    ...(input.extraParams ?? {}),
  }
  const payload: Record<string, unknown> = { actor: input.actorId, params }
  if (input.targetIds.length > 0) payload.target = input.targetIds[0]
  await apiSystem.call('narrative', 'emit', input.narrativeEvent, payload)
}

async function validateRuntimeReferences(): Promise<void> {
  // 定义加载失败已由 definition-registry 上报，此处不重复报错
  const definitions = getDefinition<InteractionDefinitions>('interaction')
  if (!definitions || !kernel) return
  let narrativeEventIds: ReadonlySet<string> | null = null
  if (apiSystem.has('narrative', 'listEvents')) {
    const events = await apiSystem.call('narrative', 'listEvents') as Array<{ id: string }>
    narrativeEventIds = new Set(events.map(event => event.id))
  }
  const issues = validateInteractionRuntimeReferences(definitions, {
    hasExecutor: id => kernel!.hasExecutor(id),
    narrativeEventIds,
    hasContextProvider: id => hasContextProvider(id),
    hasContextField: (providerId, field) => hasContextField(providerId, field),
    hasFieldRange: (providerId, field) => {
      const meta = getContextFieldMeta(providerId, field)
      return !!(
        meta &&
        typeof meta.min === 'number' &&
        typeof meta.max === 'number' &&
        meta.min < meta.max
      )
    },
  })
  for (const issue of issues) {
    errorReporter.report({
      source: 'interaction-system',
      severity: 'error',
      message: issue.message,
      suggestion: '检查规则包引用的执行器是否已注册、叙事事件是否已声明、上下文提供者插件是否已启用',
    })
  }
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'interaction',
    owner: 'interaction-system',
    load: (raw, _mod, modName) => loadInteractionDefinitions(raw, modName),
  })
  registerPostDefinitionValidator({
    owner: 'interaction-system',
    run: () => {
      const definitions = getDefinition<InteractionDefinitions>('interaction')
      if (!definitions) return
      validateInteractionCrossReferences(
        definitions,
        getDefinition<EvaluationDefinitions>('evaluation'),
        getDefinition<TraitDefinitions>('trait'),
      )
    },
  })
  registerResettable({
    id: 'plugin:interaction-system',
    scopes: ['test'],
    reset: () => {
      clearPending()
      runtimeValidationListenerRegistered = false
    },
  })
  effectTypeRegistry.register('interaction_attempt', async (params: any, execCtx: any) => {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('interaction_attempt: params 必须是对象')
    }
    const actorId = params.actorId ?? execCtx?.sourceId ?? undefined
    const attemptInput: Record<string, unknown> = { ...params }
    delete attemptInput.target
    delete attemptInput.selectedTarget
    delete attemptInput.targetId
    if (actorId !== undefined) attemptInput.actorId = actorId
    if (params.targetIds === undefined) {
      let targetIds: string[] | undefined
      if (typeof params.targetId === 'string' && params.targetId.trim() !== '') {
        targetIds = [params.targetId.trim()]
      } else if (params.target === 'selected' || params.selectedTarget === true) {
        const selected = execCtx?.uiStore?.selectedCharacterId ?? execCtx?.selectedCharacterId
        if (typeof selected === 'string' && selected.trim() !== '' && entitySystem.get('character', selected)) {
          targetIds = [selected.trim()]
        }
      }
      if (targetIds !== undefined) attemptInput.targetIds = targetIds
    }
    await apiSystem.call('interaction', 'attempt', attemptInput)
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
    ingest: (input: InteractionIngestInput): InteractionAttemptResult => getKernel().ingest(input),

    evaluate: (input: InteractionQueryInput, options?: InteractionQueryOptions): InteractionAppraisal =>
      getKernel().evaluate(input, options),

    decide: (input: InteractionQueryInput, options?: InteractionQueryOptions): InteractionDecision =>
      getKernel().decide(input, options),

    execute: (input: InteractionExecuteInput): Promise<InteractionExecuteResult> =>
      getKernel().execute(input),

    listPending: (filter?: PendingReactionFilter): PendingReaction[] => getKernel().listPending(filter),

    registerExecutor: (id: string, executor: InteractionActionExecutor): void => {
      getKernel().registerExecutor(id, executor)
    },
  })

  ctx.events.on('game:time_advanced', async () => {
    await getKernel().processDue()
  }, 100)
  ctx.events.on('map:arrived', async (payload: any) => {
    if (payload?.method === 'cancel') return
    await getKernel().processDue()
  }, 100)

  if (!runtimeValidationListenerRegistered) {
    runtimeValidationListenerRegistered = true
    ctx.events.on('game:plugins_loaded', async () => {
      await validateRuntimeReferences()
    })
  }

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
