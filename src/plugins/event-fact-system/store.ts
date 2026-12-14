import type {
  EventAgency,
  EventFact,
  EventFactFilter,
  EventFactInput,
  EventIntent,
  EventParticipant,
  EventVisibility,
} from './types'

const VISIBILITY_TYPES = new Set(['private', 'witnessed', 'public', 'secret'])
const INTENTS = new Set(['intentional', 'accidental', 'induced', 'coerced', 'unconscious'])
const AGENCY_BOOLEAN_KEYS = [
  'couldPrevent',
  'couldLeave',
  'attemptedPrevent',
  'knewCouldPrevent',
  'coerced',
  'concealed',
  'restricted',
] as const
const AGENCY_KEYS = new Set<string>([...AGENCY_BOOLEAN_KEYS, 'preventionCost'])

let events = new Map<string, EventFact>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`event-fact: 缺少非空 ${label}`)
  }
  return value.trim()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeParticipants(raw: unknown): EventParticipant[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('event-fact: participants 必须是非空数组')
  }
  return raw.map((item, index) => {
    if (!isPlainObject(item)) {
      throw new Error(`event-fact: participants[${index}] 必须是对象`)
    }
    return {
      characterId: requireNonEmptyString(item.characterId, `participants[${index}].characterId`),
      role: requireNonEmptyString(item.role, `participants[${index}].role`),
    }
  })
}

function normalizeVisibility(raw: unknown): EventVisibility {
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: visibility 必须是对象')
  }
  const type = raw.type
  if (typeof type !== 'string' || !VISIBILITY_TYPES.has(type)) {
    throw new Error(`event-fact: visibility.type '${String(type)}' 非法`)
  }
  if (type === 'witnessed') {
    if (!Array.isArray(raw.witnessIds)) {
      throw new Error('event-fact: witnessed 缺少 witnessIds 数组')
    }
    const witnessIds: string[] = []
    for (let index = 0; index < raw.witnessIds.length; index++) {
      const witnessId = requireNonEmptyString(raw.witnessIds[index], `visibility.witnessIds[${index}]`)
      if (!witnessIds.includes(witnessId)) witnessIds.push(witnessId)
    }
    return { type: 'witnessed', witnessIds }
  }
  return { type: type as 'private' | 'public' | 'secret' }
}

function normalizeIntent(raw: unknown): EventIntent | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string' || !INTENTS.has(raw)) {
    throw new Error(`event-fact: intent '${String(raw)}' 非法`)
  }
  return raw as EventIntent
}

function normalizeFacets(raw: unknown): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw new Error('event-fact: facets 必须是字符串数组')
  }
  const facets: string[] = []
  for (let index = 0; index < raw.length; index++) {
    const facet = requireNonEmptyString(raw[index], `facets[${index}]`)
    if (!facets.includes(facet)) facets.push(facet)
  }
  return facets
}

function normalizeScore(raw: unknown, label: string): number {
  if (raw === undefined) return 0
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 100) {
    throw new Error(`event-fact: ${label} 必须是 0..100 的有限数字`)
  }
  return raw
}

function normalizeAgency(raw: unknown): EventAgency {
  if (raw === undefined) return {}
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: agency 必须是对象')
  }
  for (const key of Object.keys(raw)) {
    if (!AGENCY_KEYS.has(key)) {
      throw new Error(`event-fact: agency 含未知字段 '${key}'`)
    }
  }
  const agency: EventAgency = {}
  for (const key of AGENCY_BOOLEAN_KEYS) {
    const value = raw[key]
    if (value === undefined) continue
    if (typeof value !== 'boolean') {
      throw new Error(`event-fact: agency.${key} 必须是布尔值`)
    }
    agency[key] = value
  }
  const preventionCost = raw.preventionCost
  if (preventionCost !== undefined) {
    if (
      typeof preventionCost !== 'number' ||
      !Number.isFinite(preventionCost) ||
      preventionCost < 0 ||
      preventionCost > 100
    ) {
      throw new Error('event-fact: agency.preventionCost 必须是 0..100 的有限数字')
    }
    agency.preventionCost = preventionCost
  }
  return agency
}

function normalizeResults(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: results 必须是 plain object')
  }
  return clone(raw)
}

