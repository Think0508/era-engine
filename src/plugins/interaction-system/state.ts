import type { PendingReaction, PendingReactionFilter } from './types'

let pending = new Map<string, PendingReaction>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`interaction: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function requireFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`interaction: ${label} 必须是有限数字`)
  }
  return value
}

function normalizePending(raw: unknown): PendingReaction {
  if (!isPlainObject(raw)) {
    throw new Error('interaction: pending 条目必须是对象')
  }
  const id = requireNonEmptyString(raw.id, 'pending.id')
  const characterId = requireNonEmptyString(raw.characterId, `pending '${id}'.characterId`)
  const sourceEventId = requireNonEmptyString(raw.sourceEventId, `pending '${id}'.sourceEventId`)
  let counterpartId: string | null = null
  if (raw.counterpartId !== null && raw.counterpartId !== undefined) {
    counterpartId = requireNonEmptyString(raw.counterpartId, `pending '${id}'.counterpartId`)
  }
  const dueAt = requireFiniteNumber(raw.dueAt, `pending '${id}'.dueAt`)
  const reactionDelayMinutes = requireFiniteNumber(
    raw.reactionDelayMinutes,
    `pending '${id}'.reactionDelayMinutes`,
  )
  if (reactionDelayMinutes < 0) {
    throw new Error(`interaction: pending '${id}'.reactionDelayMinutes 不能为负数`)
  }
  let actionId: string | null = null
  if (raw.actionId !== null && raw.actionId !== undefined) {
    actionId = requireNonEmptyString(raw.actionId, `pending '${id}'.actionId`)
  }
  const createdAt = requireFiniteNumber(raw.createdAt, `pending '${id}'.createdAt`)

  return { id, characterId, sourceEventId, counterpartId, dueAt, reactionDelayMinutes, actionId, createdAt }
}

export function nextPendingId(): string {
  let max = 0
  for (const id of pending.keys()) {
    const match = /^reaction:(\d+)$/.exec(id)
    if (!match) continue
    const n = Number(match[1])
    if (Number.isSafeInteger(n) && n > max) max = n
  }
  return `reaction:${max + 1}`
}

export function putPending(input: PendingReaction): PendingReaction {
  const normalized = normalizePending(input)
  pending.set(normalized.id, normalized)
  return clone(normalized)
}

export function getPending(id: string): PendingReaction | null {
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return null
  const found = pending.get(key)
  return found ? clone(found) : null
}

export function listPending(filter?: PendingReactionFilter): PendingReaction[] {
  const result: PendingReaction[] = []
  for (const item of pending.values()) {
    if (filter?.characterId !== undefined && item.characterId !== filter.characterId) continue
    if (filter?.sourceEventId !== undefined && item.sourceEventId !== filter.sourceEventId) continue
    result.push(clone(item))
  }
  return result
}

export function removePending(id: string): boolean {
  return pending.delete(id)
}

export function clearPending(): void {
  pending = new Map()
}

export function serializePending(): PendingReaction[] {
  return [...pending.values()].map(item => clone(item))
}

export function restorePending(raw: unknown): void {
  if (!Array.isArray(raw)) {
    throw new Error('interaction: restore 数据必须是数组')
  }
  const next = new Map<string, PendingReaction>()
  for (const item of raw) {
    const normalized = normalizePending(item)
    if (next.has(normalized.id)) {
      throw new Error(`interaction: restore 数据包含重复 pending '${normalized.id}'`)
    }
    next.set(normalized.id, normalized)
  }
  pending = next
}

export function pendingCount(): number {
  return pending.size
}
