import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import * as propositionSystem from './index'
import {
  clearPropositions,
  getAcknowledgment,
  getKnower,
  getProposition,
  listByCharacter,
  listPropositions,
  removeProposition,
  restorePropositions,
  reviseKnower,
  reviseProposition,
  serializePropositions,
  setAcknowledgment,
  setKnower,
  upsertProposition,
} from './store'
import type { CharacterBelief, KnowerState, Proposition, PropositionInput } from './types'

interface PropositionApi {
  upsert: (input: PropositionInput) => Proposition
  get: (id: string) => Proposition | null
  setKnower: (id: string, charId: string, state: KnowerState) => boolean
  getKnower: (id: string, charId: string) => KnowerState | null
  reviseKnower: (id: string, charId: string, revision: Record<string, unknown>) => KnowerState | null
  revise: (id: string, revision: Record<string, unknown>) => Proposition | null
  setAcknowledgment: (id: string, charId: string, ack: string) => boolean
  getAcknowledgment: (id: string, charId: string) => string | null
  remove: (id: string) => boolean
  list: (filter?: Record<string, unknown>) => Proposition[]
  listByCharacter: (charId: string, options?: Record<string, unknown>) => CharacterBelief[]
}

describe('proposition-system v2', () => {
  beforeEach(() => {
    clearPropositions()
    clearGameStateProviders()
    apiSystem.clear()
  })
  afterEach(() => {
    clearPropositions()
    clearGameStateProviders()
  })

  it('upsert 归一化真值/来源/证据引用/分类与 knowers/acknowledgments（分离存储）', () => {
    const created = upsertProposition({
      id: ' p1 ',
      content: '他有把柄',
      category: ' claim ',
      truth: 'false',
      source: ' ev1 ',
      evidenceRefs: [' e1 ', 'e2', 'e1'],
      knowers: {
        girl: { level: 'believe', basis: 'told', source: 'ev1', evidenceRefs: ['e1', 'e1'] },
        guard: { level: 'suspect' },
      },
      acknowledgments: { girl: 'deny' },
    })
    expect(created).toEqual({
      id: 'p1',
      content: '他有把柄',
      category: 'claim',
      truth: 'false',
      source: 'ev1',
      evidenceRefs: ['e1', 'e2'],
      knowers: {
        girl: { level: 'believe', basis: 'told', source: 'ev1', evidenceRefs: ['e1'] },
        guard: { level: 'suspect' },
      },
      acknowledgments: { girl: 'deny' },
    })
    expect('acknowledgment' in created.knowers.girl).toBe(false)
    expect(getProposition(' p1 ')).toEqual(created)
    expect(getProposition('p1')).not.toBe(created)
  })

  it('默认 truth=unknown / evidenceRefs=[] / acknowledgments={}，多余 knower 字段被丢弃', () => {
    const created = upsertProposition({
      id: 'p2',
      content: '',
      knowers: {
        a: { level: 'certain', acknowledgment: 'accept', extra: 1 } as never,
      },
    })
    expect(created.truth).toBe('unknown')
    expect(created.evidenceRefs).toEqual([])
    expect(created.acknowledgments).toEqual({})
    expect(created.knowers.a).toEqual({ level: 'certain' })
    expect(created.content).toBe('')
  })

  it('校验错误明确', () => {
    expect(() => upsertProposition({ id: '  ', content: 'x' })).toThrow('缺少非空 id')
    expect(() => upsertProposition({ id: 'p', content: 1 as never })).toThrow("缺少 content")
    expect(() => upsertProposition({ id: 'p', content: 'x', truth: 'maybe' as never })).toThrow("真值 'maybe' 非法")
    expect(() => upsertProposition({ id: 'p', content: 'x', category: '' })).toThrow('category 必须是非空字符串')
    expect(() => upsertProposition({ id: 'p', content: 'x', source: ' ' })).toThrow('source 必须是非空字符串')
    expect(() => upsertProposition({ id: 'p', content: 'x', evidenceRefs: [1 as never] })).toThrow('evidenceRefs[0]')
    expect(() => upsertProposition({ id: 'p', content: 'x', knowers: { a: { level: 'bad' as never } } })).toThrow("知情程度 'bad' 非法")
    expect(() => upsertProposition({ id: 'p', content: 'x', knowers: { a: { level: 'believe', basis: 'bad' as never } } })).toThrow("依据 'bad' 非法")
    expect(() => upsertProposition({ id: 'p', content: 'x', acknowledgments: { a: 'bad' as never } })).toThrow("承认状态 'bad' 非法")
  })

  it('setKnower / getKnower / reviseKnower：支持不降级的覆盖与显式修正（升级/降级/清字段）', () => {
    upsertProposition({ id: 'p1', content: 'x' })
    expect(setKnower('missing', 'a', { level: 'believe' })).toBe(false)
    expect(setKnower('p1', 'a', { level: 'believe', basis: 'witness', source: 'e1', evidenceRefs: ['e1'] })).toBe(true)
    expect(getKnower('p1', 'a')).toEqual({ level: 'believe', basis: 'witness', source: 'e1', evidenceRefs: ['e1'] })

    const downgraded = reviseKnower('p1', 'a', { level: 'suspect', basis: 'evidence' })
    expect(downgraded).toEqual({ level: 'suspect', basis: 'evidence', source: 'e1', evidenceRefs: ['e1'] })
    const cleared = reviseKnower('p1', 'a', { basis: null, source: null, evidenceRefs: [] })
    expect(cleared).toEqual({ level: 'suspect' })
    expect(reviseKnower('missing', 'a', { level: 'believe' })).toBeNull()
    expect(() => reviseKnower('p1', 'new', { basis: 'told' })).toThrow('必须提供 level')
    const createdState = reviseKnower('p1', 'new', { level: 'believe', basis: 'told' })
    expect(createdState).toEqual({ level: 'believe', basis: 'told' })
    expect(getKnower('p1', 'nobody')).toBeNull()
  })

  it('reviseProposition：修正真值/来源/证据引用/分类与内容', () => {
    upsertProposition({ id: 'p1', content: 'x', truth: 'unknown' })
    const revised = reviseProposition('p1', {
      content: 'y',
      category: 'event',
      truth: 'true',
      source: 'ev9',
      evidenceRefs: ['e1', 'e1', 'e2'],
    })
    expect(revised).toMatchObject({
      content: 'y',
      category: 'event',
      truth: 'true',
      source: 'ev9',
      evidenceRefs: ['e1', 'e2'],
    })
    expect(reviseProposition('missing', { content: 'y' })).toBeNull()
    expect(reviseProposition('p1', { category: null, source: null })!.category).toBeUndefined()
    expect(reviseProposition('p1', { source: null })!.source).toBeUndefined()
    expect(() => reviseProposition('p1', { truth: 'bad' as never })).toThrow('真值')
  })

  it('setAcknowledgment / getAcknowledgment 独立于 KnowerState', () => {
    upsertProposition({ id: 'p1', content: 'x', knowers: { a: { level: 'believe' } } })
    expect(setAcknowledgment('p1', 'a', 'accept')).toBe(true)
    expect(getAcknowledgment('p1', 'a')).toBe('accept')
    expect(getKnower('p1', 'a')).toEqual({ level: 'believe' })
    expect(setAcknowledgment('missing', 'a', 'deny')).toBe(false)
    expect(() => setAcknowledgment('p1', 'b', 'bad' as never)).toThrow('承认状态')
    expect(getAcknowledgment('p1', 'b')).toBeNull()
  })

  it('list 过滤与按角色反查 listByCharacter（含 minLevel/basis 与 acknowledgment）', () => {
    upsertProposition({
      id: 'p1',
      content: 'a',
      category: 'claim',
      truth: 'true',
      knowers: { girl: { level: 'certain', basis: 'witness' }, boy: { level: 'suspect', basis: 'inference' } },
      acknowledgments: { girl: 'accept' },
    })
    upsertProposition({
      id: 'p2',
      content: 'b',
      category: 'event',
      truth: 'false',
      knowers: { girl: { level: 'believe' } },
    })
    upsertProposition({ id: 'p3', content: 'c', truth: 'unknown' })

    expect(listPropositions().map(p => p.id)).toEqual(['p1', 'p2', 'p3'])
    expect(listPropositions({ category: 'claim' }).map(p => p.id)).toEqual(['p1'])
    expect(listPropositions({ truth: 'false' }).map(p => p.id)).toEqual(['p2'])
    expect(listPropositions({ knowerId: 'boy' }).map(p => p.id)).toEqual(['p1'])
    expect(listPropositions({ minLevel: 'believe' }).map(p => p.id)).toEqual(['p1', 'p2'])
    expect(listPropositions({ basis: 'inference' }).map(p => p.id)).toEqual(['p1'])

    const beliefs = listByCharacter('girl')
    expect(beliefs.map(item => item.proposition.id)).toEqual(['p1', 'p2'])
    expect(beliefs[0].knower).toEqual({ level: 'certain', basis: 'witness' })
    expect(beliefs[0].acknowledgment).toBe('accept')
    expect(listByCharacter('girl', { minLevel: 'certain' }).map(item => item.proposition.id)).toEqual(['p1'])
    expect(listByCharacter('girl', { basis: 'inference' })).toEqual([])
    expect(listByCharacter('nobody')).toEqual([])
    expect(() => listByCharacter('')).toThrow('charId 必须是非空字符串')
    expect(() => listByCharacter('girl', { minLevel: 'bad' as never })).toThrow('minLevel')
    expect(() => listByCharacter('girl', { basis: 'bad' as never })).toThrow('basis')
  })

  it('remove / 序列化 / restore（缺省清空、非法原子保留原状态）', () => {
    upsertProposition({ id: 'p1', content: 'x', truth: 'true', knowers: { a: { level: 'believe' } }, acknowledgments: { a: 'deny' } })
    upsertProposition({ id: 'p2', content: 'y' })
    expect(removeProposition('p2')).toBe(true)
    expect(removeProposition('p2')).toBe(false)
    const serialized = serializePropositions()
    clearPropositions()
    restorePropositions(serialized)
    expect(getProposition('p1')!.truth).toBe('true')
    expect(getAcknowledgment('p1', 'a')).toBe('deny')
    expect(() => restorePropositions('x')).toThrow('restore 数据必须是数组')
    expect(() => restorePropositions([{ id: 'bad', content: 3 }])).toThrow('缺少 content')
    expect(getProposition('p1')).not.toBeNull()
  })

  it('onLoad/onEnable 注册 API 与 save provider；restore 缺数据清空', () => {
    const api: PluginContext['api'] = {
      register: (namespace, methods) =>
        apiSystem.register(namespace, methods as unknown as Parameters<typeof apiSystem.register>[1]),
      call: (namespace, method, ...args) => apiSystem.call(namespace, method, ...args),
      bind: <T extends object>(namespace: string) => apiSystem.bind<T>(namespace),
      bindSync: <T extends object>(namespace: string) => apiSystem.bindSync<T>(namespace),
    }
    const enableCtx: PluginContext = {
      api,
      commands: commandRegistry as unknown as PluginContext['commands'],
      parent: null,
      events: eventBus as unknown as PluginContext['events'],
    }
    propositionSystem.onLoad(enableCtx)
    propositionSystem.onEnable(enableCtx)
    const entry = apiSystem.list().find(item => item.namespace === 'proposition')
    expect(entry?.methods).toEqual([
      'get', 'getAcknowledgment', 'getKnower', 'list', 'listByCharacter',
      'remove', 'revise', 'reviseKnower', 'setAcknowledgment', 'setKnower', 'upsert',
    ])
    const bound = apiSystem.bindSync<PropositionApi>('proposition')
    bound.upsert({ id: 'p1', content: 'x', truth: 'true' })
    expect(bound.get('p1')!.truth).toBe('true')
    expect(bound.listByCharacter('a')).toEqual([])
    expect(bound.reviseKnower('p1', 'a', { level: 'believe' })).toEqual({ level: 'believe' })
    expect(bound.setAcknowledgment('p1', 'a', 'accept')).toBe(true)
    expect(bound.getAcknowledgment('p1', 'a')).toBe('accept')
    expect(bound.revise('p1', { truth: 'false' })!.truth).toBe('false')
    expect(bound.remove('p1')).toBe(true)

    bound.upsert({ id: 'p2', content: 'y' })
    const provider = getGameStateProviders().find(p => p.id === 'proposition-system')!
    const payload = provider.serialize()
    clearPropositions()
    provider.restore(payload)
    expect(getProposition('p2')).not.toBeNull()
    provider.restore(undefined as never)
    expect(listPropositions()).toEqual([])
  })
})
