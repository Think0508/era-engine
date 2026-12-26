import { describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { putDefinition } from '../../core/definition-registry'
import { bootTestPlugins } from '../../utils/test-helpers'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'

describe('map API', () => {
  it('通过 map_world 定义查询目录并规划路线', async () => {
    await bootTestPlugins('test-mod')
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nparent = "r"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\ntags = ["goal"]\n',
      '/mods/demo/maps/regions/r.toml': '[[regions]]\nid = "r"\nname = "区域"\ndefault_entry = "a"\n',
      '/mods/demo/maps/edges/e.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\ntime_cost = 4\n',
    }, 'demo', {
      validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }),
    }).map
    putDefinition('map_world', map)
    const plan = await apiSystem.call('map', 'planRoute', { actorId: 'player', from: 'a', target: 'b', atMinutes: 480 })
    expect(plan).toEqual({
      ok: true,
      destination: 'b',
      legs: [{ edgeId: 'ab', from: 'a', to: 'b', timeCost: 4 }],
      totalMinutes: 4,
    })
    expect(await apiSystem.call('map', 'getPlace', 'a')).toMatchObject({ id: 'a', name: '甲' })
    expect(await apiSystem.call('map', 'resolvePlace', 'r')).toMatchObject({ id: 'a' })
    expect((await apiSystem.call('map', 'listEdgesFrom', 'a')).map((e: any) => e.id)).toEqual(['ab'])
  })
})
