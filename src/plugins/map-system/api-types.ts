// map API 的跨插件类型契约（owner: map-system）。
// 消费方通过 `import type` 引入，用 apiSystem.bindSync<MapApi>('map') 获得类型；
// MapApi 全部方法同步，不提供异步 bind；运行时仍走字符串 API，不构成插件间代码依赖。
import type { EdgeDef, MapNodeDef, PlaceDef, RegionDef } from './model'
import type { RouteQuery, RoutePlan } from './navigation'

export type { MapCatalog } from './catalog'
export type { NavigationGraph } from './graph'
export type {
  CompiledMap,
  EdgeDef,
  MapDiagnostic,
  MapLayoutDef,
  MapLayoutLinkDef,
  MapLayoutNodeDef,
  MapNodeDef,
  PlaceDef,
  RegionDef,
} from './model'
export type {
  NavigationRuntime,
  RouteLeg,
  RouteObstacle,
  RoutePlan,
  RouteQuery,
} from './navigation'

/** `apiSystem.bindSync<MapApi>('map')` 的类型；全部方法返回同步结果。 */
export interface MapApi {
  planRoute(query: RouteQuery): RoutePlan
  getPlace(id: string): PlaceDef | null
  getRegion(id: string): RegionDef | null
  getNode(id: string): MapNodeDef | null
  getNodeChildren(id: string): MapNodeDef[]
  getNodeAncestors(id: string): MapNodeDef[]
  resolvePlace(targetId: string): PlaceDef | null
  listEdgesFrom(placeId: string): readonly EdgeDef[]
}
