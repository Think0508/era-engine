import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameTimeToTotalMinutes } from '../../core/game-context'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { restoreFromSave, type SaveData } from '../../core/save-system'
import { compileMap } from './compile'
import type { CompiledMap } from './model'

const at = (hour: number, minute = 0): number => gameTimeToTotalMinutes({ year: 1, month: 1, day: 1, hour, minute })
const captured: any[] = []
const onArrived = (p: any) => { captured.push(p) }

beforeAll(async () => { await bootTestPlugins('test-mod'); eventBus.on('map:arrived', onArrived) })
afterEach(() => { captured.length = 0; errorReporter.clear() })
beforeEach(() => { captured.length = 0; errorReporter.clear() })

function saveWith(characters: any[], minute = 10): SaveData {
  return {
    modId: 'test-mod', modVersion: '1.0.0',
    gameTime: { minute, hour: 8, day: 1, month: 1, year: 1 },
    characters: characters.map((c) => ({
      id: 'player', name: '玩家', base: {},
      ...(c.id === 'player' ? { current_location: 'town_square' } : {}),
      ...c,
    })),
    gameState: {}, uiState: { foldStates: {} },
  }
}

describe('map travel recovery', () => {
  it('未过 ETA 保留旅行（保留 id、深拷贝 route）；已过 ETA 在读档时静默抵达且不发射 map 事件', async () => {
    const activeTravel = { id: 't1', origin: 'town_square', destination: 'prison_cell_2', route: ['town_square_detention:forward', 'detention_prison_cell_2:forward'], startedAt: at(8, 0), arriveAt: at(8, 35) }
    const active = { id: 'npc_active', name: '途中', base: {}, current_location: null, travel: activeTravel }
    const expired = { id: 'npc_expired', name: '逾期', base: {}, current_location: null,
      travel: { id: 't2', origin: 'town_square', destination: 'tavern', route: ['town_square_tavern:forward'], startedAt: at(7, 55), arriveAt: at(8, 0) } }
    const data = saveWith([{ id: 'player' }, active, expired], 10)
    // 当前 8:10：active ETA 8:35 未到期，expired ETA 8:00 已到期
    await restoreFromSave(data)
    const restoredActive = entitySystem.get('character', 'npc_active') as any
    expect(restoredActive.current_location).toBeNull()
    expect(restoredActive.travel).toMatchObject({ id: 't1', destination: 'prison_cell_2' })
    expect(restoredActive.travel.route).not.toBe(activeTravel.route)
    expect(restoredActive.travel.route).toEqual(activeTravel.route)
    expect((entitySystem.get('character', 'npc_expired') as any).current_location).toBe('tavern')
    expect((entitySystem.get('character', 'npc_expired') as any).travel).toBeNull()
    expect(captured).toHaveLength(0)
  })

  it('无 travel 的 null/undefined 位置：普通 NPC 保持 unplaced；玩家按合法 startingLocation 恢复；不误报非法位置', async () => {
    const unplacedNull = { id: 'npc_unplaced_null', name: '未落位空值', base: {}, current_location: null }
    const unplacedUndefined = { id: 'npc_unplaced_undefined', name: '未落位缺省', base: {} }
    const playerUnplaced = { id: 'player', name: '玩家', base: {}, current_location: null }
    await restoreFromSave(saveWith([playerUnplaced, unplacedNull, unplacedUndefined], 10))
    for (const id of ['npc_unplaced_null', 'npc_unplaced_undefined']) {
      const char = entitySystem.get('character', id) as any
      expect(char.current_location).toBeNull()
      expect(char.travel).toBeNull()
    }
    expect((entitySystem.get('character', 'player') as any).current_location).toBe('town_square')
    const errors = errorReporter.getErrors().filter(e => e.source === 'map-system')
    expect(errors.some(e => String(e.message).includes('npc_unplaced_'))).toBe(false)
    expect(captured).toHaveLength(0)
  })

  it('非法路线/失效终点报告角色、路线、原因，并按原起点→家→起始地点修复实体位置', async () => {
    const bad = { id: 'npc_bad', name: '坏路线', base: {}, current_location: null,
      behavior: { home_locations: { tavern: 1 } },
      travel: { id: 't3', origin: 'town_square', destination: 'tavern', route: ['removed-edge:forward'], startedAt: at(8, 0), arriveAt: at(8, 5) } }
    const badOrigin = { id: 'npc_bad_origin', name: '坏起点', base: {}, current_location: null,
      behavior: { home_locations: { tavern: 1 } },
      travel: { id: 't4', origin: 'removed_origin', destination: 'tavern', route: ['removed-edge:forward'], startedAt: at(8, 0), arriveAt: at(8, 5) } }
    const missingHome = { id: 'npc_start_fallback', name: '起始兜底', base: {}, current_location: 'removed_place',
      behavior: { home_locations: { removed_home: 1 } } }
    await restoreFromSave(saveWith([{ id: 'player' }, bad, badOrigin, missingHome], 10))
    const repaired = entitySystem.get('character', 'npc_bad') as any
    expect(repaired.travel).toBeNull()
    // 原起点合法时优先落在原起点（先于家地点）
    expect(repaired.current_location).toBe('town_square')
    const repairedBadOrigin = entitySystem.get('character', 'npc_bad_origin') as any
    expect(repairedBadOrigin.travel).toBeNull()
    // 原起点失效时落到合法家地点
    expect(repairedBadOrigin.current_location).toBe('tavern')
    const errors = errorReporter.getErrors().filter(e => e.source === 'map-system')
    expect(errors.some(e => String(e.message).includes('npc_bad') && String(e.message).includes('removed-edge:forward'))).toBe(true)
    expect(errors.some(e => String(e.message).includes('npc_bad_origin') && String(e.message).includes('removed_origin'))).toBe(true)
    // 家地点也失效时兜底到模组起始地点
    expect((entitySystem.get('character', 'npc_start_fallback') as any).current_location).toBe('town_square')
    expect(captured).toHaveLength(0)
  })

  it('家地点同权重按码点而非 localeCompare 决定恢复目标', async () => {
    const original = getDefinition<CompiledMap>('map_world')!
    putDefinition('map_world', compileMap({
      '/mods/demo/maps/places/p.toml': [
        '[[places]]', 'id = "a"', 'name = "甲"', 'type = "room"', '',
        '[[places]]', 'id = "Z"', 'name = "乙"', 'type = "room"', '',
        '[[places]]', 'id = "town_square"', 'name = "广场"', 'type = "town"',
      ].join('\n'),
    }, 'demo', { validateCondition: () => ({ ok: true }) }).map)
    try {
      const tied = {
        id: 'npc_tie', name: '同权', base: {}, current_location: 'removed_place',
        behavior: { home_locations: { a: 1, Z: 1 } },
      }
      await restoreFromSave(saveWith([{ id: 'player' }, tied], 10))
      expect((entitySystem.get('character', 'npc_tie') as any).current_location).toBe('Z')
    } finally {
      putDefinition('map_world', original)
    }
  })

  it('旧档未完成 move_path 一次性取消在记录起点，不猜新边并清空旧字段', async () => {
    const legacy = {
      id: 'npc_old_move', name: '旧移动', base: {}, current_location: 'town_square',
      ai_behavior: { id: 'move', type: 'move', start_time: at(8, 0), duration: 5, move_path: ['tavern', 'prison_cell_2'], move_final_target: 'prison_cell_2' },
    }
    await restoreFromSave(saveWith([{ id: 'player' }, legacy], 10))
    const moved = entitySystem.get('character', 'npc_old_move') as any
    expect(moved.current_location).toBe('tavern')
    expect(moved.ai_behavior).toMatchObject({ type: 'wait', duration: 0 })
    expect(moved.ai_behavior.move_path).toBeUndefined()
    expect(moved.ai_behavior.move_final_target).toBeUndefined()
    expect(captured).toHaveLength(0)
  })
})
