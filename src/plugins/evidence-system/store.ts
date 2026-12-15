import type { AwarenessLevel, KnowerState } from '../proposition-system/types'
import type { EvidenceFilter, EvidenceRecord, EvidenceRecordInput, LeverageProfile } from './types'

const LEVEL_FACTOR: Record<AwarenessLevel, number> = {
  unknown: 0,
  suspect: 1 / 3,
  believe: 2 / 3,
  certain: 1,
}

export interface PropositionKnowledgeReader {
  getKnower(id: string, charId: string): KnowerState | null
}

let records = new Map<string, EvidenceRecord>()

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
    throw new Error(`evidence: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function normalizeStringList(value: unknown, label: string, options: { nonEmpty?: boolean } = {}): string[] {
  if (value === undefined) {
    if (options.nonEmpty) throw new Error(`evidence: ${label} 必须是非空字符串数组`)
    return []
  }
  if (!Array.isArray(value)) {
    throw new Error(`evidence: ${label} 必须是字符串数组`)
  }
  if (options.nonEmpty && value.length === 0) {
    throw new Error(`evidence: ${label} 必须是非空字符串数组`)
  }
  const result: string[] = []
  for (let i = 0; i < value.length; i++) {
    const id = requireNonEmptyString(value[i], `${label}[${i}]`)
    if (!result.includes(id)) result.push(id)
  }
  return result
}

function normalizeStrength(value: unknown): number {
  if (value === undefined) return 50
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error('evidence: strength 必须是 0..100 的有限数字')
  }
  return value
}

function normalizeRecord(input: unknown, fallbackId?: string): EvidenceRecord {
  if (!isPlainObject(input)) {
    throw new Error('evidence: 记录必须是对象')
  }
  const raw = input as Partial<EvidenceRecordInput>
  const id = raw.id === undefined
    ? requireNonEmptyString(fallbackId, 'id')
    : requireNonEmptyString(raw.id, 'id')
  const kind = requireNonEmptyString(raw.kind, 'kind')
  const summary = requireNonEmptyString(raw.summary, 'summary')
  const holderIds = normalizeStringList(raw.holderIds, 'holderIds', { nonEmpty: true })
  const targetIds = normalizeStringList(raw.targetIds, 'targetIds')
  const strength = normalizeStrength(raw.strength)
  const facets = normalizeStringList(raw.facets, 'facets')
  const record: EvidenceRecord = {
    id,
    kind,
    summary,
    holderIds,
    targetIds,
    strength,
    facets,
  }
  if (raw.propositionId !== undefined) {
    record.propositionId = requireNonEmptyString(raw.propositionId, 'propositionId')
  }
  if (raw.eventId !== undefined) {
    record.eventId = requireNonEmptyString(raw.eventId, 'eventId')
  }
  if (raw.payload !== undefined) {
    if (!isPlainObject(raw.payload)) {
      throw new Error('evidence: payload 必须是 plain object')
    }
    record.payload = clone(raw.payload)
  }
  if (raw.createdAt !== undefined) {
    if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) {
      throw new Error('evidence: createdAt 必须是有限数字')
    }
    record.createdAt = raw.createdAt
  }
  return record
}

export function nextEvidenceId(prefix = 'evidence'): string {
  if (typeof prefix !== 'string' || prefix.trim() === '') {
    throw new Error('evidence: nextId 需要非空 prefix')
  }
  const normalized = prefix.trim()
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^${escaped}:(\\d+)$`)
  let max = 0
  for (const id of records.keys()) {
    const match = pattern.exec(id)
    if (!match) continue
    const value = Number(match[1])
    if (Number.isSafeInteger(value) && value > max) max = value
  }
  return `${normalized}:${max + 1}`
}

export function recordEvidence(input: EvidenceRecordInput): EvidenceRecord {
  const raw = input as unknown as Record<string, unknown>
  const autoId = raw && raw.id === undefined ? nextEvidenceId('evidence') : undefined
  const record = normalizeRecord(input, autoId)
  if (records.has(record.id)) {
    throw new Error(`evidence: 证据 '${record.id}' 已存在`)
  }
  records.set(record.id, record)
  return clone(record)
}

export function getEvidence(id: string): EvidenceRecord | null {
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return null
  const found = records.get(key)
  return found ? clone(found) : null
}

