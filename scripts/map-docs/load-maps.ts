import fs from 'node:fs'
import path from 'node:path'
import type { RawTomlMap } from '../../src/core/mod-types'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { loadMoveConfig } from '../../src/plugins/map-system/load'
import type { CompileResult } from '../../src/plugins/map-system/model'

export interface LoadedModMap {
  modName: string
  rawTomlMap: RawTomlMap
  result: CompileResult
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const DEFAULT_MOVE_PATH = '/src/plugins/map-system/data/default/move.toml'
const DEFAULT_MOVE_TOML = '[move]\nedge_default_time_cost = 10\n'

function walkTomlFiles(dir: string, prefix: string, out: Record<string, string>): void {
  if (!fs.existsSync(dir)) return
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) walkTomlFiles(full, rel, out)
    else if (entry.isFile() && entry.name.endsWith('.toml')) out[rel] = fs.readFileSync(full, 'utf8')
  }
}

export function collectModMaps(rootDir: string): LoadedModMap[] {
  const modsDir = path.join(rootDir, 'mods')
  if (!fs.existsSync(modsDir)) return []
  const defaultMovePath = path.join(rootDir, 'src', 'plugins', 'map-system', 'data', 'default', 'move.toml')
  const defaultMove = fs.existsSync(defaultMovePath) ? fs.readFileSync(defaultMovePath, 'utf8') : DEFAULT_MOVE_TOML
  const result: LoadedModMap[] = []
  const modDirs = fs.readdirSync(modsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => compareText(a.name, b.name))
  for (const modEntry of modDirs) {
    const modName = modEntry.name
    const collected: Record<string, string> = {}
    walkTomlFiles(path.join(modsDir, modName, 'maps'), '', collected)
    if (Object.keys(collected).length === 0) continue
    const rawTomlMap: RawTomlMap = { [DEFAULT_MOVE_PATH]: defaultMove }
    for (const [rel, content] of Object.entries(collected).sort(([a], [b]) => compareText(a, b))) {
      rawTomlMap[`/mods/${modName}/maps/${rel}`] = content
    }
    const movePath = path.join(modsDir, modName, 'definitions', 'move.toml')
    if (fs.existsSync(movePath)) {
      rawTomlMap[`/mods/${modName}/definitions/move.toml`] = fs.readFileSync(movePath, 'utf8')
    }
    const move = loadMoveConfig(rawTomlMap, modName)
    const compiled = compileMap(rawTomlMap, modName, {
      defaultEdgeTimeCost: move.edge_default_time_cost,
      validateCondition: (expression) => {
        const check = validateNavigationCondition(expression)
        return {
          ok: check.ok,
          message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
          suggestion: '使用 traveler/origin/destination/game.time/player 条件字段',
        }
      },
    })
    result.push({ modName, rawTomlMap, result: compiled })
  }
  return result
}
