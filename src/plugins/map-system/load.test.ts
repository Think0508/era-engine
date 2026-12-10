// move.toml 加载（owner: map-system）的单元测试。
import { describe, expect, it } from 'vitest'
import { clearDefinitionData } from '../../core/definition-registry'
import { getMoveConfig, loadMoveConfig } from './load'
import { DEFAULT_MOVE_CONFIG } from './types'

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
