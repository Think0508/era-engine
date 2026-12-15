import type { EvaluationResult } from '../evaluation-system/types'
import type { EventIntent } from '../event-fact-system/types'
import type { InteractionDecision, InteractionExecuteResult } from '../interaction-system/types'
import type { KnowerState } from '../proposition-system/types'

/** 角色位 → 持有人 ID；空数组表示角色位未绑定 */
export type SituationRoles = Record<string, string[]>

/** 角色位绑定对非持有人可见的条件；不写则只有持有人自己知道该角色位 */
export interface RoleAwareness {
  public?: boolean
  revealedByEventIds?: string[]
  revealedByPropositionIds?: string[]
}

export interface EventOccurrence {
  kind: 'event'
  eventId: string
}

export interface PropositionOccurrence {
  kind: 'proposition'
  propositionId: string
}

/** 对领域状态的只读断言；不复制领域状态所有权，也不成为新的真相源 */
export interface StateAssertion {
  kind: 'state'
  id: string
  domain: string
  subjectId: string
  summary?: string
  /** 主体是否知道自己的状态；缺省 true */
  knownBySubject?: boolean
  /** 通过哪些事件可被他人得知（事件本身不记录谁实际知道） */
  revealedByEventIds?: string[]
  /** 通过哪些命题可被他人得知（实际知情仍由命题信念决定） */
  revealedByPropositionIds?: string[]
}

export type SituationOccurrence = EventOccurrence | PropositionOccurrence | StateAssertion

/** 某角色对事件参与者意图的归因；可以不同于事件事实中的客观意图 */
export interface IntentAttribution {
  eventId: string
  actorId: string
  byCharacterId: string
  intent: EventIntent
  source?: string
}

export interface SituationFrameInput {
  roles: SituationRoles
  occurrences?: SituationOccurrence[]
  /** 作为评价/规则匹配锚点的事件，必须是 occurrences 中的一个事件发生项 */
  focusEventId?: string
  roleAwareness?: Record<string, RoleAwareness>
  intentAttributions?: IntentAttribution[]
  phase?: string
  locationId?: string
  at?: number
}

/** 查询时投影出的客观情境结构；不落库、不含任何角色的主观信念 */
export interface SituationFrame {
  roles: SituationRoles
  occurrences: SituationOccurrence[]
  focusEventId?: string
  roleAwareness?: Record<string, RoleAwareness>
  intentAttributions?: IntentAttribution[]
  phase?: string
  locationId?: string
  at?: number
}

export interface EventPerspectiveEntry {
  kind: 'event'
  eventId: string
  knowledge: KnowerState
}

export interface PropositionPerspectiveEntry {
  kind: 'proposition'
  propositionId: string
  knowledge: KnowerState
}

export interface StatePerspectiveEntry {
  kind: 'state'
  state: StateAssertion
  /** 该角色得知此状态的来源：self / event:<id> / proposition:<id> */
  sources: string[]
}

export interface RolePerspectiveEntry {
  role: string
  known: boolean
  /** 该角色知道被哪些人占据；未知名时为空数组 */
  holders: string[]
  /** self / public / event:<id> / proposition:<id> */
  sources: string[]
}

/** 以某个角色为焦点的知识裁剪结果；只含该角色实际知道或相信的内容 */
export interface SituationPerspective {
  characterId: string
  roles: RolePerspectiveEntry[]
  events: EventPerspectiveEntry[]
  propositions: PropositionPerspectiveEntry[]
  states: StatePerspectiveEntry[]
  intentAttributions: IntentAttribution[]
}

export interface IntimacyEvaluationInput {
  frame: SituationFrame
  characterId: string
  /** 参与评价/作为行动候选的角色位；缺省 = 全部角色位 */
  counterpartRoles?: string[]
}

export interface IntimacyDecisionInput extends IntimacyEvaluationInput {
  detail?: 'summary' | 'full'
}

export interface IntimacyExecuteInput {
  frame: SituationFrame
  characterId: string
  actionId: string
  /** 允许作为目标的角色位；缺省 = 全部角色位 */
  targetRoles?: string[]
}

export interface IntimacyEvaluationResult {
  frame: SituationFrame
  characterId: string
  perspective: SituationPerspective
  focusEventId: string
  known: boolean
  counterpartIds: string[]
  contextValues: Record<string, number>
  evaluation: EvaluationResult | null
}

export interface IntimacyDecisionResult {
  frame: SituationFrame
  characterId: string
  perspective: SituationPerspective
  focusEventId: string
  known: boolean
  counterpartIds: string[]
  contextValues: Record<string, number>
  decision: InteractionDecision | null
}

export type IntimacyExecuteResult = InteractionExecuteResult
