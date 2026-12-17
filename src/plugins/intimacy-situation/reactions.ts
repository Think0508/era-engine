import type { EvaluationResult } from '../evaluation-system/types'
import type { InteractionDecision, InteractionExecuteResult } from '../interaction-system/types'
import { composeFrame } from './compose'
import { derivePerspective, type PerspectiveDeps } from './perspective'
import { deriveRoleContextValues, type RoleContextDeps } from './role-context'
import type {
  IntimacyDecisionResult,
  IntimacyEvaluationResult,
  SituationFrame,
  SituationPerspective,
} from './types'

export interface ReactionDeps extends PerspectiveDeps, RoleContextDeps {
  evaluation: {
    evaluate(subject: {
      situation: { type: 'event'; eventId: string }
      characterId: string
      counterpartIds: string[]
      contextValues?: Record<string, number>
    }): EvaluationResult
  }
  interaction: {
    decide(
      input: {
        situation: { type: 'event'; eventId: string }
        characterId: string
        counterpartIds: string[]
        contextValues?: Record<string, number>
      },
      options?: { detail?: 'summary' | 'full' },
    ): InteractionDecision
    execute(input: {
      situation: { type: 'event'; eventId: string }
      characterId: string
      actionId: string
      targetIds?: string[]
      contextValues?: Record<string, number>
    }): Promise<InteractionExecuteResult>
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireNonEmptyString(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function parseRoleNames(
  raw: unknown,
  frame: SituationFrame,
  prefix: string,
  label: string,
): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error(`${prefix}: ${label} 必须是字符串数组`)
  }
  const roles: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const role = requireNonEmptyString(raw[i], prefix, `${label}[${i}]`)
    if (!Object.prototype.hasOwnProperty.call(frame.roles, role)) {
      throw new Error(`${prefix}: ${label} 引用了不存在的角色位 '${role}'`)
    }
    if (roles.includes(role)) {
      throw new Error(`${prefix}: ${label} 中角色位 '${role}' 重复`)
    }
    roles.push(role)
  }
  return roles
}

function resolveCounterpartIds(
  frame: SituationFrame,
  perspective: SituationPerspective,
  characterId: string,
  requestedRoles?: string[],
): string[] {
  const roleNames = requestedRoles ?? Object.keys(frame.roles)
  const knownRoles = new Map(perspective.roles.map(entry => [entry.role, entry]))
  const ids: string[] = []
  for (const role of roleNames) {
    const entry = knownRoles.get(role)
    if (!entry?.known) continue
    for (const holder of entry.holders) {
      if (holder !== characterId && !ids.includes(holder)) ids.push(holder)
    }
  }
  return ids
}

function prepare(
  raw: unknown,
  deps: ReactionDeps,
  prefix: string,
  roleField: 'counterpartRoles' | 'targetRoles',
): {
  characterId: string
  frame: SituationFrame
  perspective: SituationPerspective
  focusEventId: string
  known: boolean
  requestedRoles?: string[]
} {
  if (!isPlainObject(raw)) {
    throw new Error(`${prefix}: input 必须是对象`)
  }
  const characterId = requireNonEmptyString(raw.characterId, prefix, 'characterId')
  const frame = composeFrame(raw.frame, deps, prefix)
  const perspective = derivePerspective(frame, characterId, deps, prefix)
  if (!frame.focusEventId) {
    throw new Error(`${prefix}: 情境帧缺少 focusEventId，不能评价或行动`)
  }
  const requestedRoles = parseRoleNames(raw[roleField], frame, prefix, roleField)
  const known = perspective.events.some(entry => entry.eventId === frame.focusEventId)
  return { characterId, frame, perspective, focusEventId: frame.focusEventId, known, requestedRoles }
}

