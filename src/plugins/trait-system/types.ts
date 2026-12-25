export interface TraitRoleDef {
  min: number
  max: number
  /** canonical 属性名（默认直连角色属性有效值；mod 绑定可显式覆盖） */
  attr?: string
}

/** 单个语义角色的采样边际（原始值尺度）。 */
export interface TraitSamplingMarginal {
  mean: number
  std: number
}

/** 个体值的相关结构：高斯 copula（潜在正态相关 + 原始尺度边际）。 */
export interface TraitSampling {
  /** 相关矩阵的行列顺序 */
  order: string[]
  traits: Record<string, TraitSamplingMarginal>
  /** order × order 的对称相关矩阵 */
  correlation: number[][]
}

export interface TraitDefinitions {
  roles: Record<string, TraitRoleDef>
  sampling?: TraitSampling
}
