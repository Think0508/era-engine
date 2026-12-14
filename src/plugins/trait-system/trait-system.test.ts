import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { putDefinition } from '../../core/definition-registry'
import { loadTraitDefinitions } from './load'
import { onEnable } from './index'

function loadDefaults() {
  const raw = readFileSync('src/plugins/trait-system/data/default/trait.toml', 'utf8')
  return loadTraitDefinitions({
    '/src/plugins/trait-system/data/default/trait.toml': raw,
  }, 'x')
}

describe('trait-system', () => {
  let api: any

  beforeEach(() => {
    entitySystem.clear()
    bindingResolver.loadBindings({
      'trait-system': {
        same_sex_orientation: '同性倾向',
        shame: '羞耻心',
      },
    })
    entitySystem.register('character', 'a', {
      id: 'a',
      base: { '同性倾向': 75, '羞耻心': 120 },
    })
    putDefinition('trait', loadDefaults())
    onEnable({
      api: { register: (ns: string, methods: any) => { if (ns === 'trait') api = methods } },
    } as any)
  })

  afterEach(() => bindingResolver.loadBindings({}))

  it('绑定存在：读取并钳制到角色范围', () => {
    expect(api.get('a', 'same_sex_orientation')).toBe(75)
    expect(api.get('a', 'shame')).toBe(100)
  })

  it('未绑定角色返回 null，不伪造 50', () => {
    expect(api.get('a', 'perversion')).toBeNull()
    expect(api.getAll('a').same_sex_orientation).toBe(75)
    expect(api.getAll('a').perversion).toBeNull()
  })

  it('未知角色语义抛错', () => {
    expect(() => api.get('a', 'nope')).toThrow('未定义语义角色')
  })

  it('非数字绑定值抛错', () => {
    entitySystem.get('character', 'a')!.base!['羞耻心'] = 'bad'
    expect(() => api.get('a', 'shame')).toThrow('不是有限数字')
  })

  it('listRoles 包含默认角色', () => {
    expect(api.listRoles()).toContain('same_sex_orientation')
    expect(api.listRoles()).toContain('perversion')
  })
})