function normalizeEventFact(input: unknown): EventFact {
  if (!isPlainObject(input)) {
    throw new Error('event-fact: 事件必须是对象')
  }
  const raw = input as Partial<EventFactInput>
  const id = requireNonEmptyString(raw.id, 'id')
  const kind = requireNonEmptyString(raw.kind, 'kind')
  const summary = requireNonEmptyString(raw.summary, 'summary')
  const participants = normalizeParticipants(raw.participants)
  const visibility = normalizeVisibility(raw.visibility)
  const intent = normalizeIntent(raw.intent)
  const facets = normalizeFacets(raw.facets)
  const intensity = normalizeScore(raw.intensity, 'intensity')
  const taboo = normalizeScore(raw.taboo, 'taboo')
  const agency = normalizeAgency(raw.agency)
  const results = normalizeResults(raw.results)

  const fact: EventFact = {
    id,
    kind,
    summary,
    participants,
    visibility,
    facets,
    intensity,
    taboo,
    agency,
  }
  if (intent !== undefined) fact.intent = intent
  if (results !== undefined) fact.results = results
  return fact
}

export function recordEventFact(input: EventFactInput): EventFact {
  const fact = normalizeEventFact(input)
  if (events.has(fact.id)) {
    throw new Error(`event-fact: 事件 '${fact.id}' 已存在`)
  }
  events.set(fact.id, fact)
  return clone(fact)
}

export function getEventFact(id: string): EventFact | null {
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return null
  const found = events.get(key)
  return found ? clone(found) : null
}

export function listEventFacts(filter?: EventFactFilter): EventFact[] {
  let result = [...events.values()]
  if (filter) {
    if (filter.participantId !== undefined) {
      const participantId = typeof filter.participantId === 'string' ? filter.participantId.trim() : ''
      result = result.filter(fact =>
        fact.participants.some(participant => participant.characterId === participantId),
      )
    }
    if (filter.kind !== undefined) {
      const kind = typeof filter.kind === 'string' ? filter.kind.trim() : ''
      result = result.filter(fact => fact.kind === kind)
    }
    if (filter.facet !== undefined) {
      const facet = typeof filter.facet === 'string' ? filter.facet.trim() : ''
      result = result.filter(fact => fact.facets.includes(facet))
    }
  }
  return result.map(clone)
}

export function removeEventFact(id: string): boolean {
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return false
  return events.delete(key)
}

export function nextEventFactId(prefix: string): string {
  if (typeof prefix !== 'string' || prefix.trim() === '') {
    throw new Error('event-fact: nextId 需要非空 prefix')
  }
  const normalized = prefix.trim()
  const pattern = new RegExp(`^${escapeRegExp(normalized)}:(\\d+)$`)
  let max = 0
  for (const id of events.keys()) {
    const match = pattern.exec(id)
    if (!match) continue
    const value = Number(match[1])
    if (Number.isSafeInteger(value) && value > max) max = value
  }
  return `${normalized}:${max + 1}`
}

export function canObserveEventFact(id: string, charId: string): boolean {
  const eventId = typeof id === 'string' ? id.trim() : ''
  const observerId = typeof charId === 'string' ? charId.trim() : ''
  if (!eventId || !observerId) return false
  const fact = events.get(eventId)
  if (!fact) return false
  const visibility = fact.visibility
  if (visibility.type === 'private') {
    return fact.participants.some(participant => participant.characterId === observerId)
  }
  if (visibility.type === 'witnessed') {
    return (
      fact.participants.some(participant => participant.characterId === observerId) ||
      visibility.witnessIds.includes(observerId)
    )
  }
  if (visibility.type === 'public') return true
  return false
}

export function serializeEventFacts(): EventFact[] {
  return listEventFacts()
}

export function restoreEventFacts(data: unknown): void {
  if (!Array.isArray(data)) {
    throw new Error('event-fact: restore 数据必须是数组')
  }
  const next = new Map<string, EventFact>()
  for (const item of data) {
    const fact = normalizeEventFact(item)
    if (next.has(fact.id)) {
      throw new Error(`event-fact: restore 数据包含重复事件 '${fact.id}'`)
    }
    next.set(fact.id, fact)
  }
  events = next
}

export function clearEventFacts(): void {
  events = new Map()
}
