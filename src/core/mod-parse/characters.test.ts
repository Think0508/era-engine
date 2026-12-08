// 单元测试：角色加载（模板/roster/named）与边界 schema
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadCharacterData } from './characters'

beforeEach(() => errorReporter.clear())

describe('loadCharacterData', () => {
  it('roster 条目经模板解析后注册', () => {
    const mod = createEmptyMod()
    loadCharacterData({
      '/mods/x/templates/character/base.toml': 'name = "模板名"\nbase = { hp = 10 }\n',
      '/mods/x/characters/roster.toml': '[[roster]]\nid = "a"\ntemplate = "base"\n',
    }, mod, 'x')
    const chars = mod.entities.get('character')!
    expect(chars.get('a')?.name).toBe('模板名')
    expect((chars.get('a') as any).base.hp).toBe(10)
  })

  it('named base.toml 覆盖 roster 同名 id', () => {
    const mod = createEmptyMod()
    loadCharacterData({
      '/mods/x/characters/roster.toml': '[[roster]]\nid = "a"\nname = "roster 名"\n',
      '/mods/x/characters/named/a/base.toml': 'name = "named 名"\n',
    }, mod, 'x')
    expect(mod.entities.get('character')!.get('a')?.name).toBe('named 名')
  })

  it('roster 条目缺 id → error + 跳过（其余照常）', () => {
    const mod = createEmptyMod()
    loadCharacterData({
      '/mods/x/characters/roster.toml': '[[roster]]\nname = "无 id"\n[[roster]]\nid = "ok"\nname = "正常"\n',
    }, mod, 'x')
    const chars = mod.entities.get('character')!
    expect(chars.has('ok')).toBe(true)
    expect(chars.size).toBe(1)
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('roster[0].id'))).toBe(true)
  })
})
