// move.toml 与 map_world 定义加载（owner: map-system）。
// 2026-12-10 从 core/mod-parse/world-config.ts 迁出：core 只提供 definition-registry 与加载阶段。
// loadMapWorld 是纯定义 loader：只解析/校验并返回 CompiledMap，不修改 mod。
import { getDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { createLoadMerged } from '../../core/mod-parse/shared'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'
import type { CompiledMap } from './model'
import { DEFAULT_MOVE_CONFIG } from './types'
import type { MoveConfig } from './types'

export const MAP_WORLD_DEFINITION = 'map_world'

/** 插件默认层 + mod override；部分字段缺失时保留内置默认（否则时间代价 NaN）。 */
export function loadMoveConfig(rawTomlMap: RawTomlMap, modName: string): MoveConfig {
  const data = createLoadMerged(rawTomlMap, modName)<Partial<MoveConfig>>('move.toml', 'move')
  return { ...DEFAULT_MOVE_CONFIG, ...(data ?? {}) }
}

export function getMoveConfig(): MoveConfig {
  return getDefinition<MoveConfig>('move_config') ?? DEFAULT_MOVE_CONFIG
}

export function loadMapWorld(rawTomlMap: RawTomlMap, _mod: LoadedMod, modName: string): CompiledMap {
  const moveConfig = loadMoveConfig(rawTomlMap, modName)
  const result = compileMap(rawTomlMap, modName, {
    defaultEdgeTimeCost: moveConfig.edge_default_time_cost,
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      return {
        ok: check.ok,
        message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
        suggestion: '导航条件仅使用 traveler/origin/destination/game.time/player 字段',
      }
    },
  })
  for (const d of result.diagnostics) {
    errorReporter.report({
      source: 'map-system',
      severity: d.severity,
      file: d.file,
      message: `${d.path}: ${d.message}`,
      suggestion: d.suggestion,
    })
  }
  return result.map
}

export function getMapWorld(): CompiledMap | null {
  return getDefinition<CompiledMap>(MAP_WORLD_DEFINITION) ?? null
}
