import type { CharacterEntity } from '../../core/types'
import type { ScoreBreakdown, ScoreRange } from '../../core/scoring'
import type { EvaluationProfile } from '../evaluation-system/types'
import type { EventConstraints, EventFact, EventIntent } from '../event-fact-system/types'
import type {
  ClaimPayload,
  DeceptionPayload,
  OfferPayload,
  PropositionTruth,
  SituationRef,
  SituationSnapshot,
  SituationType,
  ThreatPayload,
} from '../event-fact-system/situation'
import type { LearnEventInput } from '../observation-system/types'

export const INTERACTION_SCHEMA_VERSION = 3

export const DEFAULT_INTERACTION_NARRATIVE_EVENT = 'interaction:reaction'

/** 行动→感知→反应回环防护默认值 */
export const MAX_CAUSAL_DEPTH = 3
export const MAX_CAUSAL_CHAIN = 8
export const REACTION_COOLDOWN_MINUTES = 10

export type InteractionSituationType = SituationType
export type InteractionSituationRef = SituationRef

export type InteractionDecisionDetail = 'summary' | 'full'

export interface InteractionQueryOptions {
  /** trace 详略：summary 不构造 evidence 字符串（后台批量用）；默认 full */
  detail?: InteractionDecisionDetail
}

/** 规则包情境匹配条件；各字段条件全部满足才命中（AND），缺省 = 匹配任意 */
export interface InteractionRulePackMatch {
  kinds?: string[]
  facetsAll?: string[]
  facetsAny?: string[]
  /** 任一 actor 的意图命中 */
  intents?: EventIntent[]
  /** 任一 actor 的角色命中 */
  roles?: string[]
  /** 主张类情境（claim/deception）的真值命中 */
  claimTruths?: PropositionTruth[]
}

/** 归一化考虑项：有 range → clamp01 归一化；无 range → 原始值×权重（简写表编译用） */
export interface InteractionConsideration {
  source: string
  weight: number
  range?: ScoreRange
  when?: string
}

/** 条件分数修正：when 满足时先累加 add、再累乘 mul（同一 modifier 两者可同时写） */
export interface InteractionScoreModifier {
  when?: string
  add?: number
  mul?: number
}

export type InteractionTargetingMode = 'self' | 'single' | 'all'
export type InteractionTargetAggregate = 'max' | 'mean' | 'min' | 'sum'

export interface InteractionTargeting {
  mode: InteractionTargetingMode
  /** 仅在 mode='all' 生效；默认 max */
  aggregate?: InteractionTargetAggregate
  /** 每目标作用域条件（situation.self=行动者、situation.other=目标，dim/provider 按目标画像） */
  when?: string
}

/** 行动结果事实配置：决定行动记录的 EventFact 形状与可感知性 */
export interface InteractionOutcome {
  /** 默认 'action' */
  kind?: string
  /** 默认 ['action', <actionId>] */
  facets?: string[]
  /** private=不可被他人观察；present=同地点他人可感知；public=任意可观察；secret=隐藏 */
  visibility?: 'private' | 'present' | 'public' | 'secret'
  perception?: { difficulty?: number }
  payload?: Record<string, unknown>
  results?: Record<string, unknown>
  /** 行动被感知时向观察者揭示的行动者知识（通用推断，不针对具体 action id） */
  reveals?: {
    /** 行动公开暴露了行动者知道源事件（sourceEvent） */
    sourceEvent?: boolean
  }
}

export interface InteractionActionRule {
  label?: string
  /** 执行器 id：内置通用执行器（wait_for_target / share_information）或插件注册的执行器 */
  executor: string
  base?: number
  threshold?: number
  enabled?: boolean
  /** 行动资格条件（subject/situation 级；未通过 → 不进入行动空间，记入 trace.rejectedActions） */
  when?: string
  targeting?: InteractionTargeting
  outcome?: InteractionOutcome
  /** 线性简写：引用 evaluation.toml 的评价维度（原始值×权重） */
  dimensions?: Record<string, number>
  /** 线性简写：引用 trait.toml 的语义角色（原始值×权重） */
  traits?: Record<string, number>
  /** 线性简写：上下文键 `<providerId>.<field>`（原始值×权重） */
  context?: Record<string, number>
  /** 归一化考虑项（可带 range/when） */
  considerations?: InteractionConsideration[]
  /** 条件分数修正（add/mul） */
  modifiers?: InteractionScoreModifier[]
  /** 稳定结果键（行动执行结果里回显，供调用方/叙事/任务识别结果） */
  resultKeys?: string[]
  /** 行动完成时输出的叙事事件 id，默认 `interaction:reaction` */
  narrativeEvent?: string
}

