// 抽象旅行状态机与唯一位置写入点（owner: map-system）。
// 所有位置提交先写一致状态，再经有序 outbox 依次派发 character:changed 与 map:*。
// 事件 handler 内重入调用只提交状态并入队，由最外层 drain 顺序派发。
import type { CharacterEntity } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { modLoader } from '../../core/mod-loader'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { getMapWorld } from './load'
import { createNavigationRuntime, planRoute } from './navigation'
import type {
  CancelTravelRequest,
  CancelTravelResult,
  LeaveWorldRequest,
  LeaveWorldResult,
  MapMoveEvent,
  MapPresence,
  PlaceActorRequest,
  PlaceActorResult,
  StartTravelResult,
  TeleportRequest,
  TeleportResult,
  TravelRequest,
  TravelState,
} from './travel-types'

interface OutboxItem {
  event: 'character:changed' | 'map:departed' | 'map:arrived'
  payload: any
}

let outbox: OutboxItem[] = []
let draining = false
const activeSettles = new Set<string>()
const nextTravelOrdinal = new Map<string, number>()
let travelPaused = false
let travelPausedAt = 0

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function cloneTravel(travel: TravelState): TravelState {
  return { ...travel, route: [...travel.route] }
}

function allocateTravelId(actorId: string, atMinutes: number): string {
  const ordinal = (nextTravelOrdinal.get(actorId) ?? 0) + 1
  nextTravelOrdinal.set(actorId, ordinal)
  return `travel:${actorId}:${atMinutes}:${ordinal}`
}

function enqueueOutbox(event: OutboxItem['event'], payload: any): void {
  outbox.push({ event, payload })
}

async function dispatchOutbox(): Promise<void> {
  if (draining) return
  draining = true
  try {
    while (outbox.length > 0) {
      const item = outbox.shift()!
      await eventBus.emit(item.event, item.payload)
    }
  } finally {
    draining = false
  }
}

function enqueueStateThenMapEvent(
  actorId: string,
  event: 'map:departed' | 'map:arrived',
  payload: MapMoveEvent,
): void {
  enqueueOutbox('character:changed', { id: actorId })
  enqueueOutbox(event, payload)
}

/** 位置写入白名单最低层：只允许本文件内部提交函数调用。 */
function commitPresence(char: CharacterEntity, location: string | null, travel: TravelState | null): void {
  char.current_location = location
  char.travel = travel
}

/** 提交出发态并排序入队事件；派发由最外层调用方统一 drain。 */
function commitTravel(char: CharacterEntity, travel: TravelState, payload: MapMoveEvent): void {
  commitPresence(char, null, travel)
  enqueueStateThenMapEvent(char.id, 'map:departed', payload)
}

/** 提交到达态并排序入队事件；派发由最外层调用方统一 drain。 */
function commitArrival(char: CharacterEntity, destination: string, payload: MapMoveEvent): void {
  commitPresence(char, destination, null)
  enqueueStateThenMapEvent(char.id, 'map:arrived', payload)
}

function commitTeleport(char: CharacterEntity, target: string, payload: MapMoveEvent): void {
  commitPresence(char, target, null)
  enqueueStateThenMapEvent(char.id, 'map:arrived', payload)
}

function commitCancel(char: CharacterEntity, origin: string, payload: MapMoveEvent): void {
  commitPresence(char, origin, null)
  enqueueStateThenMapEvent(char.id, 'map:arrived', payload)
}

function isValidTime(atMinutes: number): boolean {
  return Number.isInteger(atMinutes) && atMinutes >= 0
}

function isValidReason(reason: string): boolean {
  return typeof reason === 'string' && reason.trim() !== ''
}

export function resetTravelRuntime(): void {
  outbox = []
  draining = false
  activeSettles.clear()
  nextTravelOrdinal.clear()
  travelPaused = false
  travelPausedAt = 0
}

function resolveAtMinutes(atMinutes: number | undefined, label: string): number {
  const at = atMinutes ?? gameTimeToTotalMinutes(gameContext.getContext().time)
  if (!Number.isInteger(at) || at < 0) {
    throw new RangeError(`${label}: atMinutes 必须是非负整数，收到 ${String(atMinutes)}`)
  }
  return at
}

