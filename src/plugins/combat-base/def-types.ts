// 战斗效果库条目的 schema（owner: combat-base）。
// 2026-12-10 从 src/core/mod-types.ts 迁出：定义类型跟着拥有它的战斗系统走。

// ── 战斗效果定义库（战斗规则集插件消费；core 仅作通用数据桶）──
// definitions/battle-effects.toml 的 [effects.xxx] 条目；插件默认层 + mod 层 deepMerge。
// 战斗本地管线（combat-base 相位）消费；语义（delivery/settle/action/stat…）由战斗插件校验。
//
// 契约 v4.0（2026-09）：一个效果 = 库定义（这里）+ 技能引用（abilities[].battle_effects 的
// { effect = "名", 参数… }）。技能只覆盖参数白名单，结构字段一律以库定义为准。
// 解析实现见 src/plugins/combat-base/effect-entry.ts（类型同源，勿另立一份）。
export type EffectTarget = 'self' | 'enemy' | 'ally' | 'all_enemies' | 'all_allies'

export interface BattleEffectDef {
  name?: string
  description?: string
  /** zone = 驻留（挂到身上，按 settle 结算）；instant = 就地执行。缺省 instant */
  delivery?: 'zone' | 'instant'
  /** zone：结算动作；instant：执行动作 */
  action: string
  /** 动作专用参数（不参与通用求值；由动作自己解释，如 dispel 的 effect_ids） */
  action_args?: Record<string, any>
  /** instant 专用：发生相位（turn_start/on_hit/attack_end/action_end/death…） */
  trigger?: string
  /** zone 专用：驻留期间的结算相位；省略 = 常驻修正条目（modify_stat/modify_channel 直接进聚合） */
  settle?: string
  /** zone 专用：何时施加（缺省按 target 推导：enemy→on_hit、self/ally→on_use） */
  apply_at?: string
  /** zone 专用：施加器名（缺省 = 直接挂载）；如 毒=apply_poison、火毒寒毒=apply_element */
  apply?: string
  /** zone 专用：施加器参数 */
  apply_args?: Record<string, any>
  /** 作用对象：self/enemy/ally = 单体；all_enemies/all_allies = 全体（多目标按目标逐个执行） */
  target?: EffectTarget
  /** 触发几率默认值 0–1（技能行 chance 可覆盖；zone 型在施加时掷一次） */
  chance?: number
  /** 持续：回合数 / {turns:N} / "battle"（本场）/ "permanent"（结束回写实体）；zone 缺省 5 回合 */
  duration?: number | { turns: number } | 'battle' | 'permanent'
  /** buff/debuff/neutral——乘势等按敌方是否存在 debuff 判定的依据 */
  category?: 'buff' | 'debuff' | 'neutral'
  /** 重复施加时的合并策略：refresh（只刷时长）/ stack（层数累加）/ strongest（取高层数） */
  merge?: 'refresh' | 'stack' | 'strongest'
  max_stack?: number
  /** 数值：数字（固定数）/ {flat, percent}（比例+固定）/ {set}（覆盖基准，仅通道） */
  value?: number | { flat?: number; percent?: number; set?: number }
  /** 每层乘性增量：value × (1 + growth × (层数−1))；缺省 0 */
  growth?: number
  /** modify_stat 的目标统计：hit_bonus/dodge_bonus/crit_rate（吃 flat 点数）/
   *  crit_mul/damage_out/damage_in/defense_mult（吃 percent 倍率） */
  stat?: string
  /** modify_channel 用：公式中间量通道名（语义由战斗插件注册的通道解释） */
  channel?: string
  /** modify_attribute 用：要修正的角色属性名（必须在 mod.attributes 里定义；
   *  落点 = 属性有效值层的运行时修正清单，战斗结束按 combat: 前缀清除） */
  attr?: string
  /** 层数→显示名（缺省 "名字 x层"） */
  level_names?: string[]
  /** 参数在 UI 里的中文标签覆盖（只写要改的） */
  param_labels?: Record<string, string>
  /** counter/cancel 类效果反制时使用的技能 id（缺省 = 默认攻击） */
  skill?: string
  /** extra_attack（追击）用：每次行动最多追加几次（缺省 1；0 = 不限） */
  max_per_action?: number
  /** 同相位结算序——取消类必须高于反震等（如 cancel=10, reflect=0） */
  priority?: number
  /** 战斗条件（本场内置字面量：target_has_debuff/target_has_buff/self_has_debuff/self_has_buff） */
  condition?: string
  /** 触发次数（如神照经 1 次/场、封穴触发一次即消）；省略 = 无限 */
  uses?: number
  /** 只在施展该技能（技能 id）时参与 */
  when_skill?: string
  /** 只在施展带该标签的技能时参与（需要相位上下文；常驻修正不支持） */
  when_tag?: string
  /** 只在施展该系别的技能时参与（如 刀剑；需要相位上下文；常驻修正不支持） */
  when_category?: string
  /** 同上，多系别任一匹配（如 ["拳法", "掌法", "指腿"]） */
  when_categories?: string[]
  /** 仅在技能等级 ≥ min_level 时参与（技能效果解锁） */
  min_level?: number
}

