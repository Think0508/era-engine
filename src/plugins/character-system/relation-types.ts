// 关系定义 schema（owner: character-system）。
// 2026-12-10 从 src/core/mod-types.ts 迁出：关系类型/端对词表/关系组是角色关系系统的数据模型。
// 两个正交维度：种类（类型名，方向编码）+ 档位（正面/中立/负面 = 1/0/-1）
// kind = "sentiment"（数值型，0-100，现有好感度）/ "relation"（三档型）
// 端对（pair）承载称呼词表；类型声明 pair + side（大端/小端；对称类型省略）

export type RelationKind = 'sentiment' | 'relation'
export type RelationSide = 'big' | 'small'

export interface RelationTypeDef {
  name: string
  kind?: RelationKind          // 默认 sentiment（数值型，兼容现有）
  min?: number                 // sentiment 型：数值区间
  max?: number
  default?: number
  pair?: string                // relation 型：端对（称呼词表，pairs 段定义）
  side?: RelationSide          // relation 型：本类型是端对的哪一端（对称类型省略）
  reverse?: string             // 反向类型（默认自动=同名换端；显式覆盖）
}

// 端对词表：panel（成对名，关系面板显示）+ address（单方称呼，口上 {relation_display}）
// 端对型按 端 × 性别 运行时组合（父子/父女/母子/母女…）；对称型固定名/按自己性别
export interface RelationPairDef {
  panel?: string | { big_male: string; big_female: string; small_male: string; small_female: string }
  address?: { male: string; female: string } | { big_male: string; big_female: string; small_male: string; small_female: string }
}

// 关系组（[groups] 段，集中定义）：元素 = 类型名（字符串）或 { pair } 引用
// （{ pair } 加载时展开为引用该 pair 的所有已定义类型名）
export type RelationGroupDef = (string | { pair: string })[]

/** relations.toml 解析后的三段（groups 已展开 pair 引用）。 */
export interface RelationDefinitions {
  types: Record<string, RelationTypeDef>
  pairs: Record<string, RelationPairDef>
  groups: Record<string, string[]>
}
