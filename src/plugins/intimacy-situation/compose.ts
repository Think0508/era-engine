import type { EventIntent } from '../event-fact-system/types'
import type {
  IntentAttribution,
  RoleAwareness,
  SituationFrame,
  SituationOccurrence,
  StateAssertion,
} from './types'

const EVENT_INTENTS: readonly EventIntent[] = [
  'intentional',
  'accidental',
  'induced',
  'coerced',
  'unconscious',
]

export interface FrameComposeDeps {
  eventFact: { get(id: string): unknown | null }
  proposition: { get(id: string): unknown | null }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function optionalString(value: unknown, prefix: string, label: string): string | undefined {
  if (value === undefined) return undefined
  return requireString(value, prefix, label)
}

function normalizeRoles(raw: unknown, prefix: string): Record<string, string[]> {
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: roles 必须是非空对象`)
  }
  const entries = Object.entries(raw)
  if (entries.length === 0) {
    throw new Error(`${prefix}: roles 至少需要一个角色位`)
  }

  const roles: Record<string, string[]> = {}
  for (const [rawRole, rawHolders] of entries) {
    const role = requireString(rawRole, prefix, 'roles 的角色位名')
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(role)) {
      throw new Error(`${prefix}: 角色位 '${role}' 必须是英文/拼音标识符`)
    }
    if (Object.prototype.hasOwnProperty.call(roles, role)) {
      throw new Error(`${prefix}: 角色位 '${role}' 重复`)
    }
    if (!Array.isArray(rawHolders)) {
      throw new Error(`${prefix}: roles.${role} 必须是角色 ID 数组`)
    }
    const holders: string[] = []
    for (let i = 0; i < rawHolders.length; i++) {
      const holder = requireString(rawHolders[i], prefix, `roles.${role}[${i}]`)
      if (holders.includes(holder)) {
        throw new Error(`${prefix}: roles.${role} 的持有人 '${holder}' 重复`)
      }
      holders.push(holder)
    }
    roles[role] = holders
  }
  return roles
}

function normalizeIdList(
  raw: unknown,
  prefix: string,
  label: string,
  exists: (id: string) => boolean,
  missingLabel: string,
): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error(`${prefix}: ${label} 必须是字符串数组`)
  }
  const ids: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const id = requireString(raw[i], prefix, `${label}[${i}]`)
    if (ids.includes(id)) {
      throw new Error(`${prefix}: ${label} 中 '${id}' 重复`)
    }
    if (!exists(id)) {
      throw new Error(`${prefix}: ${label} 引用的${missingLabel} '${id}' 不存在`)
    }
    ids.push(id)
  }
  return ids
}

function normalizeStateAssertion(
  raw: Record<string, unknown>,
  index: number,
  prefix: string,
  deps: FrameComposeDeps,
): StateAssertion {
  const base = `occurrences[${index}]`
  const id = requireString(raw.id, prefix, `${base}.id`)
  const domain = requireString(raw.domain, prefix, `${base}.domain`)
  const subjectId = requireString(raw.subjectId, prefix, `${base}.subjectId`)
  const summary = optionalString(raw.summary, prefix, `${base}.summary`)

  let knownBySubject: boolean | undefined
  if (raw.knownBySubject !== undefined) {
    if (typeof raw.knownBySubject !== 'boolean') {
      throw new Error(`${prefix}: ${base}.knownBySubject 必须是布尔值`)
    }
    knownBySubject = raw.knownBySubject
  }

  const revealedByEventIds = normalizeIdList(
    raw.revealedByEventIds,
    prefix,
    `${base}.revealedByEventIds`,
    id => deps.eventFact.get(id) !== null,
    '事件',
  )
  const revealedByPropositionIds = normalizeIdList(
    raw.revealedByPropositionIds,
    prefix,
    `${base}.revealedByPropositionIds`,
    id => deps.proposition.get(id) !== null,
    '命题',
  )

  const assertion: StateAssertion = {
    kind: 'state',
    id,
    domain,
    subjectId,
  }
  if (summary !== undefined) assertion.summary = summary
  if (knownBySubject !== undefined) assertion.knownBySubject = knownBySubject
  if (revealedByEventIds !== undefined) assertion.revealedByEventIds = revealedByEventIds
  if (revealedByPropositionIds !== undefined) {
    assertion.revealedByPropositionIds = revealedByPropositionIds
  }
  return assertion
}

function normalizeOccurrences(
  raw: unknown,
  prefix: string,
  deps: FrameComposeDeps,
): SituationOccurrence[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw new Error(`${prefix}: occurrences 必须是数组`)
  }

  const occurrences: SituationOccurrence[] = []
  const eventIds = new Set<string>()
  const propositionIds = new Set<string>()
  const stateIds = new Set<string>()

  for (let i = 0; i < raw.length; i++) {
    if (!isPlainObject(raw[i])) {
      throw new Error(`${prefix}: occurrences[${i}] 必须是对象`)
    }
    const item = raw[i]
    const base = `occurrences[${i}]`
    if (item.kind === 'event') {
      const eventId = requireString(item.eventId, prefix, `${base}.eventId`)
      if (eventIds.has(eventId)) {
        throw new Error(`${prefix}: 事件 '${eventId}' 在 occurrences 中重复`)
      }
      if (deps.eventFact.get(eventId) === null) {
        throw new Error(`${prefix}: ${base}.eventId 指向的事件 '${eventId}' 不存在`)
      }
      eventIds.add(eventId)
      occurrences.push({ kind: 'event', eventId })
      continue
    }
    if (item.kind === 'proposition') {
      const propositionId = requireString(item.propositionId, prefix, `${base}.propositionId`)
      if (propositionIds.has(propositionId)) {
        throw new Error(`${prefix}: 命题 '${propositionId}' 在 occurrences 中重复`)
      }
      if (deps.proposition.get(propositionId) === null) {
        throw new Error(`${prefix}: ${base}.propositionId 指向的命题 '${propositionId}' 不存在`)
      }
      propositionIds.add(propositionId)
      occurrences.push({ kind: 'proposition', propositionId })
      continue
    }
    if (item.kind === 'state') {
      const assertion = normalizeStateAssertion(item, i, prefix, deps)
      if (stateIds.has(assertion.id)) {
        throw new Error(`${prefix}: 状态断言 '${assertion.id}' 在 occurrences 中重复`)
      }
      stateIds.add(assertion.id)
      occurrences.push(assertion)
      continue
    }
    throw new Error(`${prefix}: ${base}.kind '${String(item.kind)}' 不支持（仅支持 event/proposition/state）`)
  }
  return occurrences
}

function normalizeRoleAwareness(
  raw: unknown,
  roles: Record<string, string[]>,
  deps: FrameComposeDeps,
  prefix: string,
): Record<string, RoleAwareness> | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: roleAwareness 必须是对象`)
  }

  const result: Record<string, RoleAwareness> = {}
  for (const [rawRole, rawRule] of Object.entries(raw)) {
    const role = requireString(rawRole, prefix, 'roleAwareness 的角色位名')
    if (!Object.prototype.hasOwnProperty.call(roles, role)) {
      throw new Error(`${prefix}: roleAwareness 引用了不存在的角色位 '${role}'`)
    }
    if (Object.prototype.hasOwnProperty.call(result, role)) {
      throw new Error(`${prefix}: roleAwareness 的角色位 '${role}' 重复`)
    }
    if (!isPlainObject(rawRule)) {
      throw new Error(`${prefix}: roleAwareness.${role} 必须是对象`)
    }
    for (const key of Object.keys(rawRule)) {
      if (!['public', 'revealedByEventIds', 'revealedByPropositionIds'].includes(key)) {
        throw new Error(`${prefix}: roleAwareness.${role} 含未知字段 '${key}'`)
      }
    }

    const rule: RoleAwareness = {}
    if (rawRule.public !== undefined) {
      if (typeof rawRule.public !== 'boolean') {
        throw new Error(`${prefix}: roleAwareness.${role}.public 必须是布尔值`)
      }
      rule.public = rawRule.public
    }
    const eventIds = normalizeIdList(
      rawRule.revealedByEventIds,
      prefix,
      `roleAwareness.${role}.revealedByEventIds`,
      id => deps.eventFact.get(id) !== null,
      '事件',
    )
    const propositionIds = normalizeIdList(
      rawRule.revealedByPropositionIds,
      prefix,
      `roleAwareness.${role}.revealedByPropositionIds`,
      id => deps.proposition.get(id) !== null,
      '命题',
    )
    if (eventIds !== undefined) rule.revealedByEventIds = eventIds
    if (propositionIds !== undefined) rule.revealedByPropositionIds = propositionIds
    result[role] = rule
  }
  return result
}