/** 暂停旅行时钟（时停协调）：期间不结算抵达；恢复时按时钟差平移在途 ETA。 */
export function pauseTravel(atMinutes?: number): void {
  const at = resolveAtMinutes(atMinutes, 'pauseTravel')
  if (travelPaused) return
  travelPaused = true
  travelPausedAt = at
}

/** 读档同步专用：直接设定暂停状态，不平移任何旅行时间轴（幂等）。 */
export function syncTravelPauseState(paused: boolean, pausedAtMinutes?: number): void {
  if (!paused) {
    travelPaused = false
    travelPausedAt = 0
    return
  }
  const at = resolveAtMinutes(pausedAtMinutes, 'syncTravelPauseState')
  travelPaused = true
  travelPausedAt = at
}

export function getTravelPauseState(): { paused: boolean; pausedAt: number | null } {
  return { paused: travelPaused, pausedAt: travelPaused ? travelPausedAt : null }
}

export function isTravelPaused(): boolean {
  return travelPaused
}

/** 恢复旅行时钟：按暂停以来游戏时钟净变化平移所有在途旅行，保持各自剩余时长。 */
export function resumeTravel(atMinutes?: number): void {
  const at = resolveAtMinutes(atMinutes, 'resumeTravel')
  if (!travelPaused) return
  const pausedAt = travelPausedAt
  travelPaused = false
  travelPausedAt = 0
  for (const char of entitySystem.getAll<CharacterEntity>('character')) {
    const travel = char?.travel
    if (!travel) continue
    if (
      typeof travel.arriveAt !== 'number' || !Number.isFinite(travel.arriveAt)
      || typeof travel.startedAt !== 'number' || !Number.isFinite(travel.startedAt)
    ) continue
    const duration = travel.arriveAt - travel.startedAt
    const remainingRaw = travel.arriveAt - pausedAt
    const remaining = remainingRaw > 0 ? remainingRaw : 0
    const nextArrive = at + remaining
    const candidateStart = nextArrive - duration
    if (candidateStart < 0) {
      travel.startedAt = 0
      travel.arriveAt = duration
    } else {
      travel.startedAt = candidateStart
      travel.arriveAt = nextArrive
    }
  }
}

/** save recovery 专用的内部提交入口：只写位置两字段，不触碰 outbox / 事件。 */
export function restorePresenceState(
  char: CharacterEntity,
  state: { location: string | null; travel: TravelState | null },
): void {
  commitPresence(char, state.location, state.travel ? cloneTravel(state.travel) : null)
}

export async function startTravel(request: TravelRequest): Promise<StartTravelResult> {
  const { actorId, target, atMinutes, reason, deferCompletion } = request
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  if (!char) return { ok: false, reason: 'actor_not_found' }
  if (char.sp_flag?.offline === true) return { ok: false, reason: 'offline' }
  if (char.travel) return { ok: false, reason: 'already_traveling' }
  if (!isValidTime(atMinutes)) return { ok: false, reason: 'invalid_time' }
  if (!isValidReason(reason)) return { ok: false, reason: 'missing_reason' }
  const world = getMapWorld()
  if (!world) return { ok: false, reason: 'map_not_loaded' }
  if (travelPaused) return { ok: false, reason: 'travel_paused' }
  const origin = char.current_location
  if (typeof origin !== 'string' || origin.length === 0) {
    return { ok: false, reason: 'not_present' }
  }
  if (!world.catalog.getPlace(origin)) {
    return { ok: false, reason: 'invalid_origin' }
  }
  if (!world.catalog.resolvePlace(target)) return { ok: false, reason: 'invalid_target' }

  const plan = planRoute(
    world,
    { actorId, from: origin, target, atMinutes },
    createNavigationRuntime(),
  )
  if (!plan.ok) return { ok: false, reason: plan.reason, plan }
  if (plan.destination === origin) return { ok: true, travel: null, arrived: true }

  const route = plan.legs.map(leg => leg.edgeId)
  const travel: TravelState = {
    id: allocateTravelId(actorId, atMinutes),
    origin,
    destination: plan.destination,
    route,
    startedAt: atMinutes,
    arriveAt: atMinutes + plan.totalMinutes,
  }
  const snapshot = cloneTravel(travel)
  const payload: MapMoveEvent = {
    actorId,
    from: origin,
    to: travel.destination,
    method: 'travel',
    reason,
    route: [...route],
    occurredAt: atMinutes,
  }
  commitTravel(char, travel, payload)
  if (deferCompletion) return { ok: true, travel: snapshot, arrived: false }
  await dispatchOutbox()

  const settleAt = Math.max(atMinutes, gameTimeToTotalMinutes(gameContext.getContext().time))
  const arrived = !travelPaused && travel.arriveAt <= settleAt
  if (arrived) await settleActorTravel(actorId, settleAt)
  return { ok: true, travel: snapshot, arrived }
}

