import type { CharacterEntity } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import type { EvaluationProfile } from '../evaluation-system/types'
import type { EventFact, EventFactInput } from '../event-fact-system/types'
import type { LearnEventInput, PerceiveCueInput, PerceiveCueResult } from '../observation-system/types'
import type { KnowerState, Proposition, PropositionInput } from '../proposition-system/types'
import { chooseReactionAction } from './derive'
import { BUILTIN_EXECUTORS } from './executors'
import { getInteractionDefinitions } from './load'
import {
  getPending,
  listPending as listPendingState,
  nextPendingId,
  putPending,
  removePending,
} from './state'
import type {
  InteractionActionContext,
  InteractionActionExecutor,
  InteractionActionRule,
  InteractionActionServices,
  InteractionAttemptInput,
  InteractionAttemptResult,
  PendingReaction,
  PendingReactionFilter,
  ScheduleReactionInput,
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

export interface ReactionNarrativeInput {
  actorId: string
  targetId: string | null
  actionId: string
  actionLabel: string
  sourceEventId: string
  outcomeEventId: string
  extraParams?: Record<string, unknown>
}

export interface InteractionKernelDeps {
  eventFact: EventFactApi
  observation: ObservationApi
  proposition: PropositionApi
  evaluation: EvaluationApi
  trait: TraitApi
  emitReactionNarrative?: (input: ReactionNarrativeInput) => Promise<void>
}

export interface InteractionKernel {
  attempt(input: InteractionAttemptInput): InteractionAttemptResult
  listPending(filter?: PendingReactionFilter): PendingReaction[]
  registerExecutor(id: string, executor: InteractionActionExecutor): void
  processDue(): Promise<void>
}

interface NormalizedClaim {
  id?: string
  content: string
  truth: 'true' | 'false' | 'unknown'
  evidenceRefs: string[]
}

type ValidatedAttempt = InteractionAttemptInput & { claim?: NormalizedClaim }

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function requireNonEmptyString(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function requireFiniteNumber(value: unknown, prefix: string, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${prefix}: ${label} 必须是有限数字`)
  }
  return value
}

function requireScore(value: unknown, prefix: string, label: string): number {
  const n = requireFiniteNumber(value, prefix, label)
  if (n < 0 || n > 100) {
    throw new Error(`${prefix}: ${label} 必须是 0..100 的有限数字`)
  }
  return n
}

function normalizeClaim(raw: unknown): NormalizedClaim | undefined {
  if (raw === undefined) return undefined
  const prefix = 'interaction.attempt'
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${prefix}: claim 必须是对象`)
  }
  const claim = raw as Record<string, unknown>
  let id: string | undefined
  if (claim.id !== undefined) {
    id = requireNonEmptyString(claim.id, prefix, 'claim.id')
  }
  const content = requireNonEmptyString(claim.content, prefix, 'claim.content')
  const truthRaw = claim.truth === undefined ? 'unknown' : claim.truth
  if (truthRaw !== 'true' && truthRaw !== 'false' && truthRaw !== 'unknown') {
    throw new Error(`${prefix}: claim.truth 必须是 true/false/unknown 之一`)
  }
  const evidenceRefs: string[] = []
  if (claim.evidenceRefs !== undefined) {
    if (!Array.isArray(claim.evidenceRefs)) {
      throw new Error(`${prefix}: claim.evidenceRefs 必须是字符串数组`)
    }
    for (let i = 0; i < claim.evidenceRefs.length; i++) {
      const ref = requireNonEmptyString(claim.evidenceRefs[i], prefix, `claim.evidenceRefs[${i}]`)
      if (!evidenceRefs.includes(ref)) evidenceRefs.push(ref)
    }
  }
  const normalized: NormalizedClaim = { content, truth: truthRaw, evidenceRefs }
  if (id !== undefined) normalized.id = id
  return normalized
}

