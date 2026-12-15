// 天赋 / 能力定义 schema（owner: ability-progression）。
// 2026-12-10 从 src/core/mod-types.ts 迁出。`UpgradeNeed` 仍由 core 拥有（能力升级共用）。
import type { AttributeModSource } from '../../core/attribute-eval'
import type { UpgradeNeed } from '../../core/mod-types'

// 注释：能力升级条目（per-level，erArk AbilityUp.csv）——第 i 项 = 从 i 级升 i+1 级的需求
export interface AbilityUpgradeEntry {
  needs: UpgradeNeed[]           // 主需求（全部满足才可升）
  backup_needs?: UpgradeNeed[]   // 备选需求（主不满足时，备选全满足也可升）
}

// 注释：能力定义（能力 = 技能/被动，XP/等级/unlocks）
export interface AbilityDef {
  id: string
  name: string
  description?: string
  type: string          // active/passive
  max_level: number     // 0=无等级
  tags: string[]
  effects?: any[]
  time_cost?: number
  condition?: string
  xp_curve?: string     // linear/exponential/custom/geometric
  xp_per_level?: number | number[] | { base: number; ratio?: number }  // geometric: 对象（base/ratio）
  // 注释：能力类别（八系：拳法/掌法/指腿/刀剑/奇兵/暗毒/气功/异术；实战唯一系别，取值由战斗规则集插件校验）
  // **只用于主动技能**（type="active"）：伤害公式/可用技筛选读它；被动技能写它 = 惰性字段（加载期 warning）
  category?: string
  // 注释：**被动技能类别**（2026-09-23）——只用于 type="passive"，取值由战斗规则集插件校验：
  // 内功 / 护体 / 轻功 / 异术（与主动的 category 是两个字段，故"异术"同名不冲突）。
  // UI 的「已修炼内功/护体/轻功/异术」四栏与"按类别的加成/条件"都读它；tags 只做横切分类。
  passive_kind?: string
  // 注释：技能经验曲线的品级覆盖（manual-system 消费）——缺省 = 取其**授予秘籍中技能经验 base 最高者**
  // 的品级（品级越高 base 越大）；只有"技能不由秘籍授予"或想特意指定时才写
  xp_tier?: string
  // 注释：声明式属性修正（属性有效值层 计划二）——**拥有即生效**，per_level 按能力等级线性追加
  attribute_mods?: AttributeModSource[]
  // 注释：装配期间的属性修正（2026-09-23 秘籍-内功系统）——**存在该字段 = 可装配**（不加独立 boolean）；
  // 只在实体 `equipped_abilities` 列表里列有本能力时生效，per_level 按能力等级缩放
  equipped_mods?: AttributeModSource[]
  // 注释：外加上限逃生口（2026-09-23）——技能层数上限的依赖秘籍。一般留空：
  // 引擎从各秘籍层表**自动反向索引**（谁在几层授予了本技能 → 上限 = 那些秘籍的已修炼进度）
  capped_by?: string[]
  unlocks?: { at_level: number; ability?: string; talent?: string }[]
  // 注释：升级模式（2026-08-11 成长系统）——"xp"（缺省：gain_ability_xp 即时升级）/
  // "condition"（erArk 式：结算点按 upgrades 逐级检查 needs）
  mode?: 'xp' | 'condition'
  // 注释：是否在角色面板显示（2026-08-11）——缺省 true；display=false 的能力参与结算/
  // 条件/查询但不出现在面板（如 mod 用不到的默认能力）
  display?: boolean
  // 注释：条件升级路径（mode=condition）——第 i 项 = 从 i 级升 i+1 级；缺项 = 不可升
  upgrades?: AbilityUpgradeEntry[]
  // 注释：能力级附加判定（每级升级前都检查；erArk extra_ability_check 数据化）
  extra_needs?: UpgradeNeed[]
  // 注释：性别限定（erArk Ability.csv sex_need 原值）——-1 通用 / 0 男限定 / 1 女限定
  sex_need?: number
  [key: string]: any
}

// 注释：天赋 modifier 声明
export interface TalentModifier {
  formula: string          // judge / combat_damage / combat_channel / favorability / trust / state_change
  when_tag?: string        // 按标签过滤（如 "sword", "anal"）
  when_type?: string       // 按 type 过滤（如 "anal", "kiss"）
  when_ability?: string    // 按能力 ID 过滤（如 "降龙十八掌"）
  condition?: string       // 额外条件表达式
  plus?: number            // 每级加法值
  multiply?: number        // 每级乘法系数（如 0.05 = +5%/级）
  /** formula = "combat_channel" 用：战斗公式中间量通道名（语义由战斗插件注册的通道解释） */
  channel?: string
  /** 评价公式点（evaluation.<dim>）用：仅当事件含该 facet 时生效 */
  when_facet?: string
  /** 评价公式点用：事件含任一 facet 时生效 */
  when_facets_any?: string[]
}

// 注释：天赋自动习得条件
export interface TalentGain {
  condition?: string     // 条件表达式，满足时自动获得（gain_type 0 随时检查用）
  replace?: string       // 获得时替换已有天赋 ID（升级类天赋用）
  // 注释：获得类型（erArk TalentGain.csv gain_type）——0 随时自动 / 1 手动面板 / 2 指令绑定 /
  // 3 睡觉自动。缺省 0（向后兼容，现有 gain.condition 数据不变）
  gain_type?: number
  // 注释：语义化获得需求（erArk gain_need 转换；A/T/E/F/X 同 UpgradeNeed，无 J）
  needs?: UpgradeNeed[]
}

// 注释：天赋定义
export interface TalentDef {
  name: string
  description?: string
  max: number              // 最大等级，0=无等级
  modifiers?: TalentModifier[]
  /** 战斗效果引用（{ effect = "名", 参数… }）——结构由 combat-base 的战斗效果库解释；
   *  ability-progression 只透传，不 import 战斗插件类型。 */
  battle_effects?: Record<string, any>[]
  gain?: TalentGain
  tags?: string[]
  // 注释：声明式属性修正（属性有效值层 计划二）——持有该天赋即生效，per_level 按天赋等级线性追加。
  // ItemDef/AbilityDef 有 index signature 兜住该字段；此处显式声明，让引擎契约可见（不是 any 兜底）。
  attribute_mods?: AttributeModSource[]
  // 注释：结算修正（数据化，h-core settle/talent-adjust.ts 消费）
  // state_adjusts：状态系数加法修正（erArk chara_base_state_adjust），states=["*"]=全部状态
  // favorability_adjusts：好感/信赖系数加法修正（erArk calculation_favorability），同 group 取最大
  state_adjusts?: { states: string[]; value: number }[]
  favorability_adjusts?: { group?: string; value: number }[]
}

// 注释：宝珠定义（erArk Juel.csv id 直通；owner: ability-progression，2026-12-10 从 core 迁入）
export interface JuelDef {
  name: string
  // 注释：对应 daily_reset 参数属性名——睡眠转珠时该状态值 → 此宝珠
  status_attr?: string
}
