import type { CharacterEntity } from '../../core/types'
import type { EvaluationProfile } from '../evaluation-system/types'
import type { EventFact, EventIntent } from '../event-fact-system/types'
import type { LearnEventInput } from '../observation-system/types'

export interface InteractionActionRule {
  label?: string
  /** 执行器 id：内置通用执行器（wait_for_target / share_information）或插件注册的执行器 */
  executor: string
  base?: number
  threshold?: number
  dimensions?: Record<string, number>
  traits?: Record<string, number>
}

export interface InteractionDefinitions {
  actions: Record<string, InteractionActionRule>
}

export interface InteractionClaim {
  /** 命题 id；省略时使用 claim:<eventId> */
  id?: string
  content: string
  /** 世界真值标注；第一阶段仅随事实保存，供后续证据/修正模型消费 */
  truth?: 'true' | 'false' | 'unknown'
  evidenceRefs?: string[]
}

export interface InteractionAttemptInput {
  /** 行动者；省略时取当前玩家 */
  actorId?: string
  /** 事实 kind（如 exposure / threat / interaction） */
  kind: string
  summary: string
  /** 潜在观察者；省略时取行动者同地点的其他角色 */
  observers?: string[]
  /** 感知难度 0..100，默认 50 */
  difficulty?: number
  /** 反应机会延迟（游戏分钟），默认 30 */
  reactionDelayMinutes?: number
  intent?: EventIntent
  facets?: string[]
  intensity?: number
  taboo?: number
  results?: Record<string, unknown>
  /** 行动携带的主张（可为假）；实际注意到行动的观察者会形成 told 信念 */
  claim?: InteractionClaim
}

export interface InteractionAttemptResult {
  event: EventFact
  perceivedBy: string[]
  scheduledReactionIds: string[]
}

export interface PendingReaction {
  id: string
  characterId: string
  sourceEventId: string
  counterpartId: string | null
  dueAt: number
  reactionDelayMinutes: number
  /** 到期并选定后写入；null = 尚未选择 */
  actionId: string | null
  createdAt: number
}

export interface PendingReactionFilter {
  characterId?: string
  sourceEventId?: string
}

export interface ActionScore {
  actionId: string
  score: number
  threshold: number
  available: boolean
}

export interface ActionChoice {
  actionId: string | null
  action: InteractionActionRule | null
  score: number
  scores: ActionScore[]
}

export interface ScheduleReactionInput {
  characterId: string
  sourceEventId: string
  counterpartId: string | null
  dueAt: number
  reactionDelayMinutes: number
  createdAt: number
}

/**
 * 执行器可用的内核能力。领域执行器只需决定「现在能完成/需要等待/取消」，
 * 事实记录与可见叙事由内核统一完成，避免各行动重复实现。
 */
export interface InteractionActionServices {
  now(): number
  getPlayerId(): string | null
  getCharacter(id: string): CharacterEntity | null
  getLocation(charId: string): string | null
  charactersAt(locationId: string): string[]
  playerCanObserve(actorId: string, targetId: string | null): boolean
  hasBelief(eventId: string, charId: string): boolean
  learnEvent(input: LearnEventInput): void
  hasPending(characterId: string, sourceEventId: string): boolean
  scheduleReaction(input: ScheduleReactionInput): PendingReaction
}

export interface InteractionActionContext {
  actionId: string
  rule: InteractionActionRule
  pending: Readonly<PendingReaction>
  actorId: string
  targetId: string | null
  sourceEvent: EventFact
  profile: EvaluationProfile
  now: number
  services: InteractionActionServices
}

export type InteractionExecutorResult =
  | { status: 'wait' }
  | { status: 'cancel' }
  | {
      status: 'done'
      /** 不填时默认使用 pending.counterpartId */
      targetId?: string | null
      summary?: string
      results?: Record<string, unknown>
      /** false = 只记录行动事实，不输出可见叙事 */
      narrate?: boolean
      narrativeParams?: Record<string, unknown>
    }

export type InteractionActionExecutor = (
  context: InteractionActionContext,
) => InteractionExecutorResult | Promise<InteractionExecutorResult>
