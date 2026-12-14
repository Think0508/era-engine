export interface TraitRoleDef {
  min: number
  max: number
  /** canonical 属性名（默认直连角色属性有效值；mod 绑定可显式覆盖） */
  attr?: string
}

export interface TraitDefinitions {
  roles: Record<string, TraitRoleDef>
}
