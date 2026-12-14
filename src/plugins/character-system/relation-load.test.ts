// 单元测试：关系定义加载（owner: character-system）——2026-12-10 从 core definitions.test.ts 迁入
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadRelationDefinitions } from './relation-load'

describe('loadRelationDefinitions', () => {
  it('relations 三段解析 + groups 展开', () => {
    const defs = loadRelationDefinitions({
      '/mods/x/definitions/relations.toml': `
[types]
"好感度" = { min = 0, max = 100 }
"父母子女（为大）" = { kind = "relation", pair = "parent_child", side = "big" }
[pairs]
[pairs.parent_child]
panel = "父子"
[groups]
"血亲" = [{ pair = "parent_child" }]
`,
    }, 'x')
    expect(defs.types['好感度']).toBeDefined()
    expect(Object.values(defs.groups)[0]).toEqual(['父母子女（为大）'])
  })

  it('默认关系定义包含情欲度与一般关系类型', () => {
    const raw = readFileSync('src/plugins/character-system/data/default/relations.toml', 'utf8')
    const defs = loadRelationDefinitions({
      '/src/plugins/character-system/data/default/relations.toml': raw,
    }, 'x')
    expect(defs.types['情欲度']).toMatchObject({ min: 0, max: 100 })
    expect(defs.types['夫妻']).toMatchObject({ kind: 'relation', pair: 'spouse' })
    expect(defs.types['恋人']).toMatchObject({ kind: 'relation', pair: 'lover' })
    expect(defs.types['情人']).toMatchObject({ kind: 'relation', pair: 'paramour' })
    expect(defs.types['炮友']).toMatchObject({ kind: 'relation', pair: 'fwb' })
  })
})
