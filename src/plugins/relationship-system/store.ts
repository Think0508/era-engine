// 关系系统运行时存储：stance（有向）/ pair（无序共享）/ agreement（共享约定）+ 初始种子重放。
// 所有校验在这里完成（API、效果、作者层重放共用同一入口）；派生视图不落库。
import { eventBus } from '../../core/event-bus'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { getRelationshipData, getRelationshipDefinitions } from './load'
import type {
  AdjustOptions,
  Agreement,
  AgreementCreateInput,
  AgreementFilter,
  AgreementStatus,
  AxisDef,
  ConsentPolicy,
  ConsentRecord,
  EndOptions,
  PairSnapshot,
  RoleGrant,
  SeedAgreement,
  StanceSnapshot,
  WriteOptions,
} from './types'

interface StanceRecord {
  actorId: string
  targetId: string
  values: Record<string, number>
  roles: RoleGrant[]
  consents: Record<string, ConsentRecord>
}

interface PairRecord {
  parties: [string, string]
  metrics: Record<string, number>
}

interface StoreData {
  version: 1
  stances: StanceRecord[]
  pairs: PairRecord[]
  agreements: Agreement[]
  nextAgreementId: number
}

let stances = new Map<string, StanceRecord>()
let pairs = new Map<string, PairRecord>()
let agreements = new Map<string, Agreement>()
let nextAgreementId = 1

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nowMinutes(): number {
  return gameTimeToTotalMinutes(gameContext.getContext().time)
}

function requireCharacterId(value: unknown, method: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`relationship.${method}: ${label} 必须是非空角色 ID`)
  }
  return value.trim()
}

function requirePairIds(a: unknown, b: unknown, method: string): [string, string] {
  const first = requireCharacterId(a, method, '角色 A')
  const second = requireCharacterId(b, method, '角色 B')
  if (first === second) {
    throw new Error(`relationship.${method}: 两个角色不能相同（'${first}'）`)
  }
  const sorted: [string, string] = first < second ? [first, second] : [second, first]
  return sorted
}

function stanceKey(actorId: string, targetId: string): string {
  return JSON.stringify([actorId, targetId])
}

function pairKey(parties: [string, string]): string {
  return JSON.stringify(parties)
}

function requireStanceIds(actorId: unknown, targetId: unknown, method: string): [string, string] {
  const actor = requireCharacterId(actorId, method, 'actorId')
  const target = requireCharacterId(targetId, method, 'targetId')
  if (actor === target) throw new Error(`relationship.${method}: actorId 与 targetId 不能相同（'${actor}'）`)
  return [actor, target]
}

function requireAxis(axis: unknown, method: string): { id: string; def: AxisDef } {
  if (typeof axis !== 'string' || axis.trim() === '') {
    throw new Error(`relationship.${method}: axis 必须是非空字符串`)
  }
  const id = axis.trim()
  const def = getRelationshipDefinitions().axes[id]
  if (!def) throw new Error(`relationship.${method}: 未定义关系轴 '${id}'`)
  return { id, def }
}

function validateAxisValue(def: AxisDef, value: unknown, method: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`relationship.${method}: 数值必须是有限数字`)
  }
  if (def.kind === 'gauge' && (value < (def.min as number) || value > (def.max as number))) {
    throw new Error(`relationship.${method}: 数值 ${value} 超出轴范围 ${def.min}..${def.max}`)
  }
  return value
}

function requireTime(value: unknown, method: string, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`relationship.${method}: ${label} 必须是有限数字（游戏分钟）`)
  }
  return value
}

function requireOrigin(value: unknown, fallback: string, method: string): string {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`relationship.${method}: origin 必须是非空字符串`)
  }
  return value.trim()
}

function getOrCreateStance(actorId: string, targetId: string): StanceRecord {
  const key = stanceKey(actorId, targetId)
  let record = stances.get(key)
  if (!record) {
    record = { actorId, targetId, values: {}, roles: [], consents: {} }
    stances.set(key, record)
  }
  return record
}

function findStance(actorId: string, targetId: string): StanceRecord | undefined {
  return stances.get(stanceKey(actorId, targetId))
}

function getOrCreatePair(parties: [string, string]): PairRecord {
  const key = pairKey(parties)
  let record = pairs.get(key)
  if (!record) {
    record = { parties: [...parties] as [string, string], metrics: {} }
    pairs.set(key, record)
  }
  return record
}

