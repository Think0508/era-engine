import type { PluginContext } from '../../core/types'
import type { EventFact } from '../event-fact-system/types'
import type {
  Acknowledgment,
  AwarenessLevel,
  KnowledgeBasis,
  KnowerState,
  Proposition,
  PropositionInput,
} from '../proposition-system/types'
import type {
  LearnEventInput,
  ObserveEventResult,
  PerceiveCueInput,
  PerceiveCueResult,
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
}

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

const AWARENESS_LEVELS = new Set<AwarenessLevel>([
  'unknown',
  'suspect',
  'believe',
  'certain',
])

const KNOWLEDGE_BASES = new Set<KnowledgeBasis>([
  'witness',
  'evidence',
  'told',
  'inference',
])

const ACKNOWLEDGMENTS = new Set<Acknowledgment>([
  'accept',
  'deny',
  'unresolved',
])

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
  return { ...state }
}

function validateKnowerState(prefix: string, state: Partial<KnowerState>): void {
  if (state.level !== undefined && !AWARENESS_LEVELS.has(state.level)) {
    throw new Error(`${prefix}: level '${String(state.level)}' 非法`)
  }
  if (state.basis !== undefined && !KNOWLEDGE_BASES.has(state.basis)) {
    throw new Error(`${prefix}: basis '${String(state.basis)}' 非法`)
  }
  if (state.acknowledgment !== undefined && !ACKNOWLEDGMENTS.has(state.acknowledgment)) {
    throw new Error(`${prefix}: acknowledgment '${String(state.acknowledgment)}' 非法`)
  }
}

function ensureProposition(
  proposition: PropositionApi,
  propositionId: string,
  content: string,
): void {
  if (proposition.get(propositionId)) return
  proposition.upsert({ id: propositionId, content })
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

export function onEnable(ctx: PluginContext): void {
  const eventFact = ctx.api.bindSync<EventFactApi>('event-fact')
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  const observePrefix = 'observation.observeEvent'
  const learnPrefix = 'observation.learnEvent'
  const cuePrefix = 'observation.perceiveCue'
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

      ensureProposition(proposition, propositionId, event.summary)
      const knower = writeKnower(proposition, observePrefix, propositionId, observerId, {
        level: 'certain',
        basis: 'witness',
      })
      return { observed: true, propositionId, knower }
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

      const defaultLevel: AwarenessLevel = input.basis === 'inference' ? 'suspect' : 'believe'
      const state: KnowerState = {
        level: input.level === undefined ? defaultLevel : input.level,
        basis: input.basis,
      }
      if (input.acknowledgment !== undefined) {
        state.acknowledgment = input.acknowledgment
      }
      validateKnowerState(learnPrefix, state)
      ensureProposition(proposition, propositionId, event.summary)

      const knower = writeKnower(proposition, learnPrefix, propositionId, knowerId, state)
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

      ensureProposition(proposition, propositionId, input.content)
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

    getEventKnowledge: (rawEventId: string, rawCharId: string): KnowerState | null => {
      const eventId = requireNonEmptyString(rawEventId, knowledgePrefix, 'eventId')
      const charId = requireNonEmptyString(rawCharId, knowledgePrefix, 'charId')
      const knower = proposition.getKnower(`event:${eventId}`, charId)
      return knower ? cloneKnower(knower) : null
    },
  })
}
