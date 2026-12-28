import fs from 'node:fs'
import path from 'node:path'
import { conditionEngine } from '../../src/core/condition-engine'
import type { RawTomlMap } from '../../src/core/mod-types'
import { MapCatalog } from '../../src/plugins/map-system/catalog'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { NavigationGraph } from '../../src/plugins/map-system/graph'
import { loadMoveConfig } from '../../src/plugins/map-system/load'
import type { CompileResult, MapDiagnostic } from '../../src/plugins/map-system/model'
import { DEFAULT_MOVE_CONFIG } from '../../src/plugins/map-system/types'
import { validateMapPremises } from '../../src/plugins/map-system/validate'

export interface LoadedModMap {
  modName: string
  rawTomlMap: RawTomlMap
  result: CompileResult
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const DEFAULT_MOVE_PATH = '/src/plugins/map-system/data/default/move.toml'

function walkMapFiles(dir: string, prefix: string, out: Record<string, string>): void {
  if (!fs.existsSync(dir)) return
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      walkMapFiles(full, rel, out)
    } else if (entry.isFile()) {
      if (entry.name.endsWith('.toml')) {
        out[rel] = fs.readFileSync(full, 'utf8')
      } else if (rel.startsWith('layout/') && entry.name.endsWith('.json')) {
        // 旧布局 JSON 保留原始路径交给 compileMap 报旧路径 error，与运行时加载一致，不在此解析。
        out[rel] = fs.readFileSync(full, 'utf8')
      }
    }
  }
}

function singleLineError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/\s*\r?\n\s*/g, ' ').trim()
}

function failureResult(diagnostic: MapDiagnostic): CompileResult {
  return {
    map: {
      catalog: new MapCatalog([]),
      graph: new NavigationGraph([]),
      layouts: new Map(),
    },
    diagnostics: [diagnostic],
  }
}

export function collectModMaps(rootDir: string): LoadedModMap[] {
  const modsDir = path.join(rootDir, 'mods')
  if (!fs.existsSync(modsDir)) return []
  const defaultMovePath = path.join(rootDir, 'src', 'plugins', 'map-system', 'data', 'default', 'move.toml')
  const defaultMove = fs.existsSync(defaultMovePath) ? fs.readFileSync(defaultMovePath, 'utf8') : null
  const result: LoadedModMap[] = []
  const modDirs = fs.readdirSync(modsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => compareText(a.name, b.name))
  for (const modEntry of modDirs) {
    const modName = modEntry.name
    const rawTomlMap: RawTomlMap = {}
    try {
      const collected: Record<string, string> = {}
      walkMapFiles(path.join(modsDir, modName, 'maps'), '', collected)
      if (Object.keys(collected).length === 0) continue
      if (defaultMove !== null) rawTomlMap[DEFAULT_MOVE_PATH] = defaultMove
      for (const [rel, content] of Object.entries(collected).sort(([a], [b]) => compareText(a, b))) {
        rawTomlMap[`/mods/${modName}/maps/${rel}`] = content
      }
      const movePath = path.join(modsDir, modName, 'definitions', 'move.toml')
      if (fs.existsSync(movePath)) {
        rawTomlMap[`/mods/${modName}/definitions/move.toml`] = fs.readFileSync(movePath, 'utf8')
      }
      const extraDiagnostics: MapDiagnostic[] = []
      let moveConfig = DEFAULT_MOVE_CONFIG
      try {
        moveConfig = loadMoveConfig(rawTomlMap, modName)
      } catch (error) {
        extraDiagnostics.push({
          severity: 'error',
          file: `/mods/${modName}/definitions/move.toml`,
          path: 'move',
          message: `move.toml 配置无效：${singleLineError(error)}`,
          suggestion: '修正 definitions/move.toml 的 [move] 段：仅保留 edge_default_time_cost 并改为 >= 0 的整数',
        })
      }
      const compiled = compileMap(rawTomlMap, modName, {
        defaultEdgeTimeCost: moveConfig.edge_default_time_cost,
        validateCondition: (expression) => {
          const check = validateNavigationCondition(expression)
          return {
            ok: check.ok,
            message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
            suggestion: '使用 traveler/origin/destination/game.time/player 条件字段',
          }
        },
      })
      const premiseDiagnostics = validateMapPremises(
        compiled.map,
        new Set(conditionEngine.getRegisteredPremiseIds()),
      )
      result.push({
        modName,
        rawTomlMap,
        result: {
          map: compiled.map,
          diagnostics: [...extraDiagnostics, ...compiled.diagnostics, ...premiseDiagnostics],
        },
      })
    } catch (error) {
      result.push({
        modName,
        rawTomlMap,
        result: failureResult({
          severity: 'error',
          file: `/mods/${modName}`,
          path: 'maps',
          message: `收集模组地图失败：${singleLineError(error)}`,
          suggestion: `检查 mods/${modName}/maps 目录与 definitions/move.toml 的读取权限和内容格式`,
        }),
      })
    }
  }
  return result
}
