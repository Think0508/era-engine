import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import {
  clearContextProviders,
  getContextFieldMeta,
  getContextProviderFields,
  hasContextField,
  hasContextProvider,
  resolveContextProvider,
} from '../../core/context-registry'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import { clearPropositions, getKnower, setKnower, upsertProposition } from '../proposition-system/store'
import * as evidenceSystem from './index'
import {
  clearEvidence,
  deriveLeverage,
  getEvidence,
  listEvidence,
  nextEvidenceId,
  recordEvidence,
  removeEvidence,
  resolveEvidenceField,
  restoreEvidence,
  serializeEvidence,
} from './store'
import type { EvidenceRecordInput, LeverageProfile } from './types'

const registerRaw = (ns: string, methods: Record<string, any>): void => {
  apiSystem.register(ns, methods as never)
}


interface EvidenceApi {
  record: (input: EvidenceRecordInput) => ReturnType<typeof recordEvidence>
  get: (id: string) => ReturnType<typeof getEvidence>
  list: (filter?: Record<string, unknown>) => ReturnType<typeof listEvidence>
  remove: (id: string) => boolean
  nextId: (prefix?: string) => string
  getLeverage: (holderId: string, targetId: string) => LeverageProfile
  hasLeverage: (holderId: string, targetId: string, minTotal?: number) => boolean
}

function enable(): void {
  apiSystem.clear()
  clearContextProviders()
  clearGameStateProviders()
  clearEventFacts()
  clearPropositions()
  clearEvidence()
  registerRaw('proposition', {
    getKnower: (id: string, charId: string) => getKnower(id, charId),
  })
  const ctx: PluginContext = {
    api: {
      register: (namespace, methods) =>
        apiSystem.register(namespace, methods as unknown as Parameters<typeof apiSystem.register>[1]),
      call: (namespace, method, ...args) => apiSystem.call(namespace, method, ...args),
      bind: <T extends object>(namespace: string) => apiSystem.bind<T>(namespace),
      bindSync: <T extends object>(namespace: string) => apiSystem.bindSync<T>(namespace),
    },
    commands: commandRegistry as unknown as PluginContext['commands'],
    parent: null,
    events: eventBus as unknown as PluginContext['events'],
  }
  evidenceSystem.onLoad(ctx)
  evidenceSystem.onEnable(ctx)
}

function clearEventFacts(): void {
  // no-op import placeholder kept for symmetry
}

