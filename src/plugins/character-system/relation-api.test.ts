import { describe, expect, it, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { onEnable } from './index'

describe('character-system getRelations', () => {
  let api: any

  beforeEach(() => {
    entitySystem.clear()
    entitySystem.register('character', 'a', {
      id: 'a',
      name: '甲',
      relations: { b: { '好感度': 70, '夫妻': 1 } },
    })
    entitySystem.register('character', 'b', { id: 'b', name: '乙' })
    api = null
    onEnable({
      api: {
        register: (ns: string, methods: any) => { if (ns === 'character') api = methods },
        call: async () => {},
      },
      events: { on: () => {}, off: () => {}, emit: async () => {} },
      commands: { register: () => {}, unregister: () => {} },
      parent: null,
      gameState: { currentLocation: null, player: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 } },
    } as any)
  })

  it('返回目标的关系副本；缺省返回空对象', () => {
    expect(api.getRelations('a', 'b')).toEqual({ '好感度': 70, '夫妻': 1 })
    expect(api.getRelations('a', 'missing')).toEqual({})
    expect(api.getRelations('missing', 'b')).toEqual({})
  })

  it('修改返回值不污染实体', () => {
    const snapshot = api.getRelations('a', 'b')
    snapshot['好感度'] = 0
    expect(api.getRelations('a', 'b')['好感度']).toBe(70)
  })

  it('getSex 读取 base 性别，缺省返回 0', () => {
    const a = entitySystem.get('character', 'a') as any
    a.base = { '性别': 2 }
    expect(api.getSex('a')).toBe(2)
    expect(api.getSex('missing')).toBe(0)
  })
})
