// 单元测试：attributes.toml 合并后校验 + bindings.toml
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadAttributes, loadBindings } from './attributes'

beforeEach(() => errorReporter.clear())

describe('loadAttributes', () => {
  it('插件默认 + mod 定义合并；mod 只写 default 也合法（继承 type）', () => {
    const mod = createEmptyMod()
    loadAttributes({
      '/src/plugins/p/data/default/attributes.toml': '[attributes]\nhp = { type = "number", default = 1, category = "base" }\n',
      '/mods/x/definitions/attributes.toml': '[attributes]\nhp = { default = 2 }\n',
    }, mod, 'x')
    expect(mod.attributes.hp).toEqual({ type: 'number', default: 2, category: 'base' })
  })

  it('合并后仍缺 type → error + 跳过该属性（其余照常）', () => {
    const mod = createEmptyMod()
    loadAttributes({
      '/mods/x/definitions/attributes.toml': '[attributes]\n"坏" = { default = 1 }\n"好" = { type = "number", default = 1, category = "base" }\n',
    }, mod, 'x')
    expect(mod.attributes.坏).toBeUndefined()
    expect(mod.attributes.好).toBeDefined()
    const err = errorReporter.getErrors().find(e => e.severity === 'error')
    expect(err?.message).toContain('attributes.坏')
    expect(err?.file).toBe('/mods/x/definitions/attributes.toml')
  })
})

describe('loadBindings', () => {
  it('bindings.toml → mod.bindings', () => {
    const mod = createEmptyMod()
    loadBindings({ '/mods/x/bindings.toml': '[bindings.h-core]\nhp = "气血"\n' }, mod, 'x')
    expect(mod.bindings).toEqual({ 'h-core': { hp: '气血' } })
  })
})
