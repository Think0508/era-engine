export interface DimensionRule {
  label?: string
  base?: number
  facets?: Record<string, number>
  traits?: Record<string, number>
  /** 上下文权重：key 形如 `<providerId>.<field>`（如 stake.partner） */
  context?: Record<string, number>
  agency?: Record<string, number>
}

export interface EvaluationDefinitions {
  dimensions: Record<string, DimensionRule>
}

export interface EvaluationProfile {
  eventId: string
  characterId: string
  counterpartId: string | null
  dimensions: Record<string, number>
  missingTraits: string[]
  missingContexts: string[]
  evidence: string[]
}