function requireRole(role: unknown, method: string): string {
  if (typeof role !== 'string' || role.trim() === '') {
    throw new Error(`relationship.${method}: role 必须是非空字符串`)
  }
  const id = role.trim()
  if (!getRelationshipDefinitions().roles[id]) {
    throw new Error(`relationship.${method}: 未定义关系角色 '${id}'`)
  }
  return id
}

function requireAct(act: unknown, method: string): string {
  if (typeof act !== 'string' || act.trim() === '') {
    throw new Error(`relationship.${method}: act 必须是非空字符串`)
  }
  const id = act.trim()
  if (!getRelationshipDefinitions().acts[id]) {
    throw new Error(`relationship.${method}: 未注册合意行为 '${id}'`)
  }
  return id
}

function requireMetric(metric: unknown, method: string) {
  if (typeof metric !== 'string' || metric.trim() === '') {
    throw new Error(`relationship.${method}: metric 必须是非空字符串`)
  }
  const id = metric.trim()
  const def = getRelationshipDefinitions().metrics[id]
  if (!def) throw new Error(`relationship.${method}: 未定义共享指标 '${id}'`)
  return { id, def }
}

function validateMetricValue(def: { kind: string }, value: unknown, method: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`relationship.${method}: 共享指标数值必须是有限数字`)
  }
  if (value < 0) throw new Error(`relationship.${method}: 共享指标数值不能为负`)
  if (def.kind === 'count' && !Number.isInteger(value)) {
    throw new Error(`relationship.${method}: 计数型共享指标必须是整数`)
  }
  return value
}

function resolvedValues(record: StanceRecord | undefined): Record<string, number> {
  const defs = getRelationshipDefinitions()
  const values: Record<string, number> = {}
  for (const [axisId, def] of Object.entries(defs.axes)) {
    const stored = record?.values[axisId]
    values[axisId] = typeof stored === 'number' ? stored : def.default
  }
  return values
}

function activeRoles(record: StanceRecord | undefined): RoleGrant[] {
  return (record?.roles ?? []).filter(role => role.endedAt === undefined).map(clone)
}

function consentList(record: StanceRecord | undefined): ConsentRecord[] {
  return Object.values(record?.consents ?? {}).map(clone)
}

export function clearRelationshipStore(): void {
  stances = new Map()
  pairs = new Map()
  agreements = new Map()
  nextAgreementId = 1
}

// ───────────────────────── stance values ─────────────────────────

export function getStance(actorId: string, targetId: string): StanceSnapshot {
  const [actor, target] = requireStanceIds(actorId, targetId, 'getStance')
  const record = findStance(actor, target)
  return {
    actorId: actor,
    targetId: target,
    values: resolvedValues(record),
    roles: activeRoles(record),
    consents: consentList(record),
  }
}

export function getValue(actorId: string, targetId: string, axis: string): number {
  const [actor, target] = requireStanceIds(actorId, targetId, 'getValue')
  const { id, def } = requireAxis(axis, 'getValue')
  const stored = findStance(actor, target)?.values[id]
  return typeof stored === 'number' ? stored : def.default
}

export function setValue(
  actorId: string,
  targetId: string,
  axis: string,
  value: number,
  options: WriteOptions = {},
): number {
  const [actor, target] = requireStanceIds(actorId, targetId, 'setValue')
  const { id, def } = requireAxis(axis, 'setValue')
  const normalized = validateAxisValue(def, value, 'setValue')
  const origin = requireOrigin(options.origin, 'manual', 'setValue')
  const record = getOrCreateStance(actor, target)
  const oldValue = typeof record.values[id] === 'number' ? record.values[id] : def.default
  record.values[id] = normalized
  eventBus.emit('relation:value_changed', {
    actorId: actor,
    targetId: target,
    axis: id,
    oldValue,
    value: normalized,
    delta: normalized - oldValue,
    origin,
  })
  return normalized
}

