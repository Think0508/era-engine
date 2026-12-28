// move.toml 与 map_world 定义加载（owner: map-system）。
// 2026-12-10 从 core/mod-parse/world-config.ts 迁出：core 只提供 definition-registry 与加载阶段。
// loadMapWorld 是纯定义 loader：只解析/校验并返回 CompiledMap，不修改 mod。
import { getDefinition, hasDefinitionLoadFailure } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { createLoadMerged } from '../../core/mod-parse/shared'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { compileMap } from './compile'
import { validateNavigationConditionSyntax } from './conditions'
import type { CompiledMap } from './model'
import { DEFAULT_MOVE_CONFIG } from './types'
import type { MoveConfig } from './types'

export const MAP_WORLD_DEFINITION = 'map_world'

/** move.toml 只允许 edge_default_time_cost；未知字段与非法值显式报错。 */
export function loadMoveConfig(rawTomlMap: RawTomlMap, modName: string): MoveConfig {
  const data = createLoadMerged(rawTomlMap, modName)<Record<string, unknown>>('move.toml', 'move')
  if (!data) return { ...DEFAULT_MOVE_CONFIG }
  for (const key of Object.keys(data).sort()) {
    if (key === 'edge_default_time_cost') continue
    throw new Error(
      `move.toml：未知字段 'move.${key}'（位于 mods/${modName}/definitions/move.toml 或插件默认层）\n`
      + `原因：move_config 只支持 edge_default_time_cost\n`
      + `修复建议：删除 move.${key}，仅保留 [move] edge_default_time_cost = <非负整数>`,
    )
  }
  const value = data.edge_default_time_cost
  if (value === undefined) return { ...DEFAULT_MOVE_CONFIG }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(
      `move.toml：move.edge_default_time_cost 必须是非负整数，收到 ${String(value)}\n`
      + `原因：边默认耗时必须是 >= 0 的整数（分钟）\n`
      + `修复建议：将 [move] edge_default_time_cost 改为 >= 0 的整数`,
    )
  }
  return { edge_default_time_cost: value }
}

export function getMoveConfig(): MoveConfig {
  return getDefinition<MoveConfig>('move_config') ?? DEFAULT_MOVE_CONFIG
}

export function loadMapWorld(rawTomlMap: RawTomlMap, _mod: LoadedMod, modName: string): CompiledMap {
  const loadedMoveConfig = getDefinition<MoveConfig>('move_config')
  const moveConfig = loadedMoveConfig
    ?? (hasDefinitionLoadFailure('move_config') ? { ...DEFAULT_MOVE_CONFIG } : loadMoveConfig(rawTomlMap, modName))
  const result = compileMap(rawTomlMap, modName, {
    defaultEdgeTimeCost: moveConfig.edge_default_time_cost,
    validateCondition: (expression) => {
      const check = validateNavigationConditionSyntax(expression)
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
