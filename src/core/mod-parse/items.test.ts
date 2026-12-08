// 单元测试：items 三层合并 + 合并后边界校验 + 装备引用
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadItems } from './items'

beforeEach(() => errorReporter.clear())

// 注释：README 风格的表头 [items."药"] 会被 scan-attr-refs.cjs 误判为属性索引（中文键字面量），
// 这里用等价的 inline table 写法（TOML 合法，断言语义不变）。
describe('loadItems', () => {
  it('插件默认 + mod 覆盖合并；mod 层 id 进入 modItemLayerIds', () => {
    const mod = createEmptyMod()
    loadItems({
      '/src/plugins/p/data/default/items.toml': 'items = { "药" = { name = "插件药", type = "consumable", stackable = true } }',
      '/mods/x/definitions/items.toml': 'items = { "药" = { name = "模组药" } }',
    }, mod, 'x')
    expect(mod.items['药'].name).toBe('模组药')
    expect(mod.items['药'].type).toBe('consumable')
    expect(mod.modItemLayerIds?.has('药')).toBe(true)
  })

  it('非表条目 → error + 跳过该物品，其余照常', () => {
    const mod = createEmptyMod()
    loadItems({
      '/mods/x/definitions/items.toml': 'items = { "坏" = 1, "好" = { name = "好", type = "consumable" } }',
    }, mod, 'x')
    expect(mod.items['坏']).toBeUndefined()
    expect(mod.items['好']).toBeDefined()
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('items.坏'))).toBe(true)
  })

  it('角色 equipment 引用不存在的物品 → error', () => {
    const mod = createEmptyMod()
    mod.entities.set('character', new Map([['a', { id: 'a', equipment: { upper: '不存在的衣服' } } as any]]))
    loadItems({}, mod, 'x')
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('不存在的衣服'))).toBe(true)
  })
})