export function adjustValue(
  actorId: string,
  targetId: string,
  axis: string,
  delta: number,
  options: AdjustOptions = {},
): number {
  const [actor, target] = requireStanceIds(actorId, targetId, 'adjustValue')
  const { id, def } = requireAxis(axis, 'adjustValue')
  if (typeof delta !== 'number' || !Number.isFinite(delta)) {
    throw new Error('relationship.adjustValue: delta 必须是有限数字')
  }
  const origin = requireOrigin(options.origin, 'manual', 'adjustValue')
  const record = getOrCreateStance(actor, target)
  const oldValue = typeof record.values[id] === 'number' ? record.values[id] : def.default
  let next = oldValue + delta
  if (def.kind === 'gauge') {
    next = Math.min(def.max as number, Math.max(def.min as number, next))
  }
  record.values[id] = next
  if (next !== oldValue) {
    eventBus.emit('relation:value_changed', {
      actorId: actor,
      targetId: target,
      axis: id,
      oldValue,
      value: next,
      delta: next - oldValue,
      origin,
    })
  }
  return next
}

// ───────────────────────── explicit roles ─────────────────────────

export function getRoles(
  actorId: string,
  targetId: string,
  options: { includeEnded?: boolean } = {},
): RoleGrant[] {
  const [actor, target] = requireStanceIds(actorId, targetId, 'getRoles')
  const record = findStance(actor, target)
  const source = options.includeEnded ? record?.roles ?? [] : record?.roles.filter(role => role.endedAt === undefined) ?? []
  return source.map(clone)
}

export function hasRole(actorId: string, targetId: string, role: string): boolean {
  const [actor, target] = requireStanceIds(actorId, targetId, 'hasRole')
  const roleId = requireRole(role, 'hasRole')
  return (findStance(actor, target)?.roles ?? []).some(grant => grant.role === roleId && grant.endedAt === undefined)
}

/** 列出 actor 持有指定显式角色（不传 role = 任意 active 角色）的目标角色 ID。 */
export function listTargets(
  actorId: string,
  role?: string,
  options: { includeEnded?: boolean } = {},
): string[] {
  const actor = requireCharacterId(actorId, 'listTargets', 'actorId')
  const roleId = role === undefined ? undefined : requireRole(role, 'listTargets')
  const targets: string[] = []
  for (const record of stances.values()) {
    if (record.actorId !== actor) continue
    const matched = record.roles.some(grant =>
      (roleId === undefined || grant.role === roleId)
      && (options.includeEnded === true || grant.endedAt === undefined),
    )
    if (matched) targets.push(record.targetId)
  }
  return targets
}

export function addRole(
  actorId: string,
  targetId: string,
  role: string,
  options: WriteOptions = {},
): RoleGrant {
  const [actor, target] = requireStanceIds(actorId, targetId, 'addRole')
  const roleId = requireRole(role, 'addRole')
  const record = getOrCreateStance(actor, target)
  const existing = record.roles.find(grant => grant.role === roleId && grant.endedAt === undefined)
  if (existing) return clone(existing)
  const grant: RoleGrant = {
    role: roleId,
    since: options.since === undefined ? nowMinutes() : requireTime(options.since, 'addRole', 'since'),
    origin: requireOrigin(options.origin, 'manual', 'addRole'),
  }
  record.roles.push(grant)
  eventBus.emit('relation:role_added', {
    actorId: actor,
    targetId: target,
    role: roleId,
    grant: clone(grant),
  })
  return clone(grant)
}

export function endRole(
  actorId: string,
  targetId: string,
  role: string,
  options: EndOptions = {},
): RoleGrant | null {
  const [actor, target] = requireStanceIds(actorId, targetId, 'endRole')
  const roleId = requireRole(role, 'endRole')
  const record = findStance(actor, target)
  if (!record) return null
  const grant = [...record.roles].reverse().find(item => item.role === roleId && item.endedAt === undefined)
  if (!grant) return null
  grant.endedAt = options.at === undefined ? nowMinutes() : requireTime(options.at, 'endRole', 'at')
  if (options.reason !== undefined) {
    if (typeof options.reason !== 'string' || options.reason.trim() === '') {
      throw new Error('relationship.endRole: reason 必须是非空字符串')
    }
    grant.endReason = options.reason.trim()
  }
  eventBus.emit('relation:role_ended', {
    actorId: actor,
    targetId: target,
    role: roleId,
    grant: clone(grant),
    origin: requireOrigin(options.origin, 'manual', 'endRole'),
  })
  return clone(grant)
}

// ───────────────────────── explicit standing consent ─────────────────────────

export function getConsent(actorId: string, targetId: string, act: string): ConsentRecord | null {
  const [actor, target] = requireStanceIds(actorId, targetId, 'getConsent')
  const actId = requireAct(act, 'getConsent')
  const record = findStance(actor, target)?.consents[actId]
  return record ? clone(record) : null
}

