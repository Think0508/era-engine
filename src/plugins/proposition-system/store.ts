import type { KnowerState, Proposition, PropositionInput } from './types'

const LEVELS = new Set(['unknown', 'suspect', 'believe', 'certain'])
const BASES = new Set(['witness', 'evidence', 'told', 'inference'])
const ACKS = new Set(['accept', 'deny', 'unresolved'])

let propositions = new Map<string, Proposition>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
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
  if (state.acknowledgment !== undefined && !ACKS.has(state.acknowledgment)) {
    throw new Error(`proposition: '${charId}' 的承认状态 '${String(state.acknowledgment)}' 非法`)
  }
}

function normalizeKnower(charId: string, state: KnowerState): KnowerState {
  validateKnower(charId, state)
  const normalized: KnowerState = { level: state.level }
  if (state.basis !== undefined) normalized.basis = state.basis
  if (state.acknowledgment !== undefined) normalized.acknowledgment = state.acknowledgment
  return normalized
}

function normalizeInput(input: PropositionInput): Proposition {
  if (!input || typeof input.id !== 'string' || input.id.trim() === '') {
    throw new Error('proposition: 缺少非空 id')
  }
  const id = input.id.trim()
  if (typeof input.content !== 'string') {
    throw new Error(`proposition: '${id}' 缺少 content`)
  }
  const knowers: Record<string, KnowerState> = {}
  for (const [charId, state] of Object.entries(input.knowers ?? {})) {
    knowers[charId] = normalizeKnower(charId, state)
  }
  return { id, content: input.content, knowers }
}

export function upsertProposition(input: PropositionInput): Proposition {
  const proposition = normalizeInput(input)
  propositions.set(proposition.id, proposition)
  return clone(proposition)
}

export function getProposition(id: string): Proposition | null {
  const found = propositions.get(id)
  return found ? clone(found) : null
}

export function setKnower(id: string, charId: string, state: KnowerState): boolean {
  const found = propositions.get(id)
  if (!found) return false
  found.knowers[charId] = normalizeKnower(charId, state)
  return true
}

export function getKnower(id: string, charId: string): KnowerState | null {
  const state = propositions.get(id)?.knowers[charId]
  return state ? { ...state } : null
}

export function removeProposition(id: string): boolean {
  return propositions.delete(id)
}

export function listPropositions(): Proposition[] {
  return [...propositions.values()].map(clone)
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