describe('evidence-system', () => {
  beforeEach(() => {
    apiSystem.clear()
    clearContextProviders()
    clearGameStateProviders()
    clearPropositions()
    clearEvidence()
  })
  afterEach(() => {
    clearContextProviders()
    clearGameStateProviders()
    clearPropositions()
    clearEvidence()
    apiSystem.clear()
  })

  it('record 归一化/自动 id/校验/查询过滤/删除', () => {
    const created = recordEvidence({
      kind: ' photo ',
      summary: ' 照片 ',
      propositionId: ' p1 ',
      holderIds: [' holder ', 'holder', 'other'],
      targetIds: [' target ', 'target'],
      strength: 80,
      facets: [' secret ', 'secret'],
      payload: { where: 'inn' },
      createdAt: 120,
    })
    expect(created).toEqual({
      id: 'evidence:1',
      kind: 'photo',
      summary: '照片',
      propositionId: 'p1',
      holderIds: ['holder', 'other'],
      targetIds: ['target'],
      strength: 80,
      facets: ['secret'],
      payload: { where: 'inn' },
      createdAt: 120,
    })
    expect(nextEvidenceId()).toBe('evidence:2')
    expect(nextEvidenceId('note')).toBe('note:1')
    expect(nextEvidenceId('a+b')).toBe('a+b:1')
    const second = recordEvidence({
      id: ' note:2 ',
      kind: 'note',
      summary: '纸条',
      eventId: 'ev1',
      holderIds: ['holder'],
    })
    expect(second.strength).toBe(50)
    expect(second.targetIds).toEqual([])
    expect(second.facets).toEqual([])
    expect(() => recordEvidence({ id: 'evidence:1', kind: 'x', summary: 'y', holderIds: ['h'] }))
      .toThrow("evidence: 证据 'evidence:1' 已存在")
    expect(() => recordEvidence({ kind: ' ', summary: 'y', holderIds: ['h'] })).toThrow('kind 必须是非空字符串')
    expect(() => recordEvidence({ kind: 'x', summary: 'y', holderIds: [] })).toThrow('holderIds 必须是非空字符串数组')
    expect(() => recordEvidence({ kind: 'x', summary: 'y', holderIds: ['h'], strength: 101 })).toThrow('strength 必须是 0..100')
    expect(() => recordEvidence({ kind: 'x', summary: 'y', holderIds: ['h'], payload: [] as never })).toThrow('payload 必须是 plain object')

    expect(getEvidence(' evidence:1 ')).toEqual(created)
    expect(getEvidence('')).toBeNull()
    expect(listEvidence({ holderId: 'holder' }).map(r => r.id)).toEqual(['evidence:1', 'note:2'])
    expect(listEvidence({ holderId: 'other' }).map(r => r.id)).toEqual(['evidence:1'])
    expect(listEvidence({ targetId: 'target' }).map(r => r.id)).toEqual(['evidence:1', 'note:2'])
    expect(listEvidence({ targetId: 'someone' }).map(r => r.id)).toEqual(['note:2'])
    expect(listEvidence({ kind: 'note' }).map(r => r.id)).toEqual(['note:2'])
    expect(listEvidence({ propositionId: 'p1' }).map(r => r.id)).toEqual(['evidence:1'])
    expect(listEvidence({ eventId: 'ev1' }).map(r => r.id)).toEqual(['note:2'])
    expect(removeEvidence('note:2')).toBe(true)
    expect(removeEvidence('note:2')).toBe(false)
  })

  it('leverage 仅由持有证据 + 谁相信什么 + 能证明什么派生（不存字段）', () => {
    upsertProposition({ id: 'p1', content: 'x' })
    setKnower('p1', 'target', { level: 'certain' })
    upsertProposition({ id: 'p2', content: 'y' })
    setKnower('p2', 'target', { level: 'suspect' })
    upsertProposition({ id: 'event:ev1', content: 'e', truth: 'true' })
    setKnower('event:ev1', 'target', { level: 'believe' })

    recordEvidence({
      id: 'e1',
      kind: 'photo',
      summary: '照片',
      propositionId: 'p1',
      holderIds: ['holder'],
      targetIds: ['target'],
      strength: 90,
    })
    recordEvidence({
      id: 'e2',
      kind: 'note',
      summary: '纸条',
      propositionId: 'p2',
      holderIds: ['holder'],
      targetIds: ['target'],
      strength: 60,
    })
    recordEvidence({
      id: 'e3',
      kind: 'photo',
      summary: '事件记录',
      eventId: 'ev1',
      holderIds: ['holder'],
      strength: 45,
    })
    recordEvidence({
      id: 'e4',
      kind: 'photo',
      summary: '别人的证据',
      propositionId: 'p1',
      holderIds: ['someone'],
      targetIds: ['target'],
      strength: 100,
    })
    recordEvidence({
      id: 'e5',
      kind: 'photo',
      summary: '别的目标的证据',
      propositionId: 'p1',
      holderIds: ['holder'],
      targetIds: ['other'],
      strength: 100,
    })

    const reader = { getKnower: (id: string, charId: string) => getKnower(id, charId) }
    const profile = deriveLeverage(reader, 'holder', 'target')
    // e1: 90 × 1 = 90；e2: 60 × 1/3 = 20；e3: 45 × 2/3 = 30；max 90；proof 90；exposure max(100,33,67)=100；count 3
    expect(profile).toEqual({
      holderId: 'holder',
      targetId: 'target',
      total: 90,
      proof: 90,
      exposure: 100,
      evidenceCount: 3,
    })
    // 目标不相信任何命题 → exposure 0 / total 0，但 proof 仍为证明力
    const unknown = deriveLeverage(reader, 'holder', 'stranger')
    expect(unknown).toEqual({
      holderId: 'holder',
      targetId: 'stranger',
      total: 0,
      proof: 45,
      exposure: 0,
      evidenceCount: 1,
    })
    // 无证据
    expect(deriveLeverage(reader, 'nobody', 'target')).toEqual({
      holderId: 'nobody',
      targetId: 'target',
      total: 0,
      proof: 0,
      exposure: 0,
      evidenceCount: 0,
    })
    // 证据记录上不存在 leverage 字段
    const raw = getEvidence('e1') as unknown as Record<string, unknown>
    expect('leverage' in raw).toBe(false)
  })

  it('evidence/leverage 上下文提供者：字段元数据、动态字段校验、按字段惰性解析', () => {
    enable()
    upsertProposition({ id: 'p1', content: 'x' })
    setKnower('p1', 'target', { level: 'believe' })
    recordEvidence({
      id: 'e1',
      kind: 'photo',
      summary: '照片',
      propositionId: 'p1',
      holderIds: ['holder'],
      targetIds: ['target'],
      strength: 75,
    })
    recordEvidence({
      id: 'e2',
      kind: 'note',
      summary: '纸条',
      propositionId: 'p1',
      holderIds: ['holder'],
      targetIds: ['target'],
      strength: 30,
    })

    expect(hasContextProvider('evidence')).toBe(true)
    expect(hasContextProvider('leverage')).toBe(true)
    expect(hasContextField('evidence', 'count')).toBe(true)
    expect(hasContextField('evidence', 'kind.photo')).toBe(true)
    expect(hasContextField('evidence', 'proposition.p1')).toBe(true)
    expect(hasContextField('evidence', 'bogus')).toBe(false)
    expect(hasContextField('evidence', 'kind.')).toBe(false)
    expect(hasContextField('leverage', 'total')).toBe(true)
    expect(hasContextField('leverage', 'bogus')).toBe(false)

    expect(getContextProviderFields('evidence')).toMatchObject({
      count: { min: 0, max: 100 },
      strength: { min: 0, max: 100 },
      exposure: { min: 0, max: 100 },
    })
    expect(getContextFieldMeta('evidence', 'kind.photo')).toEqual({
      label: 'kind.photo',
      min: 0,
      max: 100,
    })
    expect(getContextFieldMeta('leverage', 'total')).toEqual({
      label: '主体对目标把柄胁迫力',
      min: 0,
      max: 100,
    })
    expect(getContextFieldMeta('leverage', 'incomingTotal')).toEqual({
      label: '目标对主体把柄胁迫力',
      min: 0,
      max: 100,
    })

    const request = { subjectId: 'holder', otherId: 'target', situation: undefined }
    const reader = { getKnower: (id: string, charId: string) => getKnower(id, charId) }
    expect(resolveEvidenceField(reader, 'holder', 'target', 'count')).toBe(2)
    expect(resolveEvidenceField(reader, 'holder', 'target', 'strength')).toBe(75)
    expect(resolveEvidenceField(reader, 'holder', 'target', 'exposure')).toBe(67)
    expect(resolveEvidenceField(reader, 'holder', 'target', 'kind.photo')).toBe(1)
    expect(resolveEvidenceField(reader, 'holder', 'target', 'kind.note')).toBe(1)
    expect(resolveEvidenceField(reader, 'holder', 'target', 'proposition.p1')).toBe(75)
    expect(resolveEvidenceField(reader, 'holder', 'target', 'proposition.nope')).toBe(0)

    expect(resolveContextProvider('evidence', request)).toMatchObject({ count: 2, strength: 75, exposure: 67 })
    expect(resolveContextProvider('leverage', request)).toEqual({
      total: 50, // 75 × 2/3 = 50
      proof: 75,
      exposure: 67,
      count: 2,
      incomingTotal: 0,
      incomingProof: 0,
      incomingExposure: 0,
      incomingCount: 0,
    })
    expect(resolveContextProvider('evidence', { subjectId: 'holder', otherId: null, situation: undefined })).toBeNull()

    const api = apiSystem.bindSync<EvidenceApi>('evidence')
    expect(api.getLeverage('holder', 'target')).toMatchObject({ total: 50, proof: 75, exposure: 67 })
    expect(api.hasLeverage('holder', 'target', 50)).toBe(true)
    expect(api.hasLeverage('holder', 'target', 51)).toBe(false)
    expect(() => api.getLeverage('', 'target')).toThrow('evidence.getLeverage: holderId 必须是非空字符串')
  })

  it('save provider / restore / reset', () => {
    enable()
    recordEvidence({ id: 'e1', kind: 'photo', summary: '照片', holderIds: ['h'] })
    const entry = apiSystem.list().find(item => item.namespace === 'evidence')
    expect(entry?.methods).toEqual([
      'get', 'getLeverage', 'hasLeverage', 'list', 'nextId', 'record', 'remove',
    ])
    const provider = getGameStateProviders().find(p => p.id === 'evidence-system')!
    const payload = provider.serialize()
    clearEvidence()
    expect(serializeEvidence()).toEqual([])
    provider.restore(payload)
    expect(getEvidence('e1')).not.toBeNull()
    expect(() => restoreEvidence('x')).toThrow('evidence: restore 数据必须是数组')
    expect(() => restoreEvidence([payload.records[0], payload.records[0]])).toThrow('重复证据')
    provider.restore(undefined as never)
    expect(listEvidence()).toEqual([])
  })
})
