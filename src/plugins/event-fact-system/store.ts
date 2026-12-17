import type {
  EventActor,
  EventCausality,
  EventConstraints,
  EventFact,
  EventFactFilter,
  EventFactInput,
  EventIntent,
  EventPerception,
  EventVisibility,
} from './types'

const VISIBILITY_TYPES = new Set(['private', 'witnessed', 'public', 'secret'])
const INTENTS = new Set(['intentional', 'accidental', 'induced', 'coerced', 'unconscious'])
const CONSTRAINT_BOOLEAN_KEYS = [
  'couldPrevent',
  'couldLeave',
  'attemptedPrevent',
  'knewCouldPrevent',
  'coerced',
  'concealed',
  'restricted',
] as const
const CONSTRAINT_KEYS = new Set<string>([...CONSTRAINT_BOOLEAN_KEYS, 'preventionCost'])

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

function requireScore(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`event-fact: ${label} 必须是 0..100 的有限数字`)
  }
  return value
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeIntent(raw: unknown, label: string): EventIntent | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string' || !INTENTS.has(raw.trim())) {
    throw new Error(`event-fact: ${label} '${String(raw)}' 非法`)
  }
  return raw.trim() as EventIntent
}

function normalizeActors(raw: unknown): EventActor[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('event-fact: actors 必须是非空数组')
  }
  return raw.map((item, index) => {
    if (!isPlainObject(item)) {
      throw new Error(`event-fact: actors[${index}] 必须是对象`)
    }
    const actor: EventActor = {
      characterId: requireNonEmptyString(item.characterId, `actors[${index}].characterId`),
      role: requireNonEmptyString(item.role, `actors[${index}].role`),
    }
    const intent = normalizeIntent(item.intent, `actors[${index}].intent`)
    if (intent !== undefined) actor.intent = intent
    return actor
  })
}

function normalizeVisibility(raw: unknown): EventVisibility {
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: perception.visibility 必须是对象')
  }
  const type = raw.type
  if (typeof type !== 'string' || !VISIBILITY_TYPES.has(type)) {
    throw new Error(`event-fact: perception.visibility.type '${String(type)}' 非法`)
  }
  if (type === 'witnessed') {
    if (!Array.isArray(raw.witnessIds)) {
      throw new Error('event-fact: witnessed 缺少 witnessIds 数组')
    }
    const witnessIds: string[] = []
    for (let index = 0; index < raw.witnessIds.length; index++) {
      const witnessId = requireNonEmptyString(
        raw.witnessIds[index],
        `perception.visibility.witnessIds[${index}]`,
      )
      if (!witnessIds.includes(witnessId)) witnessIds.push(witnessId)
    }
    return { type: 'witnessed', witnessIds }
  }
  return { type: type as 'private' | 'public' | 'secret' }
}

function normalizePerception(raw: unknown): EventPerception {
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: perception 必须是对象')
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'visibility' && key !== 'difficulty') {
      throw new Error(`event-fact: perception 含未知字段 '${key}'`)
    }
  }
  const visibility = normalizeVisibility(raw.visibility)
  const difficulty = raw.difficulty === undefined
    ? 50
    : requireScore(raw.difficulty, 'perception.difficulty')
  return { visibility, difficulty }
}

function normalizeConstraintsEntry(
  charId: string,
  raw: unknown,
): EventConstraints {
  if (!isPlainObject(raw)) {
    throw new Error(`event-fact: constraints.'${charId}' 必须是对象`)
  }
  for (const key of Object.keys(raw)) {
    if (!CONSTRAINT_KEYS.has(key)) {
      throw new Error(`event-fact: constraints.'${charId}' 含未知字段 '${key}'`)
    }
  }
  const constraints: EventConstraints = {}
  for (const key of CONSTRAINT_BOOLEAN_KEYS) {
    const value = raw[key]
    if (value === undefined) continue
    if (typeof value !== 'boolean') {
      throw new Error(`event-fact: constraints.'${charId}'.${key} 必须是布尔值`)
    }
    constraints[key] = value
  }
  const preventionCost = raw.preventionCost
  if (preventionCost !== undefined) {
    constraints.preventionCost = requireScore(
      preventionCost,
      `constraints.'${charId}'.preventionCost`,
    )
  }
  return constraints
}

function normalizeConstraints(raw: unknown): Record<string, EventConstraints> {
  if (raw === undefined) return {}
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: constraints 必须是对象（角色 id → 约束）')
  }
  const result: Record<string, EventConstraints> = {}
  for (const [key, value] of Object.entries(raw)) {
    const charId = requireNonEmptyString(key, 'constraints 角色 id')
    result[charId] = normalizeConstraintsEntry(charId, value)
  }
  return result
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
  return requireScore(raw, label)
}

function normalizePlainObject(raw: unknown, label: string): Record<string, unknown> | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error(`event-fact: ${label} 必须是 plain object`)
  }
  return clone(raw)
}