export function setConsent(
  actorId: string,
  targetId: string,
  act: string,
  policy: ConsentPolicy,
  options: WriteOptions = {},
): ConsentRecord {
  const [actor, target] = requireStanceIds(actorId, targetId, 'setConsent')
  const actId = requireAct(act, 'setConsent')
  if (policy !== 'allow' && policy !== 'deny') {
    throw new Error("relationship.setConsent: policy 必须是 'allow' 或 'deny'")
  }
  const record = getOrCreateStance(actor, target)
  const previous = record.consents[actId]
  const next: ConsentRecord = {
    act: actId,
    policy,
    since: options.since === undefined ? nowMinutes() : requireTime(options.since, 'setConsent', 'since'),
    origin: requireOrigin(options.origin, 'manual', 'setConsent'),
  }
  record.consents[actId] = next
  eventBus.emit('relation:consent_changed', {
    actorId: actor,
    targetId: target,
    act: actId,
    previousPolicy: previous?.policy ?? null,
    policy,
    origin: next.origin,
  })
  return clone(next)
}

export function clearConsent(actorId: string, targetId: string, act: string): boolean {
  const [actor, target] = requireStanceIds(actorId, targetId, 'clearConsent')
  const actId = requireAct(act, 'clearConsent')
  const record = findStance(actor, target)
  if (!record || !record.consents[actId]) return false
  const previous = record.consents[actId]
  delete record.consents[actId]
  eventBus.emit('relation:consent_changed', {
    actorId: actor,
    targetId: target,
    act: actId,
    previousPolicy: previous.policy,
    policy: null,
    origin: 'manual',
  })
  return true
}

// ───────────────────────── shared pair facts ─────────────────────────

export function getPair(actorId: string, targetId: string): PairSnapshot {
  const parties = requirePairIds(actorId, targetId, 'getPair')
  const record = pairs.get(pairKey(parties))
  return {
    parties: [...parties] as [string, string],
    metrics: record ? clone(record.metrics) : {},
  }
}

export function getPairFact(actorId: string, targetId: string, metric: string): number {
  const parties = requirePairIds(actorId, targetId, 'getPairFact')
  const { id } = requireMetric(metric, 'getPairFact')
  return pairs.get(pairKey(parties))?.metrics[id] ?? 0
}

export function setPairFact(
  actorId: string,
  targetId: string,
  metric: string,
  value: number,
  options: { origin?: string } = {},
): number {
  const parties = requirePairIds(actorId, targetId, 'setPairFact')
  const { id, def } = requireMetric(metric, 'setPairFact')
  const normalized = validateMetricValue(def, value, 'setPairFact')
  const origin = requireOrigin(options.origin, 'manual', 'setPairFact')
  const record = getOrCreatePair(parties)
  const oldValue = record.metrics[id] ?? 0
  record.metrics[id] = normalized
  eventBus.emit('relation:pair_fact_changed', {
    parties: [...parties],
    metric: id,
    oldValue,
    value: normalized,
    delta: normalized - oldValue,
    origin,
  })
  return normalized
}

export function recordPairFact(
  actorId: string,
  targetId: string,
  metric: string,
  delta: number,
  options: { origin?: string } = {},
): number {
  const parties = requirePairIds(actorId, targetId, 'recordPairFact')
  const { id, def } = requireMetric(metric, 'recordPairFact')
  if (typeof delta !== 'number' || !Number.isFinite(delta)) {
    throw new Error('relationship.recordPairFact: delta 必须是有限数字')
  }
  if (def.kind === 'count' && !Number.isInteger(delta)) {
    throw new Error('relationship.recordPairFact: 计数型共享指标的 delta 必须是整数')
  }
  const origin = requireOrigin(options.origin, 'manual', 'recordPairFact')
  const record = getOrCreatePair(parties)
  const oldValue = record.metrics[id] ?? 0
  const value = oldValue + delta
  if (value < 0) throw new Error('relationship.recordPairFact: 共享指标结果不能为负')
  record.metrics[id] = value
  if (value !== oldValue) {
    eventBus.emit('relation:pair_fact_changed', {
      parties: [...parties],
      metric: id,
      oldValue,
      value,
      delta: value - oldValue,
      origin,
    })
  }
  return value
}

// ───────────────────────── agreements ─────────────────────────

