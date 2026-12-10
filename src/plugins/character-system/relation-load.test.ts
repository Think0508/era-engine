// 单元测试：关系定义加载（owner: character-system）——2026-12-10 从 core definitions.test.ts 迁入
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
})
