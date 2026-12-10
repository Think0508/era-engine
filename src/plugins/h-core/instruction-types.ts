// H 指令定义 schema（owner: h-core）。
// 2026-12-10 从 src/core/mod-types.ts 迁出：指令是 H 系统的数据模型，
// h-core 负责加载、注册与校验；core 只保留 commandRegistry 与定义注册表。
import type { Effect } from '../../core/effect-type-registry'

// 注释：H 指令定义（L1.6 指令复刻 schema）
export interface HInstruction {
  id: string
  label: string
  category?: string           // daily/obscenity/sex/system/arts/play/work（驱动 UI 开关行 + modes）
  sub_category?: string       // sex 子类：base/foreplay/wait_upon/insert/item/drug/sm/arts
  time_cost?: number          // 分钟；-1 = handler 自定义耗时（引擎不自动推进）
  // 注释：实时结算模式——"rest"（休息：不积累疲劳，恢复走 effects）/ "sleep"（睡眠：
  // 不积累疲劳 + 2 倍削减疲劳 + 熟睡值积累 + 体力/气力公式恢复，erArk settle_sleep）
  settle_mode?: 'rest' | 'sleep'
  // 注释：跨天推进到目标小时（0-23）——time_cost=-1 时配合使用（如睡觉到次日 6:00）。
  // 引擎按 minutesUntilHour 计算真实时长并推进（逐步发射 hour_changed/new_day 事件）
  advance_to_hour?: number
  priority?: number
  modes?: string[]
  premises?: string[]         // 前提（premiseRegistry 注册的 ID；位置前提已迁到 condition）
  condition?: string          // 条件表达式（location.tags.has_xxx 等）
  judge_base?: number         // 实行判定基准值（有判定才写）
  judge_class?: string        // 判定族名（hConfig [judge.adjustments] 表 key）
  erark_id?: string           // 迁移期追溯字段，全部批次验收后删除
  erark_behavior?: string     // 迁移期追溯字段，全部批次验收后删除
  // 迁移期追溯字段（2026-08-08 erArk 前提自动化更新）：InstructConfig.csv 的 h_mode_show_type/
  // tired_type 原始值——用于承接 erArk 后续更新（diff CSV 定位类型值变化）与
  // validateInstructionData 的"自动注入前提完整性"校验（SOP §4.1），全部批次验收后删除
  erark_h_mode_show_type?: number   // 0=全显示 1=非H显示 2=仅H内显示
  erark_tired_type?: number         // 0=无关 1=低疲劳 2=特定疲劳
  tags?: string[]             // 多标签（system:/kind:/part:）
  effects?: Effect[]
}

/** 指令文件的两类内容（同一批 TOML 文件：[effect_blocks] 复用块 + [[instructions]]）。 */
export interface InstructionDefinitions {
  instructions: HInstruction[]
  effectBlocks: Record<string, Effect>
}
