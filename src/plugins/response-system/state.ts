import {
  ACCEPTANCE_LEVELS,
  EXTERNAL_DISPLAYS,
  SELF_AWARENESS_LEVELS,
  type ResponseState,
  type ResponseStateInput,
} from './types'

const ACCEPTANCE_SET = new Set<string>(ACCEPTANCE_LEVELS)
const SELF_AWARENESS_SET = new Set<string>(SELF_AWARENESS_LEVELS)
const EXTERNAL_DISPLAY_SET = new Set<string>(EXTERNAL_DISPLAYS)

let states = new Map<string, ResponseState>()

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
    throw new Error(`response: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function normalizeOptionalId(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`response: ${label} 必须是非空字符串或 null`)
  }
  return value.trim()
}

function normalizeScore(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`response: ${label} 必须是 0..100 的有限数字`)
  }
  return value
}

function normalizeEnum(
  value: unknown,
  allowed: ReadonlySet<string>,
  label: string,
): string {
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new Error(`response: ${label} '${String(value)}' 非法`)
  }
  return value
}

function stateKey(characterId: string, targetId: string | null): string {
  return `${characterId}\u0000${targetId ?? ''}`
}

export function normalizeResponseState(input: unknown): ResponseState {
  if (!isPlainObject(input)) {
    throw new Error('response: 响应状态必须是对象')
  }
  return {
    characterId: requireNonEmptyString(input.characterId, 'characterId'),
    targetId: normalizeOptionalId(input.targetId, 'targetId'),
    sourceEventId: normalizeOptionalId(input.sourceEventId, 'sourceEventId'),
    pain: normalizeScore(input.pain, 'pain'),
    comfort: normalizeScore(input.comfort, 'comfort'),
    arousal: normalizeScore(input.arousal, 'arousal'),
    acceptance: normalizeEnum(
      input.acceptance,
      ACCEPTANCE_SET,
      'acceptance',
    ) as ResponseState['acceptance'],
    selfAwareness: normalizeEnum(
      input.selfAwareness,
      SELF_AWARENESS_SET,
      'selfAwareness',
    ) as ResponseState['selfAwareness'],
    externalDisplay: normalizeEnum(
      input.externalDisplay,
      EXTERNAL_DISPLAY_SET,
      'externalDisplay',
    ) as ResponseState['externalDisplay'],
  }
}

export function setResponseState(input: ResponseStateInput): ResponseState {
  const state = normalizeResponseState(input)
  states.set(stateKey(state.characterId, state.targetId), state)
  return clone(state)
}

export function getResponseState(
  characterId: string,
  targetId?: string | null,
): ResponseState | null {
  const normalizedCharId = requireNonEmptyString(characterId, 'characterId')
  const normalizedTargetId = normalizeOptionalId(targetId, 'targetId')
  const found = states.get(stateKey(normalizedCharId, normalizedTargetId))
  return found ? clone(found) : null
}

export function listResponseStates(characterId?: string): ResponseState[] {
  if (characterId === undefined) {
    return [...states.values()].map(clone)
  }
  const normalizedCharId = requireNonEmptyString(characterId, 'characterId')
  return [...states.values()]
    .filter(state => state.characterId === normalizedCharId)
    .map(clone)
}

export function serializeResponseStates(): ResponseState[] {
  return listResponseStates()
}

export function restoreResponseStates(data: unknown): void {
  if (!Array.isArray(data)) {
    throw new Error('response: restore 数据必须是数组')
  }
  const next = new Map<string, ResponseState>()
  for (const item of data) {
    const state = normalizeResponseState(item)
    const key = stateKey(state.characterId, state.targetId)
    if (next.has(key)) {
      throw new Error(
        `response: restore 数据包含重复状态 '${state.characterId}:${state.targetId ?? ''}'`,
      )
    }
    next.set(key, state)
  }
  states = next
}

export function clearResponseStates(): void {
  states = new Map()
}