export async function teleport(request: TeleportRequest): Promise<TeleportResult> {
  const { actorId, target, atMinutes, reason } = request
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  if (!char) return { ok: false, reason: 'actor_not_found' }
  if (char.sp_flag?.offline === true) return { ok: false, reason: 'offline' }
  if (!isValidTime(atMinutes)) return { ok: false, reason: 'invalid_time' }
  if (!isValidReason(reason)) return { ok: false, reason: 'missing_reason' }
  const world = getMapWorld()
  if (!world) return { ok: false, reason: 'map_not_loaded' }
  if (!world.catalog.getPlace(target)) return { ok: false, reason: 'invalid_target' }

  const traveling = char.travel ?? null
  const from: string | null = traveling
    ? traveling.origin
    : (typeof char.current_location === 'string' ? char.current_location : null)
  if (!traveling && char.current_location === target) {
    return { ok: true, from, to: target, changed: false }
  }

  const payload: MapMoveEvent = {
    actorId,
    from,
    to: target,
    method: 'teleport',
    reason,
    occurredAt: atMinutes,
  }
  commitTeleport(char, target, payload)
  await dispatchOutbox()
  return { ok: true, from, to: target, changed: true }
}

export async function cancelTravel(request: CancelTravelRequest): Promise<CancelTravelResult> {
  const { actorId, atMinutes, reason } = request
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  if (!char) return { ok: false, reason: 'actor_not_found' }
  if (!isValidTime(atMinutes)) return { ok: false, reason: 'invalid_time' }
  if (!isValidReason(reason)) return { ok: false, reason: 'missing_reason' }
  const travel = char.travel ?? null
  if (!travel) return { ok: false, reason: 'not_traveling' }
  const world = getMapWorld()
  if (!world || !world.catalog.getPlace(travel.origin)) {
    return { ok: false, reason: 'invalid_origin' }
  }

  const origin = travel.origin
  const payload: MapMoveEvent = {
    actorId,
    from: origin,
    to: origin,
    method: 'cancel',
    reason,
    occurredAt: atMinutes,
  }
  commitCancel(char, origin, payload)
  await dispatchOutbox()
  return { ok: true, from: origin, to: origin }
}

function resolveMissingDestinationFallback(char: CharacterEntity, origin: string): string | null {
  const world = getMapWorld()
  if (!world) return null
  if (world.catalog.getPlace(origin)) return origin
  const home = (char as any)?.behavior?.home_locations as Record<string, number> | undefined
  if (home && typeof home === 'object') {
    const candidates = Object.entries(home)
      .filter(([id]) => !!world.catalog.getPlace(id))
      .sort((a, b) => (Number(b[1]) - Number(a[1])) || compareIds(a[0], b[0]))
    if (candidates.length > 0) return candidates[0][0]
  }
  const starting = modLoader.getMod()?.startingLocation
  return typeof starting === 'string' && world.catalog.getPlace(starting) ? starting : null
}

