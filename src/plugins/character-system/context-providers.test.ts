import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  createContextValueScope,
  getContextFieldMeta,
  hasContextField,
  hasContextProvider,
} from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { onEnable } from './index'

describe('character-system 关系/经验上下文目录', () => {
  beforeEach(() => {
    clearContextProviders()
    clearDefinitionData()
    entitySystem.clear()
    putDefinition('relation', {
      types: {
        好感度: { name: '好感度', min: 0, max: 100, default: 30 },
        夫妻: { name: '夫妻', kind: 'relation' },
      },
      pairs: {},
      groups: {},
    } as never)
    entitySystem.register('character', 'girl', {
      id: 'girl',
      name: '少女',
      relations: { player: { 好感度: 70, 夫妻: 1 } },
      experience: { '0': 3 },
    })
    entitySystem.register('character', 'player', { id: 'player', name: '玩家' })
    onEnable({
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

  it('relation.<type> 读取 subject→other 关系（缺失用定义默认值），按定义校验与给范围', () => {
    expect(hasContextProvider('relation')).toBe(true)
    expect(hasContextField('relation', '好感度')).toBe(true)
    expect(hasContextField('relation', '不存在')).toBe(false)
    expect(getContextFieldMeta('relation', '好感度')).toMatchObject({ min: 0, max: 100 })
    expect(getContextFieldMeta('relation', '夫妻')).toMatchObject({ min: -1, max: 1 })

    const scope = createContextValueScope({ subjectId: 'girl', otherId: 'player' })
    expect(scope.resolve('relation', '好感度')).toEqual({ found: true, value: 70 })
    expect(scope.resolve('relation', '夫妻')).toEqual({ found: true, value: 1 })
    // 无对应关系条目时取定义 default；无 counterpart 时不适用
    const stranger = createContextValueScope({ subjectId: 'player', otherId: 'girl' })
    expect(stranger.resolve('relation', '好感度')).toEqual({ found: true, value: 30 })
    const noOther = createContextValueScope({ subjectId: 'girl', otherId: null })
    expect(noOther.resolve('relation', '好感度')).toEqual({ found: false })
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
