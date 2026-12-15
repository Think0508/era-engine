import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  createContextValueScope,
  getContextFieldMeta,
  hasContextField,
  hasContextProvider,
} from '../../core/context-registry'
import { bindingResolver } from '../../core/binding-resolver'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { loadTraitDefinitions } from './load'
import { onEnable } from './index'

describe('trait-system 上下文目录', () => {
  beforeEach(() => {
    clearContextProviders()
    clearDefinitionData()
    entitySystem.clear()
    bindingResolver.loadBindings({})
    const raw = readFileSync('src/plugins/trait-system/data/default/trait.toml', 'utf8')
    putDefinition('trait', loadTraitDefinitions({
      '/src/plugins/trait-system/data/default/trait.toml': raw,
    }, 'x'))
    entitySystem.register('character', 'girl', {
      id: 'girl',
      name: '少女',
      social: { 羞耻心: 72, 观察力: 88 },
    })
    onEnable({ api: { register: () => {} } } as never)
  })
  afterEach(() => {
    clearContextProviders()
    clearDefinitionData()
    entitySystem.clear()
  })

  it('trait.<role> 只读字段带角色范围元数据，按字段惰性读取', () => {
    expect(hasContextProvider('trait')).toBe(true)
    expect(hasContextField('trait', 'shame')).toBe(true)
    expect(hasContextField('trait', '不存在')).toBe(false)
    expect(getContextFieldMeta('trait', 'shame')).toMatchObject({ min: -100, max: 100 })
    expect(getContextFieldMeta('trait', 'observation')).toMatchObject({ min: 0, max: 100 })
    const scope = createContextValueScope({ subjectId: 'girl', otherId: null })
    expect(scope.resolve('trait', 'shame')).toEqual({ found: true, value: 72 })
    expect(scope.resolve('trait', 'observation')).toEqual({ found: true, value: 88 })
  })
})
