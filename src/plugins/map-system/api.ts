// 地图公共查询与显式移动 API（owner: map-system）。
// 读查询只读 map_world 定义；旅行/传送委托 travel.ts 的唯一提交点。
import type { MapApi } from './api-types'
import { getMapWorld } from './load'
import type { MapLayoutDef, PlaceDef } from './model'
import { createNavigationRuntime, planRoute } from './navigation'
import type { RoutePlan, RouteQuery } from './navigation'
import { movePlayer } from './player-move'
import {
  cancelTravel,
  getPresence,
  getTravel,
  getTravelPauseState,
  leaveWorld,
  pauseTravel,
  placeActor,
  resumeTravel,
  settleActorTravel,
  settleTravel,
  startTravel,
  syncTravelPauseState,
  teleport,
} from './travel'
import type { MapLayoutView, MapLayoutViewLink, MapLayoutViewNode } from './travel-types'

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function listPlaces(filter?: { tag?: string }): readonly PlaceDef[] {
  const world = getMapWorld()
  if (!world) return []
  const tag = filter?.tag
  return [...world.catalog.placeMap.values()]
    .filter(place => tag === undefined || place.tags.includes(tag))
    .sort((a, b) => compareIds(a.id, b.id))
    .map(place => ({ ...place, tags: [...place.tags] }))
}

function toLayoutView(world: NonNullable<ReturnType<typeof getMapWorld>>, layout: MapLayoutDef): MapLayoutView {
  const nodes: MapLayoutViewNode[] = layout.nodes.map(node => ({
    place: node.place,
    name: world.catalog.getPlace(node.place)?.name ?? node.place,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
    ...(node.zoom !== undefined ? { zoom: [node.zoom[0], node.zoom[1]] as const } : {}),
  }))
  const links: MapLayoutViewLink[] = []
  for (const link of layout.links) {
    const edge = world.graph.getEdge(link.edge)
    if (!edge) continue
    links.push({
      edgeId: edge.id,
      from: edge.from,
      to: edge.to,
      points: link.points.map(point => ({ x: point.x, y: point.y })),
      ...(link.zoom !== undefined ? { zoom: [link.zoom[0], link.zoom[1]] as const } : {}),
    })
  }
  return {
    id: layout.id,
    ...(layout.background !== undefined ? { background: layout.background } : {}),
    zoomLevels: layout.zoomLevels,
    nodes,
    links,
  }
}

function getLayoutForPlace(placeId: string): MapLayoutView | null {
  const world = getMapWorld()
  if (!world) return null
  // 优先最局部（节点数最少）的布局，避免世界全图压过局部子图；同规模按 id 保证确定性。
  const layout = [...world.layouts.values()]
    .filter(candidate => candidate.nodes.some(node => node.place === placeId))
    .sort((a, b) => a.nodes.length - b.nodes.length || compareIds(a.id, b.id))[0]
  return layout ? toLayoutView(world, layout) : null
}

export function createMapApi(): MapApi {
  return {
    planRoute: (query: RouteQuery): RoutePlan => {
      const world = getMapWorld()
      if (!world) return { ok: false, reason: 'invalid_origin' }
      return planRoute(world, query, createNavigationRuntime())
    },
    getPlace: (id: string) => getMapWorld()?.catalog.getPlace(id) ?? null,
    getRegion: (id: string) => getMapWorld()?.catalog.getRegion(id) ?? null,
    getNode: (id: string) => getMapWorld()?.catalog.getNode(id) ?? null,
    getNodeChildren: (id: string) => getMapWorld()?.catalog.childrenOf(id) ?? [],
    getNodeAncestors: (id: string) => getMapWorld()?.catalog.ancestorsOf(id) ?? [],
    resolvePlace: (targetId: string) => getMapWorld()?.catalog.resolvePlace(targetId) ?? null,
    listEdgesFrom: (placeId: string) => getMapWorld()?.graph.outgoing(placeId) ?? [],
    listPlaces,
    getLayoutForPlace,
    startTravel,
    teleport,
    cancelTravel,
    settleTravel,
    settleActorTravel,
    pauseTravel,
    resumeTravel,
    syncTravelPauseState,
    getTravelPauseState,
    getTravel,
    getPresence,
    placeActor,
    leaveWorld,
    movePlayer,
  }
}
