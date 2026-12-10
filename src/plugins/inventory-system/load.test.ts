// 单元测试：items 三层合并 + 合并后边界校验 + 装备引用 + use 校验
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { putDefinition } from '../../core/definition-registry'
import { createEmptyMod } from '../../core/mod-parse/meta'
import { loadItems, validateItemUses, loadEquipmentSlots } from './load'
import { validateAttributeModList } from '../../core/mod-validate'

beforeEach(() => errorReporter.clear())

// 注释：README 风格的表头 [items."药"] 会被 scan-attr-refs.cjs 误判为属性索引（中文键字面量），
// 这里用等价的 inline table 写法（TOML 合法，断言语义不变）。
describe('loadItems', () => {
  it('插件默认 + mod 覆盖合并', () => {
    const mod = createEmptyMod()
    const items = loadItems({
      '/src/plugins/p/data/default/items.toml': 'items = { "药" = { name = "插件药", type = "consumable", stackable = true } }',
      '/mods/x/definitions/items.toml': 'items = { "药" = { name = "模组药" } }',
    }, mod, 'x')
    expect(items['药'].name).toBe('模组药')
    expect(items['药'].type).toBe('consumable')
  })

  it('非表条目 → error + 跳过该物品，其余照常', () => {
    const mod = createEmptyMod()
    const items = loadItems({
      '/mods/x/definitions/items.toml': 'items = { "坏" = 1, "好" = { name = "好", type = "consumable" } }',
    }, mod, 'x')
    expect(items['坏']).toBeUndefined()
    expect(items['好']).toBeDefined()
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('items.坏'))).toBe(true)
  })

  it('角色 equipment 引用不存在的物品 → error', () => {
    const mod = createEmptyMod()
    mod.entities.set('character', new Map([['a', { id: 'a', equipment: { upper: '不存在的衣服' } } as any]]))
    loadItems({}, mod, 'x')
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('不存在的衣服'))).toBe(true)
  })

  it('use 未注册 → validateItemUses 只报 mod 层物品', () => {    const mod = createEmptyMod()
    const items = loadItems({
      '/src/plugins/p/data/default/items.toml': 'items = { "默认药" = { name = "默认药", type = "consumable", stackable = true, use = ["nope"] } }',
      '/mods/x/definitions/items.toml': 'items = { "模组药" = { name = "模组药", type = "consumable", stackable = true, use = ["nope"] } }',
    }, mod, 'x')
    putDefinition('item', items)
    validateItemUses()
    const hits = errorReporter.getErrors().filter(e => e.message.includes("use 值 'nope' 未注册"))
    expect(hits).toHaveLength(1)
    expect(hits[0].message).toContain('模组药')
  })

  it('attribute_mods 交叉校验：未定义属性 + 装备 per_level', () => {
    const mod = createEmptyMod()
    ;(mod.attributes as any)['修正测试值'] = { type: 'number' }
    const items = loadItems({
      '/mods/x/definitions/items/bad.toml': 'items = { "坏护腕" = { name = "坏护腕", type = "clothing", stackable = false, attribute_mods = [ { attr = "不存在的属性", flat = 1 } ] }, "坏等级护腕" = { name = "坏等级护腕", type = "clothing", stackable = false, attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2 } ] } }',
    }, mod, 'x')
    for (const [id, def] of Object.entries(items)) {
      validateAttributeModList(`物品 '${id}'`, def.attribute_mods, false, 'attribute_mods', mod.attributes)
    }
    const messages = errorReporter.getErrors().map(e => e.message)
    expect(messages.some(m => m.includes('坏护腕') && m.includes('不存在的属性'))).toBe(true)
    expect(messages.some(m => m.includes('坏等级护腕') && m.includes('per_level'))).toBe(true)
  })

  it('装备槽位：插件默认 + mod 整段覆盖（不深合并）', () => {
    const slots = loadEquipmentSlots({
      '/src/plugins/p/data/default/equipment.toml': '[[slots]]\nid = "upper"\nname = "上装"\ncategory = "clothing"\n[[slots]]\nid = "lower"\nname = "下装"\ncategory = "clothing"\n',
      '/mods/x/definitions/equipment.toml': '[[slots]]\nid = "head"\nname = "头"\ncategory = "clothing"\n',
    }, 'x')
    expect(slots.map(s => s.id)).toEqual(['head'])
  })
})