function validateAgreementTerms(terms: unknown): Record<string, unknown> {
  if (!isPlainObject(terms)) throw new Error('relationship.createAgreement: terms 必须是对象')
  return clone(terms)
}

function validateParties(parties: unknown): string[] {
  if (!Array.isArray(parties) || parties.length < 2) {
    throw new Error('relationship.createAgreement: parties 必须是至少两个不同角色 ID 的数组')
  }
  const result: string[] = []
  for (let i = 0; i < parties.length; i++) {
    const party = requireCharacterId(parties[i], 'createAgreement', `parties[${i}]`)
    if (result.includes(party)) {
      throw new Error(`relationship.createAgreement: parties 重复出现 '${party}'`)
    }
    result.push(party)
  }
  return result
}

function makeAgreementId(): string {
  let id: string
  do {
    id = `agreement_${nextAgreementId++}`
  } while (agreements.has(id))
  return id
}

export function createAgreement(input: AgreementCreateInput): Agreement {
  if (!isPlainObject(input)) throw new Error('relationship.createAgreement: input 必须是对象')
  const type = typeof input.type === 'string' ? input.type.trim() : ''
  if (!type || !getRelationshipDefinitions().agreementTypes[type]) {
    throw new Error(`relationship.createAgreement: 未定义约定类型 '${type}'`)
  }
  const parties = validateParties(input.parties)
  const terms = validateAgreementTerms(input.terms ?? {})
  const since = input.since === undefined ? nowMinutes() : requireTime(input.since, 'createAgreement', 'since')
  const origin = requireOrigin(input.origin, 'manual', 'createAgreement')
  let id: string
  if (input.id !== undefined) {
    if (typeof input.id !== 'string' || input.id.trim() === '') {
      throw new Error('relationship.createAgreement: id 必须是非空字符串')
    }
    id = input.id.trim()
    if (agreements.has(id)) throw new Error(`relationship.createAgreement: 约定 ID '${id}' 已存在`)
  } else {
    id = makeAgreementId()
  }
  const agreement: Agreement = { id, type, parties, terms, status: 'active', since, origin }
  agreements.set(id, agreement)
  eventBus.emit('relation:agreement_created', { agreement: clone(agreement) })
  return clone(agreement)
}

export function endAgreement(id: string, options: EndOptions = {}): Agreement | null {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error('relationship.endAgreement: id 必须是非空字符串')
  }
  const key = id.trim()
  const agreement = agreements.get(key)
  if (!agreement || agreement.status !== 'active') return null
  agreement.status = 'ended'
  agreement.endedAt = options.at === undefined ? nowMinutes() : requireTime(options.at, 'endAgreement', 'at')
  if (options.reason !== undefined) {
    if (typeof options.reason !== 'string' || options.reason.trim() === '') {
      throw new Error('relationship.endAgreement: reason 必须是非空字符串')
    }
    agreement.endReason = options.reason.trim()
  }
  eventBus.emit('relation:agreement_ended', {
    agreement: clone(agreement),
    origin: requireOrigin(options.origin, 'manual', 'endAgreement'),
  })
  return clone(agreement)
}

export function getAgreement(id: string): Agreement | null {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error('relationship.getAgreement: id 必须是非空字符串')
  }
  const agreement = agreements.get(id.trim())
  return agreement ? clone(agreement) : null
}

export function listAgreements(filter: AgreementFilter = {}): Agreement[] {
  return [...agreements.values()]
    .filter(agreement => {
      if (filter.status && agreement.status !== filter.status) return false
      if (filter.type && agreement.type !== filter.type) return false
      if (filter.party && !agreement.parties.includes(filter.party)) return false
      if (filter.otherParty) {
        if (!filter.party) return false
        if (filter.otherParty === filter.party) return false
        if (!agreement.parties.includes(filter.otherParty)) return false
      }
      return true
    })
    .map(clone)
}

export function hasActiveAgreementBetween(a: string, b: string, type: string): boolean {
  const first = requireCharacterId(a, 'hasActiveAgreementBetween', '角色 A')
  const second = requireCharacterId(b, 'hasActiveAgreementBetween', '角色 B')
  return [...agreements.values()].some(agreement =>
    agreement.status === 'active'
    && agreement.type === type
    && agreement.parties.includes(first)
    && agreement.parties.includes(second),
  )
}

// ───────────────────────── seed replay & save ─────────────────────────

