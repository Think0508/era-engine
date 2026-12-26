// 地图移动配置 schema（owner: map-system）。
// 2026-12-10 从 src/core/types.ts 迁出。

export interface MoveConfig {
  edge_default_time_cost: number
}

/** 插件默认（move.toml 未配置时使用）。 */
export const DEFAULT_MOVE_CONFIG: MoveConfig = {
  edge_default_time_cost: 10,
}
