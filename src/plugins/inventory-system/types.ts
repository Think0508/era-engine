// 物品定义 schema（owner: inventory-system）。
// 2026-12-10 从 src/core/mod-types.ts 迁出。

export interface EquipmentSlot {
  id: string
  name: string
  category: string
  // 注释：H 中是否可脱
  removable?: boolean
  // 注释：精液容量
  semen_capacity?: number
}

// 注释：物品定义
export interface ItemDef {
  id: string
  name: string
  type: string          // 五枚举：consumable|equipment|tool|material|key
  stackable: boolean
  effects?: any[]       // 使用效果（consumable 类）
  attack_bonus?: number
  defense_bonus?: number
  // 2026-08-12 schema 定稿新增（grill Q2/Q8 + erArk 字段）：
  use?: string | string[]   // 使用类别（self/target/equip/gift/key/h_drug/...插件可扩展，useRegistry 注册）
  consume?: boolean         // 默认 true：使用后扣 1；false = 非消耗品
  tags?: string[]           // 弹性分类（drug/alcohol/weapon/...自由扩展）
  price?: number            // erArk 字段：商店后续用
  level?: number            // 等级/品级
  time_cost?: number        // 使用耗时（分钟）
  description?: string      // 描述（erArk info）
  body_slot?: number        // 身体物品槽位（≥0 时必须声明 body_auto_remove）
  body_auto_remove?: string // manual/h_end/expiry——body_slot≥0 时必填（加载校验）
  [key: string]: any        // 各 type 可扩展字段
  // 注释：秘籍载体（2026-09-23 秘籍-技能系统）——**持有即解锁修炼该秘籍**，并决定可练到的层数上限。
  // 完整本只写 manual（cap 缺省 = 该秘籍的 max_layer）；残本写 cap（如九阴人皮 cap = 5）。
  // 同一个秘籍 ID 可以对应多个载体物品（人皮/上卷/完整本/总纲），上限取持有者的最大值。
  manual_access?: { manual: string; cap?: number }
}
