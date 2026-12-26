// move.toml 与 map_world 加载（owner: map-system）的单元测试。
import { afterEach, describe, expect, it } from 'vitest'
import { clearDefinitionData } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { createEmptyMod } from '../../core/mod-parse/meta'
import { getMapWorld, getMoveConfig, loadMapWorld, loadMoveConfig } from './load'
import { DEFAULT_MOVE_CONFIG } from './types'

afterEach(() => errorReporter.clear())

describe('move.toml 加载', () => {
  it('插件默认 + mod 覆盖；未覆盖字段保留内置默认', () => {
    const cfg = loadMoveConfig({
      '/src/plugins/map-system/data/default/move.toml': '[move]\nparent_time_cost = 10\nchild_time_cost = 5\n',
      '/mods/x/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
    }, 'x')
    expect(cfg.parent_time_cost).toBe(20)
    expect(cfg.child_time_cost).toBe(5)
    expect(cfg.edge_default_time_cost).toBe(10)
  })

  it('getMoveConfig 未加载时返回稳定默认', () => {
    clearDefinitionData()
    expect(getMoveConfig()).toEqual(DEFAULT_MOVE_CONFIG)
  })
})

describe('loadMapWorld', () => {
  it('经定义回调校验条件并只保留有效边', () => {
    const raw = {
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/good.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\ntime_cost = 2\n',
      '/mods/demo/maps/edges/bad.toml': '[[edges]]\nid = "bad"\nfrom = "a"\nto = "b"\ntime_cost = 2\ncondition = "location.id == \\"a\\""\n',
    }
    const map = loadMapWorld(raw, createEmptyMod(), 'demo')
    expect(map.catalog.getPlace('a')?.name).toBe('甲')
    expect(map.graph.edges().map(e => e.id)).toEqual(['ab'])
    const errors = errorReporter.getErrorsBySource('map-system')
    expect(errors.some(e => e.severity === 'error' && e.message.includes('condition'))).toBe(true)
  })

  it('未加载定义时 getMapWorld 返回 null', () => {
    expect(getMapWorld()).toBeNull()
  })
})
