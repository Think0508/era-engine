export interface DimensionRule {
  label?: string
  base?: number
  facets?: Record<string, number>
  traits?: Record<string, number>
  stake?: Record<string, number>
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
  evidence: string[]
}
