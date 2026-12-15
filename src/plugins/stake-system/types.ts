export interface StakeTypeRule {
  partner?: boolean
  exclusive?: boolean
  romantic?: boolean
  sexual?: boolean
}

export interface StakeThresholds {
  affection: number
  desire: number
}

export interface StakeDefinitions {
  values: { affection: string; desire: string }
  thresholds: StakeThresholds
  relationTypes: Record<string, StakeTypeRule>
}

export interface StakeProfile {
  romantic: number
  sexual: number
  partner: number
  exclusiveExpectation: number
  investment: number
  confidence: number
  evidence: string[]
  relationTypes: string[]
}
