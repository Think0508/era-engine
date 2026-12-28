// 抽象旅行与位置事实的跨插件类型契约（owner: map-system）。
// api-types.ts 重导出本文件类型；consumers 只经 map API 读取/写入位置。
import type { RoutePlan } from './navigation'

export interface TravelState {
  /** 运行时生成：travel:${actorId}:${startedAt}:${ordinal}；读档恢复保留原 id。 */
  id: string
  origin: string
  destination: string
  /** 出发时固化的 edgeId 序列；不保存中间节点或边内进度。 */
  route: string[]
  startedAt: number
  arriveAt: number
}

export type MovementMethod = 'travel' | 'teleport' | 'cancel'

export interface MapMoveEvent {
  actorId: string
  from: string | null
  to: string
  method: MovementMethod
  reason: string
  route?: string[]
  occurredAt: number
}

export type MapPresence =
  | { status: 'offline'; location: null; travel: null }
  | { status: 'traveling'; location: null; travel: TravelState }
  | { status: 'present'; location: string; travel: null }
  | { status: 'unplaced'; location: null; travel: null }

export interface TravelRequest {
  actorId: string
  /** place 或 region；region 由导航解析到 default_entry。 */
  target: string
  atMinutes: number
  reason: string
  /** true = 只提交出发态并入队事件，由调用方随后用 settleActorTravel 完成/派发。 */
  deferCompletion?: boolean
}

export type TravelFailureReason =
  | 'actor_not_found' | 'offline' | 'already_traveling' | 'not_present'
  | 'invalid_time' | 'missing_reason' | 'map_not_loaded' | 'travel_paused'
  | 'invalid_origin' | 'invalid_target' | 'no_route'

export type StartTravelResult =
  | { ok: true; travel: TravelState | null; arrived: boolean }
  | { ok: false; reason: TravelFailureReason; plan?: Extract<RoutePlan, { ok: false }> }

export interface TeleportRequest {
  actorId: string
  /** 必须是 place（region 会被拒绝为 invalid_target）。 */
  target: string
  atMinutes: number
  reason: string
}

export type TeleportResult =
  | { ok: true; from: string | null; to: string; changed: boolean }
  | { ok: false; reason: 'actor_not_found' | 'offline' | 'invalid_time' | 'missing_reason' | 'invalid_target' | 'map_not_loaded' }

export interface CancelTravelRequest {
  actorId: string
  atMinutes: number
  reason: string
}

export type CancelTravelResult =
  | { ok: true; from: string; to: string }
  | { ok: false; reason: 'actor_not_found' | 'not_traveling' | 'invalid_time' | 'missing_reason' | 'invalid_origin' }

export interface PlaceActorRequest { actorId: string; target: string; reason: string }

export type PlaceActorResult =
  | { ok: true; placed: string }
  | { ok: false; reason: 'actor_not_found' | 'offline' | 'already_present' | 'already_traveling' | 'invalid_target' | 'map_not_loaded' }

export interface LeaveWorldRequest { actorId: string; reason: string }

export type LeaveWorldResult =
  | { ok: true; hadPlace: boolean }
  | { ok: false; reason: 'actor_not_found' }

export interface MapLayoutViewNode {
  place: string
  name: string
  x: number
  y: number
  w: number
  h: number
  zoom?: readonly [number, number]
}

export interface MapLayoutViewLink {
  edgeId: string
  from: string
  to: string
  points: readonly { x: number; y: number }[]
  zoom?: readonly [number, number]
}

export interface MapLayoutView {
  id: string
  background?: string
  zoomLevels: number
  nodes: MapLayoutViewNode[]
  links: MapLayoutViewLink[]
}
