// h-config.toml 的数据 schema（owner: h-core）。
// 2026-12-10 从 src/core/mod-types.ts 迁出。

export interface HConfig {
  ability_lv_adjust?: number[]
  status_level_thresholds?: number[]
  favorability_thresholds?: number[]
  [key: string]: any
}
