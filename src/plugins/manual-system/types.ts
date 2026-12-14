// 秘籍定义 schema（owner: manual-system）。
// 2026-12-10 从 src/core/mod-types.ts 迁出。
// 分层：**秘籍 = 知识**（ID 唯一、层表写全），**载体 = 物品**（item.manual_access，决定可练上限）。

export interface ManualLayerGrowth {
  attr: string                 // 目标属性（必须已在 attributes.toml 定义）
  flat?: number                // 固定成长
  range?: [number, number]     // 随机成长（闭区间；flat 与 range 至少给一个）
}

export interface ManualLayerReward {
  layer: number
  ability?: string             // 授予技能（已有则跳过；分层技能取更高层）
  talent?: string              // 授予天赋
  attributes?: { attr: string; flat: number }[]   // 属性奖励（**永久写基础值**）
}

export interface ManualLayerRequire {
  layer: number
  condition: string            // 该层附加门槛（condition 表达式；selected. = 修炼者）
}

export interface ManualDef {
  name: string
  description?: string
  tier: string                 // 品级（键须存在于 manual-tiers.toml 的 tiers）
  kind?: string                // skill（缺省）| internal | passive
  category?: string            // 武功类别（kind=skill 必填；决定每层系数成长的目标属性）
  max_layer?: number           // 知识上限（缺省 10）
  layer_growth?: ManualLayerGrowth[]     // 每层成长（不写且 kind=skill → 按品级表 coeff_bands 自动）
  layer_rewards?: ManualLayerReward[]    // 层奖励
  requires?: string            // 整本默认门槛（condition）
  layer_requires?: ManualLayerRequire[]  // 每层覆盖/附加门槛
  xp?: { base: number; ratio?: number }  // 极个别自设经验公式（缺省按品级表）
  [key: string]: any
}

/** 品级表条目（manual-tiers.toml 的 tiers.*）——数值属 mod 数据，引擎零硬编码 */
export interface ManualTierDef {
  xp_base?: number             // 纯技能秘籍第 1 层经验
  xp_base_internal?: number    // 内功秘籍第 1 层经验
  xp_base_skill?: number       // 技能第 1 级经验（技能经验曲线用）
  cost?: number                // 技能蓝耗：技能**没写 cost** 时按品级取（combat-base 的 cost 提供者消费）
  ratio?: number               // 该品级的公比（缺省 1.15）
  coeff_bands?: { from: number; to: number; min: number; max: number }[]  // 层区间 → 每次升层 roll 范围
  auto_growth?: ManualLayerGrowth[]   // 每层恒有的自动成长（如武学常识）
  [key: string]: any
}

export interface ManualTierTable {
  category_attrs?: Record<string, string>   // 武功类别 → 系数属性名（拳法 = "拳法系数"）
  tiers?: Record<string, ManualTierDef>
}

/** 秘籍系统配置（manual-config.toml 的 [manual] 段）——插件默认层提供，mod 可 override */
export interface ManualConfig {
  exp_attr?: string            // 修炼消耗的经验池属性名（默认「经验」）
  slot_attr?: string           // 可装配内功数量属性名（默认「内功位」；-1 = 无限）
  wit_attr?: string            // 用技能涨经验基准属性名（默认「悟性」）
  xp_per_wit?: number          // 每次使用技能获得的经验 = 悟性 × 该值（默认 10）
  kill_exp_divisor?: number    // 击败经验 = 敌方血量上限 / 该值（默认 10）
  first_kill_multiplier?: number  // 首杀倍率（默认 3）
}
