import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'
import { compileMap } from './compile'
import type { CompiledMap } from './model'
import { resolveContextLocation, toLocationData } from './projection'

const PLAYER = 'player'

beforeAll(async () => {
  await bootTestPlugins('test-mod')
})

beforeEach(() => {
  const player = entitySystem.get('character', PLAYER) as any
  if (player) {
    delete player.current_location
    player.travel = null
    if (player.sp_flag) delete player.sp_flag.offline
  }
})

afterAll(() => {
  const player = entitySystem.get('character', PLAYER) as any
  if (player) {
    player.current_location = 'town_square'
    player.travel = null
  }
})

describe('map location projection', () => {
  it('current_location 缺失/undefined 返回 undefined，显式 null 返回 null；旅行/离线返回 null', () => {
    expect(resolveContextLocation(null)).toBeUndefined()
    expect(resolveContextLocation({ id: 'missing' } as any)).toBeUndefined()
    expect(resolveContextLocation({ id: 'undef', current_location: undefined } as any)).toBeUndefined()
    expect(resolveContextLocation({ id: 'null', current_location: null } as any)).toBeNull()
    expect(resolveContextLocation({
      id: 'offline', current_location: 'town_square', travel: null, sp_flag: { offline: true },
    } as any)).toBeNull()
    expect(resolveContextLocation({
      id: 'traveling', current_location: 'town_square',
      travel: { id: 't', origin: 'town_square', destination: 'tavern', route: ['e'], startedAt: 0, arriveAt: 5 },
    } as any)).toBeNull()
    expect(resolveContextLocation({ id: 'unknown', current_location: 'no_such_place' } as any)).toBeUndefined()
  })

  it('已存在地点返回独立 LocationData，tags 变化不返回过期缓存', () => {
    const original = getDefinition<CompiledMap>('map_world')!
    try {
      const first = compileMap({
        '/mods/proj/maps/places/p.toml': '[[places]]\nid = "p"\nname = "甲"\ntype = "room"\ntags = ["a"]\n',
      }, 'proj').map
      putDefinition('map_world', first)
      const firstLoc = resolveContextLocation({ id: 'p', current_location: 'p', travel: null } as any)
      expect(firstLoc).toEqual({ id: 'p', name: '甲', parent: null, type: 'room', tags: ['a'] })

      const second = compileMap({
        '/mods/proj/maps/places/p.toml': '[[places]]\nid = "p"\nname = "甲"\ntype = "room"\ntags = ["a", "b"]\n',
      }, 'proj').map
      putDefinition('map_world', second)
      const secondLoc = resolveContextLocation({ id: 'p', current_location: 'p', travel: null } as any)
      expect(secondLoc?.tags).toEqual(['a', 'b'])

      secondLoc!.tags.push('mutated')
      const thirdLoc = resolveContextLocation({ id: 'p', current_location: 'p', travel: null } as any)
      expect(thirdLoc?.tags).toEqual(['a', 'b'])
      expect(thirdLoc).not.toBe(secondLoc)
    } finally {
      putDefinition('map_world', original)
    }
  })

  it('真实 boot/character-creation 回退：未写 current_location 走 legacy 位置，显式 null 才无位置', () => {
    const player = entitySystem.get('character', PLAYER) as any
    expect(player.current_location).toBeUndefined()
    expect(gameContext.getContext().location?.id).toBe('town_square')

    player.travel = null
    player.current_location = null
    expect(gameContext.getContext().location).toBeNull()

    player.current_location = 'town_square'
    expect(gameContext.getContext().location?.id).toBe('town_square')
    expect(toLocationData(getDefinition<CompiledMap>('map_world')!.catalog.getPlace('town_square')!).tags)
      .toContain('public')
  })
})
