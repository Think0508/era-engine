import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'

const PLAYER = 'player'
const handlers: { event: string; fn: (p: any) => void }[] = []
function listen(event: string, fn: (p: any) => void): void {
  eventBus.on(event, fn as any)
  handlers.push({ event, fn })
}
function player(): any { return entitySystem.get('character', PLAYER) as any }
const now = (): number => gameTimeToTotalMinutes(gameContext.getContext().time)

beforeAll(async () => { await bootTestPlugins('test-mod') })
beforeEach(async () => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_square', atMinutes: now(), reason: 'test_reset' })
  errorReporter.clear()
})
afterEach(() => { for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any) })

describe('player move', () => {
  it('相邻玩家移动在 EXECUTING 中完成且事件顺序与状态一致', async () => {
    const timeline: string[] = []
    listen('game:execution_start', () => timeline.push(`start:${gameContext.getExecutionState()}`))
    listen('map:departed', (p) => {
      if (p.actorId === PLAYER) timeline.push(`departed:${gameContext.getExecutionState()}:${player().current_location}`)
    })
    listen('map:arrived', (p) => {
      if (p.actorId === PLAYER) timeline.push(`arrived:${gameContext.getExecutionState()}:${player().current_location}`)
    })
    listen('game:execution_end', () => timeline.push(`end:${gameContext.getExecutionState()}`))

    const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(result).toMatchObject({ ok: true, method: 'travel', timeCost: 5, arrived: true })
    expect(timeline).toEqual([
      'start:EXECUTING',
      'departed:EXECUTING:null',
      'arrived:EXECUTING:tavern',
      'end:IDLE',
    ])
    expect(player().current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).toBe('tavern')
    expect(gameContext.getExecutionState()).toBe('IDLE')
  })

  it('拒绝多跳、已在目标与忙碌状态，且不推进时间/不改状态', async () => {
    const before = gameContext.getContext().time
    expect(await apiSystem.call('map', 'movePlayer', { target: 'prison_cell_2' }))
      .toMatchObject({ ok: false, reason: 'not_adjacent' })
    expect(gameContext.getContext().time).toEqual(before)
    expect(await apiSystem.call('map', 'movePlayer', { target: 'town_square' }))
      .toMatchObject({ ok: false, reason: 'already_there' })
    gameContext.setExecutionState('EXECUTING')
    expect(await apiSystem.call('map', 'movePlayer', { target: 'tavern' }))
      .toMatchObject({ ok: false, reason: 'busy' })
    expect(player().current_location).toBe('town_square')
    expect(gameContext.getExecutionState()).toBe('EXECUTING')
    gameContext.setExecutionState('IDLE')
  })

  it('已进入 EXECUTING 后推进失败：先取消旅行、恢复 IDLE，再以实际 timeCost 发 execution_end', async () => {
    const timeline: string[] = []
    listen('game:execution_end', (p) => timeline.push(`end:${gameContext.getExecutionState()}:${p.timeCost}`))
    const spy = vi.spyOn(gameContext, 'advanceTime').mockRejectedValueOnce(new Error('advance failed'))
    try {
      const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
      expect(result).toMatchObject({ ok: false, reason: 'move_failed' })
      expect(gameContext.getExecutionState()).toBe('IDLE')
      expect(player().current_location).toBe('town_square')
      expect(player().travel).toBeNull()
      expect(timeline).toEqual(['end:IDLE:0'])
    } finally {
      spy.mockRestore()
    }
  })
  it('时停 moveStart 在 execution_start 之后执行，不提前产生副作用', async () => {
    const timeline: string[] = []
    listen('game:execution_start', () => timeline.push(`start:${gameContext.getExecutionState()}`))
    const originalCall = apiSystem.call.bind(apiSystem)
    const spy = vi.spyOn(apiSystem, 'call').mockImplementation(async (namespace: string, method: string, ...args: any[]) => {
      if (namespace === 'h-time-stop' && method === 'moveStart') {
        timeline.push(`moveStart:${gameContext.getExecutionState()}`)
        return { mode: 'normal', cost: 0 }
      }
      return originalCall(namespace, method, ...args)
    })
    try {
      const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
      expect(result.ok).toBe(true)
      expect(timeline).toEqual(['start:EXECUTING', 'moveStart:EXECUTING'])
    } finally {
      spy.mockRestore()
    }
  })

  it('地图旅行暂停时玩家移动返回 travel_paused，不改位置且不报不可达错误', async () => {
    const at = now()
    apiSystem.callSync('map', 'pauseTravel', at)
    errorReporter.clear()
    try {
      const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
      expect(result).toEqual({ ok: false, reason: 'travel_paused' })
      expect(player().current_location).toBe('town_square')
      expect(player().travel).toBeNull()
      expect(gameContext.getExecutionState()).toBe('IDLE')
      expect(errorReporter.getErrors().some(e => e.source === 'map-system')).toBe(false)
    } finally {
      apiSystem.callSync('map', 'resumeTravel', at)
    }
  })

  it('moveStart 调用后传送失败：恢复 IDLE，execution_end timeCost=0', async () => {
    const timeline: string[] = []
    listen('game:execution_end', (p) => timeline.push(`end:${gameContext.getExecutionState()}:${p.timeCost}`))
    listen('game:execution_start', () => {
      player().sp_flag = { ...(player().sp_flag ?? {}), offline: true }
    })
    const originalCall = apiSystem.call.bind(apiSystem)
    const spy = vi.spyOn(apiSystem, 'call').mockImplementation(async (namespace: string, method: string, ...args: any[]) => {
      if (namespace === 'h-time-stop' && method === 'moveStart') {
        return { mode: 'teleport', cost: 0 }
      }
      return originalCall(namespace, method, ...args)
    })
    try {
      const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
      expect(result).toMatchObject({ ok: false, reason: 'move_failed' })
      expect(gameContext.getExecutionState()).toBe('IDLE')
      expect(player().current_location).toBe('town_square')
      expect(player().travel).toBeNull()
      expect(timeline).toEqual(['end:IDLE:0'])
    } finally {
      spy.mockRestore()
      player().sp_flag = { ...(player().sp_flag ?? {}), offline: false }
    }
  })

})