function validateAttemptInput(raw: unknown): ValidatedAttempt {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('interaction.attempt: input 必须是对象')
  }
  const input = raw as Record<string, unknown>
  const prefix = 'interaction.attempt'

  let actorId: string
  if (input.actorId === undefined || input.actorId === null) {
    const pid = gameContext.getContext().player?.id
    if (!pid) throw new Error(`${prefix}: 未提供 actorId 且当前没有玩家角色`)
    actorId = pid
  } else {
    actorId = requireNonEmptyString(input.actorId, prefix, 'actorId')
  }

  const kind = requireNonEmptyString(input.kind, prefix, 'kind')
  const summary = requireNonEmptyString(input.summary, prefix, 'summary')

  let observers: string[] | undefined
  if (input.observers !== undefined) {
    if (!Array.isArray(input.observers)) {
      throw new Error(`${prefix}: observers 必须是字符串数组`)
    }
    const list: string[] = []
    for (let i = 0; i < input.observers.length; i++) {
      const id = requireNonEmptyString(input.observers[i], prefix, `observers[${i}]`)
      if (id === actorId) continue
      if (!entitySystem.get('character', id)) {
        throw new Error(`${prefix}: 观察者 '${id}' 不存在`)
      }
      if (!list.includes(id)) list.push(id)
    }
    observers = list
  }

  const difficulty = input.difficulty === undefined
    ? 50
    : requireScore(input.difficulty, prefix, 'difficulty')
  const reactionDelayMinutes = input.reactionDelayMinutes === undefined
    ? 30
    : requireFiniteNumber(input.reactionDelayMinutes, prefix, 'reactionDelayMinutes')
  if (reactionDelayMinutes < 0) {
    throw new Error(`${prefix}: reactionDelayMinutes 不能为负数`)
  }

  const result: ValidatedAttempt = {
    actorId,
    kind,
    summary,
    difficulty,
    reactionDelayMinutes,
  }
  if (observers !== undefined) result.observers = observers
  if (input.intent !== undefined) result.intent = input.intent as InteractionAttemptInput['intent']
  if (input.facets !== undefined) result.facets = input.facets as string[]
  if (input.intensity !== undefined) result.intensity = input.intensity as number
  if (input.taboo !== undefined) result.taboo = input.taboo as number
  if (input.results !== undefined) result.results = input.results as Record<string, unknown>
  const claim = normalizeClaim(input.claim)
  if (claim !== undefined) result.claim = claim
  return result
}