export function listEvidence(filter?: EvidenceFilter): EvidenceRecord[] {
  let result = [...records.values()]
  if (filter) {
    if (filter.holderId !== undefined) {
      result = result.filter(item => item.holderIds.includes(filter.holderId!))
    }
    if (filter.targetId !== undefined) {
      const targetId = filter.targetId
      result = result.filter(item => item.targetIds.length === 0 || item.targetIds.includes(targetId))
    }
    if (filter.propositionId !== undefined) {
      result = result.filter(item => item.propositionId === filter.propositionId)
    }
    if (filter.eventId !== undefined) {
      result = result.filter(item => item.eventId === filter.eventId)
    }
    if (filter.kind !== undefined) {
      result = result.filter(item => item.kind === filter.kind)
    }
  }
  return result.map(clone)
}

export function removeEvidence(id: string): boolean {
  const key = typeof id === 'string' ? id.trim() : ''
  if (!key) return false
  return records.delete(key)
}

export function linkedPropositionId(record: EvidenceRecord): string | null {
  if (record.propositionId) return record.propositionId
  if (record.eventId) return `event:${record.eventId}`
  return null
}

function applicableRecords(holderId: string, targetId: string): EvidenceRecord[] {
  return [...records.values()].filter(record =>
    record.holderIds.includes(holderId)
    && (record.targetIds.length === 0 || record.targetIds.includes(targetId)),
  )
}

/** 纯粹由「持有证据 + 谁相信什么 + 能证明什么」派生，不存储任何把柄角色字段 */
export function deriveLeverage(
  reader: PropositionKnowledgeReader | null,
  holderId: string,
  targetId: string,
): LeverageProfile {
  const held = applicableRecords(holderId, targetId)
  let bestContribution = 0
  let proof = 0
  let exposure = 0
  for (const record of held) {
    if (record.strength > proof) proof = record.strength
    const propositionId = linkedPropositionId(record)
    let factor = 0
    if (propositionId && reader) {
      const knower = reader.getKnower(propositionId, targetId)
      if (knower) factor = LEVEL_FACTOR[knower.level] ?? 0
    }
    const exposurePercent = Math.round(factor * 100)
    if (exposurePercent > exposure) exposure = exposurePercent
    const contribution = record.strength * factor
    if (contribution > bestContribution) bestContribution = contribution
  }
  return {
    holderId,
    targetId,
    total: Math.min(100, Math.max(0, Math.round(bestContribution))),
    proof: Math.min(100, Math.max(0, Math.round(proof))),
    exposure: Math.min(100, Math.max(0, exposure)),
    evidenceCount: held.length,
  }
}

/** 证据提供者字段：count / strength / exposure + 动态 kind.<k> / proposition.<id> */
export function resolveEvidenceField(
  reader: PropositionKnowledgeReader | null,
  holderId: string,
  targetId: string,
  field: string,
): number | null {
  const held = applicableRecords(holderId, targetId)
  if (field === 'count') return held.length
  if (field === 'strength') {
    return held.reduce((best, record) => Math.max(best, record.strength), 0)
  }
  if (field === 'exposure') {
    let exposure = 0
    for (const record of held) {
      const propositionId = linkedPropositionId(record)
      if (!propositionId || !reader) continue
      const knower = reader.getKnower(propositionId, targetId)
      const factor = knower ? LEVEL_FACTOR[knower.level] ?? 0 : 0
      exposure = Math.max(exposure, Math.round(factor * 100))
    }
    return exposure
  }
  if (field.startsWith('kind.')) {
    const kind = field.slice('kind.'.length)
    if (!kind) return null
    return held.filter(record => record.kind === kind).length
  }
  if (field.startsWith('proposition.')) {
    const propositionId = field.slice('proposition.'.length)
    if (!propositionId) return null
    return held
      .filter(record => linkedPropositionId(record) === propositionId)
      .reduce((best, record) => Math.max(best, record.strength), 0)
  }
  return null
}

export function isEvidenceProviderField(field: string): boolean {
  if (field === 'count' || field === 'strength' || field === 'exposure') return true
  if (field.startsWith('kind.')) return field.length > 'kind.'.length
  if (field.startsWith('proposition.')) return field.length > 'proposition.'.length
  return false
}

export function serializeEvidence(): EvidenceRecord[] {
  return listEvidence()
}

export function restoreEvidence(data: unknown): void {
  if (!Array.isArray(data)) {
    throw new Error('evidence: restore 数据必须是数组')
  }
  const next = new Map<string, EvidenceRecord>()
  for (const item of data) {
    const record = normalizeRecord(item)
    if (next.has(record.id)) {
      throw new Error(`evidence: restore 数据包含重复证据 '${record.id}'`)
    }
    next.set(record.id, record)
  }
  records = next
}

export function clearEvidence(): void {
  records = new Map()
}