function normalizeIntentAttributions(
  raw: unknown,
  occurrences: SituationOccurrence[],
  prefix: string,
): IntentAttribution[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error(`${prefix}: intentAttributions 必须是数组`)
  }
  const eventIds = new Set(
    occurrences.filter(item => item.kind === 'event').map(item => item.eventId),
  )
  const seen = new Set<string>()
  const result: IntentAttribution[] = []
  for (let i = 0; i < raw.length; i++) {
    if (!isPlainObject(raw[i])) {
      throw new Error(`${prefix}: intentAttributions[${i}] 必须是对象`)
    }
    const base = `intentAttributions[${i}]`
    const item = raw[i]
    const eventId = requireString(item.eventId, prefix, `${base}.eventId`)
    if (!eventIds.has(eventId)) {
      throw new Error(`${prefix}: ${base}.eventId '${eventId}' 必须是 occurrences 中的事件发生项`)
    }
    const actorId = requireString(item.actorId, prefix, `${base}.actorId`)
    const byCharacterId = requireString(item.byCharacterId, prefix, `${base}.byCharacterId`)
    if (typeof item.intent !== 'string' || !(EVENT_INTENTS as readonly string[]).includes(item.intent)) {
      throw new Error(`${prefix}: ${base}.intent '${String(item.intent)}' 不支持（仅支持 ${EVENT_INTENTS.join('/')}）`)
    }
    const intent = item.intent as EventIntent
    const key = `${eventId}\u0000${actorId}\u0000${byCharacterId}`
    if (seen.has(key)) {
      throw new Error(`${prefix}: intentAttributions 中 ${byCharacterId} 对 ${actorId} 在事件 ${eventId} 上的归因重复`)
    }
    seen.add(key)
    const source = optionalString(item.source, prefix, `${base}.source`)
    const attribution: IntentAttribution = { eventId, actorId, byCharacterId, intent }
    if (source !== undefined) attribution.source = source
    result.push(attribution)
  }
  return result
}

