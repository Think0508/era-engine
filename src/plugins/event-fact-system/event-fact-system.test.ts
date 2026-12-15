import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import * as eventFactSystem from './index'
import {
  canObserveEventFact,
  clearEventFacts,
  getEventFact,
  listEventFacts,
  nextEventFactId,
  recordEventFact,
  removeEventFact,
  restoreEventFacts,
  serializeEventFacts,
} from './store'
import {
  createSituationSnapshot,
  inferSituationType,
  type SituationSnapshot,
} from './situation'
import {
  getSituationFieldRange,
  isKnownSituationField,
  resolveSituationField,
} from './situation-fields'
import type { EventFact, EventFactFilter, EventFactInput } from './types'

interface EventFactApi {
  record: (input: EventFactInput) => EventFact
  get: (id: string) => EventFact | null
  list: (filter?: EventFactFilter) => EventFact[]
  remove: (id: string) => boolean
  canObserve: (id: string, charId: string) => boolean
  nextId: (prefix: string) => string
}

function baseInput(overrides: Partial<EventFactInput> = {}): EventFactInput {
  return {
    id: 'ev1',
    kind: 'exposure',
    summary: '事件摘要',
    actors: [
      { characterId: 'a', role: 'actor', intent: 'intentional' },
      { characterId: 'b', role: 'present' },
    ],
    perception: {
      visibility: { type: 'witnessed', witnessIds: ['w1'] },
      difficulty: 40,
    },
    ...overrides,
  }
}

function makeContext(): PluginContext {
  const api: PluginContext['api'] = {
    register: (namespace, methods) =>
      apiSystem.register(namespace, methods as unknown as Parameters<typeof apiSystem.register>[1]),
    call: (namespace, method, ...args) => apiSystem.call(namespace, method, ...args),
    bind: <T extends object>(namespace: string) => apiSystem.bind<T>(namespace),
    bindSync: <T extends object>(namespace: string) => apiSystem.bindSync<T>(namespace),
  }
  return {
    api,
    commands: commandRegistry as unknown as PluginContext['commands'],
    parent: null,
    events: eventBus as unknown as PluginContext['events'],
  }
}

