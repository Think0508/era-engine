// 单元测试：地图数据（locations / graph / layout）加载
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadMaps } from './maps'

describe('loadMaps', () => {
  it('locations + graph 进入 LoadedMod', () => {
    const mod = createEmptyMod()
    loadMaps({
      '/mods/x/maps/locations/a.toml': '[[locations]]\nid = "a"\nname = "甲"\n',
      '/mods/x/maps/graph/g.toml': '[[edges]]\nfrom = "a"\nto = "b"\n',
    }, mod, 'x')
    expect(mod.locations.get('a')?.name).toBe('甲')
    expect(mod.graph).toEqual([{ from: 'a', to: 'b' }])
  })

  it('location 缺 id → 抛错并带文件路径', () => {
    expect(() => loadMaps({
      '/mods/x/maps/locations/bad.toml': '[[locations]]\nname = "无名"\n',
    }, createEmptyMod(), 'x')).toThrow(/bad\.toml/)
  })
})
