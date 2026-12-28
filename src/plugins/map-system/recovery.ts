// 读档恢复：校验并修复角色位置/旅行状态，一次性取消旧档未完成 move_path 移动。
// 恢复阶段只经 restorePresenceState 写 current_location / travel 两字段：
// 不触碰旅行 outbox，不发射 map:* / character:changed / 口上 / 任务事件。
import type { CharacterEntity } from '../../core/types'
import { errorReporter } from '../../core/error-reporter'
import { getMapWorld } from './load'
import type { CompiledMap } from './model'
import { syncLocationEntities } from './projection'
import { isTravelPaused, restorePresenceState } from './travel'
import type { TravelState } from './travel-types'

interface RecoveryContext {
  world: CompiledMap
  modName: string
  nowMinutes: number
  startingLocation: string | null
  playerId: string | null
}

export interface RecoverSavedPresenceInput {
  characters: readonly CharacterEntity[]
  nowMinutes: number
  modName: string
  startingLocation: string | null
  playerId: string | null
}

function copyTravel(travel: TravelState): TravelState {
  return { ...travel, route: [...travel.route] }
}

function validPlace(world: CompiledMap, id: unknown): string | null {
  return typeof id === 'string' && world.catalog.getPlace(id) ? id : null
}

function bestHomePlace(char: CharacterEntity, world: CompiledMap): string | null {
  const home = char?.behavior?.home_locations as Record<string, number> | undefined
  if (!home || typeof home !== 'object') return null
  const sorted = Object.entries(home)
    .filter(([id]) => !!world.catalog.getPlace(id))
    .sort((a, b) => (Number(b[1]) - Number(a[1])) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return sorted[0]?.[0] ?? null
}

function fallbackPlace(char: CharacterEntity, ctx: RecoveryContext, hadOrigin: string | null): string | null {
  // 恢复优先级：原起点 → 合法家地点 → 模组起始地点（三者都须是当前地图的合法 place）
  const candidates = [hadOrigin, bestHomePlace(char, ctx.world), ctx.startingLocation]
  for (const id of candidates) {
    const valid = validPlace(ctx.world, id)
    if (valid) return valid
  }
  return null
}

/** 严格校验旅行记录：字段、大小非负整数、起终点合法性、route edgeId 链连续且 ETA 与总耗时一致。 */
export function validateTravel(travel: unknown, world: CompiledMap): string | null {
  if (!travel || typeof travel !== 'object') return 'travel 不是对象'
  const t = travel as Record<string, unknown>
  for (const key of ['id', 'origin', 'destination'] as const) {
    if (typeof t[key] !== 'string' || (t[key] as string).trim() === '') return `缺少 ${key}`
  }
  if (
    !Number.isInteger(t.startedAt) || !Number.isInteger(t.arriveAt)
    || (t.startedAt as number) < 0 || (t.arriveAt as number) < (t.startedAt as number)
  ) {
    return 'startedAt/arriveAt 非法'
  }
  const origin = t.origin as string
  const destination = t.destination as string
  if (!world.catalog.getPlace(origin)) return `起点 '${origin}' 不是合法 place`
  if (!world.catalog.getPlace(destination)) return `终点 '${destination}' 不是合法 place`
  if (!Array.isArray(t.route) || t.route.length === 0) return 'route 为空'
  let cursor = origin
  let total = 0
  for (const edgeId of t.route) {
    const edge = typeof edgeId === 'string' ? world.graph.getEdge(edgeId) : null
    if (!edge) return `route 含不存在的 edgeId '${String(edgeId)}'`
    if (edge.from !== cursor) {
      return `route 在 edge '${edgeId}' 处不连续（期望 from='${cursor}'，实际 '${edge.from}'）`
    }
    cursor = edge.to
    total += edge.timeCost
  }
  if (cursor !== destination) return `route 终点 '${cursor}' 与 destination '${destination}' 不一致`
  if ((t.arriveAt as number) - (t.startedAt as number) !== total) {
    return `ETA 与路线总耗时不一致（期望 ${total}）`
  }
  return null
}

function reportLegacyMoveCancelled(char: CharacterEntity, ctx: RecoveryContext, start: string | null, movePath: unknown): void {
  errorReporter.report({
    source: 'map-system',
    severity: 'warning',
    file: `save:${ctx.modName}`,
    message: `角色 '${char.id}' 的旧档未完成移动已取消在 '${start ?? 'unplaced'}'（原 move_path=${JSON.stringify(movePath)}）`,
    suggestion: '旧节点序列不映射为新边；下一次 NPC 结算会按新地图重新寻路',
  })
}

function recoverLegacyMove(char: CharacterEntity, ctx: RecoveryContext): void {
  const behavior = char.ai_behavior as Record<string, any>
  const movePath = behavior.move_path
  const recordedStart = Array.isArray(movePath) && typeof movePath[0] === 'string' ? movePath[0] : null
  const start = validPlace(ctx.world, recordedStart)
    ?? validPlace(ctx.world, char.current_location)
    ?? fallbackPlace(char, ctx, null)
  restorePresenceState(char, { location: start, travel: null })
  delete behavior.move_path
  delete behavior.move_final_target
  char.ai_behavior = { id: '__move_recovered__', type: 'wait', start_time: ctx.nowMinutes, duration: 0 }
  char.state = 'wait'
  char.current_behavior = char.ai_behavior.id
  reportLegacyMoveCancelled(char, ctx, start, movePath)
}

function isLegacyMove(char: CharacterEntity): boolean {
  const behavior = char.ai_behavior as Record<string, any> | undefined
  if (behavior?.type !== 'move') return false
  return Array.isArray(behavior.move_path) || Boolean(behavior.move_final_target)
}

function reportInvalidTravel(char: CharacterEntity, ctx: RecoveryContext, travel: any, issue: string): void {
  errorReporter.report({
    source: 'map-system',
    severity: 'error',
    file: `save:${ctx.modName}`,
    message: `角色 '${char.id}' 的旅行无效：${issue}；route=${JSON.stringify(travel?.route)}；origin=${String(travel?.origin)} destination=${String(travel?.destination)}`,
    suggestion: '按原起点→合法家地点→模组起始地点恢复，并修复导致 invalid 的地图/save 数据',
  })
}

function reportInvalidLocation(char: CharacterEntity, ctx: RecoveryContext, invalidLocation: unknown, target: string | null): void {
  errorReporter.report({
    source: 'map-system',
    severity: 'error',
    file: `save:${ctx.modName}`,
    message: `角色 '${char.id}' 的位置 '${String(invalidLocation)}' 不是合法 place，已恢复到 '${target ?? 'unplaced'}'`,
    suggestion: '检查存档来源与地图迁移；必要时修正存档或模组起始地点',
  })
}

/** 恢复单个角色的位置/旅行状态（不发射事件）。 */
export function recoverCharacterPresence(char: CharacterEntity, ctx: RecoveryContext): void {
  if (!char || typeof char !== 'object') return
  // 注释：离线优先——离线角色不保留位置/旅行
  if (char.sp_flag?.offline === true) {
    restorePresenceState(char, { location: null, travel: null })
    return
  }
  // 注释：旧档未完成 move_path 一次性安全取消（不映射旧节点序列为新边）
  if (isLegacyMove(char)) {
    recoverLegacyMove(char, ctx)
    return
  }
  const persistedTravel = char.travel
  if (persistedTravel) {
    const issue = validateTravel(persistedTravel, ctx.world)
    if (issue) {
      reportInvalidTravel(char, ctx, persistedTravel, issue)
      const origin = validPlace(ctx.world, persistedTravel.origin)
      const target = fallbackPlace(char, ctx, origin)
      restorePresenceState(char, { location: target, travel: null })
      return
    }
    if (typeof char.current_location === 'string' && char.current_location.length > 0) {
      errorReporter.report({
        source: 'map-system',
        severity: 'warning',
        file: `save:${ctx.modName}`,
        message: `角色 '${char.id}' 的旅行与驻留位置 '${char.current_location}' 同时存在，按旅行记录修正`,
        suggestion: '旅行中 current_location 应为 null；按已校验的旅行记录恢复，并检查写入位置的其他逻辑',
      })
    }
    // 暂停（时停）中读档：抵达时间冻结，不能仅因 now >= arriveAt 就把冻结旅行立即判到达
    if (!isTravelPaused() && ctx.nowMinutes >= persistedTravel.arriveAt) {
      restorePresenceState(char, { location: persistedTravel.destination, travel: null })
    } else {
      restorePresenceState(char, { location: null, travel: copyTravel(persistedTravel) })
    }
    return
  }
  // 注释：无旅行——合法非空位置直接保留，同时归一化 travel 为 null
  const valid = validPlace(ctx.world, char.current_location)
  if (valid) {
    restorePresenceState(char, { location: valid, travel: null })
    return
  }
  // 注释：null/undefined 位置 = unplaced；普通 NPC 保持 unplaced（不报错、不 fallback）
  if (char.current_location === null || char.current_location === undefined) {
    if (char.id === ctx.playerId) {
      const start = validPlace(ctx.world, ctx.startingLocation)
      restorePresenceState(char, { location: start, travel: null })
    } else {
      restorePresenceState(char, { location: null, travel: null })
    }
    return
  }
  // 注释：仅非空非法位置（已删除的 place / region id）进入 fallback 并报错
  const target = fallbackPlace(char, ctx, null)
  const originalLocation = char.current_location
  restorePresenceState(char, { location: target, travel: null })
  reportInvalidLocation(char, ctx, originalLocation, target)
}

/** 读档恢复入口：遍历存档角色逐一修复位置/旅行状态；地图未加载时报告并跳过。 */
export function recoverSavedPresence(input: RecoverSavedPresenceInput): void {
  const world = getMapWorld()
  if (!world) {
    errorReporter.report({
      source: 'map-system',
      severity: 'error',
      file: `save:${input.modName}`,
      message: '读档恢复地图位置失败：地图世界尚未加载',
      suggestion: '确认 map_world 定义已加载且校验通过后再读档',
    })
    return
  }
  // 注释：存档恢复先于 game:load；重建地点实体投影使 entitySystem 与目录一致
  syncLocationEntities(world.catalog)
  const ctx: RecoveryContext = {
    world,
    modName: input.modName,
    nowMinutes: input.nowMinutes,
    startingLocation: input.startingLocation,
    playerId: input.playerId,
  }
  for (const char of input.characters) recoverCharacterPresence(char, ctx)
}
