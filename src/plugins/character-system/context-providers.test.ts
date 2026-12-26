import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  createContextValueScope,
  hasContextField,
  hasContextProvider,
} from '../../core/context-registry'
import { clearDefinitionData } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { onEnable } from './index'

describe('character-system 经验上下文目录', () => {
  beforeEach(async () => {
    clearContextProviders()
    clearDefinitionData()
    entitySystem.clear()
    entitySystem.register('character', 'girl', {
      id: 'girl',
      name: '少女',
      experience: { '0': 3 },
    })
    entitySystem.register('character', 'player', { id: 'player', name: '玩家' })
    await onEnable({
      api: {
        register: () => {},
        call: async () => {},
      },
      events: { on: () => {}, off: () => {}, emit: async () => {} },
      commands: { register: () => {}, unregister: () => {} },
      parent: null,
    } as never)
  })
  afterEach(() => {
    clearContextProviders()
    clearDefinitionData()
    entitySystem.clear()
  })

  it('experience.<数字id> 读取经验计数（缺省 0），非法字段拒绝', () => {
    expect(hasContextProvider('experience')).toBe(true)
    expect(hasContextField('experience', '0')).toBe(true)
    expect(hasContextField('experience', 'abc')).toBe(false)
    const scope = createContextValueScope({ subjectId: 'girl', otherId: null })
    expect(scope.resolve('experience', '0')).toEqual({ found: true, value: 3 })
    expect(scope.resolve('experience', '1')).toEqual({ found: true, value: 0 })
    expect(scope.resolve('experience', 'abc')).toEqual({ found: false })
  })
})
