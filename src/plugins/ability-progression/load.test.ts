// 能力 / 天赋定义加载（owner: ability-progression）的单元测试。
import { describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { createEmptyMod } from '../../core/mod-parse/meta'
import { putDefinition } from '../../core/definition-registry'
import { loadAbilities } from './load'
import { validateCharacterAbilityRefs } from './validate'

describe('loadAbilities', () => {
  it('definitions/abilities/ 目录拆分合并 + 单文件兼容 + mod 覆盖插件默认', () => {
    const abilities = loadAbilities({
      '/src/plugins/p/data/default/abilities.toml': 'abilities = { "基础剑法" = { name = "基础剑法", type = "active", max_level = 3, tags = [] } }',
      '/mods/x/definitions/abilities.toml': 'abilities = { "华山剑法" = { name = "华山剑法", type = "active", max_level = 5, tags = [] } }',
      '/mods/x/definitions/abilities/sword.toml': 'abilities = { "青峰剑法" = { name = "青峰剑法", type = "passive", max_level = 5, tags = ["sword"] } }',
      '/mods/x/definitions/abilities/internal.toml': 'abilities = { "混元劲" = { name = "混元劲", type = "passive", max_level = 10, tags = ["internal"] } }',
      '/mods/x/definitions/abilities/override.toml': 'abilities = { "基础剑法" = { description = "mod 覆盖" } }',
    }, 'x')
    // 注释：用变量索引，避免属性扫描器把测试里的中文字面量当属性引用
    const def = (id: string) => abilities[id]
    expect(def('青峰剑法')).toBeDefined()  // 目录文件 1
    expect(def('混元劲')).toBeDefined()    // 目录文件 2
    expect(def('华山剑法')).toBeDefined()  // 单文件兼容
    // mod 覆盖插件默认：字段级深合并，未覆盖字段保留
    expect(def('基础剑法').description).toBe('mod 覆盖')
    expect(def('基础剑法').max_level).toBe(3)
  })
})

describe('validateCharacterAbilityRefs', () => {
  it('角色 abilities 键未定义 → warning', () => {
    errorReporter.clear()
    putDefinition('ability', {})
    const mod = createEmptyMod()
    mod.entities.set('character', new Map([
      ['npc_a', { id: 'npc_a', abilities: { 降龙十八掌: { level: 3, xp: 0 } } } as any],
    ]))
    validateCharacterAbilityRefs(mod, 'test-mod')
    const bare = errorReporter.getErrors().find(w => w.message.includes('降龙十八掌'))
    expect(bare).toBeDefined()
    expect(bare!.message).toContain('abilities')
  })
})