export function composeFrame(
  raw: unknown,
  deps: FrameComposeDeps,
  prefix = 'intimacy.compose',
): SituationFrame {
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: input 必须是对象`)
  }

  const roles = normalizeRoles(raw.roles, prefix)
  const occurrences = normalizeOccurrences(raw.occurrences, prefix, deps)
  const roleAwareness = normalizeRoleAwareness(raw.roleAwareness, roles, deps, prefix)
  const intentAttributions = normalizeIntentAttributions(raw.intentAttributions, occurrences, prefix)
  const focusEventId = optionalString(raw.focusEventId, prefix, 'focusEventId')
  if (focusEventId !== undefined) {
    const isEventOccurrence = occurrences.some(
      item => item.kind === 'event' && item.eventId === focusEventId,
    )
    if (!isEventOccurrence) {
      throw new Error(`${prefix}: focusEventId '${focusEventId}' 必须是 occurrences 中的事件发生项`)
    }
  }
  const phase = optionalString(raw.phase, prefix, 'phase')
  const locationId = optionalString(raw.locationId, prefix, 'locationId')

  let at: number | undefined
  if (raw.at !== undefined) {
    if (typeof raw.at !== 'number' || !Number.isFinite(raw.at)) {
      throw new Error(`${prefix}: at 必须是有限数字`)
    }
    at = raw.at
  }

  const frame: SituationFrame = { roles, occurrences }
  if (focusEventId !== undefined) frame.focusEventId = focusEventId
  if (roleAwareness !== undefined) frame.roleAwareness = roleAwareness
  if (intentAttributions !== undefined) frame.intentAttributions = intentAttributions
  if (phase !== undefined) frame.phase = phase
  if (locationId !== undefined) frame.locationId = locationId
  if (at !== undefined) frame.at = at
  return frame
}