export function createInteractionKernel(deps: InteractionKernelDeps): InteractionKernel {
  const executors = new Map<string, InteractionActionExecutor>(Object.entries(BUILTIN_EXECUTORS))
  let processing = false

  function nowMinutes(): number {
    return gameTimeToTotalMinutes(gameContext.getContext().time)
  }

  function playerId(): string | null {
    return gameContext.getContext().player?.id ?? null
  }

  function charLocation(charId: string): string | null {
    const gc = gameContext.getContext()
    // 注释：玩家移动的 location:enter 在 gameContext.location 更新后、玩家实体字段同步前发出；
    // 玩家当前位置以核心 gameContext 为准，避免同地点判定看到旧位置
    if (gc.player?.id === charId && typeof gc.location?.id === 'string') return gc.location.id
    const char = entitySystem.get('character', charId) as any
    return typeof char?.current_location === 'string' ? char.current_location : null
  }

  function potentialObserversAt(actorId: string): string[] {
    const location = charLocation(actorId)
    if (location === null) return []
    return entitySystem
      .getAll('character')
      .map((char: any) => char?.id)
      .filter((id): id is string => typeof id === 'string' && id !== actorId && charLocation(id) === location)
      .sort()
  }

  function playerCanObserve(actorId: string, targetId: string | null): boolean {
    const pid = playerId()
    if (!pid) return false
    if (pid === actorId || pid === targetId) return true
    const pLoc = charLocation(pid)
    const actorLoc = charLocation(actorId)
    return pLoc !== null && actorLoc !== null && pLoc === actorLoc
  }

  function charactersAt(locationId: string): string[] {
    return entitySystem
      .getAll('character')
      .map((char: any) => char?.id)
      .filter((id): id is string => typeof id === 'string' && charLocation(id) === locationId)
      .sort()
  }

  function hasPendingFor(characterId: string, sourceEventId: string): boolean {
    return listPendingState({ characterId, sourceEventId }).length > 0
  }

  function scheduleReaction(input: ScheduleReactionInput): PendingReaction {
    return putPending({
      id: nextPendingId(),
      characterId: input.characterId,
      sourceEventId: input.sourceEventId,
      counterpartId: input.counterpartId,
      dueAt: input.dueAt,
      reactionDelayMinutes: input.reactionDelayMinutes,
      actionId: null,
      createdAt: input.createdAt,
    })
  }

  const services: InteractionActionServices = {
    now: nowMinutes,
    getPlayerId: playerId,
    getCharacter: id => entitySystem.get<CharacterEntity>('character', id),
    getLocation: charLocation,
    charactersAt,
    playerCanObserve,
    hasBelief: (eventId, charId) => deps.observation.getEventKnowledge(eventId, charId) !== null,
    learnEvent: input => { deps.observation.learnEvent(input) },
    hasPending: hasPendingFor,
    scheduleReaction,
  }

  function recordActionFact(input: {
    actorId: string
    targetId: string | null
    actionId: string
    rule: InteractionActionRule
    sourceEventId: string
    summary: string
    results?: Record<string, unknown>
  }): EventFact {
    const participants = [{ characterId: input.actorId, role: 'actor' }]
    if (input.targetId !== null) {
      participants.push({ characterId: input.targetId, role: 'target' })
    }
    return deps.eventFact.record({
      id: deps.eventFact.nextId('action'),
      kind: 'action',
      summary: input.summary,
      participants,
      visibility: { type: 'private' },
      intent: 'intentional',
      facets: ['action', input.actionId],
      results: {
        actionId: input.actionId,
        executor: input.rule.executor,
        sourceEventId: input.sourceEventId,
        ...(input.results ?? {}),
      },
    })
  }

  async function completeAction(
    pending: PendingReaction,
    rule: InteractionActionRule,
    sourceEvent: EventFact,
    profile: EvaluationProfile,
    actionId: string,
  ): Promise<void> {
    const executor = executors.get(rule.executor)
    if (!executor) {
      throw new Error(`interaction: 未注册执行器 '${rule.executor}'（行动 '${actionId}'）`)
    }
    const context: InteractionActionContext = {
      actionId,
      rule,
      pending,
      actorId: pending.characterId,
      targetId: pending.counterpartId,
      sourceEvent,
      profile,
      now: nowMinutes(),
      services,
    }
    const result = await executor(context)
    if (result.status === 'wait') return
    if (result.status === 'cancel') {
      removePending(pending.id)
      return
    }

    const targetId = result.targetId === undefined ? pending.counterpartId : result.targetId
    const actionFact = recordActionFact({
      actorId: pending.characterId,
      targetId,
      actionId,
      rule,
      sourceEventId: pending.sourceEventId,
      summary: result.summary ?? `action:${actionId}`,
      results: result.results,
    })
    // 先移除待办再做异步叙事：叙事失败不会让行动事实被重复记录
    removePending(pending.id)
    if (result.narrate !== false && playerCanObserve(pending.characterId, targetId)) {
      await deps.emitReactionNarrative?.({
        actorId: pending.characterId,
        targetId,
        actionId,
        actionLabel: rule.label ?? actionId,
        sourceEventId: pending.sourceEventId,
        outcomeEventId: actionFact.id,
        extraParams: result.narrativeParams,
      })
    }
  }

  async function processPending(pending: PendingReaction): Promise<void> {
    const sourceEvent = deps.eventFact.get(pending.sourceEventId)
    if (!sourceEvent) {
      removePending(pending.id)
      errorReporter.report({
        source: 'interaction-system',
        severity: 'warning',
        message: `待办反应 '${pending.id}' 引用的源事件 '${pending.sourceEventId}' 不存在，已丢弃`,
        suggestion: '检查事件保留/读档数据是否完整',
      })
      return
    }
    if (!services.hasBelief(pending.sourceEventId, pending.characterId)) {
      removePending(pending.id)
      return
    }

    const profile = deps.evaluation.evaluate(
      pending.sourceEventId,
      pending.characterId,
      pending.counterpartId ?? undefined,
    )
    const definitions = getInteractionDefinitions()
    let actionId = pending.actionId
    if (actionId === null) {
      const choice = chooseReactionAction(profile, definitions, (id, role) => deps.trait.get(id, role))
      if (choice.actionId === null || choice.action === null) {
        removePending(pending.id)
        return
      }
      actionId = choice.actionId
      pending = putPending({ ...pending, actionId })
    }
    const rule = definitions.actions[actionId]
    if (!rule) {
      throw new Error(`interaction: 未定义行动 '${actionId}'`)
    }
    await completeAction(pending, rule, sourceEvent, profile, actionId)
  }

  async function processDue(): Promise<void> {
    if (processing) return
    processing = true
    try {
      const now = nowMinutes()
      const due = listPendingState()
        .filter(item => item.dueAt <= now)
        .sort((a, b) => a.dueAt - b.dueAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      for (const item of due) {
        if (!getPending(item.id)) continue
        try {
          await processPending(item)
        } catch (err) {
          errorReporter.report({
            source: 'interaction-system',
            severity: 'error',
            message: `处理待办反应 '${item.id}' 失败：${err instanceof Error ? err.message : String(err)}`,
            suggestion: '检查 interaction.toml 行动定义/执行器与评价维度数据；单条失败已隔离，其他待办继续处理',
          })
        }
      }
    } finally {
      processing = false
    }
  }

  function attempt(raw: unknown): InteractionAttemptResult {
    const input = validateAttemptInput(raw)
    const actorId = input.actorId!
    const observers = (input.observers ?? potentialObserversAt(actorId)).filter(id => id !== actorId)
    const difficulty = input.difficulty ?? 50
    const reactionDelayMinutes = input.reactionDelayMinutes ?? 30
    const now = nowMinutes()
    const eventId = deps.eventFact.nextId(input.kind)
    const participants = [{ characterId: actorId, role: 'actor' }]
    for (const id of observers) participants.push({ characterId: id, role: 'present' })
    const claim = input.claim
    const claimId = claim ? (claim.id ?? `claim:${eventId}`) : null
    const results: Record<string, unknown> | undefined = claim || input.results
      ? {
          ...(input.results ?? {}),
          ...(claim ? { claim: { id: claimId, content: claim.content, truth: claim.truth, evidenceRefs: claim.evidenceRefs } } : {}),
        }
      : undefined
    const event = deps.eventFact.record({
      id: eventId,
      kind: input.kind,
      summary: input.summary,
      participants,
      visibility: observers.length > 0
        ? { type: 'witnessed', witnessIds: observers }
        : { type: 'private' },
      ...(input.intent !== undefined ? { intent: input.intent } : {}),
      ...(input.facets !== undefined ? { facets: input.facets } : {}),
      ...(input.intensity !== undefined ? { intensity: input.intensity } : {}),
      ...(input.taboo !== undefined ? { taboo: input.taboo } : {}),
      ...(results !== undefined ? { results } : {}),
    })

    const perceivedBy: string[] = []
    const scheduledReactionIds: string[] = []
    for (const observerId of observers) {
      const perceived = deps.observation.perceiveCue({
        observerId,
        subjectId: actorId,
        propositionId: `event:${eventId}`,
        content: input.summary,
        difficulty,
        basis: 'witness',
      })
      if (!perceived.perceived) continue
      perceivedBy.push(observerId)
      if (claim && claimId) {
        if (!deps.proposition.get(claimId)) {
          deps.proposition.upsert({ id: claimId, content: claim.content })
        }
        if (!deps.proposition.setKnower(claimId, observerId, { level: 'believe', basis: 'told' })) {
          throw new Error(`interaction.attempt: 写入主张 '${claimId}' 的信念失败`)
        }
      }
      if (!hasPendingFor(observerId, eventId)) {
        const scheduled = scheduleReaction({
          characterId: observerId,
          sourceEventId: eventId,
          counterpartId: actorId,
          dueAt: now + reactionDelayMinutes,
          reactionDelayMinutes,
          createdAt: now,
        })
        scheduledReactionIds.push(scheduled.id)
      }
    }

    return { event: clone(event), perceivedBy, scheduledReactionIds }
  }

  function listPending(filter?: PendingReactionFilter): PendingReaction[] {
    if (filter === undefined) return listPendingState()
    if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) {
      throw new Error('interaction.listPending: filter 必须是对象')
    }
    const normalized: PendingReactionFilter = {}
    if (filter.characterId !== undefined) {
      normalized.characterId = requireNonEmptyString(filter.characterId, 'interaction.listPending', 'filter.characterId')
    }
    if (filter.sourceEventId !== undefined) {
      normalized.sourceEventId = requireNonEmptyString(filter.sourceEventId, 'interaction.listPending', 'filter.sourceEventId')
    }
    return listPendingState(normalized)
  }

  function registerExecutor(id: string, executor: InteractionActionExecutor): void {
    const normalized = requireNonEmptyString(id, 'interaction.registerExecutor', 'id')
    if (typeof executor !== 'function') {
      throw new Error('interaction.registerExecutor: executor 必须是函数')
    }
    if (executors.has(normalized)) {
      throw new Error(`interaction.registerExecutor: 执行器 '${normalized}' 已存在`)
    }
    executors.set(normalized, executor)
  }

  return { attempt, listPending, registerExecutor, processDue }
}
