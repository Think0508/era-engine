// move.toml 加载（owner: map-system）。
// 2026-12-10 从 core/mod-parse/world-config.ts 迁出：core 只提供 definition-registry 与加载阶段。
import { getDefinition } from '../../core/definition-registry'
import { createLoadMerged } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import { DEFAULT_MOVE_CONFIG } from './types'
import type { MoveConfig } from './types'

/** 插件默认层 + mod override；部分字段缺失时保留内置默认（否则时间代价 NaN）。 */
export function loadMoveConfig(rawTomlMap: RawTomlMap, modName: string): MoveConfig {
  const data = createLoadMerged(rawTomlMap, modName)<Partial<MoveConfig>>('move.toml', 'move')
  return { ...DEFAULT_MOVE_CONFIG, ...(data ?? {}) }
}

export function getMoveConfig(): MoveConfig {
  return getDefinition<MoveConfig>('move_config') ?? DEFAULT_MOVE_CONFIG
}
