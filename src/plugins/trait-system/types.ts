export interface TraitRoleDef {
  min: number
  max: number
}

export interface TraitDefinitions {
  roles: Record<string, TraitRoleDef>
}
