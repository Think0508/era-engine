import { describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { getDefinition } from '../../core/definition-registry'
import { modLoader } from '../../core/mod-loader'
import { apiSystem } from '../../core/api'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import type { CompiledMap } from './model'

describe('map runtime integration', () => {
  it('test-mod 迁移后只有一个目录/图，区域解析与旧 API 共用同一图', async () => {
    await bootTestPlugins('test-mod')
    const world = getDefinition<CompiledMap>('map_world')!
    expect(world.catalog.placeMap.size).toBe(6)
    expect(world.catalog.getRegion('town_area')?.defaultEntry).toBe('town_square')
    expect(world.catalog.resolvePlace('town_area')?.id).toBe('town_square')
    expect(modLoader.getMod()!.locations).toBe(world.catalog.placeMap)
    expect(entitySystem.get('location', 'town_square')).not.toBeNull()

    const atMinutes = gameTimeToTotalMinutes(gameContext.getContext().time)
    const plan = await apiSystem.call('map', 'planRoute', {
      actorId: 'player',
      from: 'town_square',
      target: 'town_area',
      atMinutes,
    })
    expect(plan).toEqual({ ok: true, destination: 'town_square', legs: [], totalMinutes: 0 })

    const planToTavern = await apiSystem.call('map', 'planRoute', {
      actorId: 'player',
      from: 'town_square',
      target: 'tavern',
      atMinutes,
    })
    expect(planToTavern).toEqual({
      ok: true,
      destination: 'tavern',
      legs: [{ edgeId: 'town_square_tavern:forward', from: 'town_square', to: 'tavern', timeCost: 5 }],
      totalMinutes: 5,
    })
    const reachable = await apiSystem.call('map', 'getReachable', 'town_square')
    expect(reachable).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: 'tavern', name: '酒馆', time_cost: 5 }),
      expect.objectContaining({ target: 'detention_corridor', name: '关押区走廊', time_cost: 30 }),
    ]))
    const path = await apiSystem.call('map', 'findPath', 'town_square', 'prison_cell_1')
    expect(path).toEqual({ path: ['town_square', 'detention_corridor', 'prison_cell_1'], total_minutes: 35 })
  })
})
