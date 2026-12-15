import type { SituationRef, SituationType } from '../event-fact-system/situation'

export interface EvaluationScoreModifier {
  when?: string
  add?: number
  mul?: number
}

export interface DimensionRule {
  label?: string
  base?: number
  facets?: Record<string, number>
  traits?: Record<string, number>
  /** 上下文权重：key 形如 `<providerId>.<field>`（如 stake.partner） */
  context?: Record<string, number>
  agency?: Record<string, number>
  /** 条件分数修正（纯作用域 when 条件；先累加 add 再累乘 mul） */
  modifiers?: EvaluationScoreModifier[]
}

export interface EvaluationDefinitions {
  dimensions: Record<string, DimensionRule>
}

/** 多对象评价输入：情境引用 + 评价主体 + 可选 counterpart 列表（省略 = 推导全部其他参与者；[] = 仅主体） */
export interface EvaluationSubject {
  situation: SituationRef
  characterId: string
  counterpartIds?: string[]
  /** 调用方提供的额外 provider 字段值（仅非内置路径；按 `<providerId>.<field>` 键） */
  contextValues?: Record<string, number>
}

export interface EvaluationProfile {
  situationId: string
  situationType: SituationType
  characterId: string
  counterpartId: string | null
  dimensions: Record<string, number>
  missingTraits: string[]
  missingContexts: string[]
  evidence: string[]
}

export interface EvaluationResult {
  situation: SituationRef
  characterId: string
  /** 每个 counterpart 一份独立画像（仅主体时为 counterpartId=null 的一份） */
  profiles: EvaluationProfile[]
}