export interface InteractionRulePack {
  label?: string
  /** 支持的联合情境类型（非空） */
  situations: InteractionSituationType[]
  match?: InteractionRulePackMatch
  enabled?: boolean
  /** 规则包资格条件（纯作用域条件；未通过 → 整包不适用，记入 trace.rejectedPacks） */
  when?: string
  actions: Record<string, InteractionActionRule>
}

export interface InteractionDefinitions {
  schemaVersion: number
  rulePacks: Record<string, InteractionRulePack>
}

export interface InteractionQueryInput {
  situation: InteractionSituationRef
  characterId: string
  /** 显式指定参与评价/行动目标的 counterpart；省略 = 由情境参与者推导全部其他角色 */
  counterpartIds?: string[]
  /** 调用方提供的额外 provider 字段值（仅非内置路径；按 `<providerId>.<field>` 键） */
  contextValues?: Record<string, number>
}

export interface InteractionNarrativeContract {
  event: string
  /** 内核固定提供的叙事参数名 */
  params: string[]
}

export interface InteractionTargetBreakdown {
  targetId: string
  score: number
  threshold: number
  available: boolean
  breakdown: ScoreBreakdown
  /** full trace 时的目标级分项证据；summary 时为空数组 */
  evidence: string[]
}

export interface InteractionActionOption {
  actionId: string
  rulePackId: string
  label: string
  executor: string
  score: number
  threshold: number
  available: boolean
  breakdown: ScoreBreakdown
  /** full trace 时的可读分项证据；summary 时为空数组 */
  evidence: string[]
  /** 该选项选中的目标（self 模式为 []；single 为最佳/唯一目标；all 为全部合格目标） */
  targetIds: string[]
  /** 每目标独立评分分解（self 时为空） */
  targets: InteractionTargetBreakdown[]
  resultKeys: string[]
  narrative: InteractionNarrativeContract
}

export interface InteractionRejectedEntry {
  packId: string
  actionId?: string
  targetId?: string
  reason: 'disabled' | 'guard' | 'missing_input' | 'target_guard' | 'target_missing_input'
  expression?: string
  missing?: string[]
}

export interface InteractionCounterpartAppraisal {
  counterpartId: string
  profile: EvaluationProfile
  known: boolean
}

export interface InteractionAppraisal {
  situation: InteractionSituationRef
  situationSnapshot: SituationSnapshot
  characterId: string
  /** 角色是否实际知晓该情境（信念门控在 execute / 内核执行时强制执行） */
  known: boolean
  /** 无 counterpart 的主体基础画像 */
  profile: EvaluationProfile
  /** 每个 target 的独立评价画像与知晓标志 */
  counterparts: InteractionCounterpartAppraisal[]
  trace: {
    situationSnapshot: SituationSnapshot
  }
}

export interface InteractionRecommendation {
  actionId: string
  targetIds: string[]
}

export interface InteractionDecision {
  appraisal: InteractionAppraisal
  options: InteractionActionOption[]
  recommended: InteractionRecommendation | null
  trace: {
    /** 行动求解过程中解析缺失的输入来源（去重） */
    missingContexts: string[]
    rejectedPacks: InteractionRejectedEntry[]
    rejectedActions: InteractionRejectedEntry[]
    detail: InteractionDecisionDetail
  }
}

export interface InteractionExecuteInput {
  situation: InteractionSituationRef
  characterId: string
  actionId: string
  /** 可选显式目标；省略时采用决策选项的 targetIds */
  targetIds?: string[]
  /** 调用方提供的额外 provider 字段值；执行时重算决策必须与查询时一致 */
  contextValues?: Record<string, number>
}

export type InteractionExecuteResult =
  | { status: 'done'; actionId: string; targetIds: string[]; actionEvent: EventFact }
  | { status: 'waiting'; actionId: string; targetIds: string[]; pending: PendingReaction }
  | { status: 'cancelled'; actionId: string; targetIds: string[] }

