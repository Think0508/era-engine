// 单元测试：definitions 数据桶（能力/天赋/计数器/关系）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadDefinitions } from './definitions'

describe('loadDefinitions', () => {
  it('abilities / talents / counters 落位', () => {
    const mod = createEmptyMod()
    loadDefinitions({
      '/mods/x/definitions/abilities.toml': '[abilities."技能甲"]\nname = "技能甲"\ntype = "active"\n',
      '/mods/x/definitions/talents.toml': '[talents."天赋甲"]\nname = "天赋甲"\n',
      '/mods/x/definitions/counters.toml': '[[counters]]\nid = "c1"\nscope = "character"\n[[views]]\nid = "v1"\n',
    }, mod, 'x')
    expect(mod.abilities['技能甲']).toBeDefined()
    expect(mod.talentDefs['天赋甲']).toBeDefined()
    expect(mod.counterDefs['character:c1']).toBeDefined()
    expect(mod.counterViews['v1']).toBeDefined()
  })
})
