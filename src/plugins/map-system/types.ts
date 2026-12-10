// 地图移动配置 schema（owner: map-system）。
// 2026-12-10 从 src/core/types.ts 迁出。

export interface MoveConfig {
  parent_time_cost: number
  child_time_cost: number
  edge_default_time_cost: number
}

/** 内置默认（move.toml 未覆盖时使用）。 */
export const DEFAULT_MOVE_CONFIG: MoveConfig = {
  parent_time_cost: 10,
  child_time_cost: 5,
  edge_default_time_cost: 10,
}