export type InteractionClaim = ClaimPayload
export type InteractionOffer = OfferPayload
export type InteractionThreat = ThreatPayload
export type InteractionDeception = DeceptionPayload

export interface InteractionAttemptInput {
  /** 行动者；省略时取当前玩家 */
  actorId?: string
  /** 事实 kind（如 exposure / threat / interaction） */
  kind: string
  summary: string
  /** 潜在观察者；省略时取行动者同地点的其他角色（并总是包含显式 targetIds） */
  observers?: string[]
  /** 显式目标（角色 id 列表）；写入 actors[role=target] 并加入感知候选 */
  targetIds?: string[]
  /** 感知难度 0..100，默认读取 perception/default 50 */
  difficulty?: number
  /** 反应机会延迟（游戏分钟），默认 30 */
  reactionDelayMinutes?: number
  intent?: EventIntent
  facets?: string[]
  intensity?: number
  taboo?: number
  constraints?: Record<string, EventConstraints>
  /** 通用结构化 payload（与 claim/offer/threat/deception 合并） */
  payload?: Record<string, unknown>
  results?: Record<string, unknown>
  /** 情境类型标注；省略时由 payload 推断 */
  situationType?: InteractionSituationType
  /** 行动携带的主张（可为假） */
  claim?: InteractionClaim
  offer?: InteractionOffer
  threat?: InteractionThreat
  deception?: InteractionDeception
  relatedEventIds?: string[]
}

export interface InteractionAttemptResult {
  event: EventFact
  perceivedBy: string[]
  scheduledReactionIds: string[]
}

export interface InteractionIngestInput {
  eventId: string
  observers?: string[]
  reactionDelayMinutes?: number
  situationType?: InteractionSituationType
}

export interface PendingReaction {
  id: string
  characterId: string
  sourceEventId: string
  targetIds: string[]
  situationType: InteractionSituationType
  dueAt: number
  reactionDelayMinutes: number
  /** 到期并选定后写入；null = 尚未选择 */
  actionId: string | null
  rootEventId: string
  causalDepth: number
  createdAt: number
  /** 调用方提供的额外 provider 字段值；延迟处理时需与创建时保持一致 */
  contextValues?: Record<string, number>
}

export interface PendingReactionFilter {
  characterId?: string
  sourceEventId?: string
}

export interface ScheduleReactionInput {
  characterId: string
  sourceEventId: string
  targetIds: string[]
  situationType?: InteractionSituationType
  dueAt: number
  reactionDelayMinutes: number
  rootEventId?: string
  causalDepth?: number
  createdAt: number
  contextValues?: Record<string, number>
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
  playerCanObserve(actorId: string, targetIds: string[]): boolean
  hasBelief(eventId: string, charId: string): boolean
  learnEvent(input: LearnEventInput): void
  hasPending(characterId: string, sourceEventId: string): boolean
  /** 经循环防护后创建/返回 null（被深度/冷却/去重拦截） */
  scheduleReaction(input: ScheduleReactionInput): PendingReaction | null
}

export interface InteractionActionContext {
  actionId: string
  rule: InteractionActionRule
  pending: Readonly<PendingReaction>
  actorId: string
  targetIds: string[]
  primaryTargetId: string | null
  sourceEvent: EventFact
  situation: SituationSnapshot
  /** 主体基础画像（counterpartId=null） */
  profile: EvaluationProfile
  /** 按目标 id 索引的独立画像 */
  targetProfiles: Record<string, EvaluationProfile>
  now: number
  services: InteractionActionServices
}

export type InteractionExecutorResult =
  | { status: 'wait' }
  | { status: 'cancel' }
  | {
      status: 'done'
      /** 不填时沿用上下文的 targetIds */
      targetIds?: string[]
      summary?: string
      results?: Record<string, unknown>
      payload?: Record<string, unknown>
      /** false = 只记录行动事实，不输出可见叙事 */
      narrate?: boolean
      narrativeParams?: Record<string, unknown>
    }

export type InteractionActionExecutor = (
  context: InteractionActionContext,
) => InteractionExecutorResult | Promise<InteractionExecutorResult>