function applySeedAgreement(seed: SeedAgreement): void {
  createAgreement({
    id: seed.id,
    type: seed.type,
    parties: seed.parties,
    terms: seed.terms,
    since: seed.since ?? 0,
    origin: seed.origin ?? 'initial',
  })
}

/** 清空运行时记录并重放作者层编译的初始数据（启动/新游戏共用）。 */
export function resetToInitial(): void {
  const data = getRelationshipDataSafe()
  clearRelationshipStore()
  if (!data) return
  for (const stance of data.seed.stances) {
    for (const [axis, value] of Object.entries(stance.values)) {
      setValue(stance.actorId, stance.targetId, axis, value, { origin: 'initial' })
    }
    for (const role of stance.roles) {
      addRole(stance.actorId, stance.targetId, role, { since: 0, origin: 'initial' })
    }
    for (const [act, policy] of Object.entries(stance.consents)) {
      setConsent(stance.actorId, stance.targetId, act, policy, { since: 0, origin: 'initial' })
    }
  }
  for (const pair of data.seed.pairs) {
    for (const [metric, value] of Object.entries(pair.metrics)) {
      setPairFact(pair.parties[0], pair.parties[1], metric, value, { origin: 'initial' })
    }
  }
  for (const agreement of data.seed.agreements) {
    applySeedAgreement(agreement)
  }
}

// 启动早期可能尚未加载定义；resetToInitial 在定义缺失时只清空（loader 已另行报错）。
function getRelationshipDataSafe(): ReturnType<typeof getRelationshipData> | null {
  try {
    return getRelationshipData()
  } catch {
    return null
  }
}

export function serializeRelationshipStore(): StoreData {
  return {
    version: 1,
    stances: clone([...stances.values()]),
    pairs: clone([...pairs.values()]),
    agreements: clone([...agreements.values()]),
    nextAgreementId,
  }
}

function restoreStance(raw: unknown): StanceRecord {
  if (!isPlainObject(raw)) throw new Error('relationship 存档：stance 必须是对象')
  const actorId = requireCharacterId(raw.actorId, 'restore', 'stance.actorId')
  const targetId = requireCharacterId(raw.targetId, 'restore', 'stance.targetId')
  if (actorId === targetId) throw new Error('relationship 存档：stance 的 actorId/targetId 不能相同')
  if (!isPlainObject(raw.values)) throw new Error('relationship 存档：stance.values 必须是对象')
  const values: Record<string, number> = {}
  for (const [axis, value] of Object.entries(raw.values)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`relationship 存档：stance.values.${axis} 必须是有限数字`)
    }
    values[axis] = value
  }
  if (!Array.isArray(raw.roles)) throw new Error('relationship 存档：stance.roles 必须是数组')
  const roles = raw.roles.map((item): RoleGrant => {
    if (!isPlainObject(item)) throw new Error('relationship 存档：role 必须是对象')
    if (typeof item.role !== 'string' || item.role === '') throw new Error('relationship 存档：role.role 非法')
    if (typeof item.since !== 'number' || !Number.isFinite(item.since)) throw new Error('relationship 存档：role.since 非法')
    if (typeof item.origin !== 'string' || item.origin === '') throw new Error('relationship 存档：role.origin 非法')
    const grant: RoleGrant = { role: item.role, since: item.since, origin: item.origin }
    if (item.endedAt !== undefined) {
      if (typeof item.endedAt !== 'number' || !Number.isFinite(item.endedAt)) throw new Error('relationship 存档：role.endedAt 非法')
      grant.endedAt = item.endedAt
    }
    if (item.endReason !== undefined) {
      if (typeof item.endReason !== 'string') throw new Error('relationship 存档：role.endReason 非法')
      grant.endReason = item.endReason
    }
    return grant
  })
  if (!isPlainObject(raw.consents)) throw new Error('relationship 存档：stance.consents 必须是对象')
  const consents: Record<string, ConsentRecord> = {}
  for (const [act, item] of Object.entries(raw.consents)) {
    if (!isPlainObject(item)) throw new Error('relationship 存档：consent 必须是对象')
    if (item.policy !== 'allow' && item.policy !== 'deny') throw new Error('relationship 存档：consent.policy 非法')
    if (typeof item.since !== 'number' || !Number.isFinite(item.since)) throw new Error('relationship 存档：consent.since 非法')
    if (typeof item.origin !== 'string' || item.origin === '') throw new Error('relationship 存档：consent.origin 非法')
    consents[act] = { act, policy: item.policy, since: item.since, origin: item.origin }
  }
  return { actorId, targetId, values, roles, consents }
}

