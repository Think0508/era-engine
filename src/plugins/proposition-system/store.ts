import type {
  Acknowledgment,
  AwarenessLevel,
  CharacterBelief,
  KnowledgeBasis,
  KnowerRevision,
  KnowerState,
  Proposition,
  PropositionFilter,
  PropositionInput,
  PropositionRevision,
  PropositionTruth,
} from './types'

const LEVELS = new Set(['unknown', 'suspect', 'believe', 'certain'])
const BASES = new Set(['witness', 'evidence', 'told', 'inference'])
const ACKS = new Set(['accept', 'deny', 'unresolved'])
const TRUTHS = new Set(['true', 'false', 'unknown'])

const LEVEL_RANK: Record<AwarenessLevel, number> = {
  unknown: 0,
  suspect: 1,
  believe: 2,
  certain: 3,
}

let propositions = new Map<string, Proposition>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`proposition: ${label}`)
  }
  return value.trim()
}

function normalizeEvidenceRefs(raw: unknown, owner: string): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error(`proposition: '${owner}' 的 evidenceRefs 必须是字符串数组`)
  }
  const result: string[] = []
  for (let index = 0; index < raw.length; index++) {
    const ref = requireNonEmptyString(raw[index], `'${owner}' 的 evidenceRefs[${index}] 必须是非空字符串`)
    if (!result.includes(ref)) result.push(ref)
  }
  return result
}

function validateKnower(charId: string, state: KnowerState): void {
  if (!state || typeof state !== 'object') {
    throw new Error(`proposition: '${charId}' 的知情状态必须是对象`)
  }
  if (!LEVELS.has(state.level)) {
    throw new Error(`proposition: '${charId}' 的知情程度 '${String(state.level)}' 非法`)
  }
  if (state.basis !== undefined && !BASES.has(state.basis)) {
    throw new Error(`proposition: '${charId}' 的依据 '${String(state.basis)}' 非法`)
  }
  if (state.source !== undefined && (typeof state.source !== 'string' || state.source.trim() === '')) {
    throw new Error(`proposition: '${charId}' 的来源必须是非空字符串`)
  }
  normalizeEvidenceRefs(state.evidenceRefs, charId)
}

function normalizeKnower(charId: string, state: KnowerState): KnowerState {
  validateKnower(charId, state)
  const normalized: KnowerState = { level: state.level }
  if (state.basis !== undefined) normalized.basis = state.basis
  if (state.source !== undefined) normalized.source = state.source.trim()
  const evidenceRefs = normalizeEvidenceRefs(state.evidenceRefs, charId)
  if (evidenceRefs !== undefined && evidenceRefs.length > 0) normalized.evidenceRefs = evidenceRefs
  return normalized
}

function validateTruth(truth: unknown, label: string): PropositionTruth {
  if (typeof truth !== 'string' || !TRUTHS.has(truth)) {
    throw new Error(`proposition: ${label} '${String(truth)}' 非法`)
  }
  return truth as PropositionTruth
}

function normalizeInput(input: PropositionInput): Proposition {
  if (!input || typeof input.id !== 'string' || input.id.trim() === '') {
    throw new Error('proposition: 缺少非空 id')
  }
  const id = input.id.trim()
  if (typeof input.content !== 'string') {
    throw new Error(`proposition: '${id}' 缺少 content`)
  }
  const proposition: Proposition = {
    id,
    content: input.content,
    truth: input.truth === undefined ? 'unknown' : validateTruth(input.truth, '真值'),
    evidenceRefs: normalizeEvidenceRefs(input.evidenceRefs, id) ?? [],
    knowers: {},
    acknowledgments: {},
  }
  if (input.category !== undefined) {
    if (typeof input.category !== 'string' || input.category.trim() === '') {
      throw new Error(`proposition: '${id}' 的 category 必须是非空字符串`)
    }
    proposition.category = input.category.trim()
  }
  if (input.source !== undefined) {
    if (typeof input.source !== 'string' || input.source.trim() === '') {
      throw new Error(`proposition: '${id}' 的 source 必须是非空字符串`)
    }
    proposition.source = input.source.trim()
  }
  for (const [charId, state] of Object.entries(input.knowers ?? {})) {
    proposition.knowers[charId] = normalizeKnower(charId, state)
  }
  for (const [charId, ack] of Object.entries(input.acknowledgments ?? {})) {
    if (typeof ack !== 'string' || !ACKS.has(ack)) {
      throw new Error(`proposition: '${charId}' 的承认状态 '${String(ack)}' 非法`)
    }
    proposition.acknowledgments[charId] = ack as Acknowledgment
  }
  return proposition
}

export function upsertProposition(input: PropositionInput): Proposition {
  const proposition = normalizeInput(input)
  propositions.set(proposition.id, proposition)
  return clone(proposition)
}

function keyOf(id: string): string {
  return typeof id === 'string' ? id.trim() : ''
}

export function getProposition(id: string): Proposition | null {
  const found = propositions.get(keyOf(id))
  return found ? clone(found) : null
}

export function setKnower(id: string, charId: string, state: KnowerState): boolean {
  const found = propositions.get(keyOf(id))
  if (!found) return false
  found.knowers[charId] = normalizeKnower(charId, state)
  return true
}

export function getKnower(id: string, charId: string): KnowerState | null {
  const state = propositions.get(keyOf(id))?.knowers[charId]
  return state ? clone(state) : null
}

