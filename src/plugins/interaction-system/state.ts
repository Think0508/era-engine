import { SITUATION_TYPES, type SituationType } from '../event-fact-system/situation'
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

function normalizeTargetIds(raw: unknown, label: string): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw new Error(`interaction: ${label} 必须是字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const id = requireNonEmptyString(raw[i], `${label}[${i}]`)
    if (!result.includes(id)) result.push(id)
  }
  return result
}

function normalizeSituationType(raw: unknown, label: string): SituationType {
  if (raw === undefined) return 'event'
  if (typeof raw !== 'string' || !(SITUATION_TYPES as readonly string[]).includes(raw)) {
    throw new Error(`interaction: ${label} '${String(raw)}' 非法`)
  }
  return raw as SituationType
}

function normalizeContextValues(raw: unknown, label: string): Record<string, number> | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error(`interaction: ${label} 必须是对象`)
  }
  const values: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key.trim() === '') {
      throw new Error(`interaction: ${label} 含空字段名`)
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`interaction: ${label}['${key}'] 必须是有限数字`)
    }
    values[key] = value
  }
  return values
}

function normalizePending(raw: unknown): PendingReaction {
  if (!isPlainObject(raw)) {
    throw new Error('interaction: pending 条目必须是对象')
  }
  const id = requireNonEmptyString(raw.id, 'pending.id')
  const characterId = requireNonEmptyString(raw.characterId, `pending '${id}'.characterId`)
  const sourceEventId = requireNonEmptyString(raw.sourceEventId, `pending '${id}'.sourceEventId`)
  if (raw.counterpartId !== undefined) {
    throw new Error(`interaction: pending '${id}' 含旧字段 counterpartId（请迁移为 targetIds 数组）`)
  }
  const targetIds = normalizeTargetIds(raw.targetIds, `pending '${id}'.targetIds`)
  const situationType = normalizeSituationType(raw.situationType, `pending '${id}'.situationType`)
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
  const rootEventId = raw.rootEventId === undefined
    ? sourceEventId
    : requireNonEmptyString(raw.rootEventId, `pending '${id}'.rootEventId`)
  let causalDepth = 0
  if (raw.causalDepth !== undefined) {
    if (typeof raw.causalDepth !== 'number' || !Number.isInteger(raw.causalDepth) || raw.causalDepth < 0) {
      throw new Error(`interaction: pending '${id}'.causalDepth 必须是非负整数`)
    }
    causalDepth = raw.causalDepth
  }
  const createdAt = requireFiniteNumber(raw.createdAt, `pending '${id}'.createdAt`)
  const contextValues = normalizeContextValues(raw.contextValues, `pending '${id}'.contextValues`)

  return {
    id,
    characterId,
    sourceEventId,
    targetIds,
    situationType,
    dueAt,
    reactionDelayMinutes,
    actionId,
    rootEventId,
    causalDepth,
    createdAt,
    ...(contextValues ? { contextValues } : {}),
  }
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
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return false
  return pending.delete(key)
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
