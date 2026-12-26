// 旧 map API 的临时门面（owner: map-system）。
// 只委托 CompiledMap.catalog / graph 与 planRoute；不读取 mod.locations / mod.graph / mod.layouts。
// 下一子计划迁移消费者后删除，不新增兼容字段。
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import { narrativeLog } from '../../core/narrative-log'
import type { LocationData } from '../../core/types'
import { createNavigationConditionContext } from './conditions'
import { getMapWorld } from './load'
import type { CompiledMap, MapNodeDef, PlaceDef, RegionDef } from './model'
import { createNavigationRuntime, planRoute } from './navigation'

interface ReachableLocation {
  target: string
  name: string
  time_cost: number
  via: 'graph'
}

interface LegacyMapLayoutClickZone {
  x: number
  y: number
  w: number
  h: number
}

interface LegacyMapLayoutNode {
  id: string
  x: number
  y: number
  w: number
  h: number
  clickZones: LegacyMapLayoutClickZone[]
  zoom: [number, number]
}

interface LegacyMapLayoutEdge {
  from: string
  to: string
  path: { x: number; y: number }[]
  zoom: [number, number]
}

interface LegacyMapLayout {
  version: number
  background?: string
  nodes: LegacyMapLayoutNode[]
  edges: LegacyMapLayoutEdge[]
  subMaps: Record<string, string>
  zoomLevels: number
}

function toLegacyLocationView(node: PlaceDef | RegionDef): LocationData {
  if (node.kind === 'place') {
    return {
      id: node.id,
      name: node.name,
      parent: node.parent,
      type: node.type,
      tags: [...node.tags],
    }
  }
  return {
    id: node.id,
    name: node.name,
    parent: node.parent,
    type: node.type ?? 'region',
    tags: [...node.tags],
  }
}

function requireWorld(): CompiledMap {
  const world = getMapWorld()
  if (!world) throw new Error('map-system 未加载 map_world 定义')
  return world
}

function legacyLayoutFor(world: CompiledMap, layoutId: string): LegacyMapLayout | null {
  const layout = world.layouts.get(layoutId)
  if (!layout) return null
  const fallbackZoom = (): [number, number] => [1, layout.zoomLevels]
  const nodes: LegacyMapLayoutNode[] = layout.nodes.map(node => ({
    id: node.place,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
    clickZones: [],
    zoom: node.zoom ? [node.zoom[0], node.zoom[1]] : fallbackZoom(),
  }))
  const edges: LegacyMapLayoutEdge[] = []
  for (const link of layout.links) {
    const edge = world.graph.getEdge(link.edge)
    if (!edge) continue
    edges.push({
      from: edge.from,
      to: edge.to,
      path: link.points.map(point => ({ x: point.x, y: point.y })),
      zoom: link.zoom ? [link.zoom[0], link.zoom[1]] : fallbackZoom(),
    })
  }
  return {
    version: 1,
    ...(layout.background !== undefined ? { background: layout.background } : {}),
    nodes,
    edges,
    subMaps: {},
    zoomLevels: layout.zoomLevels,
  }
}

function getLegacyLayout(locationId?: string): { layout: LegacyMapLayout; parentId: string } | null {
  const world = getMapWorld()
  if (!world) return null
  const id = locationId ?? gameContext.getContext().location?.id
  if (!id) return null
  const seen = new Set<string>()
  let currentId: string | null = id
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId)
    const layout = legacyLayoutFor(world, currentId)
    if (layout) return { layout, parentId: currentId }
    const node: MapNodeDef | null = world.catalog.getNode(currentId)
    currentId = node?.parent ?? null
  }
  return null
}

