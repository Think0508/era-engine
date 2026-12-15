export interface StakeRoleRule {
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
  roles: Record<string, StakeRoleRule>
}

/** 关系系统提供的输入：A→B 的轴值与 active 显式角色 ID。 */
export interface StakeRelationInput {
  values: Record<string, number>
  roles: string[]
}

export interface StakeProfile {
  romantic: number
  sexual: number
  partner: number
  exclusiveExpectation: number
  investment: number
  confidence: number
  evidence: string[]
  roles: string[]
}
