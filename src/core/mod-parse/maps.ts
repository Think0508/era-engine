// 地图数据：locations（平铺 + parent）/ graph 边 / 可视 layout JSON。
import type { Edge, LocationData, MapLayout } from '../types'
import type { LoadedMod, RawTomlMap } from '../mod-types'
import { parseFile } from './shared'

export function loadMaps(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  mod.locations = loadLocations(rawTomlMap, modName)
  mod.graph = loadGraph(rawTomlMap, modName)

  // 注释：加载视觉地图 layout JSON
  const layoutPrefix = `/mods/${modName}/maps/layout/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(layoutPrefix) || !path.endsWith('.json')) continue
    const data = parseFile(path, raw) as MapLayout
    const layoutId = path.slice(layoutPrefix.length).replace(/\.json$/, '')
    mod.layouts.set(layoutId, data)
  }
}

function loadLocations(
  rawTomlMap: RawTomlMap,
  modName: string,
): Map<string, LocationData> {
  const result = new Map<string, LocationData>()
  const prefix = `/mods/${modName}/maps/locations/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw) as any
    // Support both [[locations]] array and single-object file
    const entries: any[] = data.locations ?? [data]
    for (const loc of entries) {
      if (!loc.id) {
        throw new Error(`${path}: location 缺少 id 字段`)
      }
      if (loc.parent === undefined) {
        loc.parent = null
      }
      // Silently ignore exits — new format uses parent chain + graph
      delete loc.exits
      result.set(loc.id, loc as LocationData)
    }
  }
  return result
}

function loadGraph(
  rawTomlMap: RawTomlMap,
  modName: string,
): Edge[] {
  const result: Edge[] = []
  const prefix = `/mods/${modName}/maps/graph/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw) as any
    const edges = (data.edges as Edge[]) ?? []
    for (const edge of edges) {
      if (!edge.from || !edge.to) {
        throw new Error(`${path}: edge 缺少 from 或 to 字段`)
      }
      result.push(edge)
    }
  }
  return result
}
