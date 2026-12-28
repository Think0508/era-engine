// move.toml 与 map_world 加载（owner: map-system）的单元测试。
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearDefinitionData, getDefinition, putDefinition, registerDefinitionLoader, runDefinitionLoaders,
} from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { createEmptyMod } from '../../core/mod-parse/meta'
import { getMapWorld, getMoveConfig, loadMapWorld, loadMoveConfig } from './load'
import type { CompiledMap } from './model'
import { syncLocationEntities } from './projection'
import { DEFAULT_MOVE_CONFIG } from './types'

afterEach(() => errorReporter.clear())

describe('move.toml 加载', () => {
  it('move.toml 新 schema 仅允许 edge_default_time_cost 且拒绝旧字段', () => {
    expect(loadMoveConfig({
      '/src/plugins/map-system/data/default/move.toml': '[move]\nedge_default_time_cost = 10\n',
      '/mods/x/definitions/move.toml': '[move]\nedge_default_time_cost = 25\n',
    }, 'x')).toEqual({ edge_default_time_cost: 25 })
    expect(() => loadMoveConfig({
      '/mods/x/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
    }, 'x')).toThrow('parent_time_cost')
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

  it('loadMapWorld 保持纯 loader；目录投影到地点实体池且以目录为权威', () => {
    const mod = createEmptyMod()
    const map = loadMapWorld({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = ["t"]\n',
    }, mod, 'demo')
    expect(map.catalog.placeMap.size).toBe(1)
    expect((mod as any).locations).toBeUndefined()

    entitySystem.clear()
    entitySystem.register('location', 'a', { id: 'a', name: '旧名', parent: 'old', type: 'old', tags: [] })
    entitySystem.register('location', 'extra', { id: 'extra', name: '外部', parent: null, type: 'room', tags: [] })
    syncLocationEntities(map.catalog)
    expect(entitySystem.get('location', 'a')).toMatchObject({ id: 'a', name: '甲', parent: null, type: 'room', tags: ['t'] })
    expect(entitySystem.get('location', 'extra')).toMatchObject({ id: 'extra', name: '外部' })
    entitySystem.clear()
  })

  it('存在已加载 move_config 时复用该定义；直接调用且无定义时仍解析 raw 并抛出配置错误', () => {
    clearDefinitionData()
    const raw = {
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/e.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\n',
    }
    try {
      expect(() => loadMapWorld({
        '/mods/demo/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
      }, createEmptyMod(), 'demo')).toThrow('parent_time_cost')

      putDefinition('move_config', { edge_default_time_cost: 25 })
      const map = loadMapWorld(raw, createEmptyMod(), 'demo')
      expect(map.graph.getEdge('ab')?.timeCost).toBe(25)
    } finally {
      clearDefinitionData()
      errorReporter.clear()
    }
  })

  it('正常定义加载流程中非法 move.toml 只报告一次且 map_world 仍以默认耗时加载', () => {
    clearDefinitionData()
    errorReporter.clear()
    registerDefinitionLoader({
      type: 'move_config',
      owner: 'map-system',
      load: (raw, _mod, modName) => loadMoveConfig(raw, modName),
    })
    registerDefinitionLoader({
      type: 'map_world',
      owner: 'map-system',
      load: loadMapWorld,
    })
    try {
      runDefinitionLoaders({
        '/mods/demo/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
        '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
        '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
        '/mods/demo/maps/edges/e.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\n',
      }, createEmptyMod(), 'demo')
      const moveErrors = errorReporter.getErrors().filter(e => String(e.message).includes('move.toml'))
      expect(moveErrors).toHaveLength(1)
      const map = getDefinition<CompiledMap>('map_world')
      expect(map?.graph.getEdge('ab')?.timeCost).toBe(10)
    } finally {
      clearDefinitionData()
      errorReporter.clear()
    }
  })
})
