// 注释：map-system 插件——地图与移动系统
// 职责：注册 move 指令、提供 map API、MapView 渲染（interactive log entry）
// 不参与口上触发——只管移动 + 事件发射
// tags 驱动指令不属于 map-system——消费 tag 的插件自己注册

import type { PluginContext, LocationData, GameContext, Edge, MapLayout } from '../../core/types'
import { gameContext } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import { narrativeLog } from '../../core/narrative-log'
import { commandRegistry } from '../../core/command-registry'
import type { CommandDef } from '../../core/command-registry'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { registerResettable } from '../../core/runtime-registry'
import { createMapApi } from './api'
import {
  getMapWorld,
  getMoveConfig,
  loadMapWorld,
  loadMoveConfig,
  MAP_WORLD_DEFINITION,
} from './load'
import { validateMapPremises } from './validate'
import type { MoveConfig } from './types'

// 注释：game:plugins_loaded 监听器只注册一次；onEnable 在启用/重载切换时会重复执行。
let mapPluginsLoadedListener = false

interface ReachableLocation {
  target: string
  name: string
  time_cost: number
  via: 'parent' | 'child' | 'graph'
}

function getReachable(
  fromId: string,
  gc: GameContext,
  graph: Edge[],
  cfg: MoveConfig,
): ReachableLocation[] {
  const results: ReachableLocation[] = []
  const seen = new Set<string>()
  const fromLoc = entitySystem.get('location', fromId) as any as LocationData
  if (!fromLoc) return results

  // 1. Parent chain: up to parent
  if (fromLoc.parent) {
    const parent = entitySystem.get('location', fromLoc.parent) as any as LocationData
    if (parent && !seen.has(parent.id)) {
      seen.add(parent.id)
      results.push({ target: parent.id, name: parent.name, time_cost: cfg.parent_time_cost, via: 'parent' })
    }
  }

  // 2. Parent chain: down to direct children
  const allLocations = entitySystem.getAll('location')
  for (const loc of allLocations) {
    const l = loc as any as LocationData
    if (l.parent === fromId && !seen.has(l.id)) {
      seen.add(l.id)
      results.push({ target: l.id, name: l.name, time_cost: cfg.child_time_cost, via: 'child' })
    }
  }

  // 3. Graph edges
  for (const edge of graph) {
    if (edge.from === fromId && !seen.has(edge.to)) {
      if (!edge.condition || conditionEngine.evaluate(edge.condition, gc)) {
        const target = entitySystem.get('location', edge.to) as any as LocationData
        if (target) {
          seen.add(edge.to)
          results.push({ target: edge.to, name: target.name, time_cost: edge.time_cost ?? cfg.edge_default_time_cost, via: 'graph' })
        }
      }
    }
  }

  return results
}

// 注释：NPC AI 寻路（npc-ai-system 消费）——dijkstra，图 = parent 链 + graph 边
// 返回 { path（含起点不含终点? 含起点到终点）, total_minutes }；不可达 → null
// 与 getReachable 的代价规则一致：parent/child 用 moveConfig 代价，graph 边用 time_cost
function findPath(
  fromId: string,
  toId: string,
  gc: GameContext,
  graph: Edge[],
  cfg: MoveConfig,
): { path: string[]; total_minutes: number } | null {
  if (fromId === toId) return { path: [fromId], total_minutes: 0 }
  const allLocations = entitySystem.getAll('location')
  const locIds = new Set<string>(allLocations.map(l => (l as any).id))
  if (!locIds.has(fromId) || !locIds.has(toId)) return null

  // 注释：邻接表——节点 → [{to, cost}]
  const adj = new Map<string, { to: string; cost: number }[]>()
  const addEdge = (a: string, b: string, cost: number): void => {
    if (!adj.has(a)) adj.set(a, [])
    adj.get(a)!.push({ to: b, cost })
  }
  // parent/child 链（双向）
  for (const loc of allLocations) {
    const l = loc as any as LocationData
    if (l.parent) {
      addEdge(l.id, l.parent, cfg.parent_time_cost)
      addEdge(l.parent, l.id, cfg.child_time_cost)
    }
  }
  // graph 边（含条件——不满足的边不参与）
  for (const edge of graph) {
    if (!edge.condition || conditionEngine.evaluate(edge.condition, gc)) {
      addEdge(edge.from, edge.to, edge.time_cost ?? cfg.edge_default_time_cost)
    }
  }

  // 注释：dijkstra（边权全正）
  const dist = new Map<string, number>([[fromId, 0]])
  const prev = new Map<string, string>()
  const visited = new Set<string>()
  const pq: { id: string; d: number }[] = [{ id: fromId, d: 0 }]
  while (pq.length > 0) {
    pq.sort((a, b) => a.d - b.d)
    const cur = pq.shift()!
    if (visited.has(cur.id)) continue
    visited.add(cur.id)
    if (cur.id === toId) break
    for (const edge of adj.get(cur.id) ?? []) {
      if (visited.has(edge.to)) continue
      const nd = cur.d + edge.cost
      if (nd < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nd)
        prev.set(edge.to, cur.id)
        pq.push({ id: edge.to, d: nd })
      }
    }
  }
  if (!dist.has(toId)) return null
  // 注释：回溯路径
  const path: string[] = []
  let cur: string | undefined = toId
  while (cur !== undefined) {
    path.unshift(cur)
    cur = prev.get(cur)
  }
  return { path, total_minutes: dist.get(toId)! }
}

