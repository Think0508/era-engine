// 注释：SituationSnapshot——event / claim / offer / threat / deception 五类情境的统一只读视图。
// 归属 event-fact-system：事实/情境语义的唯一所有者；evaluation / interaction / context provider 只消费该视图。

import type {
  EventActor,
  EventCausality,
  EventConstraints,
  EventFact,
  EventPerception,
} from './types'

export const SITUATION_TYPES = ['event', 'claim', 'offer', 'threat', 'deception'] as const
export type SituationType = (typeof SITUATION_TYPES)[number]

export interface SituationRef {
  type: SituationType
  eventId: string
}

export type PropositionTruth = 'true' | 'false' | 'unknown'

export interface ClaimPayload {
  id?: string
  content: string
  truth?: PropositionTruth
  evidenceRefs?: string[]
  category?: string
}

export interface OfferPayload {
  content: string
  terms?: string
  value?: number
  propositionId?: string
}

export interface ThreatPayload {
  demand: string
  consequence?: string
  credibility?: number
  evidenceIds?: string[]
  propositionId?: string
}

export interface DeceptionPayload {
  content: string
  truth?: PropositionTruth
  propositionId?: string
  evidenceRefs?: string[]
  category?: string
}

export interface SituationSnapshot {
  type: SituationType
  id: string
  kind: string
  summary: string
  facets: string[]
  intensity: number
  taboo: number
  actors: EventActor[]
  perception: EventPerception
  constraints: Record<string, EventConstraints>
  payload: Record<string, unknown>
  relatedEventIds: string[]
  causality?: EventCausality
  locationId?: string
  occurredAt?: number
  claim?: ClaimPayload
  offer?: OfferPayload
  threat?: ThreatPayload
  deception?: DeceptionPayload
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function asScore(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : undefined
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    .map(item => item.trim())
  return list.length > 0 ? list : undefined
}

function asTruth(value: unknown): PropositionTruth | undefined {
  return value === 'true' || value === 'false' || value === 'unknown' ? value : undefined
}

function extractClaim(raw: unknown): ClaimPayload | undefined {
  if (!isPlainObject(raw)) return undefined
  const content = asString(raw.content)
  if (!content) return undefined
  const claim: ClaimPayload = { content }
  const id = asString(raw.id)
  if (id) claim.id = id
  const truth = asTruth(raw.truth)
  if (truth) claim.truth = truth
  const evidenceRefs = asStringList(raw.evidenceRefs)
  if (evidenceRefs) claim.evidenceRefs = evidenceRefs
  const category = asString(raw.category)
  if (category) claim.category = category
  return claim
}

function extractOffer(raw: unknown): OfferPayload | undefined {
  if (!isPlainObject(raw)) return undefined
  const content = asString(raw.content)
  if (!content) return undefined
  const offer: OfferPayload = { content }
  const terms = asString(raw.terms)
  if (terms) offer.terms = terms
  const value = asScore(raw.value)
  if (value !== undefined) offer.value = value
  const propositionId = asString(raw.propositionId)
  if (propositionId) offer.propositionId = propositionId
  return offer
}

function extractThreat(raw: unknown): ThreatPayload | undefined {
  if (!isPlainObject(raw)) return undefined
  const demand = asString(raw.demand)
  if (!demand) return undefined
  const threat: ThreatPayload = { demand }
  const consequence = asString(raw.consequence)
  if (consequence) threat.consequence = consequence
  const credibility = asScore(raw.credibility)
  if (credibility !== undefined) threat.credibility = credibility
  const evidenceIds = asStringList(raw.evidenceIds)
  if (evidenceIds) threat.evidenceIds = evidenceIds
  const propositionId = asString(raw.propositionId)
  if (propositionId) threat.propositionId = propositionId
  return threat
}

function extractDeception(raw: unknown): DeceptionPayload | undefined {
  if (!isPlainObject(raw)) return undefined
  const content = asString(raw.content)
  if (!content) return undefined
  const deception: DeceptionPayload = { content }
  const truth = asTruth(raw.truth)
  if (truth) deception.truth = truth
  const propositionId = asString(raw.propositionId)
  if (propositionId) deception.propositionId = propositionId
  const evidenceRefs = asStringList(raw.evidenceRefs)
  if (evidenceRefs) deception.evidenceRefs = evidenceRefs
  const category = asString(raw.category)
  if (category) deception.category = category
  return deception
}

/**
 * 从 EventFact 构造统一情境快照；type 表示调用方希望以何种情境解读该事实
 * （五类联合；payload 中同名的结构化段会被提取到顶层字段）。
 */
export function createSituationSnapshot(
  event: EventFact,
  type: SituationType = 'event',
): SituationSnapshot {
  const payload = isPlainObject(event.payload) ? clone(event.payload) : {}
  const snapshot: SituationSnapshot = {
    type,
    id: event.id,
    kind: event.kind,
    summary: event.summary,
    facets: [...event.facets],
    intensity: event.intensity,
    taboo: event.taboo,
    actors: clone(event.actors),
    perception: clone(event.perception),
    constraints: clone(event.constraints),
    payload,
    relatedEventIds: [...event.relatedEventIds],
  }
  if (event.causality) snapshot.causality = clone(event.causality)
  if (event.locationId !== undefined) snapshot.locationId = event.locationId
  if (event.occurredAt !== undefined) snapshot.occurredAt = event.occurredAt
  const claim = extractClaim(payload.claim)
  if (claim) snapshot.claim = claim
  const offer = extractOffer(payload.offer)
  if (offer) snapshot.offer = offer
  const threat = extractThreat(payload.threat)
  if (threat) snapshot.threat = threat
  const deception = extractDeception(payload.deception)
  if (deception) snapshot.deception = deception
  return snapshot
}

/** 从事件 payload 推断情境类型（显式 attempt 声明优先；否则取唯一结构化段） */
export function inferSituationType(event: EventFact): SituationType {
  const payload = event.payload
  if (!payload && event.causality === undefined && event.relatedEventIds.length === 0) return 'event'
  if (isPlainObject(payload)) {
    // claim 是附着在事件上的主张，不单靠 payload.claim 推断为 claim 情境（claim 情境由调用方显式声明）
    const present = (['deception', 'threat', 'offer'] as const).filter(type => isPlainObject(payload[type]))
    if (present.length === 1) return present[0]
    if (isPlainObject(payload.deception)) return 'deception'
    if (isPlainObject(payload.threat)) return 'threat'
    if (isPlainObject(payload.offer)) return 'offer'
  }
  return 'event'
}
