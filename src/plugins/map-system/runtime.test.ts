import { describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { getDefinition } from '../../core/definition-registry'
import { modLoader } from '../../core/mod-loader'
import { apiSystem } from '../../core/api'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import type { CompiledMap } from './model'

describe('map runtime integration', () => {
  it('test-mod 目录/图是唯一来源，查询/规划只走新契约', async () => {
    await bootTestPlugins('test-mod')
    const world = getDefinition<CompiledMap>('map_world')!
    expect(world.catalog.placeMap.size).toBe(6)
    expect(world.catalog.getRegion('town_area')?.defaultEntry).toBe('town_square')
    expect(world.catalog.resolvePlace('town_area')?.id).toBe('town_square')
    expect((modLoader.getMod() as any).locations).toBeUndefined()
    expect(entitySystem.get('location', 'town_square')?.name).toBe(world.catalog.getPlace('town_square')?.name)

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
    const edges = await apiSystem.call('map', 'listEdgesFrom', 'town_square')
    expect(edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'town_square_tavern:forward', to: 'tavern', timeCost: 5 }),
      expect.objectContaining({ id: 'town_square_detention:forward', to: 'detention_corridor', timeCost: 30 }),
    ]))
    const planToCell = await apiSystem.call('map', 'planRoute', {
      actorId: 'player',
      from: 'town_square',
      target: 'prison_cell_1',
      atMinutes,
    })
    expect(planToCell).toMatchObject({
      ok: true,
      destination: 'prison_cell_1',
      legs: [
        { edgeId: 'town_square_detention:forward', from: 'town_square', to: 'detention_corridor', timeCost: 30 },
        { edgeId: 'detention_prison_cell_1:forward', from: 'detention_corridor', to: 'prison_cell_1', timeCost: 5 },
      ],
      totalMinutes: 35,
    })
  })
})
