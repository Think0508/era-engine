import type { PluginContext } from '../../core/types'
import type { EventFact } from '../event-fact-system/types'
import type {
  Acknowledgment,
  AwarenessLevel,
  KnowledgeBasis,
  KnowerState,
  Proposition,
  PropositionFilter,
  PropositionInput,
  PropositionRevision,
  PropositionTruth,
} from '../proposition-system/types'
import type {
  ApplyEvidenceInput,
  ApplyEvidenceResult,
  LearnEventInput,
  ObserveEventResult,
  PerceiveCueInput,
  PerceiveCueResult,
  PerceiveEventOptions,
  PerceiveEventResult,
} from './types'

interface EventFactApi {
  get: (id: string) => EventFact | null
  canObserve: (id: string, charId: string) => boolean
}

interface PropositionApi {
  get: (id: string) => Proposition | null
  upsert: (input: PropositionInput) => Proposition
  setKnower: (id: string, charId: string, state: KnowerState) => boolean
  getKnower: (id: string, charId: string) => KnowerState | null
  revise: (id: string, revision: PropositionRevision) => Proposition | null
  setAcknowledgment: (id: string, charId: string, ack: Acknowledgment) => boolean
  list: (filter?: PropositionFilter) => Proposition[]
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

const AWARENESS_LEVELS = new Set<AwarenessLevel>(['unknown', 'suspect', 'believe', 'certain'])
const KNOWLEDGE_BASES = new Set<KnowledgeBasis>(['witness', 'evidence', 'told', 'inference'])
const ACKNOWLEDGMENTS = new Set<Acknowledgment>(['accept', 'deny', 'unresolved'])
const TRUTHS = new Set<PropositionTruth>(['true', 'false', 'unknown'])

const LEVEL_RANK: Record<AwarenessLevel, number> = {
  unknown: 0,
  suspect: 1,
  believe: 2,
  certain: 3,
}

function requireNonEmptyString(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function cloneKnower(state: KnowerState): KnowerState {
  return JSON.parse(JSON.stringify(state)) as KnowerState
}

function validateKnowerState(prefix: string, state: Partial<KnowerState>): void {
  if (state.level !== undefined && !AWARENESS_LEVELS.has(state.level)) {
    throw new Error(`${prefix}: level '${String(state.level)}' 非法`)
  }
  if (state.basis !== undefined && !KNOWLEDGE_BASES.has(state.basis)) {
    throw new Error(`${prefix}: basis '${String(state.basis)}' 非法`)
  }
  if (state.source !== undefined && (typeof state.source !== 'string' || state.source.trim() === '')) {
    throw new Error(`${prefix}: source 必须是非空字符串`)
  }
  if (state.evidenceRefs !== undefined) {
    if (!Array.isArray(state.evidenceRefs)) {
      throw new Error(`${prefix}: evidenceRefs 必须是字符串数组`)
    }
    for (let i = 0; i < state.evidenceRefs.length; i++) {
      if (typeof state.evidenceRefs[i] !== 'string' || state.evidenceRefs[i].trim() === '') {
        throw new Error(`${prefix}: evidenceRefs[${i}] 必须是非空字符串`)
      }
    }
  }
}

function normalizeEvidenceRefs(value: unknown, prefix: string): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new Error(`${prefix}: evidenceRefs 必须是字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < value.length; i++) {
    const ref = requireNonEmptyString(value[i], prefix, `evidenceRefs[${i}]`)
    if (!result.includes(ref)) result.push(ref)
  }
  return result
}

function mergeEvidenceRefs(a: readonly string[] | undefined, b: readonly string[] | undefined): string[] {
  const result: string[] = []
  for (const ref of a ?? []) if (!result.includes(ref)) result.push(ref)
  for (const ref of b ?? []) if (!result.includes(ref)) result.push(ref)
  return result
}

function validateOptionalString(value: unknown, prefix: string, label: string): string | undefined {
  if (value === undefined) return undefined
  return requireNonEmptyString(value, prefix, label)
}

function validateTruth(value: unknown, prefix: string): PropositionTruth | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !TRUTHS.has(value as PropositionTruth)) {
    throw new Error(`${prefix}: truth '${String(value)}' 非法`)
  }
  return value as PropositionTruth
}

function ensureProposition(
  proposition: PropositionApi,
  propositionId: string,
  defaults: {
    content: string
    category?: string
    truth?: PropositionTruth
    source?: string
    evidenceRefs?: string[]
  },
): void {
  if (proposition.get(propositionId)) return
  const input: PropositionInput = {
    id: propositionId,
    content: defaults.content,
  }
  if (defaults.category !== undefined) input.category = defaults.category
  if (defaults.truth !== undefined) input.truth = defaults.truth
  if (defaults.source !== undefined) input.source = defaults.source
  if (defaults.evidenceRefs !== undefined) input.evidenceRefs = defaults.evidenceRefs
  proposition.upsert(input)
}

function ensureEventProposition(
  proposition: PropositionApi,
  propositionId: string,
  event: EventFact,
): void {
  ensureProposition(proposition, propositionId, {
    content: event.summary,
    category: 'event',
    truth: 'true',
    source: event.id,
    evidenceRefs: [event.id],
  })
}

function writeKnower(
  proposition: PropositionApi,
  prefix: string,
  propositionId: string,
  charId: string,
  state: KnowerState,
): KnowerState {
  if (!proposition.setKnower(propositionId, charId, state)) {
    throw new Error(`${prefix}: 写入命题 '${propositionId}' 的知情状态失败`)
  }
  const stored = proposition.getKnower(propositionId, charId)
  if (!stored) {
    throw new Error(`${prefix}: 命题 '${propositionId}' 缺少 '${charId}' 的知情状态`)
  }
  return cloneKnower(stored)
}

function downgradeLevel(level: AwarenessLevel): AwarenessLevel {
  if (level === 'certain') return 'believe'
  if (level === 'believe') return 'suspect'
  return 'unknown'
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function onEnable(ctx: PluginContext): void {
  const eventFact = ctx.api.bindSync<EventFactApi>('event-fact')
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  const observePrefix = 'observation.observeEvent'
  const learnPrefix = 'observation.learnEvent'
  const cuePrefix = 'observation.perceiveCue'
  const perceiveEventPrefix = 'observation.perceiveEvent'
  const evidencePrefix = 'observation.applyEvidence'
  const knowledgePrefix = 'observation.getEventKnowledge'

  ctx.api.register('observation', {
    observeEvent: (rawEventId: string, rawObserverId: string): ObserveEventResult => {
      const eventId = requireNonEmptyString(rawEventId, observePrefix, 'eventId')
      const observerId = requireNonEmptyString(rawObserverId, observePrefix, 'observerId')
      const propositionId = `event:${eventId}`

      const event = eventFact.get(eventId)
      if (!event) {
        throw new Error(`${observePrefix}: 事件 '${eventId}' 不存在`)
      }
      if (!eventFact.canObserve(eventId, observerId)) {
        return { observed: false, propositionId, knower: null }
      }

      ensureEventProposition(proposition, propositionId, event)
      const knower = writeKnower(proposition, observePrefix, propositionId, observerId, {
        level: 'certain',
        basis: 'witness',
        source: event.id,
        evidenceRefs: [event.id],
      })
      return { observed: true, propositionId, knower }
    },

    perceiveEvent: (
      rawEventId: string,
      rawObserverId: string,
      options?: PerceiveEventOptions,
    ): PerceiveEventResult => {
      const eventId = requireNonEmptyString(rawEventId, perceiveEventPrefix, 'eventId')
      const observerId = requireNonEmptyString(rawObserverId, perceiveEventPrefix, 'observerId')
      const propositionId = `event:${eventId}`
      const event = eventFact.get(eventId)
      if (!event) {
        throw new Error(`${perceiveEventPrefix}: 事件 '${eventId}' 不存在`)
      }
      if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
        throw new Error(`${perceiveEventPrefix}: options 必须是对象`)
      }
      const difficulty = options?.difficulty === undefined
        ? event.perception.difficulty
        : options.difficulty
      if (typeof difficulty !== 'number' || !Number.isFinite(difficulty) || difficulty < 0 || difficulty > 100) {
        throw new Error(`${perceiveEventPrefix}: difficulty 必须是 0..100 的有限数字`)
      }
      const basis: KnowledgeBasis = options?.basis === undefined ? 'witness' : options.basis
      validateKnowerState(perceiveEventPrefix, { basis })
      const overrideSource = validateOptionalString(options?.source, perceiveEventPrefix, 'source')
      const overrideEvidenceRefs = normalizeEvidenceRefs(options?.evidenceRefs, perceiveEventPrefix)

      if (!eventFact.canObserve(eventId, observerId)) {
        return {
          perceived: false,
          level: null,
          propositionId,
          knower: null,
          observation: null,
          difficulty,
        }
      }

      const observation = trait.get(observerId, 'observation')
      if (observation === null) {
        return {
          perceived: false,
          level: null,
          propositionId,
          knower: null,
          observation: null,
          difficulty,
        }
      }
      if (typeof observation !== 'number' || !Number.isFinite(observation)) {
        throw new Error(`${perceiveEventPrefix}: trait 'observation' 读取值不是有限数字`)
      }

      const margin = observation - difficulty
      if (margin < 0) {
        return {
          perceived: false,
          level: null,
          propositionId,
          knower: null,
          observation,
          difficulty,
        }
      }

      ensureEventProposition(proposition, propositionId, event)
      const targetLevel: AwarenessLevel = margin >= 20 ? 'believe' : 'suspect'
      const existing = proposition.getKnower(propositionId, observerId)
      if (existing && LEVEL_RANK[existing.level] >= LEVEL_RANK[targetLevel]) {
        return {
          perceived: true,
          level: existing.level,
          propositionId,
          knower: cloneKnower(existing),
          observation,
          difficulty,
        }
      }

      const state: KnowerState = {
        level: targetLevel,
        basis,
        source: overrideSource ?? event.id,
        evidenceRefs: overrideEvidenceRefs ?? [event.id],
      }
      const knower = writeKnower(proposition, perceiveEventPrefix, propositionId, observerId, state)
      return {
        perceived: true,
        level: knower.level,
        propositionId,
        knower,
        observation,
        difficulty,
      }
    },

    learnEvent: (input: LearnEventInput): { propositionId: string; knower: KnowerState } => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Error(`${learnPrefix}: 参数必须是对象`)
      }
      const eventId = requireNonEmptyString(input.eventId, learnPrefix, 'eventId')
      const knowerId = requireNonEmptyString(input.knowerId, learnPrefix, 'knowerId')
      if (typeof input.basis !== 'string' || input.basis.trim() === '') {
        throw new Error(`${learnPrefix}: basis 必须是非空字符串`)
      }
      const propositionId = `event:${eventId}`
      const event = eventFact.get(eventId)
      if (!event) {
        throw new Error(`${learnPrefix}: 事件 '${eventId}' 不存在`)
      }

      const source = validateOptionalString(input.source, learnPrefix, 'source')
      const evidenceRefs = normalizeEvidenceRefs(input.evidenceRefs, learnPrefix)
      if (input.basis === 'evidence' && (!evidenceRefs || evidenceRefs.length === 0)) {
        throw new Error(`${learnPrefix}: basis 'evidence' 需要非空 evidenceRefs`)
      }

      const defaultLevel: AwarenessLevel = input.basis === 'inference' ? 'suspect' : 'believe'
      const state: KnowerState = {
        level: input.level === undefined ? defaultLevel : input.level,
        basis: input.basis,
      }
      if (source !== undefined) state.source = source
      if (evidenceRefs !== undefined) state.evidenceRefs = evidenceRefs
      validateKnowerState(learnPrefix, state)
      if (input.acknowledgment !== undefined && !ACKNOWLEDGMENTS.has(input.acknowledgment)) {
        throw new Error(`${learnPrefix}: acknowledgment '${String(input.acknowledgment)}' 非法`)
      }
      ensureEventProposition(proposition, propositionId, event)

      const knower = writeKnower(proposition, learnPrefix, propositionId, knowerId, state)
      if (input.acknowledgment !== undefined) {
        if (!proposition.setAcknowledgment(propositionId, knowerId, input.acknowledgment)) {
          throw new Error(`${learnPrefix}: 写入命题 '${propositionId}' 的承认状态失败`)
        }
      }
      return { propositionId, knower }
    },

    perceiveCue: (input: PerceiveCueInput): PerceiveCueResult => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Error(`${cuePrefix}: 参数必须是对象`)
      }
      const observerId = requireNonEmptyString(input.observerId, cuePrefix, 'observerId')
      requireNonEmptyString(input.subjectId, cuePrefix, 'subjectId')
      const propositionId = requireNonEmptyString(input.propositionId, cuePrefix, 'propositionId')
      if (typeof input.content !== 'string') {
        throw new Error(`${cuePrefix}: content 必须是字符串`)
      }
      if (
        typeof input.difficulty !== 'number'
        || !Number.isFinite(input.difficulty)
        || input.difficulty < 0
        || input.difficulty > 100
      ) {
        throw new Error(`${cuePrefix}: difficulty 必须是 0..100 的有限数字`)
      }
      const basis: KnowledgeBasis = input.basis === undefined ? 'inference' : input.basis
      validateKnowerState(cuePrefix, { basis })

      const observation = trait.get(observerId, 'observation')
      if (observation === null) {
        return {
          perceived: false,
          level: null,
          propositionId,
          knower: null,
          observation: null,
        }
      }
      if (typeof observation !== 'number' || !Number.isFinite(observation)) {
        throw new Error(`${cuePrefix}: trait 'observation' 读取值不是有限数字`)
      }

      const margin = observation - input.difficulty
      if (margin < 0) {
        return {
          perceived: false,
          level: null,
          propositionId,
          knower: null,
          observation,
        }
      }

      ensureProposition(proposition, propositionId, {
        content: input.content,
        truth: 'unknown',
      })
      const targetLevel: AwarenessLevel = margin >= 20 ? 'believe' : 'suspect'
      const existing = proposition.getKnower(propositionId, observerId)
      if (existing && LEVEL_RANK[existing.level] >= LEVEL_RANK[targetLevel]) {
        return {
          perceived: true,
          level: existing.level,
          propositionId,
          knower: cloneKnower(existing),
          observation,
        }
      }

      const knower = writeKnower(proposition, cuePrefix, propositionId, observerId, {
        level: targetLevel,
        basis,
      })
      return {
        perceived: true,
        level: knower.level,
        propositionId,
        knower,
        observation,
      }
    },

    applyEvidence: (raw: ApplyEvidenceInput): ApplyEvidenceResult => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${evidencePrefix}: 参数必须是对象`)
      }
      const characterId = requireNonEmptyString(raw.characterId, evidencePrefix, 'characterId')
      const propositionId = requireNonEmptyString(raw.propositionId, evidencePrefix, 'propositionId')
      if (raw.evidenceIds === undefined || !Array.isArray(raw.evidenceIds) || raw.evidenceIds.length === 0) {
        throw new Error(`${evidencePrefix}: evidenceIds 必须是非空字符串数组`)
      }
      const evidenceIds: string[] = []
      for (let i = 0; i < raw.evidenceIds.length; i++) {
        const id = requireNonEmptyString(raw.evidenceIds[i], evidencePrefix, `evidenceIds[${i}]`)
        if (!evidenceIds.includes(id)) evidenceIds.push(id)
      }
      const direction = raw.direction === undefined ? 'support' : raw.direction
      if (direction !== 'support' && direction !== 'refute') {
        throw new Error(`${evidencePrefix}: direction '${String(direction)}' 非法`)
      }
      const truth = validateTruth(raw.truth, evidencePrefix)
      const source = validateOptionalString(raw.source, evidencePrefix, 'source')
      const category = validateOptionalString(raw.category, evidencePrefix, 'category')
      let level: AwarenessLevel | undefined
      if (raw.level !== undefined) {
        validateKnowerState(evidencePrefix, { level: raw.level })
        level = raw.level
      }
      if (raw.content !== undefined && typeof raw.content !== 'string') {
        throw new Error(`${evidencePrefix}: content 必须是字符串`)
      }