describe('event-fact-system v2', () => {
  beforeEach(() => {
    clearEventFacts()
    clearGameStateProviders()
    apiSystem.clear()
  })
  afterEach(() => {
    clearEventFacts()
    clearGameStateProviders()
  })

  it('记录并归一化 EventFact v2：actors[].intent / perception / constraints / payload / relatedEventIds / causality / occurredAt', () => {
    const created = recordEventFact(baseInput({
      id: ' ev2 ',
      kind: ' threat ',
      summary: ' 威胁 ',
      actors: [
        { characterId: ' a ', role: ' actor ', intent: ' intentional' as never },
        { characterId: ' b ', role: ' present ' },
      ],
      perception: {
        visibility: { type: 'witnessed', witnessIds: [' w1 ', 'w2', 'w1'] },
        difficulty: 60,
      },
      constraints: { a: { couldPrevent: true, preventionCost: 30 } },
      facets: [' threat ', 'coercion', 'threat'],
      intensity: 50,
      taboo: 40,
      payload: { claim: { content: 'x' } },
      results: { demand: 'y' },
      relatedEventIds: [' ev1 ', 'ev1', 'ev0'],
      causality: {
        rootEventId: 'root',
        parentEventId: 'parent',
        depth: 2,
        chain: ['root', 'parent'],
      },
      occurredAt: 120,
    }))

    expect(created).toEqual({
      id: 'ev2',
      kind: 'threat',
      summary: '威胁',
      actors: [
        { characterId: 'a', role: 'actor', intent: 'intentional' },
        { characterId: 'b', role: 'present' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: ['w1', 'w2'] }, difficulty: 60 },
      constraints: { a: { couldPrevent: true, preventionCost: 30 } },
      facets: ['threat', 'coercion'],
      intensity: 50,
      taboo: 40,
      payload: { claim: { content: 'x' } },
      results: { demand: 'y' },
      relatedEventIds: ['ev1', 'ev0'],
      causality: { rootEventId: 'root', parentEventId: 'parent', depth: 2, chain: ['root', 'parent'] },
      occurredAt: 120,
    })
    expect(getEventFact('  ev2  ')).toEqual(created)
    expect(getEventFact('  ev2  ')).not.toBe(created)
    expect(getEventFact('')).toBeNull()
    expect(() => recordEventFact(baseInput({ id: 'ev2' }))).toThrow("event-fact: 事件 'ev2' 已存在")
  })

  it('默认值：perception.difficulty=50、constraints={}、relatedEventIds=[]、facets=[]、intensity/taboo=0', () => {
    const created = recordEventFact(baseInput({
      id: 'ev3',
      perception: { visibility: { type: 'private' } } as unknown as EventFactInput['perception'],
    }))
    expect(created.perception).toEqual({ visibility: { type: 'private' }, difficulty: 50 })
    expect(created.constraints).toEqual({})
    expect(created.relatedEventIds).toEqual([])
    expect(created.facets).toEqual([])
    expect(created.intensity).toBe(0)
    expect(created.taboo).toBe(0)
    expect(created.payload).toBeUndefined()
    expect(created.results).toBeUndefined()
  })

  it('校验失败明确报错：字段缺失/类型/未知字段/枚举/range/因果链', () => {
    expect(() => recordEventFact(null as unknown as EventFactInput)).toThrow('事件必须是对象')
    expect(() => recordEventFact(baseInput({ id: '' }))).toThrow('缺少非空 id')
    expect(() => recordEventFact(baseInput({ kind: ' ' }))).toThrow('缺少非空 kind')
    expect(() => recordEventFact(baseInput({ summary: '' }))).toThrow('缺少非空 summary')
    expect(() => recordEventFact(baseInput({ actors: [] }))).toThrow('actors 必须是非空数组')
    expect(() => recordEventFact(baseInput({ actors: [{ characterId: 'a', role: '' }] }))).toThrow('缺少非空 actors[0].role')
    expect(() => recordEventFact(baseInput({ actors: [{ characterId: 'a', role: 'actor', intent: 'bad' as never }] }))).toThrow("intent 'bad' 非法")
    expect(() => recordEventFact(baseInput({ perception: undefined as never }))).toThrow('perception 必须是对象')
    expect(() => recordEventFact(baseInput({ perception: { visibility: { type: 'bad' as never }, difficulty: 50 } }))).toThrow("perception.visibility.type 'bad' 非法")
    expect(() => recordEventFact(baseInput({ perception: { visibility: { type: 'witnessed', witnessIds: 'x' as never }, difficulty: 50 } }))).toThrow('witnessIds 数组')
    expect(() => recordEventFact(baseInput({ perception: { visibility: { type: 'private' }, difficulty: 120 } }))).toThrow('perception.difficulty 必须是 0..100')
    expect(() => recordEventFact(baseInput({ perception: { visibility: { type: 'private' }, difficulty: 50, foo: 1 } as never }))).toThrow("perception 含未知字段 'foo'")
    expect(() => recordEventFact(baseInput({ constraints: { a: { bogus: true } as never } }))).toThrow("constraints.'a' 含未知字段 'bogus'")
    expect(() => recordEventFact(baseInput({ constraints: { a: { couldPrevent: 'yes' as never } } }))).toThrow('必须是布尔值')
    expect(() => recordEventFact(baseInput({ constraints: { a: { preventionCost: -1 } } }))).toThrow('preventionCost 必须是 0..100')
    expect(() => recordEventFact(baseInput({ facets: ['a', ' '] }))).toThrow('缺少非空 facets[1]')
    expect(() => recordEventFact(baseInput({ intensity: 101 }))).toThrow('intensity 必须是 0..100')
    expect(() => recordEventFact(baseInput({ payload: [] as never }))).toThrow('payload 必须是 plain object')
    expect(() => recordEventFact(baseInput({ results: 'x' as never }))).toThrow('results 必须是 plain object')
    expect(() => recordEventFact(baseInput({ relatedEventIds: [' '] }))).toThrow('relatedEventIds[0]')
    expect(() => recordEventFact(baseInput({
      causality: { rootEventId: 'r', parentEventId: 'p', depth: -1, chain: ['p'] },
    }))).toThrow('causality.depth 必须是非负整数')
    expect(() => recordEventFact(baseInput({
      causality: { rootEventId: 'r', parentEventId: 'p', depth: 1, chain: ['r'] },
    }))).toThrow('causality.chain 末项必须等于 causality.parentEventId')
    expect(() => recordEventFact(baseInput({ occurredAt: Number.NaN }))).toThrow('occurredAt 必须是有限数字')
  })

  it('payload/results 深拷贝隔离；caller 修改不影响 store', () => {
    const payload = { claim: { content: 'x' } }
    const results = { demand: 'y' }
    const created = recordEventFact(baseInput({ payload, results }))
    payload.claim.content = 'changed'
    results.demand = 'changed'
    created.payload!.claim = {}
    expect(getEventFact('ev1')!.payload).toEqual({ claim: { content: 'x' } })
    expect(getEventFact('ev1')!.results).toEqual({ demand: 'y' })
  })

  it('list 过滤：actorId/role/kind/facet/relatedEventId 组合；返回值深拷贝', () => {
    recordEventFact(baseInput({ id: 'e1', kind: 'k1', facets: ['f1'], relatedEventIds: ['r1'] }))
    recordEventFact(baseInput({ id: 'e2', kind: 'k2', facets: ['f2'], actors: [{ characterId: 'c', role: 'target' }] }))
    expect(listEventFacts({ actorId: 'a' }).map(e => e.id)).toEqual(['e1'])
    expect(listEventFacts({ role: 'target' }).map(e => e.id)).toEqual(['e2'])
    expect(listEventFacts({ kind: 'k1' }).map(e => e.id)).toEqual(['e1'])
    expect(listEventFacts({ facet: 'f2' }).map(e => e.id)).toEqual(['e2'])
    expect(listEventFacts({ relatedEventId: 'r1' }).map(e => e.id)).toEqual(['e1'])
    expect(listEventFacts({ kind: 'k1', facet: 'f2' })).toEqual([])
    const list = listEventFacts()
    list[0].summary = 'mutated'
    expect(getEventFact('e1')!.summary).toBe('事件摘要')
  })

  it('canObserve 可见性矩阵（perception.visibility + actors）', () => {
    recordEventFact(baseInput({ id: 'priv', perception: { visibility: { type: 'private' }, difficulty: 50 } }))
    recordEventFact(baseInput({ id: 'wit', perception: { visibility: { type: 'witnessed', witnessIds: ['w1'] }, difficulty: 50 } }))
    recordEventFact(baseInput({ id: 'pub', perception: { visibility: { type: 'public' }, difficulty: 50 } }))
    recordEventFact(baseInput({ id: 'sec', perception: { visibility: { type: 'secret' }, difficulty: 50 } }))

    expect(canObserveEventFact('priv', 'a')).toBe(true)
    expect(canObserveEventFact('priv', 'b')).toBe(true)
    expect(canObserveEventFact('priv', 'w1')).toBe(false)
    expect(canObserveEventFact('wit', 'a')).toBe(true)
    expect(canObserveEventFact('wit', 'w1')).toBe(true)
    expect(canObserveEventFact('wit', 'stranger')).toBe(false)
    expect(canObserveEventFact('pub', 'stranger')).toBe(true)
    expect(canObserveEventFact('pub', '')).toBe(false)
    expect(canObserveEventFact('sec', 'a')).toBe(false)
    expect(canObserveEventFact('missing', 'a')).toBe(false)
  })

  it('remove / nextId / serialize / restore（含重复与非法数据原子失败）', () => {
    recordEventFact(baseInput({ id: 'ev:2' }))
    recordEventFact(baseInput({ id: 'ev:10' }))
    expect(nextEventFactId('ev')).toBe('ev:11')
    expect(nextEventFactId('a+b')).toBe('a+b:1')
    expect(() => nextEventFactId('  ')).toThrow('nextId 需要非空 prefix')
    expect(removeEventFact(' ev:2 ')).toBe(true)
    expect(removeEventFact('ev:2')).toBe(false)

    const serialized = serializeEventFacts()
    expect(serialized).toHaveLength(1)
    clearEventFacts()
    expect(serializeEventFacts()).toEqual([])
    expect(() => restoreEventFacts('x')).toThrow('restore 数据必须是数组')
    restoreEventFacts(serialized)
    expect(getEventFact('ev:10')).toEqual(serialized[0])
    expect(() => restoreEventFacts([serialized[0], serialized[0]])).toThrow('restore 数据包含重复事件')
    const malformed = [{ ...serialized[0], id: 'bad', actors: [] }]
    expect(() => restoreEventFacts(malformed)).toThrow('actors')
    expect(getEventFact('ev:10')).not.toBeNull()
  })

  it('onLoad/onEnable 注册 API、save provider 与 test resettable', () => {
    apiSystem.clear()
    clearGameStateProviders()
    const ctx = makeContext()
    eventFactSystem.onLoad(ctx)
    eventFactSystem.onEnable(ctx)
    const api = apiSystem.bindSync<EventFactApi>('event-fact')
    const created = api.record(baseInput())
    expect(api.get('ev1')).toEqual(created)
    expect(api.list()[0].id).toBe('ev1')
    expect(api.canObserve('ev1', 'w1')).toBe(true)
    expect(api.nextId('ev1')).toBe('ev1:1')
    expect(api.remove('ev1')).toBe(true)

    api.record(baseInput({ id: 'saved' }))
    const provider = getGameStateProviders().find(p => p.id === 'event-fact-system')!
    const payload = provider.serialize()
    expect((payload.events as EventFact[]).map(e => e.id)).toEqual(['saved'])
    clearEventFacts()
    provider.restore(payload)
    expect(getEventFact('saved')).not.toBeNull()
    provider.restore(null as never)
    expect(listEventFacts()).toEqual([])
  })
})

