import type { CharacterEntity } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import type { EvaluationProfile, EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import type { EventConstraints, EventFact, EventFactFilter, EventFactInput, EventIntent } from '../event-fact-system/types'
import {
  SITUATION_TYPES,
  createSituationSnapshot,
  inferSituationType,
  type ClaimPayload,
  type DeceptionPayload,
  type OfferPayload,
  type SituationType,
  type ThreatPayload,
} from '../event-fact-system/situation'
import type { LearnEventInput, PerceiveEventOptions, PerceiveEventResult } from '../observation-system/types'
import type { KnowerState, Proposition, PropositionInput } from '../proposition-system/types'
import { setMetaKnowledge } from '../proposition-system/meta'
import { findAction } from './derive'
import { BUILTIN_EXECUTORS } from './executors'
import { getInteractionDefinitions } from './load'
import { createInteractionQuery, parseInteractionQueryInput } from './query'
import {
  getPending,
  listPending as listPendingState,
  nextPendingId,
  putPending,
  removePending,
} from './state'
import {
  DEFAULT_INTERACTION_NARRATIVE_EVENT,
  MAX_CAUSAL_CHAIN,
  MAX_CAUSAL_DEPTH,
  REACTION_COOLDOWN_MINUTES,
  type InteractionActionContext,
  type InteractionActionExecutor,
  type InteractionActionRule,
  type InteractionActionServices,
  type InteractionAppraisal,
  type InteractionAttemptInput,
  type InteractionAttemptResult,
  type InteractionDecision,
  type InteractionExecuteInput,
  type InteractionExecuteResult,
  type InteractionExecutorResult,
  type InteractionIngestInput,
  type InteractionQueryInput,
  type InteractionQueryOptions,
  type PendingReaction,
  type PendingReactionFilter,
  type ScheduleReactionInput,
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

export interface ReactionNarrativeInput {
  actorId: string
  targetIds: string[]
  actionId: string
  actionLabel: string
  sourceEventId: string
  outcomeEventId: string
  narrativeEvent: string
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
  ingest(input: InteractionIngestInput): InteractionAttemptResult
  evaluate(input: InteractionQueryInput, options?: InteractionQueryOptions): InteractionAppraisal
  decide(input: InteractionQueryInput, options?: InteractionQueryOptions): InteractionDecision
  execute(input: InteractionExecuteInput): Promise<InteractionExecuteResult>
  listPending(filter?: PendingReactionFilter): PendingReaction[]
  registerExecutor(id: string, executor: InteractionActionExecutor): void
  processDue(): Promise<void>
  hasExecutor(id: string): boolean
  listExecutorIds(): string[]
}

interface NormalizedPropositionSeed {
  id: string
  content: string
  category: string
  truth: 'true' | 'false' | 'unknown'
  evidenceRefs: string[]
}

interface ValidatedAttempt {
  actorId: string
  kind: string
  summary: string
  observers?: string[]
  targetIds: string[]
  difficulty: number
  reactionDelayMinutes: number
  intent?: EventIntent
  facets?: string[]
  intensity?: number
  taboo?: number
  constraints?: Record<string, EventConstraints>
  payload?: Record<string, unknown>
  results?: Record<string, unknown>
  relatedEventIds?: string[]
  situationType?: SituationType
  claim?: ClaimPayload
  offer?: OfferPayload
  threat?: ThreatPayload
  deception?: DeceptionPayload
}

const EVENT_INTENTS = new Set<EventIntent>([
  'intentional',
  'accidental',
  'induced',
  'coerced',
  'unconscious',
])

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

function normalizeTruth(
  value: unknown,
  prefix: string,
  label: string,
  fallback: 'true' | 'false' | 'unknown',
): 'true' | 'false' | 'unknown' {
  if (value === undefined) return fallback
  if (value !== 'true' && value !== 'false' && value !== 'unknown') {
    throw new Error(`${prefix}: ${label} 必须是 true/false/unknown 之一`)
  }
  return value
}

function normalizeRefList(value: unknown, prefix: string, label: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new Error(`${prefix}: ${label} 必须是字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < value.length; i++) {
    const ref = requireNonEmptyString(value[i], prefix, `${label}[${i}]`)
    if (!result.includes(ref)) result.push(ref)
  }
  return result
}

function normalizeClaim(raw: unknown, prefix: string): ClaimPayload | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) throw new Error(`${prefix}: claim 必须是对象`)
  const claim: ClaimPayload = {
    content: requireNonEmptyString(raw.content, prefix, 'claim.content'),
    truth: normalizeTruth(raw.truth, prefix, 'claim.truth', 'unknown'),
    evidenceRefs: normalizeRefList(raw.evidenceRefs, prefix, 'claim.evidenceRefs'),
  }
  if (raw.id !== undefined) claim.id = requireNonEmptyString(raw.id, prefix, 'claim.id')
  if (raw.category !== undefined) {
    claim.category = requireNonEmptyString(raw.category, prefix, 'claim.category')
  }
  return claim
}

function normalizeOffer(raw: unknown, prefix: string): OfferPayload | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) throw new Error(`${prefix}: offer 必须是对象`)
  const offer: OfferPayload = {
    content: requireNonEmptyString(raw.content, prefix, 'offer.content'),
  }
  if (raw.terms !== undefined) offer.terms = requireNonEmptyString(raw.terms, prefix, 'offer.terms')
  if (raw.value !== undefined) offer.value = requireScore(raw.value, prefix, 'offer.value')
  if (raw.propositionId !== undefined) {
    offer.propositionId = requireNonEmptyString(raw.propositionId, prefix, 'offer.propositionId')
  }
  return offer
}

function normalizeThreat(raw: unknown, prefix: string): ThreatPayload | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) throw new Error(`${prefix}: threat 必须是对象`)
  const threat: ThreatPayload = {
    demand: requireNonEmptyString(raw.demand, prefix, 'threat.demand'),
  }
  if (raw.consequence !== undefined) {
    threat.consequence = requireNonEmptyString(raw.consequence, prefix, 'threat.consequence')
  }
  if (raw.credibility !== undefined) {
    threat.credibility = requireScore(raw.credibility, prefix, 'threat.credibility')
  }
  if (raw.evidenceIds !== undefined) {
    const ids = normalizeRefList(raw.evidenceIds, prefix, 'threat.evidenceIds')
    if (ids.length > 0) threat.evidenceIds = ids
  }
  if (raw.propositionId !== undefined) {
    threat.propositionId = requireNonEmptyString(raw.propositionId, prefix, 'threat.propositionId')
  }
  return threat
}

function normalizeDeception(raw: unknown, prefix: string): DeceptionPayload | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) throw new Error(`${prefix}: deception 必须是对象`)
  const deception: DeceptionPayload = {
    content: requireNonEmptyString(raw.content, prefix, 'deception.content'),
    truth: normalizeTruth(raw.truth, prefix, 'deception.truth', 'false'),
    evidenceRefs: normalizeRefList(raw.evidenceRefs, prefix, 'deception.evidenceRefs'),
  }
  if (raw.propositionId !== undefined) {
    deception.propositionId = requireNonEmptyString(raw.propositionId, prefix, 'deception.propositionId')
  }
  if (raw.category !== undefined) {
    deception.category = requireNonEmptyString(raw.category, prefix, 'deception.category')
  }
  return deception
}

function validateAttemptInput(raw: unknown): ValidatedAttempt {
  if (!isPlainObject(raw)) {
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

  const targetIds: string[] = []
  if (input.targetIds !== undefined) {
    if (!Array.isArray(input.targetIds)) {
      throw new Error(`${prefix}: targetIds 必须是字符串数组`)
    }
    for (let i = 0; i < input.targetIds.length; i++) {
      const id = requireNonEmptyString(input.targetIds[i], prefix, `targetIds[${i}]`)
      if (id === actorId) throw new Error(`${prefix}: targetIds 不能包含 actorId 自身`)
      if (!entitySystem.get('character', id)) {
        throw new Error(`${prefix}: 目标 '${id}' 不存在`)
      }
      if (!targetIds.includes(id)) targetIds.push(id)
    }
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

  let intent: EventIntent | undefined
  if (input.intent !== undefined) {
    if (typeof input.intent !== 'string' || !EVENT_INTENTS.has(input.intent as EventIntent)) {
      throw new Error(`${prefix}: intent '${String(input.intent)}' 非法`)
    }
    intent = input.intent as EventIntent
  }

  let facets: string[] | undefined
  if (input.facets !== undefined) {
    if (!Array.isArray(input.facets)) throw new Error(`${prefix}: facets 必须是字符串数组`)
    facets = input.facets as string[]
  }
  let intensity: number | undefined
  if (input.intensity !== undefined) intensity = requireScore(input.intensity, prefix, 'intensity')
  let taboo: number | undefined
  if (input.taboo !== undefined) taboo = requireScore(input.taboo, prefix, 'taboo')

  let constraints: Record<string, EventConstraints> | undefined
  if (input.constraints !== undefined) {
    if (!isPlainObject(input.constraints)) {
      throw new Error(`${prefix}: constraints 必须是对象（角色 id → 约束）`)
    }
    constraints = input.constraints as Record<string, EventConstraints>
  }

  let payload: Record<string, unknown> | undefined
  if (input.payload !== undefined) {
    if (!isPlainObject(input.payload)) throw new Error(`${prefix}: payload 必须是对象`)
    payload = clone(input.payload)
  }
  let results: Record<string, unknown> | undefined
  if (input.results !== undefined) {
    if (!isPlainObject(input.results)) throw new Error(`${prefix}: results 必须是对象`)
    results = clone(input.results)
  }

  let relatedEventIds: string[] | undefined
  if (input.relatedEventIds !== undefined) {
    relatedEventIds = normalizeRefList(input.relatedEventIds, prefix, 'relatedEventIds')
  }

  let situationType: SituationType | undefined
  if (input.situationType !== undefined) {
    if (
      typeof input.situationType !== 'string' ||
      !(SITUATION_TYPES as readonly string[]).includes(input.situationType)
    ) {
      throw new Error(`${prefix}: situationType '${String(input.situationType)}' 非法`)
    }
    situationType = input.situationType as SituationType
  }

  const claim = normalizeClaim(input.claim, prefix)
  const offer = normalizeOffer(input.offer, prefix)
  const threat = normalizeThreat(input.threat, prefix)
  const deception = normalizeDeception(input.deception, prefix)

  const result: ValidatedAttempt = {
    actorId,
    kind,
    summary,
    targetIds,
    difficulty,
    reactionDelayMinutes,
  }
  if (observers !== undefined) result.observers = observers
  if (intent !== undefined) result.intent = intent
  if (facets !== undefined) result.facets = facets
  if (intensity !== undefined) result.intensity = intensity
  if (taboo !== undefined) result.taboo = taboo
  if (constraints !== undefined) result.constraints = constraints
  if (payload !== undefined) result.payload = payload
  if (results !== undefined) result.results = results
  if (relatedEventIds !== undefined) result.relatedEventIds = relatedEventIds
  if (situationType !== undefined) result.situationType = situationType
  if (claim !== undefined) result.claim = claim
  if (offer !== undefined) result.offer = offer
  if (threat !== undefined) result.threat = threat
  if (deception !== undefined) result.deception = deception
  return result
}

export function createInteractionKernel(deps: InteractionKernelDeps): InteractionKernel {
  const executors = new Map<string, InteractionActionExecutor>(Object.entries(BUILTIN_EXECUTORS))
  let processing = false
  const query = createInteractionQuery({
    eventFact: deps.eventFact,
    observation: deps.observation,
    evaluation: deps.evaluation,
    trait: deps.trait,
  })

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

  function playerCanObserve(actorId: string, targetIds: string[]): boolean {
    const pid = playerId()
    if (!pid) return false
    if (pid === actorId || targetIds.includes(pid)) return true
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

  function reactionTargetIds(event: EventFact, observerId: string): string[] {
    const actor = event.actors.find(item => item.role === 'actor' && item.characterId !== observerId)
    if (actor) return [actor.characterId]
    const other = event.actors.find(
      item =>
        item.characterId !== observerId
        && item.role !== 'present'
        && item.role !== 'witness',
    )
    return other ? [other.characterId] : []
  }

  function scheduleReactionGuarded(
    input: ScheduleReactionInput,
    sourceEvent?: EventFact | null,
  ): PendingReaction | null {
    const event = sourceEvent ?? deps.eventFact.get(input.sourceEventId)
    const rootEventId = input.rootEventId
      ?? event?.causality?.rootEventId
      ?? event?.id
      ?? input.sourceEventId
    const causalDepth = input.causalDepth ?? event?.causality?.depth ?? 0
    if (causalDepth > MAX_CAUSAL_DEPTH) return null
    if (event?.causality && event.causality.chain.length >= MAX_CAUSAL_CHAIN) return null
    const now = nowMinutes()
    // 冷却：同一因果链内该角色在冷却窗口内已行动过 → 不再排期
    const recentAction = deps.eventFact
      .list({ actorId: input.characterId, kind: 'action' })
      .some(fact =>
        (fact.causality?.rootEventId ?? fact.id) === rootEventId
        && typeof fact.occurredAt === 'number'
        && fact.occurredAt <= now
        && now - fact.occurredAt < REACTION_COOLDOWN_MINUTES,
      )
    if (recentAction) return null
    if (hasPendingFor(input.characterId, input.sourceEventId)) return null
    if (listPendingState({ characterId: input.characterId }).some(item => item.rootEventId === rootEventId)) {
      return null
    }
    return putPending({
      id: nextPendingId(),
      characterId: input.characterId,
      sourceEventId: input.sourceEventId,
      targetIds: [...input.targetIds],
      situationType: input.situationType ?? 'event',
      dueAt: input.dueAt,
      reactionDelayMinutes: input.reactionDelayMinutes,
      actionId: null,
      rootEventId,
      causalDepth,
      createdAt: input.createdAt,
      ...(input.contextValues ? { contextValues: input.contextValues } : {}),
    })
  }

  function scheduleReaction(input: ScheduleReactionInput): PendingReaction | null {
    return scheduleReactionGuarded(input)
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

  function propositionSeedsFromPayload(
    event: EventFact,
    payload: Record<string, unknown> | undefined,
  ): NormalizedPropositionSeed[] {
    const seeds: NormalizedPropositionSeed[] = []
    const claimRaw = isPlainObject(payload?.claim) ? payload!.claim as Record<string, unknown> : null
    if (claimRaw && typeof claimRaw.content === 'string') {
      seeds.push({
        id: typeof claimRaw.id === 'string' && claimRaw.id.trim() !== ''
          ? claimRaw.id.trim()
          : `claim:${event.id}`,
        content: claimRaw.content,
        category: typeof claimRaw.category === 'string' && claimRaw.category.trim() !== ''
          ? claimRaw.category.trim()
          : 'claim',
        truth: claimRaw.truth === 'true' || claimRaw.truth === 'false' ? claimRaw.truth : 'unknown',
        evidenceRefs: Array.isArray(claimRaw.evidenceRefs)
          ? claimRaw.evidenceRefs.filter((ref): ref is string => typeof ref === 'string')
          : [],
      })
    }
    const deceptionRaw = isPlainObject(payload?.deception)
      ? payload!.deception as Record<string, unknown>
      : null
    if (deceptionRaw && typeof deceptionRaw.content === 'string') {
      seeds.push({
        id: typeof deceptionRaw.propositionId === 'string' && deceptionRaw.propositionId.trim() !== ''
          ? deceptionRaw.propositionId.trim()
          : `claim:${event.id}`,
        content: deceptionRaw.content,
        category: typeof deceptionRaw.category === 'string' && deceptionRaw.category.trim() !== ''
          ? deceptionRaw.category.trim()
          : 'deception',
        truth: deceptionRaw.truth === 'true' || deceptionRaw.truth === 'false'
          ? deceptionRaw.truth
          : 'false',
        evidenceRefs: Array.isArray(deceptionRaw.evidenceRefs)
          ? deceptionRaw.evidenceRefs.filter((ref): ref is string => typeof ref === 'string')
          : [],
      })
    }
    return seeds
  }

  function handlePayloadBeliefs(
    event: EventFact,
    observerId: string,
    prefix: string,
  ): void {
    for (const seed of propositionSeedsFromPayload(event, event.payload)) {
      if (!deps.proposition.get(seed.id)) {
        deps.proposition.upsert({
          id: seed.id,
          content: seed.content,
          category: seed.category,
          truth: seed.truth,
          source: event.id,
          ...(seed.evidenceRefs.length > 0 ? { evidenceRefs: seed.evidenceRefs } : {}),
        })
      }
      const state: KnowerState = {
        level: 'believe',
        basis: 'told',
        source: event.id,
        ...(seed.evidenceRefs.length > 0 ? { evidenceRefs: seed.evidenceRefs } : {}),
      }
      if (!deps.proposition.setKnower(seed.id, observerId, state)) {
        throw new Error(`${prefix}: 写入主张 '${seed.id}' 的信念失败`)
      }
    }
  }

  function recordActionFact(input: {
    actorId: string
    targetIds: string[]
    actionId: string
    rule: InteractionActionRule
    sourceEvent: EventFact
    summary: string
    results?: Record<string, unknown>
    payload?: Record<string, unknown>
    now: number
  }): { fact: EventFact; witnesses: string[] } {
    const outcome = input.rule.outcome ?? {}
    const visibilityMode = outcome.visibility ?? 'private'
    const witnesses = visibilityMode === 'present' || visibilityMode === 'public'
      ? potentialObserversAt(input.actorId)
      : []
    let visibility: EventFactInput['perception']['visibility']
    if (visibilityMode === 'public') visibility = { type: 'public' }
    else if (visibilityMode === 'secret') visibility = { type: 'secret' }
    else if (visibilityMode === 'present' && witnesses.length > 0) {
      visibility = { type: 'witnessed', witnessIds: [...witnesses] }
    } else visibility = { type: 'private' }

    const actors = [
      { characterId: input.actorId, role: 'actor', intent: 'intentional' as EventIntent },
      ...input.targetIds.map(targetId => ({ characterId: targetId, role: 'target' })),
    ]
    const causality = input.sourceEvent.causality
      ? {
          rootEventId: input.sourceEvent.causality.rootEventId,
          parentEventId: input.sourceEvent.id,
          depth: input.sourceEvent.causality.depth + 1,
          chain: [...input.sourceEvent.causality.chain, input.sourceEvent.id],
        }
      : {
          rootEventId: input.sourceEvent.id,
          parentEventId: input.sourceEvent.id,
          depth: 1,
          chain: [input.sourceEvent.id],
        }
    const mergedPayload = {
      ...(outcome.payload ?? {}),
      ...(input.payload ?? {}),
    }
    const results: Record<string, unknown> = {
      actionId: input.actionId,
      executor: input.rule.executor,
      sourceEventId: input.sourceEvent.id,
      targetIds: [...input.targetIds],
      ...(input.rule.resultKeys?.length ? { resultKeys: [...input.rule.resultKeys] } : {}),
      ...(outcome.results ?? {}),
      ...(input.results ?? {}),
    }
    const factInput: EventFactInput = {
      id: deps.eventFact.nextId('action'),
      kind: outcome.kind ?? 'action',
      summary: input.summary,
      actors,
      perception: {
        visibility,
        difficulty: outcome.perception?.difficulty ?? 50,
      },
      facets: outcome.facets ? [...outcome.facets] : ['action', input.actionId],
      results,
      relatedEventIds: [input.sourceEvent.id],
      causality,
      occurredAt: input.now,
    }
    if (Object.keys(mergedPayload).length > 0) factInput.payload = mergedPayload
    const fact = deps.eventFact.record(factInput)
    return { fact, witnesses }
  }

  function handleOutcomePerception(
    fact: EventFact,
    rule: InteractionActionRule,
    actorId: string,
    pending: PendingReaction,
    now: number,
  ): void {
    const mode = rule.outcome?.visibility ?? 'private'
    if (mode === 'private' || mode === 'secret') return
    let candidates: string[]
    if (mode === 'present' || mode === 'public') {
      candidates = potentialObserversAt(actorId)
    } else {
      candidates = []
    }
    const delay = pending.reactionDelayMinutes > 0 ? pending.reactionDelayMinutes : 30
    for (const observerId of candidates) {
      if (observerId === actorId) continue
      const perceived = deps.observation.perceiveEvent(fact.id, observerId)
      if (!perceived.perceived) continue
      handlePayloadBeliefs(fact, observerId, 'interaction')
      if (rule.outcome?.reveals?.sourceEvent === true) {
        const sourceEvent = deps.eventFact.get(pending.sourceEventId)
        if (sourceEvent) {
          const actor = entitySystem.get('character', actorId) as { name?: unknown } | undefined
          const actorName = typeof actor?.name === 'string' && actor.name.trim() !== '' ? actor.name : actorId
          setMetaKnowledge(
            deps.proposition,
            observerId,
            actorId,
            `event:${sourceEvent.id}`,
            `${actorName} 知道「${sourceEvent.summary}」`,
            { level: 'believe', basis: 'inference', source: fact.id },
          )
        }
      }
      scheduleReactionGuarded({
        characterId: observerId,
        sourceEventId: fact.id,
        targetIds: reactionTargetIds(fact, observerId),
        situationType: inferSituationType(fact),
        dueAt: now + delay,
        reactionDelayMinutes: delay,
        rootEventId: fact.causality?.rootEventId ?? fact.id,
        causalDepth: fact.causality?.depth ?? 0,
        createdAt: now,
      }, fact)
    }
  }

  interface ActionRunSuccess {
    status: 'done'
    actionFact: EventFact
    targetIds: string[]
    narrate: boolean
    narrativeParams?: Record<string, unknown>
  }

  type ActionRunOutcome =
    | { status: 'wait' }
    | { status: 'cancel' }
    | ActionRunSuccess

  function buildContext(input: {
    actionId: string
    rule: InteractionActionRule
    pending: PendingReaction
    actorId: string
    targetIds: string[]
    sourceEvent: EventFact
    appraisal?: InteractionAppraisal
    baseProfile?: EvaluationProfile
    targetProfiles?: Record<string, EvaluationProfile>
  }): InteractionActionContext {
    const snapshot = input.appraisal?.situationSnapshot
      ?? createSituationSnapshot(input.sourceEvent, input.pending.situationType)
    const baseProfile = input.baseProfile
      ?? input.appraisal?.profile
      ?? {
        situationId: snapshot.id,
        situationType: snapshot.type,
        characterId: input.actorId,
        counterpartId: null,
        dimensions: {},
        missingTraits: [],
        missingContexts: [],
        evidence: [],
      }
    const targetProfiles = input.targetProfiles ?? {}
    return {
      actionId: input.actionId,
      rule: input.rule,
      pending: input.pending,
      actorId: input.actorId,
      targetIds: [...input.targetIds],
      primaryTargetId: input.targetIds[0] ?? null,
      sourceEvent: input.sourceEvent,
      situation: snapshot,
      profile: baseProfile,
      targetProfiles,
      now: nowMinutes(),
      services,
    }
  }

  async function runExecutor(input: {
    actionId: string
    rule: InteractionActionRule
    pending: PendingReaction
    actorId: string
    targetIds: string[]
    sourceEvent: EventFact
    appraisal?: InteractionAppraisal
    baseProfile?: EvaluationProfile
    targetProfiles?: Record<string, EvaluationProfile>
  }): Promise<ActionRunOutcome> {
    const executor = executors.get(input.rule.executor)
    if (!executor) {
      throw new Error(`interaction: 未注册执行器 '${input.rule.executor}'（行动 '${input.actionId}'）`)
    }
    const context = buildContext(input)
    const result: InteractionExecutorResult = await executor(context)
    if (result.status === 'wait') return { status: 'wait' }
    if (result.status === 'cancel') return { status: 'cancel' }

    const targetIds = result.targetIds === undefined ? input.targetIds : [...result.targetIds]
    const now = nowMinutes()
    const { fact } = recordActionFact({
      actorId: input.actorId,
      targetIds,
      actionId: input.actionId,
      rule: input.rule,
      sourceEvent: input.sourceEvent,
      summary: result.summary ?? `action:${input.actionId}`,
      results: result.results,
      payload: result.payload,
      now,
    })
    handleOutcomePerception(fact, input.rule, input.actorId, input.pending, now)
    return {
      status: 'done',
      actionFact: fact,
      targetIds,
      narrate: result.narrate !== false,
      narrativeParams: result.narrativeParams,
    }
  }

  async function emitActionNarrative(input: {
    actorId: string
    targetIds: string[]
    actionId: string
    rule: InteractionActionRule
    sourceEventId: string
    actionFact: EventFact
    narrate: boolean
    narrativeParams?: Record<string, unknown>
  }): Promise<void> {
    if (!input.narrate) return
    if (!playerCanObserve(input.actorId, input.targetIds)) return
    await deps.emitReactionNarrative?.({
      actorId: input.actorId,
      targetIds: input.targetIds,
      actionId: input.actionId,
      actionLabel: input.rule.label ?? input.actionId,
      sourceEventId: input.sourceEventId,
      outcomeEventId: input.actionFact.id,
      narrativeEvent: input.rule.narrativeEvent ?? DEFAULT_INTERACTION_NARRATIVE_EVENT,
      extraParams: input.narrativeParams,
    })
  }

  async function completeAction(
    pending: PendingReaction,
    rule: InteractionActionRule,
    sourceEvent: EventFact,
    decision: InteractionDecision,
    actionId: string,
  ): Promise<void> {
    const targetProfiles: Record<string, EvaluationProfile> = {}
    for (const counterpart of decision.appraisal.counterparts) {
      targetProfiles[counterpart.counterpartId] = counterpart.profile
    }
    const outcome = await runExecutor({
      actionId,
      rule,
      pending,
      actorId: pending.characterId,
      targetIds: pending.targetIds,
      sourceEvent,
      appraisal: decision.appraisal,
      baseProfile: decision.appraisal.profile,
      targetProfiles,
    })
    if (outcome.status === 'wait') return
    if (outcome.status === 'cancel') {
      removePending(pending.id)
      return
    }
    // 先移除待办再做异步叙事：叙事失败不会让行动事实被重复记录
    removePending(pending.id)
    await emitActionNarrative({
      actorId: pending.characterId,
      targetIds: outcome.targetIds,
      actionId,
      rule,
      sourceEventId: pending.sourceEventId,
      actionFact: outcome.actionFact,
      narrate: outcome.narrate,
      narrativeParams: outcome.narrativeParams,
    })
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

    const queryInput: InteractionQueryInput = {
      situation: { type: pending.situationType, eventId: pending.sourceEventId },
      characterId: pending.characterId,
      counterpartIds: [...pending.targetIds],
      ...(pending.contextValues ? { contextValues: pending.contextValues } : {}),
    }
    const decision = query.decideSituation(queryInput, { detail: 'summary' })
    const definitions = getInteractionDefinitions()
    let actionId = pending.actionId
    if (actionId === null) {
      if (decision.recommended === null) {
        removePending(pending.id)
        return
      }
      const recommendedActionId = decision.recommended.actionId
      const recommendedTargetIds = [...decision.recommended.targetIds]
      pending = putPending({
        ...pending,
        actionId: recommendedActionId,
        targetIds: recommendedTargetIds,
      })
      actionId = recommendedActionId
    }
    const found = findAction(definitions, actionId)
    if (!found) {
      throw new Error(`interaction: 未定义行动 '${actionId}'`)
    }
    await completeAction(pending, found.rule, sourceEvent, decision, actionId)
  }

  function validateExecuteInput(raw: unknown): InteractionExecuteInput {
    const prefix = 'interaction.execute'
    const parsed = parseInteractionQueryInput(raw, prefix)
    const inputRecord = raw as Record<string, unknown>
    if (inputRecord.counterpartIds !== undefined) {
      throw new Error(`${prefix}: 请使用 targetIds 指定执行目标（不再支持 counterpartIds）`)
    }
    if (typeof inputRecord.actionId !== 'string' || inputRecord.actionId.trim() === '') {
      throw new Error(`${prefix}: actionId 必须是非空字符串`)
    }
    const result: InteractionExecuteInput = {
      situation: parsed.situation,
      characterId: parsed.characterId,
      actionId: inputRecord.actionId.trim(),
      ...(parsed.contextValues ? { contextValues: parsed.contextValues } : {}),
    }
    if (inputRecord.targetIds !== undefined) {
      if (!Array.isArray(inputRecord.targetIds)) {
        throw new Error(`${prefix}: targetIds 必须是字符串数组`)
      }
      const targetIds: string[] = []
      for (let i = 0; i < inputRecord.targetIds.length; i++) {
        const id = requireNonEmptyString(inputRecord.targetIds[i], prefix, `targetIds[${i}]`)
        if (id === parsed.characterId) {
          throw new Error(`${prefix}: targetIds 不能包含 characterId 自身`)
        }
        if (!targetIds.includes(id)) targetIds.push(id)
      }
      result.targetIds = targetIds
    }
    return result
  }

  function sameTargetSet(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every(id => b.includes(id))
  }

  async function execute(raw: unknown): Promise<InteractionExecuteResult> {
    const input = validateExecuteInput(raw)
    const prefix = 'interaction.execute'
    const sourceEvent = deps.eventFact.get(input.situation.eventId)
    if (!sourceEvent) {
      throw new Error(`${prefix}: 情境事件 '${input.situation.eventId}' 不存在`)
    }
    if (!services.hasBelief(sourceEvent.id, input.characterId)) {
      throw new Error(
        `${prefix}: 角色 '${input.characterId}' 尚未知晓情境事件 '${sourceEvent.id}'，不能据此行动`,
      )
    }
    const queryInput: InteractionQueryInput = {
      situation: input.situation,
      characterId: input.characterId,
      ...(input.targetIds !== undefined ? { counterpartIds: [...input.targetIds] } : {}),
      ...(input.contextValues ? { contextValues: input.contextValues } : {}),
    }
    const decision = query.decideSituation(queryInput, { detail: 'summary' })
    const option = decision.options.find(item => item.actionId === input.actionId)
    if (!option) {
      throw new Error(
        `${prefix}: 行动 '${input.actionId}' 不在情境事件 '${sourceEvent.id}' 的行动空间中`,
      )
    }
    if (!option.available) {
      throw new Error(
        `${prefix}: 行动 '${input.actionId}' 当前不可用（score=${option.score} < threshold=${option.threshold}）`,
      )
    }
    const definitions = getInteractionDefinitions()
    const found = findAction(definitions, input.actionId)
    if (!found) {
      throw new Error(`${prefix}: 未定义行动 '${input.actionId}'`)
    }
    const mode = found.rule.targeting?.mode ?? 'single'
    if (mode === 'self') {
      if (input.targetIds !== undefined && input.targetIds.length > 0) {
        throw new Error(`${prefix}: 行动 '${input.actionId}' 不支持指定目标`)
      }
    } else if (input.targetIds !== undefined && !sameTargetSet(input.targetIds, option.targetIds)) {
      for (const targetId of input.targetIds) {
        if (!option.targetIds.includes(targetId)) {
          throw new Error(`${prefix}: 指定的目标 '${targetId}' 不在行动 '${input.actionId}' 的可选目标内`)
        }
      }
      throw new Error(`${prefix}: 行动 '${input.actionId}' 的目标集合与选项不匹配`)
    }
    const targetIds = mode === 'self' ? [] : [...option.targetIds]

    const existingList = listPendingState({
      characterId: input.characterId,
      sourceEventId: sourceEvent.id,
    })
    const existing = existingList[0] ?? null
    const now = nowMinutes()
    const rootEventId = sourceEvent.causality?.rootEventId ?? sourceEvent.id
    const causalDepth = sourceEvent.causality?.depth ?? 0
    const basePending: PendingReaction = existing
      ? {
          ...existing,
          targetIds,
          actionId: input.actionId,
          situationType: input.situation.type,
          ...(input.contextValues ? { contextValues: input.contextValues } : {}),
        }
      : {
          id: nextPendingId(),
          characterId: input.characterId,
          sourceEventId: sourceEvent.id,
          targetIds,
          situationType: input.situation.type,
          dueAt: now,
          reactionDelayMinutes: 0,
          actionId: input.actionId,
          rootEventId,
          causalDepth,
          createdAt: now,
          ...(input.contextValues ? { contextValues: input.contextValues } : {}),
        }
    const targetProfiles: Record<string, EvaluationProfile> = {}
    for (const counterpart of decision.appraisal.counterparts) {
      targetProfiles[counterpart.counterpartId] = counterpart.profile
    }

    const outcome = await runExecutor({
      actionId: input.actionId,
      rule: found.rule,
      pending: basePending,
      actorId: input.characterId,
      targetIds,
      sourceEvent,
      appraisal: decision.appraisal,
      baseProfile: decision.appraisal.profile,
      targetProfiles,
    })
    if (outcome.status === 'cancel') {
      return { status: 'cancelled', actionId: input.actionId, targetIds }
    }
    if (outcome.status === 'wait') {
      for (const item of existingList) removePending(item.id)
      const waiting = putPending({
        ...basePending,
        targetIds,
        dueAt: now,
        actionId: input.actionId,
      })
      return { status: 'waiting', actionId: input.actionId, targetIds, pending: waiting }
    }
    for (const item of listPendingState({
      characterId: input.characterId,
      sourceEventId: sourceEvent.id,
    })) {
      removePending(item.id)
    }
    await emitActionNarrative({
      actorId: input.characterId,
      targetIds: outcome.targetIds,
      actionId: input.actionId,
      rule: found.rule,
      sourceEventId: sourceEvent.id,
      actionFact: outcome.actionFact,
      narrate: outcome.narrate,
      narrativeParams: outcome.narrativeParams,
    })
    return {
      status: 'done',
      actionId: input.actionId,
      targetIds: outcome.targetIds,
      actionEvent: outcome.actionFact,
    }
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
    const actorId = input.actorId
    const targetIds = input.targetIds
    const observersResolved = (input.observers ?? potentialObserversAt(actorId))
      .filter(id => id !== actorId && !targetIds.includes(id))
    const candidateObservers: string[] = []
    for (const id of [...observersResolved, ...targetIds]) {
      if (id !== actorId && !candidateObservers.includes(id)) candidateObservers.push(id)
    }
    const now = nowMinutes()
    const eventId = deps.eventFact.nextId(input.kind)
    const actors: EventFactInput['actors'] = [
      {
        characterId: actorId,
        role: 'actor',
        ...(input.intent !== undefined ? { intent: input.intent } : {}),
      },
      ...targetIds.map(targetId => ({ characterId: targetId, role: 'target' })),
      ...observersResolved.map(observerId => ({ characterId: observerId, role: 'present' })),
    ]
    const payload: Record<string, unknown> = { ...(input.payload ?? {}) }
    if (input.claim !== undefined) {
      payload.claim = { ...input.claim, id: input.claim.id ?? `claim:${eventId}` }
    }
    if (input.offer !== undefined) payload.offer = input.offer
    if (input.threat !== undefined) payload.threat = input.threat
    if (input.deception !== undefined) payload.deception = input.deception

    const eventInput: EventFactInput = {
      id: eventId,
      kind: input.kind,
      summary: input.summary,
      actors,
      perception: {
        visibility: candidateObservers.length > 0
          ? { type: 'witnessed', witnessIds: candidateObservers }
          : { type: 'private' },
        difficulty: input.difficulty,
      },
      ...(input.constraints !== undefined ? { constraints: input.constraints } : {}),
      ...(input.facets !== undefined ? { facets: input.facets } : {}),
      ...(input.intensity !== undefined ? { intensity: input.intensity } : {}),
      ...(input.taboo !== undefined ? { taboo: input.taboo } : {}),
      ...(Object.keys(payload).length > 0 ? { payload } : {}),
      ...(input.results !== undefined ? { results: input.results } : {}),
      ...(input.relatedEventIds !== undefined ? { relatedEventIds: input.relatedEventIds } : {}),
      occurredAt: now,
    }
    const event = deps.eventFact.record(eventInput)

    return ingestInternal(event, {
      observers: candidateObservers,
      reactionDelayMinutes: input.reactionDelayMinutes,
      situationType: input.situationType ?? inferSituationType(event),
      prefix: 'interaction.attempt',
    })
  }

  function ingestInternal(
    event: EventFact,
    options: {
      observers: string[]
      reactionDelayMinutes: number
      situationType: SituationType
      prefix: string
    },
  ): InteractionAttemptResult {
    const now = nowMinutes()
    const perceivedBy: string[] = []
    const scheduledReactionIds: string[] = []
    for (const observerId of options.observers) {
      if (observerId === event.actors.find(actor => actor.role === 'actor')?.characterId) continue
      const perceived = deps.observation.perceiveEvent(event.id, observerId)
      if (!perceived.perceived) continue
      perceivedBy.push(observerId)
      handlePayloadBeliefs(event, observerId, options.prefix)
      const scheduled = scheduleReactionGuarded({
        characterId: observerId,
        sourceEventId: event.id,
        targetIds: reactionTargetIds(event, observerId),
        situationType: options.situationType,
        dueAt: now + options.reactionDelayMinutes,
        reactionDelayMinutes: options.reactionDelayMinutes,
        rootEventId: event.causality?.rootEventId ?? event.id,
        causalDepth: event.causality?.depth ?? 0,
        createdAt: now,
      }, event)
      if (scheduled) scheduledReactionIds.push(scheduled.id)
    }
    return { event: clone(event), perceivedBy, scheduledReactionIds }
  }

  function validateIngestInput(raw: unknown): InteractionIngestInput {
    const prefix = 'interaction.ingest'
    if (!isPlainObject(raw)) throw new Error(`${prefix}: input 必须是对象`)
    const eventId = requireNonEmptyString(raw.eventId, prefix, 'eventId')
    let observers: string[] | undefined
    if (raw.observers !== undefined) {
      if (!Array.isArray(raw.observers)) throw new Error(`${prefix}: observers 必须是字符串数组`)
      const list: string[] = []
      for (let i = 0; i < raw.observers.length; i++) {
        const id = requireNonEmptyString(raw.observers[i], prefix, `observers[${i}]`)
        if (!entitySystem.get('character', id)) {
          throw new Error(`${prefix}: 观察者 '${id}' 不存在`)
        }
        if (!list.includes(id)) list.push(id)
      }
      observers = list
    }
    let reactionDelayMinutes = 30
    if (raw.reactionDelayMinutes !== undefined) {
      reactionDelayMinutes = requireFiniteNumber(raw.reactionDelayMinutes, prefix, 'reactionDelayMinutes')
      if (reactionDelayMinutes < 0) throw new Error(`${prefix}: reactionDelayMinutes 不能为负数`)
    }
    let situationType: SituationType | undefined
    if (raw.situationType !== undefined) {
      if (
        typeof raw.situationType !== 'string' ||
        !(SITUATION_TYPES as readonly string[]).includes(raw.situationType)
      ) {
        throw new Error(`${prefix}: situationType '${String(raw.situationType)}' 非法`)
      }
      situationType = raw.situationType as SituationType
    }
    const result: InteractionIngestInput = { eventId, reactionDelayMinutes }
    if (observers !== undefined) result.observers = observers
    if (situationType !== undefined) result.situationType = situationType
    return result
  }

  function ingest(raw: unknown): InteractionAttemptResult {
    const input = validateIngestInput(raw)
    const prefix = 'interaction.ingest'
    const event = deps.eventFact.get(input.eventId)
    if (!event) {
      throw new Error(`${prefix}: 情境事件 '${input.eventId}' 不存在`)
    }
    const primaryActorId = event.actors.find(actor => actor.role === 'actor')?.characterId ?? null
    let observers: string[]
    if (input.observers !== undefined) {
      observers = input.observers
    } else if (event.perception.visibility.type === 'witnessed') {
      observers = event.perception.visibility.witnessIds
    } else {
      observers = event.actors
        .map(actor => actor.characterId)
        .filter(id => id !== primaryActorId)
    }
    const uniqueObservers: string[] = []
    for (const id of observers) {
      if (id !== primaryActorId && !uniqueObservers.includes(id)) uniqueObservers.push(id)
    }
    return ingestInternal(event, {
      observers: uniqueObservers,
      reactionDelayMinutes: input.reactionDelayMinutes ?? 30,
      situationType: input.situationType ?? inferSituationType(event),
      prefix,
    })
  }

  function evaluate(raw: unknown, options?: InteractionQueryOptions): InteractionAppraisal {
    return query.evaluateSituation(raw, options)
  }

  function decide(raw: unknown, options?: InteractionQueryOptions): InteractionDecision {
    return query.decideSituation(raw, options)
  }

  function listPending(filter?: PendingReactionFilter): PendingReaction[] {
    if (filter === undefined) return listPendingState()
    if (!isPlainObject(filter)) {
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

  function hasExecutor(id: string): boolean {
    return typeof id === 'string' && executors.has(id)
  }

  function listExecutorIds(): string[] {
    return [...executors.keys()].sort()
  }

  return {
    attempt,
    ingest,
    evaluate,
    decide,
    execute,
    listPending,
    registerExecutor,
    processDue,
    hasExecutor,
    listExecutorIds,
  }
}
