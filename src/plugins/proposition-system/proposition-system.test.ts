import { beforeEach, describe, expect, it } from 'vitest'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import type { PluginContext } from '../../core/types'
import { onEnable } from './index'
import { clearPropositions, getKnower, getProposition, listPropositions, removeProposition, restorePropositions, serializePropositions, setKnower, upsertProposition } from './store'
import type { KnowerState } from './types'

function enablePlugin(): Record<string, unknown> {
  let registered: Record<string, unknown> = {}
  onEnable({
    api: {
      register: (namespace: string, methods: Record<string, unknown>) => {
        if (namespace === 'proposition') registered = methods
      },
    },
  } as unknown as PluginContext)
  return registered
}

describe('proposition-system', () => {
  beforeEach(() => {
    clearPropositions()
    clearGameStateProviders()
  })

  it('upsert/get 返回深拷贝', () => {
    const created = upsertProposition({
      id: 'p1',
      content: '甲与乙有持续关系',
      knowers: { 甲: { level: 'certain' } },
    })
    created.knowers['甲'].level = 'unknown'
    expect(getProposition('p1')?.knowers['甲'].level).toBe('certain')
    expect(getKnower('p1', '甲')?.level).toBe('certain')
  })

  it('setKnower 支持增改，缺命题返回 false', () => {
    upsertProposition({ id: 'p1', content: 'x' })
    expect(setKnower('p1', '乙', { level: 'suspect', basis: 'evidence' })).toBe(true)
    expect(getKnower('p1', '乙')).toEqual({ level: 'suspect', basis: 'evidence' })
    expect(setKnower('missing', '甲', { level: 'certain' })).toBe(false)
  })

  it('非法认知程度/依据抛错', () => {
    expect(() => upsertProposition({ id: 'p', content: 'x', knowers: { a: { level: 'maybe' } as unknown as KnowerState } })).toThrow('知情程度')
    expect(() => upsertProposition({ id: 'p', content: 'x', knowers: { a: { level: 'certain', basis: 'guess' } as unknown as KnowerState } })).toThrow('依据')
  })

  it('serialize/restore 往返', () => {
    upsertProposition({ id: 'p1', content: 'x', knowers: { a: { level: 'believe' } } })
    const snapshot = serializePropositions()
    clearPropositions()
    restorePropositions(snapshot)
    expect(getKnower('p1', 'a')?.level).toBe('believe')
  })

  it('remove 与 list', () => {
    upsertProposition({ id: 'p1', content: 'a' })
    upsertProposition({ id: 'p2', content: 'b' })
    expect(listPropositions().map(p => p.id)).toEqual(['p1', 'p2'])
    expect(removeProposition('p1')).toBe(true)
    expect(removeProposition('p1')).toBe(false)
    expect(listPropositions().map(p => p.id)).toEqual(['p2'])
  })

  it('id 去空白后存储并拒绝纯空白 id；知情状态仅保留规范字段', () => {
    const created = upsertProposition({
      id: '  p1  ',
      content: 'x',
      knowers: { a: { level: 'certain', extra: 'ignored' } as unknown as KnowerState },
    })
    expect(created.id).toBe('p1')
    expect(getProposition('p1')).not.toBeNull()
    expect(getKnower('p1', 'a')).toEqual({ level: 'certain' })
    setKnower('p1', 'b', { level: 'suspect', acknowledgment: 'deny', extra: 'ignored' } as unknown as KnowerState)
    expect(getKnower('p1', 'b')).toEqual({ level: 'suspect', acknowledgment: 'deny' })
    expect(() => upsertProposition({ id: '   ', content: 'x' })).toThrow('缺少非空 id')
  })

  it('onEnable 注册 proposition API 与 proposition-system 存档提供器', () => {
    const registered = enablePlugin()
    expect(Object.keys(registered).sort()).toEqual(['get', 'getKnower', 'list', 'remove', 'setKnower', 'upsert'])
    for (const method of Object.values(registered)) {
      expect(typeof method).toBe('function')
    }
    expect(getGameStateProviders().some(p => p.id === 'proposition-system')).toBe(true)
  })

  it('provider restore: 数据缺失时清空已有命题', () => {
    enablePlugin()
    upsertProposition({ id: 'p1', content: 'x', knowers: { a: { level: 'certain' } } })
    const provider = getGameStateProviders().find(p => p.id === 'proposition-system')!
    provider.restore(undefined as never)
    expect(listPropositions()).toEqual([])
  })

  it('provider restore: propositions 非数组时抛错', () => {
    enablePlugin()
    upsertProposition({ id: 'p1', content: 'x' })
    const provider = getGameStateProviders().find(p => p.id === 'proposition-system')!
    expect(() => provider.restore({ propositions: 'bad' })).toThrow('restore 数据必须是数组')
    expect(getProposition('p1')).not.toBeNull()
  })
})