// 注释：onLoad——注册移动配置与地图世界定义 loader（定义在两阶段加载中读取）
export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:map-system',
    scopes: ['test'],
    reset: () => {
      mapPluginsLoadedListener = false
    },
  })
  registerDefinitionLoader({
    type: 'move_config',
    owner: 'map-system',
    load: (raw, _mod, modName) => loadMoveConfig(raw, modName),
  })
  registerDefinitionLoader({
    type: MAP_WORLD_DEFINITION,
    owner: 'map-system',
    load: loadMapWorld,
  })
}

// 注释：onEnable——注册 map API + move 指令
export function onEnable(ctx: PluginContext): void {
  // 注释：前提注册在所有插件 onEnable 之后才完整，延迟到 plugins_loaded 校验地图条件前提
  if (!mapPluginsLoadedListener) {
    mapPluginsLoadedListener = true
    ctx.events.on('game:plugins_loaded', () => {
      const map = getMapWorld()
      if (!map) return
      const issues = validateMapPremises(map, new Set(conditionEngine.getRegisteredPremiseIds()))
      for (const d of issues) {
        errorReporter.report({
          source: 'map-system',
          severity: d.severity,
          file: d.file,
          message: `${d.path}: ${d.message}`,
          suggestion: d.suggestion,
        })
      }
    })
  }

  // 注释：注册 map API
  ctx.api.register('map', {
    ...createMapApi(),
    // 注释：获取当前地点
    getCurrentLocation: (): LocationData | null => {
      return gameContext.getContext().location
    },
    // 注释：获取某地点的可达地点（parent/children/graph）
    getReachable: (locationId?: string): ReachableLocation[] => {
      const id = locationId ?? gameContext.getContext().location?.id
      if (!id) return []
      const gc = gameContext.getContext()
      const mod = modLoader.getMod()
      const cfg = getMoveConfig()
      return getReachable(id, gc, mod?.graph ?? [], cfg)
    },
    // 注释：NPC AI 寻路（dijkstra，parent 链 + graph 边）——不可达 → null
    findPath: (fromId: string, toId: string): { path: string[]; total_minutes: number } | null => {
      const gc = gameContext.getContext()
      const mod = modLoader.getMod()
      const cfg = getMoveConfig()
      return findPath(fromId, toId, gc, mod?.graph ?? [], cfg)
    },
    // 注释：获取子地点（parent === locationId 的地点）
    getChildren: (locationId: string): LocationData[] => {
      const result: LocationData[] = []
      const all = entitySystem.getAll('location')
      for (const loc of all) {
        if ((loc as any).parent === locationId) {
          result.push(loc as any as LocationData)
        }
      }
      return result
    },
    // 注释：获取祖先链（parent 递归向上）（audit-i 修复——原无 seen 集，
    // parent 环（A↔B）死循环卡 UI；加 visited 防护）
    getAncestors: (locationId: string): LocationData[] => {
      const result: LocationData[] = []
      const visited = new Set<string>()
      let current = entitySystem.get('location', locationId) as any as LocationData
      while (current?.parent) {
        if (visited.has(current.id)) break // 环防护
        visited.add(current.id)
        const parent = entitySystem.get('location', current.parent) as any as LocationData
        if (!parent) break
        result.push(parent)
        current = parent
      }
      return result
    },
    // 注释：获取地点数据
    getLocation: (locationId: string): LocationData | null => {
      return (entitySystem.get('location', locationId) as any as LocationData) ?? null
    },
    // 注释：检查地点是否有某 tag
    hasTag: (locationId: string, tag: string): boolean => {
      const loc = entitySystem.get('location', locationId) as any as LocationData
      return loc?.tags?.includes(tag) ?? false
    },
    // 注释：获取某地点的视觉地图 layout——沿 parent 链向上查找最近的 layout JSON
    getMapLayout: (locationId?: string): { layout: MapLayout; parentId: string } | null => {
      const mod = modLoader.getMod()
      if (!mod) return null
      const id = locationId ?? gameContext.getContext().location?.id
      if (!id) return null

      // Walk parent chain to find the nearest layout
      const seen = new Set<string>()
      let currentId: string | null = id
      while (currentId && !seen.has(currentId)) {
        seen.add(currentId)
        if (mod.layouts.has(currentId)) {
          const layout = mod.layouts.get(currentId)!
          return { layout, parentId: currentId }
        }
        const loc = mod.locations.get(currentId)
        currentId = loc?.parent ?? null
      }
      return null
    },
    // 注释：移动到目标地点——通过 getReachable 查找 time_cost，无路径则报错
    moveTo: async (targetLocationId: string): Promise<void> => {
      const loc = gameContext.getContext().location
      if (!loc) return

      const gc = gameContext.getContext()
      const mod = modLoader.getMod()
      const cfg = getMoveConfig()
      const reachable = getReachable(loc.id, gc, mod?.graph ?? [], cfg)
      const r = reachable.find(r => r.target === targetLocationId)
      if (!r) {
        throw new Error(`moveTo 失败：从 '${loc.id}' 无法到达 '${targetLocationId}'`)
      }

      // 注释：时停集成（可选——h-time-stop 未启用/出错 → 普通移动；h-core judge_check 同款模式）
      // 时停中/自动时停移动开关开 → 瞬移（不推进时间）；返回 teleport 时本函数直接完成移动
      // 2026-08-15 审计 M-4：错误不静默吞——上报（moveStart 内部 effect 有隔离，此处兜底）
      let tsMode: { mode: 'teleport' | 'normal'; cost: number } | null
      try {
        tsMode = await apiSystem.call('h-time-stop', 'moveStart', r.time_cost)
      } catch (err) {
        tsMode = null
        errorReporter.report({
          source: 'map-system',
          severity: 'warning',
          message: `时停移动检查失败，按普通移动处理：${err instanceof Error ? err.message : String(err)}`,
        })
      }
      if (tsMode?.mode === 'teleport') {
        await gameContext.moveTo(targetLocationId, 0)
        const playerId = gameContext.getContext().player?.id
        if (playerId) {
          const player = entitySystem.get('character', playerId) as any
          if (player) player.current_location = targetLocationId
        }
        return
      }

      const target = entitySystem.get('location', targetLocationId) as any as LocationData
      const targetName = target?.name ?? targetLocationId
      narrativeLog.write(`你前往${targetName}...`, 'movement', 'map-system')
      await gameContext.moveTo(targetLocationId, r.time_cost)
      // 注释：第 7 轮链路终审发现——玩家移动后 current_location 必须同步
      // （gameContext.moveTo 只改核心 location；玩家实体字段不更新会导致：
      // ① 存档恢复地点错位（save 恢复读 current_location）② NPC 同地点判定失真
      // ③ follow-system 同位置判定失效——此前玩家移动后 current_location 永远停留在旧地点）
      const playerId = gameContext.getContext().player?.id
      if (playerId) {
        const player = entitySystem.get('character', playerId) as any
        if (player) player.current_location = targetLocationId
      }
    },
  })

  // 注释：注册 move 指令（从 native-commands 移除占位）
  commandRegistry.unregister('move')
  const moveCmd: CommandDef = {
    id: 'move',
    label: '移动',
    group: 'location_commands',
    modes: ['exploration'],
    priority: 5,
    source: 'plugin:map-system',
    handler: async () => {
      const loc = gameContext.getContext().location
      if (!loc) return
      // Try to load a visual map layout
      const mod = modLoader.getMod()
      const hasLayout = mod?.layouts.has(loc.id) ?? false
      if (hasLayout) {
        await gameContext.enterMode('map')
      } else {
        // No visual layout — show text map as before
        const gc = gameContext.getContext()
        const cfg = getMoveConfig()
        const reachable = getReachable(loc.id, gc, mod?.graph ?? [], cfg)
        narrativeLog.write('地图', 'map', 'map-system', true, {
          locationId: loc.id,
          locationName: loc.name,
          locationType: loc.type,
          reachable,
        })
      }
    },
  }
  ctx.commands.register(moveCmd)
}
