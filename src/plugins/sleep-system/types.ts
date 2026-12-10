// 睡眠配置的数据 schema（owner: sleep-system）。

export interface SleepConfig {
  /** 计划醒来时刻 [时, 分]（erArk plan_to_wake_time 默认 [6,0]）——睡觉跨天目标时刻 */
  plan_to_wake_time?: [number, number]
  /** 计划睡觉时刻 [时, 分]（erArk plan_to_sleep_time 默认 [18,0]）——睡眠窗口起点 */
  plan_to_sleep_time?: [number, number]
  /** 睡眠等级阈值（升序，LV0 起；get_sleep_level 语义：值 ≤ 阈值 → 该级，否则下一级；
   *  最后一项为封顶级。erArk Sleep_Level.csv：LV0 30 / LV1 60 / LV2 80 / LV3 100） */
  sleep_levels?: { name: string; sleep_point: number }[]
}
