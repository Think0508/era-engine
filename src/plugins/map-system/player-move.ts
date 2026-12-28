// 玩家移动收口：EXECUTING 生命周期 + 相邻旅行 / 时停传送，owner: map-system。
// 位置写入只经 travel.ts 的 startTravel / teleport / cancelTravel / settleTravel。
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { eventBus } from '../../core/event-bus'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getMapWorld } from './load'
import { createNavigationRuntime, planRoute } from './navigation'
import type { PlayerMoveRequest, PlayerMoveResult } from './api-types'
import { cancelTravel, settleTravel, startTravel, teleport } from './travel'

export type { PlayerMoveRequest, PlayerMoveResult } from './api-types'

export async function movePlayer(input: PlayerMoveRequest): Promise<PlayerMoveResult> {
  const playerId = gameContext.getContext().player?.id
  if (!playerId) return { ok: false, reason: 'no_player' }
  if (gameContext.getExecutionState() !== 'IDLE') return { ok: false, reason: 'busy' }
  const char = entitySystem.get('character', playerId) as any
  if (!char) return { ok: false, reason: 'no_player' }
  if (char.sp_flag?.offline) return { ok: false, reason: 'offline' }
  if (char.travel) return { ok: false, reason: 'already_traveling' }
  const world = getMapWorld()
  const from = typeof char.current_location === 'string' ? char.current_location : null
  if (!world || !from || !world.catalog.getPlace(from)) return { ok: false, reason: 'no_route' }
  if (!world.catalog.getPlace(input.target)) {
    return { ok: false, reason: world.catalog.getRegion(input.target) ? 'not_adjacent' : 'invalid_target' }
  }
  if (input.target === from) return { ok: false, reason: 'already_there' }
  const at = gameTimeToTotalMinutes(gameContext.getContext().time)
  const plan = planRoute(world, { actorId: playerId, from, target: input.target, atMinutes: at }, createNavigationRuntime())
  if (!plan.ok) return { ok: false, reason: plan.reason === 'no_route' ? 'no_route' : 'invalid_target' }
  if (plan.legs.length !== 1) return { ok: false, reason: 'not_adjacent' }
  const cost = plan.legs[0].timeCost
  const reason = input.reason?.trim() || 'player_move'

  let appliedTimeCost = 0
  gameContext.setExecutionState('EXECUTING')
  try {
    await eventBus.emit('game:execution_start', { commandId: 'move' })
    // 注释：moveStart 在 EXECUTING/execution_start 之后调用，副作用不得先于执行开始；
    // 若后续失败，现有 h-time-stop 没有退款 API，已扣精力/时停状态不回滚（记录为限制）。
    let timeStopMode: { mode: 'teleport' | 'normal'; cost: number } | null = null
    try {
      if (apiSystem.has('h-time-stop', 'moveStart')) {
        timeStopMode = await apiSystem.call('h-time-stop', 'moveStart', cost)
      }
    } catch (error) {
      errorReporter.report({
        source: 'map-system', severity: 'warning',
        message: `时停移动检查失败，按普通移动处理：${error instanceof Error ? error.message : String(error)}`,
        suggestion: '检查 h-time-stop 插件是否正常加载；地图移动仍按普通旅行执行',
      })
    }
    if (timeStopMode?.mode === 'teleport') {
      const moved = await teleport({ actorId: playerId, target: input.target, atMinutes: at, reason: 'time_stop' })
      if (!moved.ok) {
        errorReporter.report({
          source: 'map-system', severity: 'warning',
          message: `时停传送 '${playerId}' 到 '${input.target}' 失败：${moved.reason}`,
          suggestion: '检查目标地点是否为合法 place，或角色是否已被置为 offline',
        })
        return { ok: false, reason: 'move_failed' }
      }
      return { ok: true, method: 'teleport', travel: null, timeCost: 0, arrived: true }
    }
    const started = await startTravel({ actorId: playerId, target: input.target, atMinutes: at, reason })
    if (!started.ok) {
      if (started.reason === 'travel_paused') return { ok: false, reason: 'travel_paused' }
      errorReporter.report({
        source: 'map-system', severity: 'warning',
        message: `玩家 '${playerId}' 移动到 '${input.target}' 失败：${started.reason}`,
        suggestion: '检查 map_world 路线、起点与当前角色状态',
      })
      return {
        ok: false,
        reason: started.reason === 'no_route' ? 'no_route'
          : started.reason === 'invalid_target' ? 'invalid_target'
          : 'move_failed',
      }
    }
    if (!started.travel) return { ok: false, reason: 'already_there' }
    narrativeLog.write(`你前往${world.catalog.getPlace(started.travel.destination)?.name ?? input.target}...`, 'movement', 'map-system')
    if (cost > 0) {
      await gameContext.advanceTime(cost)
      appliedTimeCost = cost
    }
    await settleTravel(at + cost)
    return { ok: true, method: 'travel', travel: started.travel, timeCost: cost, arrived: true }
  } catch (error) {
    errorReporter.report({
      source: 'map-system', severity: 'error',
      message: `玩家 '${playerId}' 移动到 '${input.target}' 结算失败：${error instanceof Error ? error.message : String(error)}`,
      suggestion: '检查移动事件监听器与时间推进；已取消未完成旅行并恢复 IDLE',
    })
    if (char.travel) {
      await cancelTravel({
        actorId: playerId,
        atMinutes: gameTimeToTotalMinutes(gameContext.getContext().time),
        reason: 'move_failed',
      })
    }
    return { ok: false, reason: 'move_failed' }
  } finally {
    gameContext.setExecutionState('IDLE')
    await eventBus.emit('game:execution_end', {
      commandId: 'move',
      timeCost: appliedTimeCost,
    })
  }
}
