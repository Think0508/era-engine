import { beforeAll, describe, expect, it } from 'vitest'
import { entitySystem } from '../core/entity-system'
import { apiSystem } from '../core/api'
import { bootTestPlugins } from '../utils/test-helpers'

// 注释：Phase 6 集成测试——map-system + character-system 真实启动协同工作

describe('Phase 6 集成测试', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  it('character-system 通过 map API 初始化角色 current_location', () => {
    const player = entitySystem.get('character', 'player') as any
    expect(player.current_location).toBe('town_square')
    const innkeeper = entitySystem.get('character', 'innkeeper') as any
    expect(innkeeper.current_location).toBe('tavern')
    const guard = entitySystem.get('character', 'guard') as any
    expect(guard.current_location).toBe('town_square')
  })

  it('character API getCharactersAt 返回正确角色', async () => {
    const charsAtTavern = await apiSystem.call('character', 'getCharactersAt', 'tavern')
    expect(charsAtTavern.some((c: any) => c.id === 'innkeeper')).toBe(true)
    expect(charsAtTavern.some((c: any) => c.id === 'guard')).toBe(false)
  })

  it('map API 暴露目录/寻路/移动新契约', async () => {
    const tavern = await apiSystem.call('map', 'getPlace', 'tavern')
    expect(tavern?.name).toBe('酒馆')
    const edges = await apiSystem.call('map', 'listEdgesFrom', 'town_square')
    expect(edges.some((edge: any) => edge.to === 'tavern')).toBe(true)
    expect(apiSystem.has('map', 'movePlayer')).toBe(true)
    expect(apiSystem.has('map', 'planRoute')).toBe(true)
  })
})