function completeActorTravel(char: CharacterEntity, at: number): boolean {
  const arriveAt = char?.travel?.arriveAt
  if (!char?.travel || typeof arriveAt !== 'number' || !Number.isFinite(arriveAt) || arriveAt > at) return false
  if (activeSettles.has(char.id)) return false
  activeSettles.add(char.id)
  try {
    const snap = char.travel as TravelState
    const world = getMapWorld()
    if (!world?.catalog.getPlace(snap.destination)) {
      const fallback = resolveMissingDestinationFallback(char, snap.origin)
      const originValid = !!world?.catalog.getPlace(snap.origin)
      errorReporter.report({
        source: 'map-system',
        severity: 'error',
        message: `角色 '${char.id}' 的旅行终点 '${snap.destination}' 在当前地图中不存在，`
          + (fallback ? `已恢复到 '${fallback}'` : '位置已清空（未落位）')
          + (originValid ? '' : `；原起点 '${snap.origin}' 也已失效`),
        suggestion: '检查 map_world 是否移除了该地点；重新读档会执行同样的安全恢复',
      })
      if (fallback) {
        const payload: MapMoveEvent = {
          actorId: char.id,
          from: snap.origin,
          to: fallback,
          method: 'cancel',
          reason: 'destination_missing',
          occurredAt: at,
        }
        commitCancel(char, fallback, payload)
      } else {
        commitPresence(char, null, null)
        enqueueOutbox('character:changed', { id: char.id })
      }
    } else {
      const payload: MapMoveEvent = {
        actorId: char.id,
        from: snap.origin,
        to: snap.destination,
        method: 'travel',
        reason: 'eta',
        route: [...snap.route],
        occurredAt: snap.arriveAt,
      }
      commitArrival(char, snap.destination, payload)
    }
    return true
  } finally {
    activeSettles.delete(char.id)
  }
}

/** 只结算单个角色的到期旅行并派发已入队事件（actor-specific，不扫描全员）。 */
export async function settleActorTravel(actorId: string, atMinutes?: number): Promise<void> {
  const at = resolveAtMinutes(atMinutes, 'settleActorTravel')
  if (!travelPaused) {
    const char = entitySystem.get<CharacterEntity>('character', actorId)
    if (char) completeActorTravel(char, at)
  }
  await dispatchOutbox()
}

export async function settleTravel(atMinutes?: number): Promise<void> {
  const at = resolveAtMinutes(atMinutes, 'settleTravel')
  if (!travelPaused) {
    const due = entitySystem.getAll<CharacterEntity>('character')
      .filter((c) => {
        const arriveAt = c?.travel?.arriveAt
        return typeof arriveAt === 'number' && Number.isFinite(arriveAt) && arriveAt <= at
      })
      .sort((a, b) => (a.travel!.arriveAt - b.travel!.arriveAt) || compareIds(a.id, b.id))
    for (const char of due) completeActorTravel(char, at)
  }
  await dispatchOutbox()
}

export function placeActor(request: PlaceActorRequest): PlaceActorResult {
  const { actorId, target } = request
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  if (!char) return { ok: false, reason: 'actor_not_found' }
  if (char.sp_flag?.offline === true) return { ok: false, reason: 'offline' }
  const world = getMapWorld()
  if (!world) return { ok: false, reason: 'map_not_loaded' }
  if (!world.catalog.getPlace(target)) return { ok: false, reason: 'invalid_target' }
  if (char.travel) return { ok: false, reason: 'already_traveling' }
  if (char.current_location === target) return { ok: false, reason: 'already_present' }
  commitPresence(char, target, null)
  return { ok: true, placed: target }
}

export function leaveWorld(request: LeaveWorldRequest): LeaveWorldResult {
  const { actorId } = request
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  if (!char) return { ok: false, reason: 'actor_not_found' }
  const hadPlace = Boolean(char.current_location || char.travel)
  commitPresence(char, null, null)
  return { ok: true, hadPlace }
}

export function getTravel(actorId: string): TravelState | null {
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  const travel = char?.travel
  return travel ? cloneTravel(travel) : null
}

export function getPresence(actorId: string): MapPresence {
  const char = entitySystem.get<CharacterEntity>('character', actorId)
  if (!char) return { status: 'unplaced', location: null, travel: null }
  if (char.sp_flag?.offline === true) return { status: 'offline', location: null, travel: null }
  if (char.travel) return { status: 'traveling', location: null, travel: cloneTravel(char.travel) }
  if (typeof char.current_location === 'string' && char.current_location.length > 0) {
    if (getMapWorld()?.catalog.getPlace(char.current_location)) {
      return { status: 'present', location: char.current_location, travel: null }
    }
  }
  return { status: 'unplaced', location: null, travel: null }
}