export function evaluateIntimacy(raw: unknown, deps: ReactionDeps): IntimacyEvaluationResult {
  const prefix = 'intimacy.evaluate'
  const prepared = prepare(raw, deps, prefix, 'counterpartRoles')
  const counterpartIds = resolveCounterpartIds(
    prepared.frame,
    prepared.perspective,
    prepared.characterId,
    prepared.requestedRoles,
  )
  const contextValues = deriveRoleContextValues(prepared.perspective, deps, prepared.focusEventId)
  const evaluation = prepared.known
    ? deps.evaluation.evaluate({
        situation: { type: 'event', eventId: prepared.focusEventId },
        characterId: prepared.characterId,
        counterpartIds,
        contextValues,
      })
    : null

  return {
    frame: prepared.frame,
    characterId: prepared.characterId,
    perspective: prepared.perspective,
    focusEventId: prepared.focusEventId,
    known: prepared.known,
    counterpartIds,
    contextValues,
    evaluation,
  }
}

export function decideIntimacy(raw: unknown, deps: ReactionDeps): IntimacyDecisionResult {
  const prefix = 'intimacy.decide'
  const prepared = prepare(raw, deps, prefix, 'counterpartRoles')
  const record = raw as Record<string, unknown>
  let detail: 'summary' | 'full' | undefined
  if (record.detail !== undefined) {
    if (record.detail !== 'summary' && record.detail !== 'full') {
      throw new Error(`${prefix}: detail 必须是 'summary' 或 'full'`)
    }
    detail = record.detail
  }

  const counterpartIds = resolveCounterpartIds(
    prepared.frame,
    prepared.perspective,
    prepared.characterId,
    prepared.requestedRoles,
  )
  const contextValues = deriveRoleContextValues(prepared.perspective, deps, prepared.focusEventId)
  const decision = prepared.known
    ? deps.interaction.decide(
        {
          situation: { type: 'event', eventId: prepared.focusEventId },
          characterId: prepared.characterId,
          counterpartIds,
          contextValues,
        },
        detail ? { detail } : undefined,
      )
    : null

  return {
    frame: prepared.frame,
    characterId: prepared.characterId,
    perspective: prepared.perspective,
    focusEventId: prepared.focusEventId,
    known: prepared.known,
    counterpartIds,
    contextValues,
    decision,
  }
}

export async function executeIntimacy(raw: unknown, deps: ReactionDeps): Promise<InteractionExecuteResult> {
  const prefix = 'intimacy.execute'
  const prepared = prepare(raw, deps, prefix, 'targetRoles')
  if (!prepared.known) {
    throw new Error(
      `${prefix}: 角色 '${prepared.characterId}' 尚未知晓情境事件 '${prepared.focusEventId}'，不能据此行动`,
    )
  }
  const record = raw as Record<string, unknown>
  const actionId = requireNonEmptyString(record.actionId, prefix, 'actionId')
  const counterpartIds = resolveCounterpartIds(
    prepared.frame,
    prepared.perspective,
    prepared.characterId,
    prepared.requestedRoles,
  )
  const contextValues = deriveRoleContextValues(prepared.perspective, deps, prepared.focusEventId)
  const decision = deps.interaction.decide({
    situation: { type: 'event', eventId: prepared.focusEventId },
    characterId: prepared.characterId,
    counterpartIds,
    contextValues,
  }, { detail: 'summary' })
  const option = decision.options.find(item => item.actionId === actionId)
  if (!option) {
    throw new Error(
      `${prefix}: 行动 '${actionId}' 不在情境事件 '${prepared.focusEventId}' 的可选行动中`,
    )
  }
  if (!option.available) {
    throw new Error(
      `${prefix}: 行动 '${actionId}' 当前不可用（score=${option.score} < threshold=${option.threshold}）`,
    )
  }
  return deps.interaction.execute({
    situation: { type: 'event', eventId: prepared.focusEventId },
    characterId: prepared.characterId,
    actionId,
    targetIds: option.targetIds,
    contextValues,
  })
}