export function reviseKnower(
  id: string,
  charId: string,
  revision: KnowerRevision,
): KnowerState | null {
  const found = propositions.get(keyOf(id))
  if (!found) return null
  if (!revision || typeof revision !== 'object' || Array.isArray(revision)) {
    throw new Error('proposition: reviseKnower 的修正必须是对象')
  }
  const existing = found.knowers[charId]
  const next: KnowerState = existing ? clone(existing) : { level: 'unknown' }
  if (revision.level !== undefined) next.level = revision.level
  else if (!existing) {
    throw new Error(`proposition: 修正不存在角色 '${charId}' 的信念时必须提供 level`)
  }
  if (revision.basis === null) delete next.basis
  else if (revision.basis !== undefined) next.basis = revision.basis
  if (revision.source === null) delete next.source
  else if (revision.source !== undefined) next.source = revision.source
  if (revision.evidenceRefs !== undefined) {
    next.evidenceRefs = revision.evidenceRefs
  }
  const normalized = normalizeKnower(charId, next)
  found.knowers[charId] = normalized
  return clone(normalized)
}

export function reviseProposition(id: string, revision: PropositionRevision): Proposition | null {
  const found = propositions.get(keyOf(id))
  if (!found) return null
  if (!revision || typeof revision !== 'object' || Array.isArray(revision)) {
    throw new Error('proposition: reviseProposition 的修正必须是对象')
  }
  if (revision.content !== undefined) {
    if (typeof revision.content !== 'string') {
      throw new Error(`proposition: '${id}' 的 content 必须是字符串`)
    }
    found.content = revision.content
  }
  if (revision.category === null) delete found.category
  else if (revision.category !== undefined) {
    if (typeof revision.category !== 'string' || revision.category.trim() === '') {
      throw new Error(`proposition: '${id}' 的 category 必须是非空字符串`)
    }
    found.category = revision.category.trim()
  }
  if (revision.truth !== undefined) found.truth = validateTruth(revision.truth, '真值')
  if (revision.source === null) delete found.source
  else if (revision.source !== undefined) {
    if (typeof revision.source !== 'string' || revision.source.trim() === '') {
      throw new Error(`proposition: '${id}' 的 source 必须是非空字符串`)
    }
    found.source = revision.source.trim()
  }
  if (revision.evidenceRefs !== undefined) {
    found.evidenceRefs = normalizeEvidenceRefs(revision.evidenceRefs, id) ?? []
  }
  return clone(found)
}

export function setAcknowledgment(id: string, charId: string, ack: Acknowledgment): boolean {
  const found = propositions.get(keyOf(id))
  if (!found) return false
  if (typeof ack !== 'string' || !ACKS.has(ack)) {
    throw new Error(`proposition: '${charId}' 的承认状态 '${String(ack)}' 非法`)
  }
  found.acknowledgments[charId] = ack
  return true
}

export function getAcknowledgment(id: string, charId: string): Acknowledgment | null {
  return propositions.get(keyOf(id))?.acknowledgments[charId] ?? null
}

export function removeProposition(id: string): boolean {
  return propositions.delete(keyOf(id))
}

export function listPropositions(filter?: PropositionFilter): Proposition[] {
  if (!filter) return [...propositions.values()].map(clone)
  let result = [...propositions.values()]
  if (filter.category !== undefined) {
    result = result.filter(item => item.category === filter.category)
  }
  if (filter.truth !== undefined) {
    result = result.filter(item => item.truth === filter.truth)
  }
  if (filter.knowerId !== undefined) {
    result = result.filter(item => Object.prototype.hasOwnProperty.call(item.knowers, filter.knowerId!))
  }
  if (filter.minLevel !== undefined) {
    if (!LEVELS.has(filter.minLevel)) {
      throw new Error(`proposition: 过滤条件 minLevel '${String(filter.minLevel)}' 非法`)
    }
    const minRank = LEVEL_RANK[filter.minLevel]
    result = result.filter(item =>
      Object.values(item.knowers).some(state => LEVEL_RANK[state.level] >= minRank),
    )
  }
  if (filter.basis !== undefined) {
    if (!BASES.has(filter.basis)) {
      throw new Error(`proposition: 过滤条件 basis '${String(filter.basis)}' 非法`)
    }
    result = result.filter(item =>
      Object.values(item.knowers).some(state => state.basis === filter.basis),
    )
  }
  return result.map(clone)
}

export function listByCharacter(
  charId: string,
  options: { minLevel?: AwarenessLevel; basis?: KnowledgeBasis } = {},
): CharacterBelief[] {
  const id = requireNonEmptyString(charId, 'charId 必须是非空字符串')
  if (options.minLevel !== undefined && !LEVELS.has(options.minLevel)) {
    throw new Error(`proposition: minLevel '${String(options.minLevel)}' 非法`)
  }
  if (options.basis !== undefined && !BASES.has(options.basis)) {
    throw new Error(`proposition: basis '${String(options.basis)}' 非法`)
  }
  const minRank = options.minLevel === undefined ? 0 : LEVEL_RANK[options.minLevel]
  const result: CharacterBelief[] = []
  for (const proposition of propositions.values()) {
    const knower = proposition.knowers[id]
    if (!knower) continue
    if (LEVEL_RANK[knower.level] < minRank) continue
    if (options.basis !== undefined && knower.basis !== options.basis) continue
    const entry: CharacterBelief = {
      proposition: clone(proposition),
      knower: clone(knower),
    }
    if (proposition.acknowledgments[id] !== undefined) {
      entry.acknowledgment = proposition.acknowledgments[id]
    }
    result.push(entry)
  }
  return result
}

export function serializePropositions(): Proposition[] {
  return listPropositions()
}

export function restorePropositions(data: unknown): void {
  if (!Array.isArray(data)) {
    throw new Error('proposition: restore 数据必须是数组')
  }
  const next = new Map<string, Proposition>()
  for (const item of data) {
    const proposition = normalizeInput(item as PropositionInput)
    next.set(proposition.id, proposition)
  }
  propositions = next
}

export function clearPropositions(): void {
  propositions = new Map()
}
