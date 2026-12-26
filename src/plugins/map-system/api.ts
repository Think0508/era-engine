// 地图公共查询 API（owner: map-system）。
// 只读查询 map_world 定义；所有方法同步返回，apiSystem.call 自动包装为 Promise。
import type { MapApi } from './api-types'
import { getMapWorld } from './load'
import { createNavigationRuntime, planRoute } from './navigation'
import type { RoutePlan, RouteQuery } from './navigation'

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
  }
}
