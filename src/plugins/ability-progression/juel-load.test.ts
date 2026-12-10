// 单元测试：宝珠定义加载（owner: ability-progression）——2026-12-10 从 core definitions.test.ts 迁入
import { describe, expect, it } from 'vitest'
import { loadJuels } from './load'

describe('loadJuels', () => {
  it('juels 落位（插件默认层 + mod 层）', () => {
    const juels = loadJuels({
      '/mods/x/definitions/juels.toml': '[juels."0"]\nname = "皮肤快感珠"\nstatus_attr = "皮肤"\n',
    }, 'x')
    expect(juels['0']).toBeDefined()
    expect(juels['0'].status_attr).toBe('皮肤')
  })
})
