import { describe, it, expect, beforeEach, vi } from 'vitest'
import { gameContext, gameTimeToTotalMinutes, totalMinutesToGameTime } from './game-context'
import { eventBus } from './event-bus'
import { entitySystem } from './entity-system'

describe('game-context', () => {
  beforeEach(() => {
    gameContext.reset()
    eventBus.clear()
  })

  it('should provide context snapshot with initial values', () => {
    const ctx = gameContext.getContext()
    expect(ctx.player).toBeNull()
    expect(ctx.location).toBeNull()
    expect(ctx.time.hour).toBe(8)
    expect(ctx.time.minute).toBe(0)
    expect(ctx.time.day).toBe(1)
  })

  it('should advance time by minutes', () => {
    gameContext.advanceTime(30)
    const ctx = gameContext.getContext()
    expect(ctx.time.minute).toBe(30)
    expect(ctx.time.hour).toBe(8)
  })

  it('should roll over minutes to hours', () => {
    gameContext.advanceTime(60)
    const ctx = gameContext.getContext()
    expect(ctx.time.minute).toBe(0)
    expect(ctx.time.hour).toBe(9)
  })

  it('should emit game:hour_changed when hour changes', async () => {
    const handler = vi.fn()
    eventBus.on('game:hour_changed', handler)
    await gameContext.advanceTime(60)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('should emit game:hour_changed for each hour crossed', async () => {
    const handler = vi.fn()
    eventBus.on('game:hour_changed', handler)
    await gameContext.advanceTime(150) // 2 hours 30 min
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('should roll over hours to days and emit game:new_day', async () => {
    const newDayHandler = vi.fn()
    eventBus.on('game:new_day', newDayHandler)
    // Advance from hour 8 to hour 1 next day (17 hours = 1020 min)
    await gameContext.advanceTime(1020)
    const ctx = gameContext.getContext()
    expect(ctx.time.hour).toBe(1)
    expect(ctx.time.day).toBe(2)
    expect(newDayHandler).toHaveBeenCalledTimes(1)
  })

  it('should emit game:night_start at hour 22', async () => {
    const nightHandler = vi.fn()
    eventBus.on('game:night_start', nightHandler)
    // Advance from hour 8 to hour 22 (14 hours = 840 min)
    await gameContext.advanceTime(840)
    expect(nightHandler).toHaveBeenCalledTimes(1)
  })

  it('should return a copy of time (not mutable reference)', () => {
    const ctx1 = gameContext.getContext()
    ctx1.time.hour = 99
    const ctx2 = gameContext.getContext()
    expect(ctx2.time.hour).toBe(8)
  })

  // 注释：以下为 Phase 5 新增方法的测试

  it('setExecutionState/getExecutionState', () => {
    expect(gameContext.getExecutionState()).toBe('IDLE')
    gameContext.setExecutionState('EXECUTING')
    expect(gameContext.getExecutionState()).toBe('EXECUTING')
    gameContext.setExecutionState('IDLE')
    expect(gameContext.getExecutionState()).toBe('IDLE')
  })

  it('enterMode/exitMode 模式栈行为', async () => {
    expect(gameContext.getCurrentMode()).toBe('exploration')
    await gameContext.enterMode('combat')
    expect(gameContext.getCurrentMode()).toBe('combat')
    await gameContext.enterMode('dialogue')
    expect(gameContext.getCurrentMode()).toBe('dialogue')
    const popped = await gameContext.exitMode()
    expect(popped).toBe('dialogue')
    expect(gameContext.getCurrentMode()).toBe('combat')
    await gameContext.exitMode()
    expect(gameContext.getCurrentMode()).toBe('exploration')
  })

  it('enterMode/exitMode emit game:mode_changed', async () => {
    const handler = vi.fn()
    eventBus.on('game:mode_changed', handler)
    await gameContext.enterMode('combat')
    expect(handler).toHaveBeenCalledWith({ mode: 'combat', action: 'enter' })
    await gameContext.exitMode()
    expect(handler).toHaveBeenCalledWith({ mode: 'combat', action: 'exit' })
  })

  it('location 由 resolver 只读派生，travel 明确返回 null', () => {
    const char: any = { id: 'p', current_location: 'a', travel: null }
    entitySystem.register('character', 'p', char)
    gameContext.setPlayer('p')
    gameContext.registerLocationResolver((player) => {
      if (!player) return undefined
      if (player.travel) return null
      return player.current_location === 'a'
        ? { id: 'a', name: '甲', parent: null, type: 'room', tags: [] }
        : null
    })
    try {
      expect(gameContext.getContext().location?.id).toBe('a')
      char.current_location = null
      char.travel = { id: 't1', origin: 'a', destination: 'b', route: ['e1'], startedAt: 0, arriveAt: 5 }
      expect(gameContext.getContext().location).toBeNull()
    } finally {
      gameContext.clearLocationResolver()
      gameContext.reset()
    }
  })

  it('resolver 返回 undefined 回退 legacy location，返回 null 表示无位置', () => {
    entitySystem.clear()
    const char: any = { id: 'p', travel: null }
    entitySystem.register('character', 'p', char)
    gameContext.setPlayer('p')
    gameContext.setLocation({ id: 'legacy', name: '旧地点', parent: null, type: 'room', tags: [] })
    gameContext.registerLocationResolver((player) => {
      if (!player) return undefined
      if (player.current_location === undefined) return undefined
      if (player.current_location === null) return null
      return { id: player.current_location, name: '派生', parent: null, type: 'room', tags: [] }
    })
    try {
      expect(gameContext.getContext().location?.id).toBe('legacy')
      char.current_location = null
      expect(gameContext.getContext().location).toBeNull()
      char.current_location = 'a'
      expect(gameContext.getContext().location?.id).toBe('a')
    } finally {
      gameContext.clearLocationResolver()
      gameContext.reset()
      entitySystem.clear()
    }
  })

  it('game:new_day payload 带 reason 字段', async () => {
    const newDayHandler = vi.fn()
    eventBus.on('game:new_day', newDayHandler)
    // 注释：从 hour 8 推进到第二天（17 hours = 1020 min）
    await gameContext.advanceTime(1020)
    expect(newDayHandler).toHaveBeenCalledTimes(1)
    // 注释：reason 默认 'natural'（自然时间流逝）
    expect(newDayHandler.mock.calls[0][0].reason).toBe('natural')
  })
})

describe('totalMinutesToGameTime', () => {
  it('与 gameTimeToTotalMinutes 互逆', () => {
    const time = { minute: 37, hour: 21, day: 13, month: 7, year: 1 }
    expect(totalMinutesToGameTime(gameTimeToTotalMinutes(time))).toEqual(time)
    expect(totalMinutesToGameTime(518880)).toEqual({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
    expect(gameTimeToTotalMinutes(totalMinutesToGameTime(518880))).toBe(518880)
  })

  it('拒绝负数或非整数分钟', () => {
    expect(() => totalMinutesToGameTime(-1)).toThrow('非负整数')
    expect(() => totalMinutesToGameTime(1.5)).toThrow('非负整数')
  })
})
