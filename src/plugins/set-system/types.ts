// 套装定义 schema（owner: set-system）。
// 2026-12-10 从 src/core/mod-types.ts 迁出。

export interface SetBonus {
  required_count: number
  effects?: any[]
  talent?: string       // 凑齐给的天赋
}

export interface SetDef {
  id: string
  name: string
  members: { abilities?: string[]; items?: string[]; talents?: string[] }
  bonuses: SetBonus[]
}
