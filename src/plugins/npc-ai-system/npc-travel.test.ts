import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import type { CompiledMap } from '../map-system/model'
import { compileMap } from '../map-system/compile'
import { clearUnreachableReport } from './behavior-handlers'

const GUARD = 'guard'
const handlers: { event: string; fn: (p: any) => void }[] = []
function listen(event: string, fn: (p: any) => void): void {
  eventBus.on(event, fn as any)
  handlers.push({ event, fn })
}
function guard(): any { return entitySystem.get('character', GUARD) as any }
const now = (): number => gameTimeToTotalMinutes(gameContext.getContext().time)

beforeAll(async () => { await bootTestPlugins('test-mod') })

beforeEach(async () => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  await apiSystem.call('map', 'teleport', { actorId: GUARD, target: 'town_square', atMinutes: now(), reason: 'test_reset' })
  guard().sp_flag = { ...(guard().sp_flag ?? {}), is_follow: 0, offline: false, imprisonment: false }
  guard().ai_behavior = { id: 'wait', type: 'wait', start_time: now(), duration: 600 }
  errorReporter.clear()
})

afterEach(() => {
  for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any)
  vi.restoreAllMocks()
})

describe('npc travel', () => {
  it('move 行为出发进入旅行，ETA 前不占地，到达时由 map:arrived 广播且只发一次', async () => {
    const arrived: { payload: any; location: string | null; travel: any }[] = []
    listen('map:arrived', (p) => {
      if (p.actorId === GUARD) arrived.push({ payload: p, location: guard().current_location, travel: guard().travel })
    })
    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'move', { to: 'tavern' })
    expect(guard().current_location).toBeNull()
    expect(guard().travel).toMatchObject({
      origin: 'town_square', destination: 'tavern', route: ['town_square_tavern:forward'], startedAt: now(), arriveAt: now() + 5,
    })

    await gameContext.advanceTime(4)
    expect(guard().current_location).toBeNull()
    expect(arrived).toHaveLength(0)

    await gameContext.advanceTime(1)
    expect(arrived).toHaveLength(1)
    expect(arrived[0]).toMatchObject({
      payload: { actorId: GUARD, from: 'town_square', to: 'tavern', method: 'travel', reason: 'eta' },
      location: 'tavern',
      travel: null,
    })
  })

  it('旧行为块已到期但出发时间在过去时，结算后已抵达且不滞留过期旅行', async () => {
    const base = now()
    const arrived: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === GUARD) arrived.push(p) })
    guard().ai_behavior = { id: 'wait', type: 'wait', start_time: base - 10, duration: 5 }
    await apiSystem.call('map', 'teleport', { actorId: GUARD, target: 'tavern', atMinutes: base, reason: 'test_place' })
    // 8:00 旧块到期后 AI 从 tavern 走回 town_square（5 分钟），随后时间推进 10 分钟
    await gameContext.advanceTime(10)
    expect(arrived.some(p => p.to === 'town_square')).toBe(true)
    expect(arrived.find(p => p.to === 'town_square')?.occurredAt).toBe(base)
    expect(guard().travel).toBeNull()
  })

  it('目标 region 的 default_entry 等于当前所在地：startTravel no-op 时生成 stay，不得报不可达/进入 wait', async () => {
    const events: any[] = []
    listen('map:departed', (p) => { if (p.actorId === GUARD) events.push(p) })
    listen('map:arrived', (p) => { if (p.actorId === GUARD) events.push(p) })
    errorReporter.clear()
    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'move', { to: 'town_area' })
    expect(guard().travel).toBeNull()
    expect(guard().current_location).toBe('town_square')
    expect(guard().ai_behavior).toMatchObject({ type: 'stay', duration: 30, target: 'town_area' })
    expect(events).toHaveLength(0)
    expect(errorReporter.getErrors().some(e => e.source === 'npc-ai-system' && String(e.message).includes('无法到达'))).toBe(false)
  })

  it('强制 setBehavior 覆盖正在旅行的角色时先取消旧旅行再开始新行为', async () => {
    await apiSystem.call('map', 'startTravel', { actorId: GUARD, target: 'tavern', atMinutes: now(), reason: 'npc_ai' })
    expect(guard().travel?.destination).toBe('tavern')
    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'wait', {})
    expect(guard().travel).toBeNull()
    expect(guard().current_location).toBe('town_square')
    expect(guard().ai_behavior.type).toBe('wait')
  })

  it('睡眠/补算移动：先宣告行为（fromLocation=出发地）再发 departed/arrived，到达后继续连锁决策', async () => {
    const timeline: { type: string; payload?: any }[] = []
    listen('npc:behavior_started', (p) => {
      if (p.character === GUARD) timeline.push({ type: 'behavior', payload: p })
    })
    listen('map:departed', (p) => { if (p.actorId === GUARD && p.method === 'travel') timeline.push({ type: 'departed', payload: p }) })
    listen('map:arrived', (p) => { if (p.actorId === GUARD && p.method === 'travel') timeline.push({ type: 'arrived', payload: p }) })
    const base = now()
    await apiSystem.call('map', 'teleport', { actorId: GUARD, target: 'tavern', atMinutes: base, reason: 'test_place' })
    // 8:00 时卡在早已过期的睡眠块里（结束于 7:30）→ 补算决策 move 回 town_square
    guard().ai_behavior = { id: 'sleep', type: 'sleep', start_time: base - 60, duration: 30 }
    await gameContext.advanceTime(1)
    const moveIdx = timeline.findIndex(e => e.type === 'behavior' && e.payload?.type === 'move')
    const departedIdx = timeline.findIndex(e => e.type === 'departed')
    const arrivedIdx = timeline.findIndex(e => e.type === 'arrived')
    expect(moveIdx).toBeGreaterThanOrEqual(0)
    expect(departedIdx).toBeGreaterThan(moveIdx)
    expect(arrivedIdx).toBeGreaterThan(departedIdx)
    expect(timeline[moveIdx].payload).toMatchObject({
      type: 'move', fromLocation: 'tavern', target: 'town_square',
    })
    expect(timeline[departedIdx].payload).toMatchObject({
      from: 'tavern', to: 'town_square', method: 'travel', reason: 'npc_ai', occurredAt: base - 30,
    })
    expect(timeline[arrivedIdx].payload).toMatchObject({
      from: 'tavern', to: 'town_square', method: 'travel', reason: 'eta', occurredAt: base - 25,
    })
    expect(guard().current_location).toBe('town_square')
    expect(guard().travel).toBeNull()
    expect(guard().ai_behavior.type).toBe('work')
  })

  it('地图暂停中 NPC move 作为临时等待，不报不可达也不污染不可达去重键', async () => {
    const at = now()
    const original = getDefinition<CompiledMap>('map_world')!
    clearUnreachableReport()
    apiSystem.callSync('map', 'pauseTravel', at)
    errorReporter.clear()
    try {
      await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'move', { to: 'tavern' })
      expect(guard().travel).toBeNull()
      expect(guard().current_location).toBe('town_square')
      expect(guard().ai_behavior.type).toBe('wait')
      expect(errorReporter.getErrors().some(e =>
        e.source === 'npc-ai-system' && String(e.message).includes('无法到达'),
      )).toBe(false)

      apiSystem.callSync('map', 'resumeTravel', at)
      putDefinition('map_world', compileMap({
        '/mods/reduced/maps/places/p.toml': '[[places]]\nid = "town_square"\nname = "城镇广场"\ntype = "town"\n',
      }, 'reduced').map)
      errorReporter.clear()
      await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'move', { to: 'tavern' })
      expect(errorReporter.getErrors().some(e =>
        e.source === 'npc-ai-system' && String(e.message).includes('无法到达') && String(e.message).includes('tavern'),
      )).toBe(true)
    } finally {
      putDefinition('map_world', original)
      apiSystem.callSync('map', 'resumeTravel', at)
      clearUnreachableReport()
      errorReporter.clear()
    }
  })

  it('强制覆盖旅行中角色：fromLocation=travel.origin，叙事与随机事件同地点，取消到达先于新行为', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const player = entitySystem.get('character', 'player') as any
    player.current_location = 'town_square'
    await apiSystem.call('map', 'startTravel', { actorId: GUARD, target: 'tavern', atMinutes: now(), reason: 'npc_ai' })
    expect(guard().travel?.origin).toBe('town_square')
    const timeline: string[] = []
    listen('map:arrived', (p) => { if (p.actorId === GUARD) timeline.push(`arrived:${p.method}`) })
    listen('npc:behavior_started', (p) => {
      if (p.character === GUARD) timeline.push(`behavior:${p.type}:${p.fromLocation}`)
    })
    narrativeLog.clear()
    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'rest', {})
    expect(timeline).toEqual(['arrived:cancel', 'behavior:rest:town_square'])
    expect(narrativeLog.getEntries().some(e => String(e.text).includes(`${guard().name}找了个地方休息`))).toBe(true)
    expect(narrativeLog.getEntries().some(e => String(e.text).includes('靠在墙边休息'))).toBe(true)
    expect(guard().current_location).toBe('town_square')
    expect(guard().travel).toBeNull()
  })
})