      let current = proposition.get(propositionId)
      if (!current) {
        if (typeof raw.content !== 'string') {
          throw new Error(`${evidencePrefix}: 命题 '${propositionId}' 不存在时必须提供 content`)
        }
        current = proposition.upsert({
          id: propositionId,
          content: raw.content,
          ...(category !== undefined ? { category } : {}),
          ...(truth !== undefined ? { truth } : {}),
          ...(source !== undefined ? { source } : {}),
          evidenceRefs: evidenceIds,
        })
      } else {
        const merged = mergeEvidenceRefs(current.evidenceRefs, evidenceIds)
        const revised = proposition.revise(propositionId, {
          ...(truth !== undefined ? { truth } : {}),
          ...(category !== undefined ? { category } : {}),
          ...(source !== undefined ? { source } : {}),
          evidenceRefs: merged,
        })
        if (!revised) {
          throw new Error(`${evidencePrefix}: 修正命题 '${propositionId}' 失败`)
        }
        current = revised
      }

      const existing = proposition.getKnower(propositionId, characterId)
      const mergedKnowerRefs = mergeEvidenceRefs(existing?.evidenceRefs, evidenceIds)
      let nextLevel: AwarenessLevel
      if (level !== undefined) {
        nextLevel = level
      } else if (direction === 'refute') {
        nextLevel = existing ? downgradeLevel(existing.level) : 'unknown'
      } else {
        nextLevel = existing && LEVEL_RANK[existing.level] > LEVEL_RANK.believe
          ? existing.level
          : 'believe'
      }
      const nextState: KnowerState = {
        level: nextLevel,
        basis: 'evidence',
        source: source ?? existing?.source ?? evidenceIds[0],
        evidenceRefs: mergedKnowerRefs,
      }
      const knower = writeKnower(proposition, evidencePrefix, propositionId, characterId, nextState)
      const updated = proposition.get(propositionId)
      if (!updated) {
        throw new Error(`${evidencePrefix}: 命题 '${propositionId}' 读取失败`)
      }
      return {
        propositionId,
        knower,
        proposition: clone(updated),
      }
    },

    getEventKnowledge: (rawEventId: string, rawCharId: string): KnowerState | null => {
      const eventId = requireNonEmptyString(rawEventId, knowledgePrefix, 'eventId')
      const charId = requireNonEmptyString(rawCharId, knowledgePrefix, 'charId')
      const knower = proposition.getKnower(`event:${eventId}`, charId)
      return knower ? cloneKnower(knower) : null
    },
  })
}
