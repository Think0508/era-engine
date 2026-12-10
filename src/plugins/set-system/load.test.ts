// sets.toml 加载（owner: set-system）的单元测试。
import { describe, expect, it } from 'vitest'
import { putDefinition } from '../../core/definition-registry'
import { getSets, loadSets } from './load'

describe('sets 定义加载', () => {
  it('definitions/sets.toml → 套装列表；无文件 = 空数组', () => {
    expect(loadSets({}, 'x')).toEqual([])

    const sets = loadSets({
      '/mods/x/definitions/sets.toml': [
        '[[sets]]',
        'id = "五岳剑法"',
        'name = "五岳剑法"',
        'members = { abilities = ["华山剑法"] }',
        '[[sets.bonuses]]',
        'required_count = 1',
      ].join('\n'),
    }, 'x')
    expect(sets).toHaveLength(1)
    expect(sets[0].id).toBe('五岳剑法')
    expect(sets[0].bonuses[0].required_count).toBe(1)
  })

  it('getSets 读注册表（未加载时返回稳定空数组）', () => {
    expect(getSets()).toEqual([])
    putDefinition('set', [{ id: 'a', name: 'a', members: {}, bonuses: [] }])
    expect(getSets()[0].id).toBe('a')
  })
})
