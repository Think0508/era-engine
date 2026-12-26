import { describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { eventBus } from '../../core/event-bus'
import { getDefinition } from '../../core/definition-registry'
import type { CompiledMap } from './model'

describe('plan 2 cutover', () => {
  it('旧 map API 与 mod 地点投影不存在，目录/寻路/移动只走新契约', async () => {
    await bootTestPlugins('test-mod')
    const map = getDefinition<CompiledMap>('map_world')!
    expect((modLoader.getMod() as any).locations).toBeUndefined()
    const legacyMethods = [
      ['getCurrent', 'Location'].join(''),
      ['get', 'Reachable'].join(''),
      ['find', 'Path'].join(''),
      ['get', 'Children'].join(''),
      ['get', 'Ancestors'].join(''),
      ['get', 'Location'].join(''),
      ['has', 'Tag'].join(''),
      ['getMap', 'Layout'].join(''),
      ['move', 'To'].join(''),
    ]
    for (const method of legacyMethods) {
      expect(apiSystem.has('map', method), `legacy map.${method} 仍被注册`).toBe(false)
    }
    expect(apiSystem.has('map', 'getPlace')).toBe(true)
    expect(apiSystem.has('map', 'movePlayer')).toBe(true)
    expect(entitySystem.get('location', 'town_square')).not.toBeNull()
    expect(entitySystem.get('location', 'town_square')?.name).toBe(map.catalog.getPlace('town_square')?.name)

    const player = entitySystem.get('character', 'player') as any
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    player.current_location = 'town_square'

    const legacyEvents = [
      ['location:', 'enter'].join(''),
      ['location:', 'leave'].join(''),
      ['npc:', 'arrived'].join(''),
    ]
    const oldPayloads: any[] = []
    const arrived: any[] = []
    const departed: any[] = []
    const onOld = (p: any) => { oldPayloads.push(p) }
    const onArrived = (p: any) => { arrived.push(p) }
    const onDeparted = (p: any) => { departed.push(p) }
    for (const name of legacyEvents) eventBus.on(name as any, onOld)
    eventBus.on('map:arrived', onArrived)
    eventBus.on('map:departed', onDeparted)
    try {
      const moved = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
      expect(moved.ok).toBe(true)
      expect(player.current_location).toBe('tavern')
      expect(gameContext.getContext().location?.id).toBe('tavern')
      expect(gameContext.getContext().location?.name).toBe(map.catalog.getPlace('tavern')?.name)
      expect(oldPayloads).toEqual([])
      expect(departed).toHaveLength(1)
      expect(arrived).toHaveLength(1)
      expect(arrived[0]).toMatchObject({ actorId: 'player', to: 'tavern', method: 'travel', reason: 'eta' })
    } finally {
      for (const name of legacyEvents) eventBus.off(name as any, onOld)
      eventBus.off('map:arrived', onArrived)
      eventBus.off('map:departed', onDeparted)
    }
    void at
  })
})