function restorePair(raw: unknown): PairRecord {
  if (!isPlainObject(raw)) throw new Error('relationship 存档：pair 必须是对象')
  if (!Array.isArray(raw.parties) || raw.parties.length !== 2) {
    throw new Error('relationship 存档：pair.parties 必须是两个角色 ID')
  }
  const parties = requirePairIds(raw.parties[0], raw.parties[1], 'restore')
  if (!isPlainObject(raw.metrics)) throw new Error('relationship 存档：pair.metrics 必须是对象')
  const metrics: Record<string, number> = {}
  for (const [metric, value] of Object.entries(raw.metrics)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(`relationship 存档：pair.metrics.${metric} 非法`)
    }
    metrics[metric] = value
  }
  return { parties, metrics }
}

function restoreAgreement(raw: unknown): Agreement {
  if (!isPlainObject(raw)) throw new Error('relationship 存档：agreement 必须是对象')
  if (typeof raw.id !== 'string' || raw.id === '') throw new Error('relationship 存档：agreement.id 非法')
  if (typeof raw.type !== 'string' || raw.type === '') throw new Error('relationship 存档：agreement.type 非法')
  if (!Array.isArray(raw.parties) || raw.parties.length < 2) throw new Error('relationship 存档：agreement.parties 非法')
  if (raw.status !== 'active' && raw.status !== 'ended') throw new Error('relationship 存档：agreement.status 非法')
  if (typeof raw.since !== 'number' || !Number.isFinite(raw.since)) throw new Error('relationship 存档：agreement.since 非法')
  if (typeof raw.origin !== 'string' || raw.origin === '') throw new Error('relationship 存档：agreement.origin 非法')
  if (!isPlainObject(raw.terms)) throw new Error('relationship 存档：agreement.terms 非法')
  const agreement: Agreement = {
    id: raw.id,
    type: raw.type,
    parties: raw.parties.map((p): string => requireCharacterId(p, 'restore', 'agreement.parties')),
    terms: clone(raw.terms),
    status: raw.status as AgreementStatus,
    since: raw.since,
    origin: raw.origin,
  }
  if (raw.endedAt !== undefined) {
    if (typeof raw.endedAt !== 'number' || !Number.isFinite(raw.endedAt)) throw new Error('relationship 存档：agreement.endedAt 非法')
    agreement.endedAt = raw.endedAt
  }
  if (raw.endReason !== undefined) {
    if (typeof raw.endReason !== 'string') throw new Error('relationship 存档：agreement.endReason 非法')
    agreement.endReason = raw.endReason
  }
  return agreement
}

export function restoreRelationshipStore(raw: unknown): void {
  if (!isPlainObject(raw) || raw.version !== 1) {
    throw new Error('relationship 存档：缺少合法的 version=1 数据')
  }
  if (!Array.isArray(raw.stances) || !Array.isArray(raw.pairs) || !Array.isArray(raw.agreements)) {
    throw new Error('relationship 存档：stances/pairs/agreements 必须是数组')
  }
  const nextStances = new Map<string, StanceRecord>()
  for (const item of raw.stances) {
    const stance = restoreStance(item)
    const key = stanceKey(stance.actorId, stance.targetId)
    if (nextStances.has(key)) throw new Error('relationship 存档：重复 stance')
    nextStances.set(key, stance)
  }
  const nextPairs = new Map<string, PairRecord>()
  for (const item of raw.pairs) {
    const pair = restorePair(item)
    const key = pairKey(pair.parties)
    if (nextPairs.has(key)) throw new Error('relationship 存档：重复 pair')
    nextPairs.set(key, pair)
  }
  const nextAgreements = new Map<string, Agreement>()
  for (const item of raw.agreements) {
    const agreement = restoreAgreement(item)
    if (nextAgreements.has(agreement.id)) throw new Error('relationship 存档：重复 agreement id')
    nextAgreements.set(agreement.id, agreement)
  }
  if (typeof raw.nextAgreementId !== 'number' || !Number.isInteger(raw.nextAgreementId) || raw.nextAgreementId < 1) {
    throw new Error('relationship 存档：nextAgreementId 非法')
  }
  stances = nextStances
  pairs = nextPairs
  agreements = nextAgreements
  nextAgreementId = raw.nextAgreementId
}
