import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import {
  canObserveEventFact,
  clearEventFacts,
  getEventFact,
  recordEventFact,
} from '../event-fact-system/store'
import type { EventFactInput } from '../event-fact-system/types'
import * as observationSystem from './index'
import {

  clearPropositions,
  getAcknowledgment,
  getKnower,
  getProposition,
  listPropositions,
  reviseKnower,
  reviseProposition,
  setAcknowledgment,
  setKnower,
  upsertProposition,
} from '../proposition-system/store'

const registerRaw = (ns: string, methods: Record<string, any>): void => {
  apiSystem.register(ns, methods as never)
}


let traitValues: Record<string, Record<string, number>> = {}

function eventInput(overrides: Partial<EventFactInput> = {}): EventFactInput {
  return {
    id: 'ev1',
    kind: 'exposure',
    summary: '事件摘要',
    actors: [
      { characterId: 'actor', role: 'actor', intent: 'intentional' },
      { characterId: 'girl', role: 'present' },
    ],
    perception: {
      visibility: { type: 'witnessed', witnessIds: ['girl', 'guard'] },
      difficulty: 40,
    },
    ...overrides,
  }
}

function enableObservation(): void {
  apiSystem.clear()
  clearEventFacts()
  clearPropositions()
  registerRaw('event-fact', {
    get: (id: string) => getEventFact(id),
    canObserve: (id: string, charId: string) => canObserveEventFact(id, charId),
  })
  registerRaw('proposition', {
    get: (id: string) => getProposition(id),
    upsert: (input: unknown) => upsertProposition(input as never),
    setKnower: (id: string, charId: string, state: unknown) => setKnower(id, charId, state as never),
    getKnower: (id: string, charId: string) => getKnower(id, charId),
    revise: (id: string, revision: unknown) => reviseProposition(id, revision as never),
    setAcknowledgment: (id: string, charId: string, ack: string) =>
      setAcknowledgment(id, charId, ack as never),
    list: (filter?: unknown) => listPropositions(filter as never),
  })
  registerRaw('trait', {
    get: (charId: string, role: string) => {
      if (!Object.prototype.hasOwnProperty.call(traitValues, charId)) return null
      if (!Object.prototype.hasOwnProperty.call(traitValues[charId], role)) return null
      return traitValues[charId][role]
    },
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
  observationSystem.onEnable(ctx)
}

function createEvent(overrides: Partial<EventFactInput> = {}): void {
  recordEventFact(eventInput(overrides))
}

describe('observation-system v2', () => {
  beforeEach(() => {
    traitValues = {}
  })
  afterEach(() => {
    clearEventFacts()
    clearPropositions()
    apiSystem.clear()
  })

  it('注册 observation API 命名空间（含 perceiveEvent / applyEvidence）', () => {
    enableObservation()
    const entry = apiSystem.list().find(item => item.namespace === 'observation')
    expect(entry?.methods).toEqual([
      'applyEvidence', 'getEventKnowledge', 'learnEvent', 'observeEvent', 'perceiveCue', 'perceiveEvent',
    ])
  })

  it('perceiveEvent：按事件 perception.visibility + difficulty 与 observation trait 判定，不降级；写入真值/来源/证据引用', () => {
    enableObservation()
    traitValues.girl = { observation: 45 }
    traitValues.guard = { observation: 70 }
    traitValues.outsider = { observation: 100 }
    traitValues.naked = { observation: 100 }
    createEvent({ id: 'ev1', perception: { visibility: { type: 'witnessed', witnessIds: ['girl', 'guard'] }, difficulty: 40 } })

    const api = apiSystem.bindSync<any>('observation')
    // 不在可见范围（witnessed 仅 girl/guard/参与者，naked 不可观察）
    expect(api.perceiveEvent('ev1', 'naked')).toEqual({
      perceived: false,
      level: null,
      propositionId: 'event:ev1',
      knower: null,
      observation: null,
      difficulty: 40,
    })
    // margin=5 → suspect
    const girl = api.perceiveEvent('ev1', 'girl')
    expect(girl).toMatchObject({ perceived: true, level: 'suspect', observation: 45, difficulty: 40 })
    expect(girl.knower).toEqual({
      level: 'suspect',
      basis: 'witness',
      source: 'ev1',
      evidenceRefs: ['ev1'],
    })
    expect(getProposition('event:ev1')).toMatchObject({
      content: '事件摘要',
      category: 'event',
      truth: 'true',
      source: 'ev1',
      evidenceRefs: ['ev1'],
    })
    // margin=30 → believe
    const guard = api.perceiveEvent('ev1', 'guard')
    expect(guard).toMatchObject({ perceived: true, level: 'believe', observation: 70 })
    // 已有更高级不降级
    setKnower('event:ev1', 'girl', { level: 'certain', basis: 'witness' })
    const again = api.perceiveEvent('ev1', 'girl')
    expect(again).toMatchObject({ perceived: true, level: 'certain' })
    expect(again.knower).toEqual({ level: 'certain', basis: 'witness' })

    // 难度不足 → 未察觉，不建命题
    traitValues.low = { observation: 10 }
    createEvent({
      id: 'ev2',
      perception: { visibility: { type: 'witnessed', witnessIds: ['low'] }, difficulty: 40 },
    })
    expect(api.perceiveEvent('ev2', 'low')).toMatchObject({ perceived: false, level: null, knower: null, observation: 10 })
    expect(getProposition('event:ev2')).toBeNull()
    // 无 observation trait → 未察觉
    createEvent({ id: 'ev3' })
    expect(api.perceiveEvent('ev3', 'ghost')).toMatchObject({ perceived: false, observation: null })

    // 覆盖 difficulty 与 source/evidenceRefs
    const override = api.perceiveEvent('ev1', 'girl', {
      difficulty: 100,
      source: 'note:1',
      evidenceRefs: ['note:1'],
    })
    expect(override.perceived).toBe(false)
  })

  it('perceiveEvent 错误：事件不存在/trait 非数字/difficulty 非法/空 id', () => {
    enableObservation()
    const api = apiSystem.bindSync<any>('observation')
    createEvent({ id: 'ev1' })
    expect(() => api.perceiveEvent('', 'girl')).toThrow('observation.perceiveEvent: eventId 必须是非空字符串')
    expect(() => api.perceiveEvent('ev1', ' ')).toThrow('observation.perceiveEvent: observerId 必须是非空字符串')
    expect(() => api.perceiveEvent('missing', 'girl')).toThrow("observation.perceiveEvent: 事件 'missing' 不存在")
    expect(() => api.perceiveEvent('ev1', 'girl', { difficulty: 101 })).toThrow('difficulty 必须是 0..100')
    traitValues.girl = { observation: 'x' as never }
    expect(() => api.perceiveEvent('ev1', 'girl')).toThrow("trait 'observation' 读取值不是有限数字")
  })

  it('observeEvent：可见即 certain/witness，写入命题真值与证据引用；不可见返回 observed=false', () => {
    enableObservation()
    createEvent({ id: 'ev1', perception: { visibility: { type: 'witnessed', witnessIds: ['girl'] }, difficulty: 50 } })
    traitValues.girl = { observation: 100 }
    const api = apiSystem.bindSync<any>('observation')
    const seen = api.observeEvent('ev1', 'girl')
    expect(seen.observed).toBe(true)
    expect(seen.propositionId).toBe('event:ev1')
    expect(seen.knower).toEqual({
      level: 'certain',
      basis: 'witness',
      source: 'ev1',
      evidenceRefs: ['ev1'],
    })
    expect(api.observeEvent('ev1', 'stranger')).toEqual({
      observed: false,
      propositionId: 'event:ev1',
      knower: null,
    })
    expect(() => api.observeEvent('missing', 'girl')).toThrow("observation.observeEvent: 事件 'missing' 不存在")
    expect(() => api.observeEvent('', 'girl')).toThrow('observation.observeEvent: eventId 必须是非空字符串')
  })

  it('learnEvent：basis 默认级别、evidence 需 evidenceRefs、source/evidenceRefs 与 acknowledgment 分离', () => {
    enableObservation()
    createEvent({ id: 'ev1' })
    const api = apiSystem.bindSync<any>('observation')
    const told = api.learnEvent({ eventId: 'ev1', knowerId: 'girl', basis: 'told', acknowledgment: 'accept' })
    expect(told.knower).toEqual({ level: 'believe', basis: 'told' })
    expect(getAcknowledgment('event:ev1', 'girl')).toBe('accept')
    expect(getKnower('event:ev1', 'girl')).toEqual({ level: 'believe', basis: 'told' })

    const inferred = api.learnEvent({ eventId: 'ev1', knowerId: 'boy', basis: 'inference', level: 'suspect' })
    expect(inferred.knower).toEqual({ level: 'suspect', basis: 'inference' })

    const evidence = api.learnEvent({
      eventId: 'ev1',
      knowerId: 'guard',
      basis: 'evidence',
      source: 'evidence:1',
      evidenceRefs: ['evidence:1', 'evidence:1'],
    })
    expect(evidence.knower).toEqual({
      level: 'believe',
      basis: 'evidence',
      source: 'evidence:1',
      evidenceRefs: ['evidence:1'],
    })

    expect(() => api.learnEvent({ eventId: 'ev1', knowerId: 'x', basis: 'evidence' })).toThrow('需要非空 evidenceRefs')
    expect(() => api.learnEvent({ eventId: 'ev1', knowerId: 'x', basis: 'bad' })).toThrow("basis 'bad' 非法")
    expect(() => api.learnEvent({ eventId: 'ev1', knowerId: 'x', basis: 'told', level: 'bad' })).toThrow("level 'bad' 非法")
    expect(() => api.learnEvent({ eventId: 'ev1', knowerId: 'x', basis: 'told', acknowledgment: 'bad' })).toThrow("acknowledgment 'bad' 非法")
    expect(() => api.learnEvent({ eventId: 'missing', knowerId: 'x', basis: 'told' })).toThrow("事件 'missing' 不存在")
    expect(() => api.learnEvent(null as never)).toThrow('参数必须是对象')
    expect(listPropositions().length).toBe(1)
  })

  it('applyEvidence：创建/修正命题、支持升级与反驳降级、证据引用合并', () => {
    enableObservation()
    const api = apiSystem.bindSync<any>('observation')
    // 命题不存在：必须提供 content
    expect(() => api.applyEvidence({
      characterId: 'girl',
      propositionId: 'p1',
      evidenceIds: ['e1'],
    })).toThrow("命题 'p1' 不存在时必须提供 content")

    const created = api.applyEvidence({
      characterId: 'girl',
      propositionId: 'p1',
      content: '他有把柄',
      category: 'claim',
      truth: 'false',
      source: 'evidence:1',
      evidenceIds: ['e1', 'e1'],
    })
    expect(created.proposition).toMatchObject({
      id: 'p1',
      content: '他有把柄',
      category: 'claim',
      truth: 'false',
      source: 'evidence:1',
      evidenceRefs: ['e1'],
    })
    expect(created.knower).toEqual({
      level: 'believe',
      basis: 'evidence',
      source: 'evidence:1',
      evidenceRefs: ['e1'],
    })

    // support 升级已有 certain 不降级，合并证据引用
    reviseKnower('p1', 'girl', { level: 'certain' })
    const supported = api.applyEvidence({
      characterId: 'girl',
      propositionId: 'p1',
      evidenceIds: ['e2'],
    })
    expect(supported.knower.level).toBe('certain')
    expect(supported.knower.evidenceRefs).toEqual(['e1', 'e2'])
    expect(supported.proposition.evidenceRefs).toEqual(['e1', 'e2'])

    // refute 降级（certain → believe → suspect → unknown）并记录 evidence basis
    const r1 = api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: ['e3'], direction: 'refute' })
    expect(r1.knower.level).toBe('believe')
    const r2 = api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: ['e4'], direction: 'refute' })
    expect(r2.knower.level).toBe('suspect')
    const r3 = api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: ['e5'], direction: 'refute' })
    expect(r3.knower.level).toBe('unknown')
    expect(r3.knower.evidenceRefs).toEqual(['e1', 'e2', 'e3', 'e4', 'e5'])
    // 显式 level
    const r4 = api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: ['e6'], direction: 'refute', level: 'suspect' })
    expect(r4.knower.level).toBe('suspect')

    expect(() => api.applyEvidence({ characterId: '', propositionId: 'p1', evidenceIds: ['e1'] })).toThrow('characterId 必须是非空字符串')
    expect(() => api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: [] })).toThrow('evidenceIds 必须是非空字符串数组')
    expect(() => api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: ['e1'], direction: 'bad' })).toThrow('direction')
    expect(() => api.applyEvidence({ characterId: 'girl', propositionId: 'p1', evidenceIds: ['e1'], truth: 'bad' })).toThrow('truth')
  })

  it('perceiveCue 与 getEventKnowledge 保持可用并校验前缀', () => {
    enableObservation()
    createEvent({ id: 'ev1' })
    traitValues.girl = { observation: 80 }
    const api = apiSystem.bindSync<any>('observation')
    const perceived = api.perceiveCue({
      observerId: 'girl',
      subjectId: 'actor',
      propositionId: 'cue:1',
      content: '线索',
      difficulty: 50,
      basis: 'witness',
    })
    expect(perceived).toMatchObject({ perceived: true, level: 'believe', observation: 80 })
    expect(getProposition('cue:1')).toMatchObject({ truth: 'unknown', evidenceRefs: [] })
    expect(api.getEventKnowledge('ev1', 'girl')).toBeNull()
    expect(() => api.getEventKnowledge('', 'girl')).toThrow('observation.getEventKnowledge: eventId 必须是非空字符串')
    expect(() => api.perceiveCue({ observerId: 'girl', subjectId: 's', propositionId: 'p', content: 'c', difficulty: 101 })).toThrow('difficulty 必须是 0..100')
    expect(() => api.perceiveCue({ observerId: 'girl', subjectId: 's', propositionId: 'p', content: 'c', difficulty: 10, basis: 'bad' })).toThrow("basis 'bad' 非法")
  })
})