describe('SituationSnapshot 与 situation.* 字段', () => {
  function fact(overrides: Partial<EventFact> = {}): EventFact {
    return {
      id: 'ev1',
      kind: 'exposure',
      summary: '摘要',
      actors: [
        { characterId: 'player', role: 'actor', intent: 'intentional' },
        { characterId: 'girl', role: 'target', intent: 'accidental' },
        { characterId: 'guard', role: 'present' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: ['guard'] }, difficulty: 55 },
      constraints: {
        player: { couldLeave: true, preventionCost: 20 },
        girl: { coerced: true },
      },
      facets: ['exposure', 'sexual'],
      intensity: 40,
      taboo: 30,
      payload: {
        claim: { id: 'claim:1', content: '他有把柄', truth: 'false', evidenceRefs: ['ev-x'] },
        threat: { demand: '答应我', credibility: 70, evidenceIds: ['ev-x'] },
        flag: true,
        nested: { value: 7 },
      },
      relatedEventIds: ['ev0'],
      ...overrides,
    }
  }

  it('createSituationSnapshot 提取五类情境结构化段与基础字段', () => {
    const snapshot = createSituationSnapshot(fact(), 'threat')
    expect(snapshot).toMatchObject({
      type: 'threat',
      id: 'ev1',
      kind: 'exposure',
      facets: ['exposure', 'sexual'],
      intensity: 40,
      taboo: 30,
      perception: { visibility: { type: 'witnessed', witnessIds: ['guard'] }, difficulty: 55 },
      claim: {
        id: 'claim:1',
        content: '他有把柄',
        truth: 'false',
        evidenceRefs: ['ev-x'],
      },
      threat: { demand: '答应我', credibility: 70, evidenceIds: ['ev-x'] },
    })
    expect(snapshot.offer).toBeUndefined()
    expect(snapshot.deception).toBeUndefined()
    expect(snapshot.constraints.player).toEqual({ couldLeave: true, preventionCost: 20 })
    expect(snapshot.payload.flag).toBe(true)
    // 深拷贝隔离
    snapshot.facets.push('mutated')
    expect(fact().facets).toEqual(['exposure', 'sexual'])

    const claimSnap = createSituationSnapshot(fact({
      payload: { claim: { content: 'c', truth: 'true' } },
    }), 'claim')
    expect(claimSnap.claim).toEqual({ content: 'c', truth: 'true' })

    const offerSnap = createSituationSnapshot(fact({
      payload: { offer: { content: '做我的人', terms: '条件', value: 80, propositionId: 'p1' } },
    }), 'offer')
    expect(offerSnap.offer).toEqual({
      content: '做我的人',
      terms: '条件',
      value: 80,
      propositionId: 'p1',
    })

    const deceptionSnap = createSituationSnapshot(fact({
      payload: { deception: { content: '假的', truth: 'false', evidenceRefs: ['e1'] } },
    }), 'deception')
    expect(deceptionSnap.deception).toEqual({
      content: '假的',
      truth: 'false',
      evidenceRefs: ['e1'],
    })
  })

  it('inferSituationType 按 payload 结构化段推断', () => {
    expect(inferSituationType(fact({ payload: undefined }))).toBe('event')
    expect(inferSituationType(fact({ payload: { threat: { demand: 'x' } } }))).toBe('threat')
    expect(inferSituationType(fact({ payload: { offer: { content: 'x' } } }))).toBe('offer')
    expect(inferSituationType(fact({ payload: { claim: { content: 'x' } } }))).toBe('event')
    expect(inferSituationType(fact({ payload: { deception: { content: 'x' } } }))).toBe('deception')
  })

  it('resolveSituationField：type/kind/intensity/taboo/perception/facets/self.*/other.*/动态 payload', () => {
    const snapshot: SituationSnapshot = createSituationSnapshot(fact(), 'event')
    const ctx = { subjectId: 'player', otherId: 'girl' }
    expect(resolveSituationField(snapshot, 'type', ctx)).toEqual({ found: true, value: 'event' })
    expect(resolveSituationField(snapshot, 'kind', ctx)).toEqual({ found: true, value: 'exposure' })
    expect(resolveSituationField(snapshot, 'intensity', ctx)).toEqual({ found: true, value: 40 })
    expect(resolveSituationField(snapshot, 'taboo', ctx)).toEqual({ found: true, value: 30 })
    expect(resolveSituationField(snapshot, 'perception.difficulty', ctx)).toEqual({ found: true, value: 55 })
    expect(resolveSituationField(snapshot, 'perception.visibility', ctx)).toEqual({ found: true, value: 'witnessed' })
    expect(resolveSituationField(snapshot, 'facets.exposure', ctx)).toEqual({ found: true, value: 1 })
    expect(resolveSituationField(snapshot, 'facets.nope', ctx)).toEqual({ found: true, value: 0 })
    expect(resolveSituationField(snapshot, 'self.intent', ctx)).toEqual({ found: true, value: 'intentional' })
    expect(resolveSituationField(snapshot, 'self.role', ctx)).toEqual({ found: true, value: 'actor' })
    expect(resolveSituationField(snapshot, 'self.constraint.couldLeave', ctx)).toEqual({ found: true, value: 1 })
    expect(resolveSituationField(snapshot, 'self.constraint.coerced', ctx)).toEqual({ found: true, value: 0 })
    expect(resolveSituationField(snapshot, 'self.constraint.preventionCost', ctx)).toEqual({ found: true, value: 20 })
    expect(resolveSituationField(snapshot, 'other.intent', ctx)).toEqual({ found: true, value: 'accidental' })
    expect(resolveSituationField(snapshot, 'other.constraint.coerced', ctx)).toEqual({ found: true, value: 1 })
    expect(resolveSituationField(snapshot, 'other.intent', { subjectId: 'player', otherId: null })).toEqual({ found: false })
    expect(resolveSituationField(snapshot, 'other.constraint.coerced', { subjectId: 'player', otherId: null })).toEqual({ found: false })
    expect(resolveSituationField(snapshot, 'self.intent', { subjectId: 'ghost' })).toEqual({ found: false })
    expect(resolveSituationField(snapshot, 'payload.flag', ctx)).toEqual({ found: true, value: 1 })
    expect(resolveSituationField(snapshot, 'payload.nested.value', ctx)).toEqual({ found: true, value: 7 })
    expect(resolveSituationField(snapshot, 'claim.truth', ctx)).toEqual({ found: true, value: 'false' })
    expect(resolveSituationField(snapshot, 'threat.credibility', ctx)).toEqual({ found: true, value: 70 })
    expect(resolveSituationField(snapshot, 'unknown', ctx)).toEqual({ found: false })
  })

  it('isKnownSituationField / getSituationFieldRange 覆盖新目录', () => {
    expect(isKnownSituationField('kind')).toBe(true)
    expect(isKnownSituationField('type')).toBe(true)
    expect(isKnownSituationField('facets.exposure')).toBe(true)
    expect(isKnownSituationField('perception.difficulty')).toBe(true)
    expect(isKnownSituationField('perception.visibility')).toBe(true)
    expect(isKnownSituationField('self.intent')).toBe(true)
    expect(isKnownSituationField('self.constraint.couldPrevent')).toBe(true)
    expect(isKnownSituationField('self.constraint.preventionCost')).toBe(true)
    expect(isKnownSituationField('other.constraint.coerced')).toBe(true)
    expect(isKnownSituationField('payload.x.y')).toBe(true)
    expect(isKnownSituationField('claim.truth')).toBe(true)
    expect(isKnownSituationField('self.constraint.bogus')).toBe(false)
    expect(isKnownSituationField('intent')).toBe(false)
    expect(isKnownSituationField('agency.coerced')).toBe(false)
    expect(isKnownSituationField('facet.exposure')).toBe(false)

    expect(getSituationFieldRange('intensity')).toEqual({ from: 0, to: 100 })
    expect(getSituationFieldRange('taboo')).toEqual({ from: 0, to: 100 })
    expect(getSituationFieldRange('perception.difficulty')).toEqual({ from: 0, to: 100 })
    expect(getSituationFieldRange('facets.exposure')).toEqual({ from: 0, to: 1 })
    expect(getSituationFieldRange('self.constraint.coerced')).toEqual({ from: 0, to: 1 })
    expect(getSituationFieldRange('self.constraint.preventionCost')).toEqual({ from: 0, to: 100 })
    expect(getSituationFieldRange('other.constraint.couldLeave')).toEqual({ from: 0, to: 1 })
    expect(getSituationFieldRange('kind')).toBeUndefined()
    expect(getSituationFieldRange('payload.x')).toBeUndefined()
  })
})