async function legacyMoveTo(targetLocationId: string): Promise<void> {
  const loc = gameContext.getContext().location
  if (!loc) return

  const world = getMapWorld()
  const base = gameContext.getContext()
  const plan = world
    ? planRoute(world, {
      actorId: base.player?.id ?? '',
      from: loc.id,
      target: targetLocationId,
      atMinutes: gameTimeToTotalMinutes(base.time),
    }, createNavigationRuntime())
    : null
  if (
    !world
    || !plan
    || !plan.ok
    || plan.legs.length !== 1
    || plan.destination !== targetLocationId
  ) {
    throw new Error(`moveTo 失败：从 '${loc.id}' 无法到达 '${targetLocationId}'`)
  }
  const timeCost = plan.legs[0].timeCost

  // 注释：时停集成（可选——h-time-stop 未启用/出错 → 普通移动；h-core judge_check 同款模式）
  // 时停中/自动时停移动开关开 → 瞬移（不推进时间）；返回 teleport 时本函数直接完成移动
  let tsMode: { mode: 'teleport' | 'normal'; cost: number } | null
  try {
    tsMode = await apiSystem.call('h-time-stop', 'moveStart', timeCost)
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

  const targetName = world.catalog.getPlace(targetLocationId)?.name ?? targetLocationId
  narrativeLog.write(`你前往${targetName}...`, 'movement', 'map-system')
  await gameContext.moveTo(targetLocationId, timeCost)
  // 注释：玩家移动后 current_location 必须同步（读档恢复地点错位/同地点判定失真）
  const playerId = gameContext.getContext().player?.id
  if (playerId) {
    const player = entitySystem.get('character', playerId) as any
    if (player) player.current_location = targetLocationId
  }
}

function getReachable(locationId?: string): ReachableLocation[] {
  const world = getMapWorld()
  if (!world) return []
  const fromId = locationId ?? gameContext.getContext().location?.id
  if (!fromId) return []
  const from = world.catalog.getPlace(fromId)
  if (!from) return []
  const runtime = createNavigationRuntime()
  const base = runtime.getBaseContext()
  const atMinutes = gameTimeToTotalMinutes(base.time)
  const traveler = runtime.getTraveler(base.player?.id ?? '')
  const byTarget = new Map<string, { edgeId: string; item: ReachableLocation }>()
  for (const edge of world.graph.outgoing(fromId)) {
    const to = world.catalog.getPlace(edge.to)
    if (!to) continue
    const ctx = createNavigationConditionContext({ base, traveler, origin: from, destination: to, atMinutes })
    if (edge.condition && !runtime.evaluateCondition(edge.condition, ctx)) continue
    if (to.accessCondition && !runtime.evaluateCondition(to.accessCondition, ctx)) continue
    const prev = byTarget.get(to.id)
    if (!prev || edge.timeCost < prev.item.time_cost) {
      byTarget.set(to.id, {
        edgeId: edge.id,
        item: { target: to.id, name: to.name, time_cost: edge.timeCost, via: 'graph' },
      })
    }
  }
  return [...byTarget.values()].map(v => v.item)
}

function findPath(fromId: string, toId: string): { path: string[]; total_minutes: number } | null {
  const world = getMapWorld()
  if (!world) return null
  const base = gameContext.getContext()
  const plan = planRoute(world, {
    actorId: base.player?.id ?? '',
    from: fromId,
    target: toId,
    atMinutes: gameTimeToTotalMinutes(base.time),
  }, createNavigationRuntime())
  if (!plan.ok) return null
  return { path: [fromId, ...plan.legs.map(l => l.to)], total_minutes: plan.totalMinutes }
}

/** 临时旧 map API 门面；下一子计划移除。 */
export function createLegacyMapApi(): Record<string, Function> {
  return {
    getCurrentLocation: () => gameContext.getContext().location,
    getReachable,
    findPath,
    getChildren: (locationId: string) => requireWorld().catalog.childrenOf(locationId).map(toLegacyLocationView),
    getAncestors: (locationId: string) => requireWorld().catalog.ancestorsOf(locationId).map(toLegacyLocationView),
    getLocation: (locationId: string) => {
      const place = getMapWorld()?.catalog.getPlace(locationId)
      return place ? toLegacyLocationView(place) : null
    },
    hasTag: (locationId: string, tag: string) => getMapWorld()?.catalog.getPlace(locationId)?.tags.includes(tag) ?? false,
    getMapLayout: (locationId?: string) => getLegacyLayout(locationId),
    moveTo: legacyMoveTo,
  }
}
