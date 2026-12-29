import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { compileMap } from './compile'
import type { CompiledMap, MapLayoutDef } from './model'
import { resetTravelRuntime } from './travel'

const PLAYER = 'player'
const GIRL = 'test_girl'
const handlers: { event: string; fn: (p: any) => void }[] = []

function listen(event: string, fn: (p: any) => void, priority?: number): void {
  eventBus.on(event, fn as any, priority)
  handlers.push({ event, fn })
}
function player(): any { return entitySystem.get('character', PLAYER) as any }
function nowMinutes(): number { return gameTimeToTotalMinutes(gameContext.getContext().time) }

beforeAll(async () => { await bootTestPlugins('test-mod') })

beforeEach(async () => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_reset' })
  await apiSystem.call('map', 'teleport', { actorId: GIRL, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_reset' })
  errorReporter.clear()
})

afterEach(() => {
  for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any)
})

describe('abstract travel', () => {
  it('出发不占地、ETA 前不出现、准点抵达，事件看到的都是提交后的状态', async () => {
    const at = nowMinutes()
    const seen: { type: string; event?: any; location: string | null; travel: any }[] = []
    const mirrors: { location: string | null; travel: any }[] = []
    let arrivalDelivered = false
    listen('character:changed', (p) => {
      if (p.id !== PLAYER) return
      const entry = { location: player().current_location, travel: player().travel }
      // 到达后的随机事件消费者会镜像 current_behavior 再发 character:changed（单独记账，不与提交事件混淆）
      if (arrivalDelivered) mirrors.push(entry)
      else seen.push({ type: 'changed', ...entry })
    })
    listen('map:departed', (p) => {
      if (p.actorId === PLAYER) seen.push({ type: 'departed', event: p, location: player().current_location, travel: player().travel })
    })
    listen('map:arrived', (p) => {
      if (p.actorId !== PLAYER) return
      seen.push({ type: 'arrived', event: p, location: player().current_location, travel: player().travel })
      arrivalDelivered = true
    }, -1000)

    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(started.ok).toBe(true)
    expect(started.travel).toMatchObject({
      origin: 'town_square',
      destination: 'tavern',
      route: ['town_square_tavern:forward'],
      startedAt: at,
      arriveAt: at + 5,
    })
    expect(player().current_location).toBeNull()
    expect(player().travel).toEqual(started.travel)
    expect(seen.map(s => s.type)).toEqual(['changed', 'departed'])
    expect(seen[0]).toMatchObject({ location: null, travel: started.travel })
    expect(seen[1].event).toMatchObject({
      actorId: PLAYER, from: 'town_square', to: 'tavern', method: 'travel',
      reason: 'player_move', route: ['town_square_tavern:forward'], occurredAt: at,
    })

    await gameContext.advanceTime(4)
    expect(player().current_location).toBeNull()
    expect(seen.filter(s => s.type === 'arrived')).toHaveLength(0)

    await gameContext.advanceTime(1)
    expect(player().current_location).toBe('tavern')
    expect(player().travel).toBeNull()
    expect(seen.map(s => s.type)).toEqual(['changed', 'departed', 'changed', 'arrived'])
    expect(seen[3].event).toMatchObject({
      actorId: PLAYER, from: 'town_square', to: 'tavern', method: 'travel',
      reason: 'eta', route: ['town_square_tavern:forward'], occurredAt: at + 5,
    })
    expect(mirrors).toEqual([{ location: 'tavern', travel: null }])
  })

  it('多段路线只有一个出发与一个到达，不在中间节点发事件或写位置', async () => {
    const at = nowMinutes()
    const arrivals: { event: any; location: string | null }[] = []
    listen('map:arrived', (p) => {
      if (p.actorId === PLAYER) arrivals.push({ event: p, location: player().current_location })
    })
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'prison_cell_2', atMinutes: at, reason: 'npc_ai',
    })
    expect(started.travel?.route).toEqual([
      'town_square_detention:forward',
      'detention_prison_cell_2:forward',
    ])
    await gameContext.advanceTime(30)
    expect(player().current_location).toBeNull()
    expect(arrivals).toHaveLength(0)
    expect(player().current_location).not.toBe('detention_corridor')
    await gameContext.advanceTime(5)
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ location: 'prison_cell_2', event: { to: 'prison_cell_2' } })
  })

  it('跨整点推进时先按 ETA 抵达，再让整点监听者观察；不重复、不晚到', async () => {
    const at = nowMinutes()
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
    listen('game:hour_changed', () => {
      if (arrivals.length === 0) expect(player().current_location).toBeNull()
    })
    await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    let observedAtHour: string | null = null
    listen('game:hour_changed', () => {
      if (observedAtHour === null) observedAtHour = player().current_location
    })
    await gameContext.advanceTime(120)
    expect(observedAtHour).toBe('tavern')
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0].occurredAt).toBe(at + 5)
  })

  it('事件内重入传送只入队，不丢失、不触发同事件再入警告', async () => {
    const arrivals: string[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER || p.actorId === GIRL) arrivals.push(p.actorId) })
    listen('map:arrived', async (p) => {
      if (p.actorId === PLAYER) {
        await apiSystem.call('map', 'teleport', {
          actorId: GIRL, target: 'tavern', atMinutes: p.occurredAt, reason: 'follow_test',
        })
      }
    })
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: nowMinutes(), reason: 'player_move',
    })
    expect(started.ok).toBe(true)
    await gameContext.advanceTime(5)
    expect(arrivals).toEqual([PLAYER, GIRL])
    expect(errorReporter.getErrors().some(e => String(e.message).includes('再次触发'))).toBe(false)
  })

  it('追溯出发且 ETA 已到：startTravel 立即回到一致状态并返回 arrived，事件 occurredAt 为 ETA', async () => {
    const current = nowMinutes()
    const startedAt = current - 10
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: startedAt, reason: 'npc_ai',
    })
    expect(started).toMatchObject({ ok: true, arrived: true })
    expect(started.travel).toMatchObject({ startedAt, route: ['town_square_tavern:forward'] })
    expect(player().travel).toBeNull()
    expect(player().current_location).toBe('tavern')
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ actorId: PLAYER, to: 'tavern', occurredAt: startedAt + 5 })
  })

  it('同一角色同一时刻连续两次旅行生成不同 id；目标解析为当前地时返回 no-op 且不创建旅行', async () => {
    const at = nowMinutes()
    const first = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(first.ok).toBe(true)
    expect(first.travel?.id).toMatch(new RegExp(`^travel:player:${at}:\\d+$`))
    await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at, reason: 'test' })
    const second = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(second.ok).toBe(true)
    expect(second.travel?.id).not.toBe(first.travel?.id)

    await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at, reason: 'test' })
    const seen: any[] = []
    listen('map:departed', (p) => { if (p.actorId === PLAYER) seen.push(p) })
    const noop = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'town_area', atMinutes: at, reason: 'player_move',
    })
    expect(noop).toEqual({ ok: true, travel: null, arrived: true })
    expect(player().current_location).toBe('town_square')
    expect(player().travel).toBeNull()
    expect(seen).toHaveLength(0)
  })

  it('取消返回起点；传送清空旅行并拒绝 region；离线/重复旅行不改变状态', async () => {
    const at = nowMinutes()
    await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move' })
    const cancelled = await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at + 1, reason: 'follow' })
    expect(cancelled).toEqual({ ok: true, from: 'town_square', to: 'town_square' })
    expect(player().current_location).toBe('town_square')
    expect(player().travel).toBeNull()

    const region = await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_area', atMinutes: at + 1, reason: 'story' })
    expect(region).toMatchObject({ ok: false, reason: 'invalid_target' })
    const noReason = await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'tavern', atMinutes: at + 1, reason: ' ' })
    expect(noReason).toMatchObject({ ok: false, reason: 'missing_reason' })

    await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at + 1, reason: 'player_move' })
    const dup = await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at + 2, reason: 'player_move' })
    expect(dup).toMatchObject({ ok: false, reason: 'already_traveling' })
    const vanished = await apiSystem.call('map', 'leaveWorld', { actorId: PLAYER, reason: 'offline' })
    expect(vanished).toEqual({ ok: true, hadPlace: true })
    expect(player().current_location).toBeNull()
    expect(player().travel).toBeNull()
    expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({ status: 'unplaced', location: null, travel: null })
  })

  it('零耗时边出发后立即抵达，事件顺序为 changed / departed / changed / arrived', async () => {
    const original = getDefinition<CompiledMap>('map_world')!
    const world = compileMap({
      '/mods/zero/maps/places/p.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n\n[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/zero/maps/edges/e.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\ntime_cost = 0\n',
    }, 'zero').map
    putDefinition('map_world', world)
    try {
      const at = nowMinutes()
      await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'a', atMinutes: at, reason: 'test_setup' })
      const seen: { type: string; payload?: any; location: string | null; travel: any }[] = []
      const mirrors: { location: string | null; travel: any }[] = []
      let arrivalDelivered = false
      listen('character:changed', (p) => {
        if (p.id !== PLAYER) return
        const entry = { location: player().current_location, travel: player().travel }
        if (arrivalDelivered) mirrors.push(entry)
        else seen.push({ type: 'changed', ...entry })
      })
      listen('map:departed', (p) => {
        if (p.actorId === PLAYER) seen.push({ type: 'departed', payload: p, location: player().current_location, travel: player().travel })
      })
      listen('map:arrived', (p) => {
        if (p.actorId !== PLAYER) return
        seen.push({ type: 'arrived', payload: p, location: player().current_location, travel: player().travel })
        arrivalDelivered = true
      }, -1000)
      const started = await apiSystem.call('map', 'startTravel', {
        actorId: PLAYER, target: 'b', atMinutes: at, reason: 'zero',
      })
      expect(started).toMatchObject({ ok: true, arrived: true })
      expect(started.travel).toMatchObject({ origin: 'a', destination: 'b', route: ['ab'], startedAt: at, arriveAt: at })
      expect(player().current_location).toBe('b')
      expect(player().travel).toBeNull()
      expect(seen.map(s => s.type)).toEqual(['changed', 'departed', 'changed', 'arrived'])
      expect(seen[0]).toMatchObject({ location: null, travel: started.travel })
      expect(seen[1]).toMatchObject({ location: null, payload: { method: 'travel', reason: 'zero', route: ['ab'], occurredAt: at } })
      expect(seen[2]).toMatchObject({ location: 'b', travel: null })
      expect(seen[3]).toMatchObject({ location: 'b', payload: { method: 'travel', reason: 'eta', from: 'a', to: 'b', occurredAt: at } })
      expect(mirrors).toEqual([{ location: 'b', travel: null }])
    } finally {
      putDefinition('map_world', original)
      await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_restore' })
    }
  })

  it('结算时终点已不在目录会报告错误并取消回起点', async () => {
    const original = getDefinition<CompiledMap>('map_world')!
    const at = nowMinutes()
    await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move' })
    const reduced = compileMap({
      '/mods/reduced/maps/places/p.toml': '[[places]]\nid = "town_square"\nname = "城镇广场"\ntype = "town"\n',
    }, 'reduced').map
    putDefinition('map_world', reduced)
    try {
      const arrivals: any[] = []
      listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
      await apiSystem.call('map', 'settleTravel', at + 5)
      expect(player().current_location).toBe('town_square')
      expect(player().travel).toBeNull()
      expect(arrivals).toEqual([expect.objectContaining({
        actorId: PLAYER, from: 'town_square', to: 'town_square',
        method: 'cancel', reason: 'destination_missing', occurredAt: at + 5,
      })])
      expect(errorReporter.getErrors().some(e => e.message.includes('tavern'))).toBe(true)
      // 重复结算不再发事件
      await apiSystem.call('map', 'settleTravel', at + 10)
      expect(arrivals).toHaveLength(1)
    } finally {
      putDefinition('map_world', original)
    }
  })

  it('presence 按 offline → travel → current_location → unplaced 派生，getTravel 返回独立快照', async () => {
    expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({
      status: 'present', location: 'town_square', travel: null,
    })
    expect(await apiSystem.call('map', 'getPresence', 'missing_actor')).toEqual({
      status: 'unplaced', location: null, travel: null,
    })
    const at = nowMinutes()
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({
      status: 'traveling', location: null, travel: started.travel,
    })
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toEqual(started.travel)
    const snapshot = await apiSystem.call('map', 'getTravel', PLAYER)
    snapshot.route.push('mutated_edge')
    snapshot.destination = 'mutated'
    expect(player().travel.route).toEqual(['town_square_tavern:forward'])
    expect(player().travel.destination).toBe('tavern')
    expect((await apiSystem.call('map', 'getTravel', PLAYER)).destination).toBe('tavern')

    player().sp_flag = { ...(player().sp_flag ?? {}), offline: true }
    try {
      expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({
        status: 'offline', location: null, travel: null,
      })
    } finally {
      player().sp_flag = { ...(player().sp_flag ?? {}), offline: false }
    }

    const cancelled = await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at + 1, reason: 'test' })
    expect(cancelled).toEqual({ ok: true, from: 'town_square', to: 'town_square' })
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toBeNull()
    expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({
      status: 'present', location: 'town_square', travel: null,
    })
    expect(await apiSystem.call('map', 'leaveWorld', { actorId: PLAYER, reason: 'offline' })).toEqual({ ok: true, hadPlace: true })
    expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({
      status: 'unplaced', location: null, travel: null,
    })
  })

  it('旅行中 teleport 以原起点作为 from 并清空旅行；同地点传送 no-op 无事件', async () => {
    const at = nowMinutes()
    await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move' })
    const events: { type: string; payload?: any }[] = []
    listen('character:changed', (p) => { if (p.id === PLAYER) events.push({ type: 'changed' }) })
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) events.push({ type: 'arrived', payload: p }) })
    const moved = await apiSystem.call('map', 'teleport', {
      actorId: PLAYER, target: 'prison_cell_1', atMinutes: at + 1, reason: 'story',
    })
    expect(moved).toEqual({ ok: true, from: 'town_square', to: 'prison_cell_1', changed: true })
    expect(player().current_location).toBe('prison_cell_1')
    expect(player().travel).toBeNull()
    expect(events).toEqual([
      { type: 'changed' },
      { type: 'arrived', payload: expect.objectContaining({
        actorId: PLAYER, from: 'town_square', to: 'prison_cell_1',
        method: 'teleport', reason: 'story', occurredAt: at + 1,
      }) },
    ])
    events.length = 0
    const noop = await apiSystem.call('map', 'teleport', {
      actorId: PLAYER, target: 'prison_cell_1', atMinutes: at + 2, reason: 'story',
    })
    expect(noop).toEqual({ ok: true, from: 'prison_cell_1', to: 'prison_cell_1', changed: false })
    expect(events).toHaveLength(0)
  })

  it('校验失败返回结构化原因，settleTravel 拒绝非法时刻', async () => {
    expect(await apiSystem.call('map', 'startTravel', { actorId: 'nobody', target: 'tavern', atMinutes: 0, reason: 'x' }))
      .toEqual({ ok: false, reason: 'actor_not_found' })
    expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: -1, reason: 'x' }))
      .toEqual({ ok: false, reason: 'invalid_time' })
    expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: 1.5, reason: 'x' }))
      .toEqual({ ok: false, reason: 'invalid_time' })
    expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: 0, reason: ' ' }))
      .toEqual({ ok: false, reason: 'missing_reason' })
    expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'nowhere', atMinutes: 0, reason: 'x' }))
      .toEqual({ ok: false, reason: 'invalid_target' })
    const noTravel = await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: 0, reason: 'x' })
    expect(noTravel).toEqual({ ok: false, reason: 'not_traveling' })
    expect(player().current_location).toBe('town_square')
    expect(await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'tavern', atMinutes: -1, reason: 'x' }))
      .toEqual({ ok: false, reason: 'invalid_time' })
    expect(await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'tavern', atMinutes: 0, reason: '' }))
      .toEqual({ ok: false, reason: 'missing_reason' })
    expect(await apiSystem.call('map', 'teleport', { actorId: 'nobody', target: 'tavern', atMinutes: 0, reason: 'x' }))
      .toEqual({ ok: false, reason: 'actor_not_found' })
    expect(await apiSystem.call('map', 'leaveWorld', { actorId: 'nobody', reason: 'x' }))
      .toEqual({ ok: false, reason: 'actor_not_found' })
    expect(await apiSystem.call('map', 'placeActor', { actorId: PLAYER, target: 'tavern', reason: 'init' }))
      .toEqual({ ok: true, placed: 'tavern' })
    expect(await apiSystem.call('map', 'placeActor', { actorId: PLAYER, target: 'tavern', reason: 'init' }))
      .toEqual({ ok: false, reason: 'already_present' })
    expect(await apiSystem.call('map', 'placeActor', { actorId: PLAYER, target: 'town_area', reason: 'init' }))
      .toEqual({ ok: false, reason: 'invalid_target' })
    await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'prison_cell_2', atMinutes: nowMinutes(), reason: 'x',
    })
    expect(player().travel).not.toBeNull()
    expect(await apiSystem.call('map', 'placeActor', { actorId: PLAYER, target: 'town_square', reason: 'init' }))
      .toEqual({ ok: false, reason: 'already_traveling' })
    player().sp_flag = { ...(player().sp_flag ?? {}), offline: true }
    try {
      expect(await apiSystem.call('map', 'placeActor', { actorId: PLAYER, target: 'town_square', reason: 'init' }))
        .toEqual({ ok: false, reason: 'offline' })
      expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: 0, reason: 'x' }))
        .toEqual({ ok: false, reason: 'offline' })
    } finally {
      player().sp_flag = { ...(player().sp_flag ?? {}), offline: false }
    }
    await expect(apiSystem.call('map', 'settleTravel', -1)).rejects.toThrow(RangeError)
    await expect(apiSystem.call('map', 'settleTravel', 1.5)).rejects.toThrow(RangeError)
    await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: nowMinutes(), reason: 'test' })
    await apiSystem.call('map', 'leaveWorld', { actorId: PLAYER, reason: 'test' })
    expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: 0, reason: 'x' }))
      .toEqual({ ok: false, reason: 'not_present' })
    player().current_location = 'ghost_place'
    expect(await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: 0, reason: 'x' }))
      .toEqual({ ok: false, reason: 'invalid_origin' })
  })

  it('resetTravelRuntime 清空序号与 outbox，旅行 id 从 1 重新分配', async () => {
    resetTravelRuntime()
    const at = nowMinutes()
    try {
      const first = await apiSystem.call('map', 'startTravel', {
        actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
      })
      expect(first.travel?.id).toBe(`travel:player:${at}:1`)
      await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at, reason: 'test' })
      const second = await apiSystem.call('map', 'startTravel', {
        actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
      })
      expect(second.travel?.id).toBe(`travel:player:${at}:2`)
      await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at, reason: 'test' })
      resetTravelRuntime()
      const third = await apiSystem.call('map', 'startTravel', {
        actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
      })
      expect(third.travel?.id).toBe(`travel:player:${at}:1`)
    } finally {
      resetTravelRuntime()
      await apiSystem.call('map', 'teleport', {
        actorId: PLAYER, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_cleanup',
      })
    }
  })

  it('listPlaces 按 id 排序并支持 tag 过滤，返回独立快照', async () => {
    const all = await apiSystem.call('map', 'listPlaces')
    expect(all.map((p: any) => p.id)).toEqual([
      'detention_corridor', 'humiliation_room', 'prison_cell_1', 'prison_cell_2', 'tavern', 'town_square',
    ])
    const detention = await apiSystem.call('map', 'listPlaces', { tag: 'detention' })
    expect(detention.map((p: any) => p.id)).toEqual([
      'detention_corridor', 'humiliation_room', 'prison_cell_1', 'prison_cell_2',
    ])
    const rest = await apiSystem.call('map', 'listPlaces', { tag: 'rest' })
    expect(rest.map((p: any) => p.id)).toEqual(['tavern'])
    const snapshot = await apiSystem.call('map', 'listPlaces', { tag: 'detention' })
    snapshot[0].name = 'mutated'
    snapshot[0].tags.push('mutated')
    const fresh = await apiSystem.call('map', 'listPlaces', { tag: 'detention' })
    expect(fresh[0].name).toBe('关押区走廊')
    expect(fresh[0].tags).not.toContain('mutated')
  })

  it('暂停旅行时钟：暂停期间不结算不抵达，恢复时按当前时钟差平移 ETA 保持剩余时长', async () => {
    const at = nowMinutes()
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
    await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toMatchObject({
      startedAt: at, arriveAt: at + 5,
    })
    apiSystem.callSync('map', 'pauseTravel', at)
    gameContext.setTime({ minute: 20, hour: 8, day: 1, month: 1, year: 1 })
    await apiSystem.call('map', 'settleTravel', at + 20)
    expect(arrivals).toHaveLength(0)
    expect(player().travel).not.toBeNull()
    expect(player().current_location).toBeNull()

    apiSystem.callSync('map', 'resumeTravel', at + 20)
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toMatchObject({
      startedAt: at + 20, arriveAt: at + 25,
    })
    await apiSystem.call('map', 'settleTravel', at + 24)
    expect(arrivals).toHaveLength(0)
    expect(player().travel).not.toBeNull()
    await apiSystem.call('map', 'settleTravel', at + 25)
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ actorId: PLAYER, to: 'tavern', occurredAt: at + 25 })
  })

  it('追溯到达只结算该角色，不扫描/结算其他已到期旅行', async () => {
    const at = nowMinutes()
    const girl = entitySystem.get('character', GIRL) as any
    girl.current_location = null
    girl.travel = {
      id: 'other_due', origin: 'town_square', destination: 'tavern',
      route: ['town_square_tavern:forward'], startedAt: at - 20, arriveAt: at - 15,
    }
    try {
      const started = await apiSystem.call('map', 'startTravel', {
        actorId: PLAYER, target: 'tavern', atMinutes: at - 10, reason: 'backfill',
      })
      expect(started).toMatchObject({ ok: true, arrived: true })
      expect(player().current_location).toBe('tavern')
      expect(girl.travel).not.toBeNull()
      expect(girl.current_location).toBeNull()
      await apiSystem.call('map', 'settleTravel', at)
      expect(girl.current_location).toBe('tavern')
    } finally {
      if (girl.travel) {
        await apiSystem.call('map', 'cancelTravel', {
          actorId: GIRL, atMinutes: nowMinutes(), reason: 'test_cleanup',
        })
      }
    }
  })

  it('结算终点缺失且起点也失效：选择合法家地点恢复，无恢复点时清空位置并报告，不写回非法起点', async () => {
    const original = getDefinition<CompiledMap>('map_world')!
    const at = nowMinutes()
    const reduced = compileMap({
      '/mods/reduced/maps/places/p.toml': '[[places]]\nid = "fallback_home"\nname = "家"\ntype = "room"\n',
    }, 'reduced').map
    const previousBehavior = player().behavior
    putDefinition('map_world', reduced)
    try {
      player().current_location = null
      player().behavior = { ...(previousBehavior ?? {}), home_locations: { fallback_home: 1, removed_home: 5 } }
      player().travel = {
        id: 'broken-dest', origin: 'removed_origin', destination: 'removed_dest',
        route: ['removed_edge'], startedAt: at, arriveAt: at + 1,
      }
      const arrivals: any[] = []
      listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
      await apiSystem.call('map', 'settleTravel', at + 1)
      expect(player().current_location).toBe('fallback_home')
      expect(player().travel).toBeNull()
      expect(arrivals[0]).toMatchObject({
        actorId: PLAYER, from: 'removed_origin', to: 'fallback_home',
        method: 'cancel', reason: 'destination_missing',
      })

      player().current_location = null
      player().behavior = { ...(previousBehavior ?? {}), home_locations: { removed_home: 5 } }
      player().travel = {
        id: 'broken-both', origin: 'removed_origin_2', destination: 'removed_dest_2',
        route: ['removed_edge'], startedAt: at + 2, arriveAt: at + 3,
      }
      await apiSystem.call('map', 'settleTravel', at + 3)
      expect(player().current_location).toBeNull()
      expect(player().travel).toBeNull()
      expect(errorReporter.getErrors().some(e =>
        e.source === 'map-system' && String(e.message).includes('removed_dest_2') && String(e.message).includes('removed_origin_2'),
      )).toBe(true)
    } finally {
      putDefinition('map_world', original)
      player().behavior = previousBehavior
      player().travel = null
      player().current_location = 'town_square'
    }
  })

  it('暂停期间拒绝 startTravel（travel_paused）且无状态/事件变化，恢复只平移暂停前旅行', async () => {
    const at = nowMinutes()
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(started.ok).toBe(true)
    apiSystem.callSync('map', 'pauseTravel', at)

    const girlEvents: any[] = []
    listen('character:changed', (p) => { if (p.id === GIRL) girlEvents.push(p) })
    listen('map:departed', (p) => { if (p.actorId === GIRL) girlEvents.push(p) })
    listen('map:arrived', (p) => { if (p.actorId === GIRL) girlEvents.push(p) })
    const rejected = await apiSystem.call('map', 'startTravel', {
      actorId: GIRL, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(rejected).toEqual({ ok: false, reason: 'travel_paused' })
    expect(entitySystem.get('character', GIRL)?.travel).toBeNull()
    expect((entitySystem.get('character', GIRL) as any)?.current_location).toBe('town_square')
    expect(girlEvents).toHaveLength(0)

    gameContext.setTime({ minute: 10, hour: 8, day: 1, month: 1, year: 1 })
    apiSystem.callSync('map', 'resumeTravel', at + 10)
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toMatchObject({
      startedAt: at + 10, arriveAt: at + 15,
    })
    expect(entitySystem.get('character', GIRL)?.travel).toBeNull()
    await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at + 10, reason: 'test_cleanup' })
  })

  it('暂停时已到期的旅行在冻结期不抵达，恢复后于恢复时刻到达一次', async () => {
    const at = nowMinutes()
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
    await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    gameContext.setTime({ minute: 10, hour: 8, day: 1, month: 1, year: 1 })
    apiSystem.callSync('map', 'pauseTravel', at + 10)
    await apiSystem.call('map', 'settleTravel', at + 20)
    expect(arrivals).toHaveLength(0)
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toMatchObject({
      startedAt: at, arriveAt: at + 5,
    })

    apiSystem.callSync('map', 'resumeTravel', at + 15)
    expect(await apiSystem.call('map', 'getTravel', PLAYER)).toMatchObject({
      startedAt: at + 10, arriveAt: at + 15,
    })
    await apiSystem.call('map', 'settleTravel', at + 14)
    expect(arrivals).toHaveLength(0)
    await apiSystem.call('map', 'settleTravel', at + 15)
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ actorId: PLAYER, to: 'tavern', occurredAt: at + 15 })
  })

  it('恢复时极端回拨仍精确保留剩余旅行时间', async () => {
    const char = player()
    try {
      char.current_location = null
      char.travel = {
        id: 'huge-rollback', origin: 'town_square', destination: 'tavern',
        route: ['town_square_tavern:forward'], startedAt: 500, arriveAt: 600,
      }
      apiSystem.callSync('map', 'pauseTravel', 550)
      gameContext.setTime({ minute: 0, hour: 0, day: 1, month: 1, year: 0 })
      apiSystem.callSync('map', 'resumeTravel', 0)
      const travel = await apiSystem.call('map', 'getTravel', PLAYER)
      expect(travel).toMatchObject({ startedAt: 0, arriveAt: 50 })
      expect(travel.arriveAt - 0).toBe(50)
    } finally {
      char.travel = null
      char.current_location = 'town_square'
      gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
    }
  })

  it('settleActorTravel 与 settleTravel 忽略非法/非有限 arriveAt', async () => {
    const at = nowMinutes()
    const girl = entitySystem.get('character', GIRL) as any
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === GIRL) arrivals.push(p) })
    const badValues: unknown[] = [NaN, Infinity, -Infinity, '480', null, undefined]
    try {
      for (const bad of badValues) {
        girl.current_location = null
        girl.travel = {
          id: `bad-${String(bad)}`, origin: 'town_square', destination: 'tavern',
          route: ['town_square_tavern:forward'], startedAt: at, arriveAt: bad as any,
        }
        await apiSystem.call('map', 'settleActorTravel', GIRL, at + 1000)
        expect(girl.travel, `actor arriveAt=${String(bad)}`).not.toBeNull()
        expect(girl.current_location).toBeNull()
        await apiSystem.call('map', 'settleTravel', at + 1000)
        expect(girl.travel, `global arriveAt=${String(bad)}`).not.toBeNull()
        expect(girl.current_location).toBeNull()
      }
      expect(arrivals).toHaveLength(0)
    } finally {
      girl.travel = null
      girl.current_location = 'town_square'
    }
  })

  it('getPresence 对目录中不存在的位置返回 unplaced 而非 present', async () => {
    const previous = player().current_location
    player().travel = null
    player().current_location = 'deleted_place'
    try {
      expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({
        status: 'unplaced', location: null, travel: null,
      })
    } finally {
      player().current_location = previous
    }
  })

  it('getLayoutForPlace 取按 id 排序的首个包含该地点的布局，转换节点与有效连线', async () => {
    const original = getDefinition<CompiledMap>('map_world')!
    const base = compileMap({
      '/mods/layoutdemo/maps/places/p.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n\n[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/layoutdemo/maps/edges/e.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\ntime_cost = 4\n',
    }, 'layoutdemo').map
    const alpha: MapLayoutDef = {
      id: 'alpha',
      background: 'bg.png',
      zoomLevels: 2,
      file: '/mods/layoutdemo/maps/layout/alpha.toml',
      nodes: [{ place: 'a', x: 1, y: 2, w: 3, h: 4, zoom: [1, 2] }],
      links: [
        { edge: 'ab', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], zoom: [1, 2] },
        { edge: 'ghost', points: [{ x: 2, y: 2 }, { x: 3, y: 3 }] },
      ],
    }
    const zeta: MapLayoutDef = {
      id: 'zeta',
      zoomLevels: 1,
      file: '/mods/layoutdemo/maps/layout/zeta.toml',
      nodes: [{ place: 'a', x: 9, y: 9, w: 9, h: 9 }],
      links: [],
    }
    putDefinition('map_world', {
      catalog: base.catalog,
      graph: base.graph,
      layouts: new Map<string, MapLayoutDef>([['zeta', zeta], ['alpha', alpha]]),
    })
    try {
      const view = await apiSystem.call('map', 'getLayoutForPlace', 'a')
      expect(view).toEqual({
        id: 'alpha',
        background: 'bg.png',
        zoomLevels: 2,
        nodes: [{ place: 'a', name: '甲', x: 1, y: 2, w: 3, h: 4, zoom: [1, 2] }],
        links: [{ edgeId: 'ab', from: 'a', to: 'b', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], zoom: [1, 2] }],
      })
      expect(await apiSystem.call('map', 'getLayoutForPlace', 'b')).toBeNull()
    } finally {
      putDefinition('map_world', original)
    }
  })

  it('getLayoutForPlace 优先最局部布局（节点数最少），同规模按 id 稳定选择', async () => {
    const original = getDefinition<CompiledMap>('map_world')!
    const base = compileMap({
      '/mods/layoutdemo/maps/places/p.toml': [
        ['a', '甲'], ['c', '丙'], ['d', '丁'], ['e', '戊'], ['f', '己'], ['g', '庚'],
      ].map(([id, name]) => `[[places]]\nid = "${id}"\nname = "${name}"\ntype = "room"\n`).join('\n'),
    }, 'layoutdemo').map
    const makeLayout = (id: string, places: string[]): MapLayoutDef => ({
      id,
      zoomLevels: 1,
      file: `/mods/layoutdemo/maps/layout/${id}.toml`,
      nodes: places.map((place, index) => ({ place, x: index, y: index, w: 1, h: 1 })),
      links: [],
    })
    const world = makeLayout('world', ['a', 'c', 'd', 'e', 'f', 'g'])
    const child = makeLayout('z_child', ['a', 'c'])
    const put = (layouts: MapLayoutDef[]) => putDefinition('map_world', {
      catalog: base.catalog,
      graph: base.graph,
      layouts: new Map<string, MapLayoutDef>(layouts.map(layout => [layout.id, layout])),
    })
    try {
      put([world, child])
      expect(await apiSystem.call('map', 'getLayoutForPlace', 'a')).toMatchObject({ id: 'z_child' })

      const peer = makeLayout('m_child', ['a', 'd'])
      put([world, child, peer])
      expect(await apiSystem.call('map', 'getLayoutForPlace', 'a')).toMatchObject({ id: 'm_child' })

      put([world, makeLayout('z_child', ['c', 'd'])])
      expect(await apiSystem.call('map', 'getLayoutForPlace', 'a')).toMatchObject({ id: 'world' })
    } finally {
      putDefinition('map_world', original)
    }
  })
})