function normalizeRelatedEventIds(raw: unknown): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw new Error('event-fact: relatedEventIds 必须是字符串数组')
  }
  const result: string[] = []
  for (let index = 0; index < raw.length; index++) {
    const id = requireNonEmptyString(raw[index], `relatedEventIds[${index}]`)
    if (!result.includes(id)) result.push(id)
  }
  return result
}

function normalizeCausality(raw: unknown): EventCausality | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error('event-fact: causality 必须是对象')
  }
  for (const key of Object.keys(raw)) {
    if (!['rootEventId', 'parentEventId', 'depth', 'chain'].includes(key)) {
      throw new Error(`event-fact: causality 含未知字段 '${key}'`)
    }
  }
  const rootEventId = requireNonEmptyString(raw.rootEventId, 'causality.rootEventId')
  const parentEventId = requireNonEmptyString(raw.parentEventId, 'causality.parentEventId')
  if (typeof raw.depth !== 'number' || !Number.isInteger(raw.depth) || raw.depth < 0) {
    throw new Error('event-fact: causality.depth 必须是非负整数')
  }
  if (!Array.isArray(raw.chain) || raw.chain.length === 0) {
    throw new Error('event-fact: causality.chain 必须是非空字符串数组')
  }
  const chain: string[] = []
  for (let index = 0; index < raw.chain.length; index++) {
    chain.push(requireNonEmptyString(raw.chain[index], `causality.chain[${index}]`))
  }
  if (chain[chain.length - 1] !== parentEventId) {
    throw new Error('event-fact: causality.chain 末项必须等于 causality.parentEventId')
  }
  return { rootEventId, parentEventId, depth: raw.depth, chain }
}

function normalizeOccurredAt(raw: unknown): number | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error('event-fact: occurredAt 必须是有限数字')
  }
  return raw
}

function normalizeLocationId(raw: unknown): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error('event-fact: locationId 必须是非空字符串')
  }
  return raw.trim()
}

function normalizeEventFact(input: unknown): EventFact {
  if (!isPlainObject(input)) {
    throw new Error('event-fact: 事件必须是对象')
  }
  const raw = input as Partial<EventFactInput>
  const id = requireNonEmptyString(raw.id, 'id')
  const kind = requireNonEmptyString(raw.kind, 'kind')
  const summary = requireNonEmptyString(raw.summary, 'summary')
  const actors = normalizeActors(raw.actors)
  const perception = normalizePerception(raw.perception)
  const constraints = normalizeConstraints(raw.constraints)
  const facets = normalizeFacets(raw.facets)
  const intensity = normalizeScore(raw.intensity, 'intensity')
  const taboo = normalizeScore(raw.taboo, 'taboo')
  const payload = normalizePlainObject(raw.payload, 'payload')
  const results = normalizePlainObject(raw.results, 'results')
  const relatedEventIds = normalizeRelatedEventIds(raw.relatedEventIds)
  const causality = normalizeCausality(raw.causality)
  const locationId = normalizeLocationId(raw.locationId)
  const occurredAt = normalizeOccurredAt(raw.occurredAt)

  const fact: EventFact = {
    id,
    kind,
    summary,
    actors,
    perception,
    constraints,
    facets,
    intensity,
    taboo,
    relatedEventIds,
  }
  if (payload !== undefined) fact.payload = payload
  if (results !== undefined) fact.results = results
  if (causality !== undefined) fact.causality = causality
  if (locationId !== undefined) fact.locationId = locationId
  if (occurredAt !== undefined) fact.occurredAt = occurredAt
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
    if (filter.actorId !== undefined) {
      const actorId = typeof filter.actorId === 'string' ? filter.actorId.trim() : ''
      result = result.filter(fact => fact.actors.some(actor => actor.characterId === actorId))
    }
    if (filter.role !== undefined) {
      const role = typeof filter.role === 'string' ? filter.role.trim() : ''
      result = result.filter(fact => fact.actors.some(actor => actor.role === role))
    }
    if (filter.kind !== undefined) {
      const kind = typeof filter.kind === 'string' ? filter.kind.trim() : ''
      result = result.filter(fact => fact.kind === kind)
    }
    if (filter.facet !== undefined) {
      const facet = typeof filter.facet === 'string' ? filter.facet.trim() : ''
      result = result.filter(fact => fact.facets.includes(facet))
    }
    if (filter.relatedEventId !== undefined) {
      const related = typeof filter.relatedEventId === 'string' ? filter.relatedEventId.trim() : ''
      result = result.filter(fact => fact.relatedEventIds.includes(related))
    }
    if (filter.locationId !== undefined) {
      const locationId = typeof filter.locationId === 'string' ? filter.locationId.trim() : ''
      result = result.filter(fact => fact.locationId === locationId)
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
  const visibility = fact.perception.visibility
  const isActor = fact.actors.some(actor => actor.characterId === observerId)
  if (visibility.type === 'private') return isActor
  if (visibility.type === 'witnessed') {
    return isActor || visibility.witnessIds.includes(observerId)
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
