import { beforeEach, describe, expect, it } from 'vitest'
import { listResettables, resetRuntime } from '../../core/runtime-registry'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import type { PluginContext } from '../../core/types'
import { onEnable, onLoad } from './index'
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
    summary: '甲在乙面前暴露',
    participants: [
      { characterId: 'a', role: 'actor' },
      { characterId: 'b', role: 'observer' },
    ],
    visibility: { type: 'private' },
    ...overrides,
  }
}

function enablePlugin(): EventFactApi {
  let registered: Record<string, unknown> = {}
  const ctx = {
    api: {
      register: (namespace: string, methods: Record<string, unknown>) => {
        if (namespace === 'event-fact') registered = methods
      },
    },
  } as unknown as PluginContext
  onLoad(ctx)
  onEnable(ctx)
  return registered as unknown as EventFactApi
}

function getProvider() {
  const found = getGameStateProviders().find(p => p.id === 'event-fact-system')
  if (!found) throw new Error('测试前置失败：缺少 event-fact-system provider')
  return found
}

describe('event-fact-system', () => {
  beforeEach(() => {
    clearEventFacts()
    clearGameStateProviders()
  })

  it('record 省略可选字段时填充默认值并规范化 id/facets/visibility', () => {
    const created = recordEventFact(baseInput({
      id: '  ev1  ',
      kind: '  exposure  ',
      summary: '  摘要  ',
      participants: [
        { characterId: ' a ', role: ' actor ' },
        { characterId: 'b', role: 'observer' },
      ],
      visibility: { type: 'witnessed', witnessIds: [' w1 ', 'w1', 'w2'] },
      facets: ['exposure', 'sexual', 'exposure', ' sexual '],
    }))
    expect(created).toEqual({
      id: 'ev1',
      kind: 'exposure',
      summary: '摘要',
      participants: [
        { characterId: 'a', role: 'actor' },
        { characterId: 'b', role: 'observer' },
      ],
      visibility: { type: 'witnessed', witnessIds: ['w1', 'w2'] },
      facets: ['exposure', 'sexual'],
      intensity: 0,
      taboo: 0,
      agency: {},
    })
    expect('intent' in created).toBe(false)
    expect('results' in created).toBe(false)
    expect(getEventFact('  ev1  ')).toEqual(created)
  })

  it('接受 0..100 边界与全部 agency 布尔字段', () => {
    const created = recordEventFact(baseInput({
      intent: 'coerced',
      intensity: 100,
      taboo: 0,
      agency: {
        couldPrevent: true,
        couldLeave: false,
        attemptedPrevent: true,
        knewCouldPrevent: false,
        coerced: true,
        concealed: false,
        restricted: true,
        preventionCost: 100,
      },
      results: { outcome: 'caught', count: 2 },
    }))
    expect(created.intent).toBe('coerced')
    expect(created.intensity).toBe(100)
    expect(created.taboo).toBe(0)
    expect(created.agency).toEqual({
      couldPrevent: true,
      couldLeave: false,
      attemptedPrevent: true,
      knewCouldPrevent: false,
      coerced: true,
      concealed: false,
      restricted: true,
      preventionCost: 100,
    })
    expect(created.results).toEqual({ outcome: 'caught', count: 2 })
  })

  it('record/get/list 返回深拷贝，输入与返回值修改互不影响', () => {
    const payload = baseInput({
      visibility: { type: 'witnessed', witnessIds: ['w1'] },
      facets: ['exposure'],
      agency: { couldPrevent: true, preventionCost: 50 },
      results: { nested: { ok: true } },
    })
    const created = recordEventFact(payload)

    created.participants[0].characterId = 'hacked'
    created.facets.push('hacked')
    created.visibility = { type: 'public' }
    created.agency.couldPrevent = false
    ;(created.results!.nested as { ok: boolean }).ok = false
    payload.participants[0].characterId = 'payload-hacked'
    payload.facets!.push('payload-hacked')
    payload.visibility = { type: 'public' }
    payload.agency!.couldPrevent = false
    ;(payload.results!.nested as { ok: boolean }).ok = false

    const fetched = getEventFact('ev1')!
    expect(fetched).toEqual({
      id: 'ev1',
      kind: 'exposure',
      summary: '甲在乙面前暴露',
      participants: [
        { characterId: 'a', role: 'actor' },
        { characterId: 'b', role: 'observer' },
      ],
      visibility: { type: 'witnessed', witnessIds: ['w1'] },
      facets: ['exposure'],
      intensity: 0,
      taboo: 0,
      agency: { couldPrevent: true, preventionCost: 50 },
      results: { nested: { ok: true } },
    })

    fetched.participants[0].characterId = 'fetched-hacked'
    fetched.agency.couldPrevent = false
    ;(fetched.results!.nested as { ok: boolean }).ok = false
    const listed = listEventFacts()
    listed[0].summary = 'listed-hacked'

    expect(getEventFact('ev1')!.participants[0].characterId).toBe('a')
    expect(getEventFact('ev1')!.agency.couldPrevent).toBe(true)
    expect((getEventFact('ev1')!.results!.nested as { ok: boolean }).ok).toBe(true)
    expect(getEventFact('ev1')!.summary).toBe('甲在乙面前暴露')
    expect(getEventFact('missing')).toBeNull()
  })

  it('重复 id（含 trim 后重复）抛错且不覆盖原事件', () => {
    recordEventFact(baseInput({ summary: '原事件' }))
    expect(() => recordEventFact(baseInput({ id: ' ev1 ', summary: '新事件' }))).toThrow("event-fact: 事件 'ev1' 已存在")
    expect(listEventFacts()).toHaveLength(1)
    expect(getEventFact('ev1')!.summary).toBe('原事件')
  })

  it('拒绝空白 id/kind/summary 与非对象输入', () => {
    expect(() => recordEventFact(baseInput({ id: '' }))).toThrow('非空 id')
    expect(() => recordEventFact(baseInput({ id: '   ' }))).toThrow('非空 id')
    expect(() => recordEventFact(baseInput({ kind: '' }))).toThrow('非空 kind')
    expect(() => recordEventFact(baseInput({ kind: '  ' }))).toThrow('非空 kind')
    expect(() => recordEventFact(baseInput({ summary: '' }))).toThrow('非空 summary')
    expect(() => recordEventFact(baseInput({ summary: '   ' }))).toThrow('非空 summary')
    expect(() => recordEventFact(null as unknown as EventFactInput)).toThrow('事件必须是对象')
    expect(listEventFacts()).toEqual([])
  })

  it('participants 非空数组且每条 characterId/role 非空', () => {
    expect(() => recordEventFact(baseInput({ participants: [] }))).toThrow('participants')
    expect(() => recordEventFact(baseInput({
      participants: undefined as unknown as EventFactInput['participants'],
    }))).toThrow('participants')
    expect(() => recordEventFact(baseInput({
      participants: [{ characterId: ' ', role: 'actor' }],
    }))).toThrow('characterId')
    expect(() => recordEventFact(baseInput({
      participants: [{ characterId: 'a', role: '' }],
    }))).toThrow('role')
    expect(() => recordEventFact(baseInput({
      participants: [null as unknown as { characterId: string; role: string }],
    }))).toThrow('participants[0]')
  })

  it('visibility 必填并校验四种形态', () => {
    expect(() => recordEventFact(baseInput({
      visibility: undefined as unknown as EventFactInput['visibility'],
    }))).toThrow('visibility')
    expect(() => recordEventFact(baseInput({
      visibility: { type: 'friends' } as unknown as EventFactInput['visibility'],
    }))).toThrow("visibility.type 'friends' 非法")
    expect(() => recordEventFact(baseInput({
      visibility: { type: 'witnessed' } as unknown as EventFactInput['visibility'],
    }))).toThrow('witnessIds')
    expect(() => recordEventFact(baseInput({
      visibility: { type: 'witnessed', witnessIds: [''] },
    }))).toThrow('witnessIds[0]')
    expect(() => recordEventFact(baseInput({
      visibility: { type: 'witnessed', witnessIds: [' '] },
    }))).toThrow('witnessIds[0]')
    expect(() => recordEventFact(baseInput({
      visibility: { type: 'witnessed', witnessIds: 'w1' as unknown as string[] },
    }))).toThrow('witnessIds')

    const privateWithExtras = recordEventFact(baseInput({
      id: 'ev_private_extra',
      visibility: { type: 'private', witnessIds: ['x'] } as unknown as EventFactInput['visibility'],
    }))
    expect(privateWithExtras.visibility).toEqual({ type: 'private' })
  })

  it('intent 接受枚举值并拒绝非法值', () => {
    for (const intent of ['intentional', 'accidental', 'induced', 'coerced', 'unconscious'] as const) {
      const created = recordEventFact(baseInput({ id: `ev_${intent}`, intent }))
      expect(created.intent).toBe(intent)
    }
    expect(() => recordEventFact(baseInput({
      id: 'ev_bad',
      intent: 'unknown' as unknown as EventFactInput['intent'],
    }))).toThrow("intent 'unknown' 非法")
    expect(() => recordEventFact(baseInput({
      id: 'ev_bad2',
      intent: 1 as unknown as EventFactInput['intent'],
    }))).toThrow("intent '1' 非法")
  })

  it('facets 必须是字符串数组并去重保序', () => {
    const created = recordEventFact(baseInput({
      facets: ['exposure', 'sexual', 'exposure', 'violation', 'sexual'],
    }))
    expect(created.facets).toEqual(['exposure', 'sexual', 'violation'])
    expect(() => recordEventFact(baseInput({
      id: 'f1',
      facets: 'exposure' as unknown as string[],
    }))).toThrow('facets')
    expect(() => recordEventFact(baseInput({
      id: 'f2',
      facets: [1 as unknown as string],
    }))).toThrow('facets[0]')
    expect(() => recordEventFact(baseInput({
      id: 'f3',
      facets: ['  '],
    }))).toThrow('facets[0]')
  })

  it('intensity/taboo 必须为 0..100 有限数', () => {
    const badValues: unknown[] = [-1, 101, Number.NaN, Number.POSITIVE_INFINITY, '50']
    for (const bad of badValues) {
      expect(() => recordEventFact(baseInput({
        id: 'i',
        intensity: bad as number,
      }))).toThrow('intensity')
      expect(() => recordEventFact(baseInput({
        id: 't',
        taboo: bad as number,
      }))).toThrow('taboo')
    }
    expect(listEventFacts()).toEqual([])
  })

  it('agency 仅允许规定字段并校验布尔/preventionCost', () => {
    expect(() => recordEventFact(baseInput({
      agency: { unknown: true } as unknown as EventFactInput['agency'],
    }))).toThrow("agency 含未知字段 'unknown'")
    expect(() => recordEventFact(baseInput({
      agency: { couldPrevent: 'yes' } as unknown as EventFactInput['agency'],
    }))).toThrow('agency.couldPrevent')
    expect(() => recordEventFact(baseInput({
      agency: { restricted: 1 } as unknown as EventFactInput['agency'],
    }))).toThrow('agency.restricted')
    expect(() => recordEventFact(baseInput({
      agency: { preventionCost: -1 },
    }))).toThrow('agency.preventionCost')
    expect(() => recordEventFact(baseInput({
      agency: { preventionCost: 101 },
    }))).toThrow('agency.preventionCost')
    expect(() => recordEventFact(baseInput({
      agency: { preventionCost: Number.NaN },
    }))).toThrow('agency.preventionCost')
    expect(() => recordEventFact(baseInput({
      agency: { preventionCost: '10' } as unknown as EventFactInput['agency'],
    }))).toThrow('agency.preventionCost')
    expect(() => recordEventFact(baseInput({
      agency: [] as unknown as EventFactInput['agency'],
    }))).toThrow('agency')
    expect(() => recordEventFact(baseInput({
      agency: null as unknown as EventFactInput['agency'],
    }))).toThrow('agency')
  })

  it('results 必须是 plain object 并深拷贝', () => {
    const results = { nested: { flag: true }, items: [1, { x: 2 }] }
    const created = recordEventFact(baseInput({ results }))
    results.nested.flag = false
    results.items.push(3)
    expect(created.results).toEqual({ nested: { flag: true }, items: [1, { x: 2 }] })
    expect(() => recordEventFact(baseInput({
      id: 'r1',
      results: [] as unknown as Record<string, unknown>,
    }))).toThrow('results')
    expect(() => recordEventFact(baseInput({
      id: 'r2',
      results: null as unknown as Record<string, unknown>,
    }))).toThrow('results')
    expect(() => recordEventFact(baseInput({
      id: 'r3',
      results: 'x' as unknown as Record<string, unknown>,
    }))).toThrow('results')
  })

  it('list 按 participantId/kind/facet 过滤且可组合', () => {
    recordEventFact(baseInput({
      id: 'ev1',
      kind: 'exposure',
      participants: [
        { characterId: 'a', role: 'actor' },
        { characterId: 'b', role: 'observer' },
      ],
      facets: ['exposure', 'sexual'],
    }))
    recordEventFact(baseInput({
      id: 'ev2',
      kind: 'kiss',
      participants: [
        { characterId: 'b', role: 'actor' },
        { characterId: 'c', role: 'observer' },
      ],
      facets: ['sexual'],
    }))
    recordEventFact(baseInput({
      id: 'ev3',
      kind: 'threat',
      participants: [{ characterId: 'c', role: 'actor' }],
      facets: ['exposure'],
    }))

    expect(listEventFacts().map(e => e.id)).toEqual(['ev1', 'ev2', 'ev3'])
    expect(listEventFacts({ participantId: 'b' }).map(e => e.id)).toEqual(['ev1', 'ev2'])
    expect(listEventFacts({ kind: 'exposure' }).map(e => e.id)).toEqual(['ev1'])
    expect(listEventFacts({ facet: 'sexual' }).map(e => e.id)).toEqual(['ev1', 'ev2'])
    expect(listEventFacts({ facet: 'exposure' }).map(e => e.id)).toEqual(['ev1', 'ev3'])
    expect(listEventFacts({ participantId: 'a', kind: 'exposure', facet: 'sexual' }).map(e => e.id))
      .toEqual(['ev1'])
    expect(listEventFacts({ participantId: 'none' })).toEqual([])
    expect(listEventFacts({})).toHaveLength(3)
  })

  it('canObserve 实现 private/witnessed/public/secret 可见性矩阵', () => {
    recordEventFact(baseInput({
      id: 'ev_private',
      visibility: { type: 'private' },
    }))
    recordEventFact(baseInput({
      id: 'ev_witnessed',
      visibility: { type: 'witnessed', witnessIds: ['w1', 'w2'] },
    }))
    recordEventFact(baseInput({
      id: 'ev_public',
      visibility: { type: 'public' },
    }))
    recordEventFact(baseInput({
      id: 'ev_secret',
      visibility: { type: 'secret' },
    }))

    expect(canObserveEventFact('ev_private', 'a')).toBe(true)
    expect(canObserveEventFact('ev_private', 'b')).toBe(true)
    expect(canObserveEventFact('ev_private', 'w1')).toBe(false)
    expect(canObserveEventFact('ev_private', 'stranger')).toBe(false)

    expect(canObserveEventFact('ev_witnessed', 'a')).toBe(true)
    expect(canObserveEventFact('ev_witnessed', 'w1')).toBe(true)
    expect(canObserveEventFact('ev_witnessed', 'w2')).toBe(true)
    expect(canObserveEventFact('ev_witnessed', 'stranger')).toBe(false)

    expect(canObserveEventFact('ev_public', 'a')).toBe(true)
    expect(canObserveEventFact('ev_public', 'stranger')).toBe(true)
    expect(canObserveEventFact('ev_public', '')).toBe(false)
    expect(canObserveEventFact('ev_public', '   ')).toBe(false)

    expect(canObserveEventFact('ev_secret', 'a')).toBe(false)
    expect(canObserveEventFact('ev_secret', 'w1')).toBe(false)
    expect(canObserveEventFact('ev_secret', 'stranger')).toBe(false)

    expect(canObserveEventFact('missing', 'a')).toBe(false)
    expect(canObserveEventFact('', 'a')).toBe(false)
    expect(canObserveEventFact('   ', 'a')).toBe(false)
    expect(canObserveEventFact('ev_private', '')).toBe(false)
    expect(canObserveEventFact('ev_private', '   ')).toBe(false)
  })

  it('remove 删除后不再可见，可重新 record 同 id', () => {
    recordEventFact(baseInput())
    expect(removeEventFact('ev1')).toBe(true)
    expect(getEventFact('ev1')).toBeNull()
    expect(canObserveEventFact('ev1', 'a')).toBe(false)
    expect(removeEventFact('ev1')).toBe(false)
    expect(removeEventFact('missing')).toBe(false)
    expect(removeEventFact('')).toBe(false)

    const recreated = recordEventFact(baseInput({ summary: '重新记录' }))
    expect(recreated.id).toBe('ev1')
    expect(getEventFact('ev1')!.summary).toBe('重新记录')
  })

  it('serialize/restore 往返并保持可选字段', () => {
    recordEventFact(baseInput({
      id: 'ev1',
      facets: ['exposure'],
      intensity: 40,
      taboo: 60,
      intent: 'induced',
      agency: { concealed: true, preventionCost: 25 },
      results: { x: 1 },
    }))
    recordEventFact(baseInput({
      id: 'ev2',
      kind: 'kiss',
      summary: '甲亲吻乙',
      visibility: { type: 'witnessed', witnessIds: ['w9'] },
    }))
    const before = listEventFacts()
    const snapshot = serializeEventFacts()
    expect(snapshot).toEqual(before)

    clearEventFacts()
    expect(listEventFacts()).toEqual([])
    restoreEventFacts(snapshot)
    expect(listEventFacts()).toEqual(before)

    snapshot[0].facets.push('mutated')
    expect(getEventFact('ev1')!.facets).toEqual(['exposure'])
  })

  it('restore 校验数组类型与条目合法性，失败时保持原状态（原子）', () => {
    recordEventFact(baseInput({ id: 'keep' }))
    expect(() => restoreEventFacts({ events: [] })).toThrow('event-fact: restore 数据必须是数组')
    expect(() => restoreEventFacts('bad')).toThrow('event-fact: restore 数据必须是数组')
    expect(getEventFact('keep')).not.toBeNull()

    const replacement = serializeEventFacts()[0]
    const invalid = { ...replacement, id: 'ev_bad', kind: '  ' } as unknown as EventFact
    expect(() => restoreEventFacts([{ ...replacement, id: 'ev_new' }, invalid])).toThrow('非空 kind')
    expect(getEventFact('keep')).not.toBeNull()
    expect(getEventFact('ev_new')).toBeNull()
    expect(listEventFacts().map(e => e.id)).toEqual(['keep'])

    const duplicate = { ...replacement, id: 'dup' } as EventFact
    expect(() => restoreEventFacts([duplicate, { ...duplicate }])).toThrow('重复事件')
    expect(listEventFacts().map(e => e.id)).toEqual(['keep'])
  })

  it('onEnable 注册 event-fact API 与 event-fact-system 存档提供器', () => {
    const api = enablePlugin()
    expect(Object.keys(api).sort()).toEqual(['canObserve', 'get', 'list', 'nextId', 'record', 'remove'])
    for (const method of Object.values(api)) {
      expect(typeof method).toBe('function')
    }
    expect(getGameStateProviders().some(p => p.id === 'event-fact-system')).toBe(true)
  })

  it('API 方法接线：record/get/list/canObserve/remove', () => {
    const api = enablePlugin()
    const created = api.record(baseInput({ facets: ['exposure'] }))
    expect(created.id).toBe('ev1')
    expect(api.get('ev1')).toEqual(created)
    expect(api.list({ facet: 'exposure' })).toHaveLength(1)
    expect(api.list({ facet: 'other' })).toEqual([])
    expect(api.canObserve('ev1', 'a')).toBe(true)
    expect(api.canObserve('ev1', 'stranger')).toBe(false)
    expect(api.remove('ev1')).toBe(true)
    expect(api.get('ev1')).toBeNull()
    expect(api.list()).toEqual([])
  })

  it('provider serialize 返回 { events }，restore 缺失/缺 events 清空，非数组抛错', () => {
    enablePlugin()
    const provider = getProvider()
    recordEventFact(baseInput({
      id: 'ev1',
      facets: ['exposure'],
      results: { ok: true },
    }))
    const serialized = provider.serialize()
    expect(serialized).toEqual({ events: listEventFacts() })

    provider.restore(undefined as never)
    expect(listEventFacts()).toEqual([])
    recordEventFact(baseInput({ id: 'ev1' }))
    provider.restore({})
    expect(listEventFacts()).toEqual([])
    recordEventFact(baseInput({ id: 'ev1' }))
    provider.restore({ events: [] })
    expect(listEventFacts()).toEqual([])

    recordEventFact(baseInput({ id: 'keep' }))
    expect(() => provider.restore({ events: 'bad' })).toThrow('event-fact: restore 数据必须是数组')
    expect(getEventFact('keep')).not.toBeNull()

    const events = serialized.events as EventFact[]
    provider.restore({ events })
    expect(listEventFacts()).toEqual(events)
    expect(getEventFact('ev1')).not.toBeNull()

    expect(() => provider.restore({ events: [{ id: 'ev_bad' }] })).toThrow('非空 kind')
    expect(getEventFact('ev1')).not.toBeNull()
  })

  it('nextId 拒绝非字符串/空/空白前缀', () => {
    for (const bad of ['', '   ', null, undefined, 123, ['x']]) {
      expect(() => nextEventFactId(bad as unknown as string))
        .toThrow('event-fact: nextId 需要非空 prefix')
    }
  })

  it('nextId 在空 store 返回 prefix:1，不修改事件列表', () => {
    expect(nextEventFactId('x')).toBe('x:1')
    expect(listEventFacts()).toEqual([])
  })

  it('nextId 扫描匹配前缀的最大序号并忽略不匹配 id', () => {
    recordEventFact(baseInput({ id: 'x:1' }))
    recordEventFact(baseInput({ id: 'x:3' }))
    recordEventFact(baseInput({ id: 'y:9' }))
    recordEventFact(baseInput({ id: 'x:abc' }))
    recordEventFact(baseInput({ id: 'xx:7' }))
    const before = listEventFacts()

    expect(nextEventFactId('x')).toBe('x:4')
    expect(nextEventFactId('y')).toBe('y:10')
    expect(nextEventFactId('z')).toBe('z:1')
    expect(listEventFacts()).toEqual(before)
  })

  it('nextId 转义前缀中的正则特殊字符并整串匹配', () => {
    recordEventFact(baseInput({ id: 'a.b:2' }))
    recordEventFact(baseInput({ id: 'axb:9' }))
    recordEventFact(baseInput({ id: 'a+b:4' }))

    expect(nextEventFactId('a.b')).toBe('a.b:3')
    expect(nextEventFactId('a+b')).toBe('a+b:5')
    expect(nextEventFactId('a?b')).toBe('a?b:1')
  })

  it('API 接线：nextId 可调用且与 store 一致', () => {
    const api = enablePlugin()
    expect(api.nextId('action')).toBe('action:1')
    api.record(baseInput({ id: 'action:1' }))
    expect(api.nextId('action')).toBe('action:2')
    expect(api.nextId('other')).toBe('other:1')
  })

  it('onLoad 注册 plugin:event-fact-system resettable（test 域）并清空 store', () => {
    const api = enablePlugin()
    expect(listResettables()).toContainEqual({ id: 'plugin:event-fact-system', scopes: ['test'] })
    api.record(baseInput())
    expect(getEventFact('ev1')).not.toBeNull()
    resetRuntime('test')
    expect(getEventFact('ev1')).toBeNull()
    expect(listEventFacts()).toEqual([])
  })
})
