// map API 的跨插件类型契约（owner: map-system）。
// 消费方通过 `import type` 引入：只读查询用 apiSystem.bindSync<MapApi>('map')；
// 会派发事件的旅行/传送方法为异步，运行时走字符串 API，不构成插件间代码依赖。
import type { EdgeDef, MapNodeDef, PlaceDef, RegionDef } from './model'
import type { RouteQuery, RoutePlan } from './navigation'
import type {
  CancelTravelRequest,
  CancelTravelResult,
  LeaveWorldRequest,
  LeaveWorldResult,
  MapLayoutView,
  MapPresence,
  PlaceActorRequest,
  PlaceActorResult,
  StartTravelResult,
  TeleportRequest,
  TeleportResult,
  TravelRequest,
  TravelState,
} from './travel-types'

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
export type {
  CancelTravelRequest,
  CancelTravelResult,
  LeaveWorldRequest,
  LeaveWorldResult,
  MapLayoutView,
  MapLayoutViewLink,
  MapLayoutViewNode,
  MapMoveEvent,
  MapPresence,
  MovementMethod,
  PlaceActorRequest,
  PlaceActorResult,
  StartTravelResult,
  TeleportRequest,
  TeleportResult,
  TravelFailureReason,
  TravelRequest,
  TravelState,
} from './travel-types'

export interface PlayerMoveRequest {
  target: string
  reason?: string
}

export type PlayerMoveResult =
  | { ok: true; method: 'travel'; travel: TravelState; timeCost: number; arrived: true }
  | { ok: true; method: 'teleport'; travel: null; timeCost: 0; arrived: true }
  | {
      ok: false
      reason:
        | 'no_player' | 'busy' | 'offline' | 'already_traveling'
        | 'invalid_target' | 'already_there' | 'not_adjacent'
        | 'no_route' | 'travel_paused' | 'move_failed'
    }

/** `map` API 类型；只读/无事件方法同步，旅行与传送写入方法异步。 */
export interface MapApi {
  planRoute(query: RouteQuery): RoutePlan
  getPlace(id: string): PlaceDef | null
  getRegion(id: string): RegionDef | null
  getNode(id: string): MapNodeDef | null
  getNodeChildren(id: string): MapNodeDef[]
  getNodeAncestors(id: string): MapNodeDef[]
  resolvePlace(targetId: string): PlaceDef | null
  listEdgesFrom(placeId: string): readonly EdgeDef[]
  listPlaces(filter?: { tag?: string }): readonly PlaceDef[]
  getLayoutForPlace(placeId: string): MapLayoutView | null
  startTravel(request: TravelRequest): Promise<StartTravelResult>
  teleport(request: TeleportRequest): Promise<TeleportResult>
  cancelTravel(request: CancelTravelRequest): Promise<CancelTravelResult>
  settleTravel(atMinutes?: number): Promise<void>
  settleActorTravel(actorId: string, atMinutes?: number): Promise<void>
  pauseTravel(atMinutes?: number): void
  resumeTravel(atMinutes?: number): void
  syncTravelPauseState(paused: boolean, pausedAtMinutes?: number): void
  getTravelPauseState(): { paused: boolean; pausedAt: number | null }
  getTravel(actorId: string): TravelState | null
  getPresence(actorId: string): MapPresence
  placeActor(request: PlaceActorRequest): PlaceActorResult
  leaveWorld(request: LeaveWorldRequest): LeaveWorldResult
  movePlayer(request: PlayerMoveRequest): Promise<PlayerMoveResult>
}
