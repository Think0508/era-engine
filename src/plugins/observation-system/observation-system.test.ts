import { beforeEach, describe, expect, it } from 'vitest'
import { listResettables } from '../../core/runtime-registry'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import type { PluginContext } from '../../core/types'
import {
  canObserveEventFact,
  clearEventFacts,
  getEventFact,
  recordEventFact,
} from '../event-fact-system/store'
import type { EventFactInput } from '../event-fact-system/types'
import {
  clearPropositions,
  getKnower,
  getProposition,
  setKnower,
  upsertProposition,
} from '../proposition-system/store'
import type {
  Acknowledgment,
  AwarenessLevel,
  KnowledgeBasis,
  KnowerState,
  PropositionInput,
} from '../proposition-system/types'
import { onEnable } from './index'
import type {
  LearnEventInput,
  ObserveEventResult,
  PerceiveCueInput,
  PerceiveCueResult,
} from './types'

interface Calls {
  namespaces: string[]
  eventGet: string[]
  canObserve: Array<[string, string]>
  propositionGet: string[]
  propositionUpsert: string[]
  propositionSetKnower: Array<[string, string]>
  propositionGetKnower: Array<[string, string]>
  traitGet: Array<[string, string]>
  events: Array<[string, unknown]>
}

interface ObservationApi {
  observeEvent: (eventId: string, observerId: string) => ObserveEventResult
  learnEvent: (input: LearnEventInput) => { propositionId: string; knower: KnowerState }
  perceiveCue: (input: PerceiveCueInput) => PerceiveCueResult
  getEventKnowledge: (eventId: string, charId: string) => KnowerState | null
}

function enablePlugin(options: {
  trait?: (charId: string, role: string) => number | null
} = {}): { api: ObservationApi; calls: Calls } {
  const calls: Calls = {
    namespaces: [],
    eventGet: [],
    canObserve: [],
    propositionGet: [],
    propositionUpsert: [],
    propositionSetKnower: [],
    propositionGetKnower: [],
    traitGet: [],
    events: [],
  }
  let registered: Record<string, unknown> = {}

  const ctx = {
    api: {
      bindSync: (namespace: string) => {
        calls.namespaces.push(namespace)
        if (namespace === 'event-fact') {
          return {
            get: (id: string) => {
              calls.eventGet.push(id)
              return getEventFact(id)
            },
            canObserve: (id: string, charId: string) => {
              calls.canObserve.push([id, charId])
              return canObserveEventFact(id, charId)
            },
          }
        }
        if (namespace === 'proposition') {
          return {
            get: (id: string) => {
              calls.propositionGet.push(id)
              return getProposition(id)
            },
            upsert: (input: PropositionInput) => {
              calls.propositionUpsert.push(input.id)
              return upsertProposition(input)
            },
            setKnower: (id: string, charId: string, state: KnowerState) => {
              calls.propositionSetKnower.push([id, charId])
              return setKnower(id, charId, state)
            },
            getKnower: (id: string, charId: string) => {
              calls.propositionGetKnower.push([id, charId])
              return getKnower(id, charId)
            },
          }
        }
        if (namespace === 'trait') {
          return {
            get: (charId: string, role: string) => {
              calls.traitGet.push([charId, role])
              return options.trait ? options.trait(charId, role) : null
            },
          }
        }
        throw new Error(`测试未预期的 namespace '${namespace}'`)
      },
      register: (namespace: string, methods: Record<string, unknown>) => {
        if (namespace === 'observation') registered = methods
      },
    },
    events: {
      on: () => {},
      off: () => {},
      emit: (event: string, payload: unknown) => {
        calls.events.push([event, payload])
        return Promise.resolve()
      },
    },
  } as unknown as PluginContext

  onEnable(ctx)
  return { api: registered as unknown as ObservationApi, calls }
}

function seedEvent(id: string, overrides: Partial<EventFactInput> = {}): void {
  recordEventFact({
    id,
    kind: 'exposure',
    summary: `事件 ${id} 摘要`,
    participants: [
      { characterId: 'a', role: 'actor' },
      { characterId: 'b', role: 'observer' },
    ],
    visibility: { type: 'private' },
    ...overrides,
  })
}

function cueInput(overrides: Partial<PerceiveCueInput> = {}): PerceiveCueInput {
  return {
    observerId: 'obs',
    subjectId: 'sub',
    propositionId: 'cue:1',
    content: '线索内容',
    difficulty: 50,
    ...overrides,
  }
}

describe('observation-system', () => {
  beforeEach(() => {
    clearEventFacts()
    clearPropositions()
    clearGameStateProviders()
  })

  describe('注册与无状态', () => {
    it('onEnable 注册 observation API 的四个方法并绑定三方同步 API', () => {
      const { api, calls } = enablePlugin()
      expect(Object.keys(api).sort()).toEqual([
        'getEventKnowledge',
        'learnEvent',
        'observeEvent',
        'perceiveCue',
      ])
      for (const method of Object.values(api)) {
        expect(typeof method).toBe('function')
      }
      expect([...calls.namespaces].sort()).toEqual(['event-fact', 'proposition', 'trait'])
    })

    it('不注册 provider/resettable，操作过程中不发送事件', () => {
      seedEvent('ev1')
      const { api, calls } = enablePlugin({ trait: () => 60 })
      api.observeEvent('ev1', 'a')
      api.learnEvent({ eventId: 'ev1', knowerId: 'b', basis: 'told' })
      api.perceiveCue(cueInput({ difficulty: 50 }))
      api.getEventKnowledge('ev1', 'a')
      expect(calls.events).toEqual([])
      expect(getGameStateProviders().some(p => p.id === 'observation-system')).toBe(false)
      expect(listResettables().some(r => r.id.includes('observation-system'))).toBe(false)
    })
  })

  describe('observeEvent', () => {
    it('参数校验：非法 eventId/observerId 抛精确错误且不调用下游', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.observeEvent('', 'a'))
        .toThrow('observation.observeEvent: eventId 必须是非空字符串')
      expect(() => api.observeEvent('   ', 'a'))
        .toThrow('observation.observeEvent: eventId 必须是非空字符串')
      expect(() => api.observeEvent(123 as unknown as string, 'a'))
        .toThrow('observation.observeEvent: eventId 必须是非空字符串')
      expect(() => api.observeEvent('ev1', ''))
        .toThrow('observation.observeEvent: observerId 必须是非空字符串')
      expect(() => api.observeEvent('ev1', '  '))
        .toThrow('observation.observeEvent: observerId 必须是非空字符串')
      expect(() => api.observeEvent('ev1', null as unknown as string))
        .toThrow('observation.observeEvent: observerId 必须是非空字符串')
      expect(calls.eventGet).toEqual([])
      expect(calls.canObserve).toEqual([])
      expect(calls.propositionGet).toEqual([])
      expect(calls.propositionUpsert).toEqual([])
    })

    it('事件不存在时抛精确错误且不检查可见性', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.observeEvent('missing', 'a'))
        .toThrow("observation.observeEvent: 事件 'missing' 不存在")
      expect(() => api.observeEvent('  missing  ', 'a'))
        .toThrow("observation.observeEvent: 事件 'missing' 不存在")
      expect(calls.eventGet).toEqual(['missing', 'missing'])
      expect(calls.canObserve).toEqual([])
      expect(calls.propositionGet).toEqual([])
    })

    it('可见性矩阵：private/witnessed/public 命中可见，secret 与无关角色返回 observed:false 且不创建命题', () => {
      seedEvent('ev_private', { visibility: { type: 'private' } })
      seedEvent('ev_witnessed', { visibility: { type: 'witnessed', witnessIds: ['w'] } })
      seedEvent('ev_public', { visibility: { type: 'public' } })
      seedEvent('ev_secret', { visibility: { type: 'secret' } })
      const { api, calls } = enablePlugin()

      expect(api.observeEvent('ev_private', 'a')).toEqual({
        observed: true,
        propositionId: 'event:ev_private',
        knower: { level: 'certain', basis: 'witness' },
      })
      expect(api.observeEvent('ev_private', 'c')).toEqual({
        observed: false,
        propositionId: 'event:ev_private',
        knower: null,
      })
      expect(getKnower('event:ev_private', 'c')).toBeNull()

      expect(api.observeEvent('ev_witnessed', 'w')).toEqual({
        observed: true,
        propositionId: 'event:ev_witnessed',
        knower: { level: 'certain', basis: 'witness' },
      })
      expect(api.observeEvent('ev_witnessed', 'c')).toEqual({
        observed: false,
        propositionId: 'event:ev_witnessed',
        knower: null,
      })
      expect(getProposition('event:ev_witnessed')?.knowers).toEqual({
        w: { level: 'certain', basis: 'witness' },
      })

      expect(api.observeEvent('ev_public', 'anyone')).toEqual({
        observed: true,
        propositionId: 'event:ev_public',
        knower: { level: 'certain', basis: 'witness' },
      })

      expect(api.observeEvent('ev_secret', 'a')).toEqual({
        observed: false,
        propositionId: 'event:ev_secret',
        knower: null,
      })
      expect(getProposition('event:ev_secret')).toBeNull()

      expect(calls.canObserve).toContainEqual(['ev_private', 'a'])
      expect(calls.canObserve).toContainEqual(['ev_secret', 'a'])
    })

    it('规范化事件 id 与观察者 id 两侧空白并传给下游', () => {
      seedEvent('ev1')
      const { api, calls } = enablePlugin()
      expect(api.observeEvent('  ev1  ', '  a  ')).toEqual({
        observed: true,
        propositionId: 'event:ev1',
        knower: { level: 'certain', basis: 'witness' },
      })
      expect(calls.eventGet).toEqual(['ev1'])
      expect(calls.canObserve).toEqual([['ev1', 'a']])
      expect(getKnower('event:ev1', 'a')).toEqual({ level: 'certain', basis: 'witness' })
    })

    it('可见时创建事件命题（内容=summary）；已有命题不覆盖内容与 knowers', () => {
      seedEvent('ev_new', { summary: '新事件摘要' })
      seedEvent('ev_existing', { summary: '改后的摘要' })
      upsertProposition({
        id: 'event:ev_existing',
        content: '原命题内容',
        knowers: {
          b: { level: 'believe', basis: 'told', acknowledgment: 'deny' },
          a: { level: 'suspect', basis: 'evidence' },
        },
      })
      const { api, calls } = enablePlugin()

      expect(api.observeEvent('ev_new', 'a')).toEqual({
        observed: true,
        propositionId: 'event:ev_new',
        knower: { level: 'certain', basis: 'witness' },
      })
      expect(getProposition('event:ev_new')).toEqual({
        id: 'event:ev_new',
        content: '新事件摘要',
        knowers: { a: { level: 'certain', basis: 'witness' } },
      })
      expect(calls.propositionUpsert).toEqual(['event:ev_new'])

      expect(api.observeEvent('ev_existing', 'a')).toEqual({
        observed: true,
        propositionId: 'event:ev_existing',
        knower: { level: 'certain', basis: 'witness' },
      })
      expect(getProposition('event:ev_existing')).toEqual({
        id: 'event:ev_existing',
        content: '原命题内容',
        knowers: {
          b: { level: 'believe', basis: 'told', acknowledgment: 'deny' },
          a: { level: 'certain', basis: 'witness' },
        },
      })
      expect(calls.propositionUpsert).toEqual(['event:ev_new'])
    })

    it('返回对象与 knower 为独立拷贝', () => {
      seedEvent('ev1')
      const { api } = enablePlugin()
      const first = api.observeEvent('ev1', 'a')
      first.knower!.level = 'unknown'
      first.observed = false
      expect(getKnower('event:ev1', 'a')).toEqual({ level: 'certain', basis: 'witness' })
      const second = api.observeEvent('ev1', 'a')
      expect(second).toEqual({
        observed: true,
        propositionId: 'event:ev1',
        knower: { level: 'certain', basis: 'witness' },
      })
      expect(second).not.toBe(first)
      expect(second.knower).not.toBe(first.knower)
    })

    it('命题写入失败时明确抛错（不静默成功）', () => {
      seedEvent('ev1')
      let registered: ObservationApi | null = null
      onEnable({
        api: {
          bindSync: (namespace: string) => {
            if (namespace === 'event-fact') {
              return {
                get: (id: string) => getEventFact(id),
                canObserve: () => true,
              }
            }
            if (namespace === 'proposition') {
              return {
                get: (id: string) => ({ id, content: '内容', knowers: {} }),
                upsert: () => {
                  throw new Error('不应调用 upsert')
                },
                setKnower: () => false,
                getKnower: () => null,
              }
            }
            if (namespace === 'trait') return { get: () => null }
            throw new Error(`未预期 namespace '${namespace}'`)
          },
          register: (_namespace: string, methods: Record<string, unknown>) => {
            registered = methods as unknown as ObservationApi
          },
        },
      } as unknown as PluginContext)
      expect(registered).not.toBeNull()
      expect(() => registered!.observeEvent('ev1', 'a'))
        .toThrow("observation.observeEvent: 写入命题 'event:ev1' 的知情状态失败")
    })
  })

  describe('learnEvent', () => {
    it('参数校验：非对象、空 id、缺失或非字符串 basis 抛精确错误且不调用下游', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.learnEvent(null as unknown as LearnEventInput))
        .toThrow('observation.learnEvent: 参数必须是对象')
      expect(() => api.learnEvent([] as unknown as LearnEventInput))
        .toThrow('observation.learnEvent: 参数必须是对象')
      expect(() => api.learnEvent({ eventId: '', knowerId: 'a', basis: 'told' }))
        .toThrow('observation.learnEvent: eventId 必须是非空字符串')
      expect(() => api.learnEvent({ eventId: '  ', knowerId: 'a', basis: 'told' }))
        .toThrow('observation.learnEvent: eventId 必须是非空字符串')
      expect(() => api.learnEvent({ eventId: 'ev1', knowerId: '', basis: 'told' }))
        .toThrow('observation.learnEvent: knowerId 必须是非空字符串')
      expect(() => api.learnEvent({ eventId: 'ev1', knowerId: '  ', basis: 'told' }))
        .toThrow('observation.learnEvent: knowerId 必须是非空字符串')
      expect(() => api.learnEvent({
        eventId: 'ev1',
        knowerId: 'a',
        basis: undefined as unknown as KnowledgeBasis,
      })).toThrow('observation.learnEvent: basis 必须是非空字符串')
      expect(() => api.learnEvent({
        eventId: 'ev1',
        knowerId: 'a',
        basis: '   ' as unknown as KnowledgeBasis,
      })).toThrow('observation.learnEvent: basis 必须是非空字符串')
      expect(() => api.learnEvent({
        eventId: 'ev1',
        knowerId: 'a',
        basis: 123 as unknown as KnowledgeBasis,
      })).toThrow('observation.learnEvent: basis 必须是非空字符串')
      expect(calls.eventGet).toEqual([])
      expect(calls.propositionGet).toEqual([])
      expect(calls.propositionUpsert).toEqual([])
      expect(calls.propositionSetKnower).toEqual([])
    })

    it('事件不存在时抛精确错误，不创建命题', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.learnEvent({ eventId: 'missing', knowerId: 'a', basis: 'told' }))
        .toThrow("observation.learnEvent: 事件 'missing' 不存在")
      expect(() => api.learnEvent({ eventId: '  missing  ', knowerId: 'a', basis: 'told' }))
        .toThrow("observation.learnEvent: 事件 'missing' 不存在")
      expect(calls.eventGet).toEqual(['missing', 'missing'])
      expect(calls.propositionGet).toEqual([])
      expect(getProposition('event:missing')).toBeNull()
    })

    it('level 缺省按 basis 推导：inference→suspect，其余→believe，并创建事件命题', () => {
      seedEvent('ev1', { summary: '事件摘要' })
      const { api } = enablePlugin()
      const cases: Array<[KnowledgeBasis, AwarenessLevel]> = [
        ['witness', 'believe'],
        ['evidence', 'believe'],
        ['told', 'believe'],
        ['inference', 'suspect'],
      ]
      cases.forEach(([basis, expectedLevel], index) => {
        const knowerId = `k${index}`
        expect(api.learnEvent({ eventId: 'ev1', knowerId, basis })).toEqual({
          propositionId: 'event:ev1',
          knower: { level: expectedLevel, basis },
        })
        expect(getKnower('event:ev1', knowerId)).toEqual({
          level: expectedLevel,
          basis,
        })
      })
      expect(getProposition('event:ev1')?.content).toBe('事件摘要')
    })

    it('自定义 level 覆盖推导，acknowledgment 可选保留', () => {
      seedEvent('ev1')
      const { api } = enablePlugin()
      expect(api.learnEvent({
        eventId: 'ev1',
        knowerId: 'a',
        basis: 'inference',
        level: 'certain',
      })).toEqual({
        propositionId: 'event:ev1',
        knower: { level: 'certain', basis: 'inference' },
      })
      expect(api.learnEvent({
        eventId: 'ev1',
        knowerId: 'b',
        basis: 'told',
        level: 'suspect',
        acknowledgment: 'unresolved',
      })).toEqual({
        propositionId: 'event:ev1',
        knower: { level: 'suspect', basis: 'told', acknowledgment: 'unresolved' },
      })
      const withoutAck = api.learnEvent({ eventId: 'ev1', knowerId: 'c', basis: 'told' })
      expect(withoutAck.knower).toEqual({ level: 'believe', basis: 'told' })
      expect('acknowledgment' in withoutAck.knower).toBe(false)
    })

    it('已有事件命题不覆盖内容与既有 knowers', () => {
      seedEvent('ev1', { summary: '新摘要' })
      upsertProposition({
        id: 'event:ev1',
        content: '旧内容',
        knowers: { existing: { level: 'certain', basis: 'witness' } },
      })
      const { api, calls } = enablePlugin()
      expect(api.learnEvent({ eventId: 'ev1', knowerId: 'a', basis: 'told' })).toEqual({
        propositionId: 'event:ev1',
        knower: { level: 'believe', basis: 'told' },
      })
      expect(getProposition('event:ev1')).toEqual({
        id: 'event:ev1',
        content: '旧内容',
        knowers: {
          existing: { level: 'certain', basis: 'witness' },
          a: { level: 'believe', basis: 'told' },
        },
      })
      expect(calls.propositionUpsert).toEqual([])
    })

    it('非法 level/basis/acknowledgment 本地校验并抛精确错误，不创建命题且不写入', () => {
      seedEvent('ev1')
      const { api, calls } = enablePlugin()
      expect(() => api.learnEvent({
        eventId: 'ev1',
        knowerId: 'bad_level',
        basis: 'told',
        level: 'maybe' as unknown as AwarenessLevel,
      })).toThrow("observation.learnEvent: level 'maybe' 非法")
      expect(getProposition('event:ev1')).toBeNull()
      expect(() => api.learnEvent({
        eventId: 'ev1',
        knowerId: 'bad_basis',
        basis: 'guess' as unknown as KnowledgeBasis,
      })).toThrow("observation.learnEvent: basis 'guess' 非法")
      expect(getProposition('event:ev1')).toBeNull()
      expect(() => api.learnEvent({
        eventId: 'ev1',
        knowerId: 'bad_ack',
        basis: 'told',
        acknowledgment: 'shrug' as unknown as Acknowledgment,
      })).toThrow("observation.learnEvent: acknowledgment 'shrug' 非法")
      expect(getProposition('event:ev1')).toBeNull()
      expect(getKnower('event:ev1', 'bad_level')).toBeNull()
      expect(getKnower('event:ev1', 'bad_basis')).toBeNull()
      expect(getKnower('event:ev1', 'bad_ack')).toBeNull()
      expect(calls.propositionGet).toEqual([])
      expect(calls.propositionUpsert).toEqual([])
      expect(calls.propositionSetKnower).toEqual([])
    })

    it('规范化 id，返回 knower 为独立拷贝', () => {
      seedEvent('ev1')
      const { api, calls } = enablePlugin()
      const result = api.learnEvent({
        eventId: '  ev1  ',
        knowerId: '  a  ',
        basis: 'evidence',
      })
      expect(result.propositionId).toBe('event:ev1')
      expect(calls.eventGet).toEqual(['ev1'])
      expect(getKnower('event:ev1', 'a')).toEqual({ level: 'believe', basis: 'evidence' })
      result.knower.level = 'unknown'
      result.knower.acknowledgment = 'deny'
      expect(getKnower('event:ev1', 'a')).toEqual({ level: 'believe', basis: 'evidence' })
    })
  })

  describe('perceiveCue', () => {
    it('参数校验：非对象/空 id/非字符串 content/非法 difficulty/非法 basis 均抛精确错误且不读 trait', () => {
      const { api, calls } = enablePlugin({ trait: () => 60 })
      expect(() => api.perceiveCue(null as unknown as PerceiveCueInput))
        .toThrow('observation.perceiveCue: 参数必须是对象')
      expect(() => api.perceiveCue([] as unknown as PerceiveCueInput))
        .toThrow('observation.perceiveCue: 参数必须是对象')

      expect(() => api.perceiveCue(cueInput({ observerId: '' })))
        .toThrow('observation.perceiveCue: observerId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ observerId: '  ' })))
        .toThrow('observation.perceiveCue: observerId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ observerId: 123 as unknown as string })))
        .toThrow('observation.perceiveCue: observerId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ subjectId: '' })))
        .toThrow('observation.perceiveCue: subjectId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ subjectId: '  ' })))
        .toThrow('observation.perceiveCue: subjectId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ propositionId: '' })))
        .toThrow('observation.perceiveCue: propositionId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ propositionId: '  ' })))
        .toThrow('observation.perceiveCue: propositionId 必须是非空字符串')
      expect(() => api.perceiveCue(cueInput({ propositionId: 123 as unknown as string })))
        .toThrow('observation.perceiveCue: propositionId 必须是非空字符串')

      for (const content of [123, null, undefined, {}, ['x']]) {
        expect(() => api.perceiveCue(cueInput({ content: content as unknown as string })))
          .toThrow('observation.perceiveCue: content 必须是字符串')
      }

      for (const difficulty of [
        -1,
        101,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        '50',
        null,
        undefined,
      ]) {
        expect(() => api.perceiveCue(cueInput({ difficulty: difficulty as unknown as number })))
          .toThrow('observation.perceiveCue: difficulty 必须是 0..100 的有限数字')
      }

      for (const basis of ['guess', '', '   ', null, 123]) {
        expect(() => api.perceiveCue(cueInput({ basis: basis as unknown as KnowledgeBasis })))
          .toThrow(`observation.perceiveCue: basis '${String(basis)}' 非法`)
      }

      expect(calls.traitGet).toEqual([])
      expect(calls.propositionGet).toEqual([])
      expect(calls.propositionUpsert).toEqual([])
      expect(calls.propositionSetKnower).toEqual([])
      expect(calls.eventGet).toEqual([])
      expect(calls.canObserve).toEqual([])
    })

    it('observation trait 为 null：不读命题、不创建命题、observation 返回 null', () => {
      const { api, calls } = enablePlugin({ trait: () => null })
      expect(api.perceiveCue(cueInput())).toEqual({
        perceived: false,
        level: null,
        propositionId: 'cue:1',
        knower: null,
        observation: null,
      })
      expect(calls.traitGet).toEqual([['obs', 'observation']])
      expect(calls.propositionGet).toEqual([])
      expect(calls.propositionUpsert).toEqual([])
      expect(calls.eventGet).toEqual([])
      expect(calls.canObserve).toEqual([])
      expect(getProposition('cue:1')).toBeNull()
    })

    it('observation trait 返回非有限数字时明确抛错且不创建命题', () => {
      for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const { api } = enablePlugin({ trait: () => value })
        expect(() => api.perceiveCue(cueInput()))
          .toThrow("observation.perceiveCue: trait 'observation' 读取值不是有限数字")
        expect(getProposition('cue:1')).toBeNull()
      }
    })

    it('margin 阈值：margin<0 未察觉；0<=margin<20 suspect；margin>=20 believe（含边界）', () => {
      const cases: Array<
        | { observation: number; difficulty: number; perceived: false; level: null }
        | { observation: number; difficulty: number; perceived: true; level: AwarenessLevel }
      > = [
        { observation: 39, difficulty: 40, perceived: false, level: null },
        { observation: 40, difficulty: 40, perceived: true, level: 'suspect' },
        { observation: 40, difficulty: 20.1, perceived: true, level: 'suspect' },
        { observation: 59, difficulty: 40, perceived: true, level: 'suspect' },
        { observation: 60, difficulty: 40, perceived: true, level: 'believe' },
        { observation: 40, difficulty: 20, perceived: true, level: 'believe' },
        { observation: 100, difficulty: 0, perceived: true, level: 'believe' },
        { observation: 0, difficulty: 100, perceived: false, level: null },
        { observation: 40, difficulty: 40.5, perceived: false, level: null },
      ]
      cases.forEach((item, index) => {
        const propositionId = `cue:case_${index}`
        const { api, calls } = enablePlugin({ trait: () => item.observation })
        const result = api.perceiveCue(cueInput({
          propositionId,
          difficulty: item.difficulty,
        }))
        expect(result).toEqual({
          perceived: item.perceived,
          level: item.level,
          propositionId,
          knower: item.perceived
            ? { level: item.level, basis: 'inference' }
            : null,
          observation: item.observation,
        })
        expect(calls.traitGet).toEqual([['obs', 'observation']])
        expect(calls.eventGet).toEqual([])
        expect(calls.canObserve).toEqual([])
        if (item.perceived) {
          expect(getProposition(propositionId)?.content).toBe('线索内容')
          expect(getKnower(propositionId, 'obs')).toEqual({
            level: item.level,
            basis: 'inference',
          })
        } else {
          expect(getProposition(propositionId)).toBeNull()
          expect(calls.propositionGet).toEqual([])
          expect(calls.propositionUpsert).toEqual([])
          expect(calls.propositionSetKnower).toEqual([])
        }
      })
    })

    it('缺省 basis 为 inference；自定义 basis 透传；命题内容为传入 content', () => {
      const { api, calls } = enablePlugin({ trait: () => 80 })
      expect(api.perceiveCue(cueInput({
        propositionId: 'cue:husband',
        content: '妻子注意到丈夫的异常反应',
        difficulty: 50,
        basis: 'evidence',
      }))).toEqual({
        perceived: true,
        level: 'believe',
        propositionId: 'cue:husband',
        knower: { level: 'believe', basis: 'evidence' },
        observation: 80,
      })
      expect(getProposition('cue:husband')).toEqual({
        id: 'cue:husband',
        content: '妻子注意到丈夫的异常反应',
        knowers: { obs: { level: 'believe', basis: 'evidence' } },
      })
      expect(calls.propositionUpsert).toEqual(['cue:husband'])
    })

    it('已有线索命题不覆盖内容与其他 knowers', () => {
      upsertProposition({
        id: 'cue:1',
        content: '原线索内容',
        knowers: { sub: { level: 'certain', basis: 'witness' } },
      })
      const { api, calls } = enablePlugin({ trait: () => 60 })
      expect(api.perceiveCue(cueInput({ content: '新线索内容', difficulty: 50 }))).toEqual({
        perceived: true,
        level: 'suspect',
        propositionId: 'cue:1',
        knower: { level: 'suspect', basis: 'inference' },
        observation: 60,
      })
      expect(getProposition('cue:1')).toEqual({
        id: 'cue:1',
        content: '原线索内容',
        knowers: {
          sub: { level: 'certain', basis: 'witness' },
          obs: { level: 'suspect', basis: 'inference' },
        },
      })
      expect(calls.propositionUpsert).toEqual([])
    })

    it('已有更高/同级 level 时不降级，返回实际存储的 knower', () => {
      upsertProposition({
        id: 'cue:certain',
        content: '原内容',
        knowers: { obs: { level: 'certain', basis: 'witness' } },
      })
      upsertProposition({
        id: 'cue:believe',
        content: '原内容',
        knowers: { obs: { level: 'believe', basis: 'told', acknowledgment: 'deny' } },
      })
      const { api, calls } = enablePlugin({ trait: () => 100 })
      expect(api.perceiveCue(cueInput({
        propositionId: 'cue:certain',
        difficulty: 0,
      }))).toEqual({
        perceived: true,
        level: 'certain',
        propositionId: 'cue:certain',
        knower: { level: 'certain', basis: 'witness' },
        observation: 100,
      })
      expect(api.perceiveCue(cueInput({
        propositionId: 'cue:believe',
        difficulty: 0,
      }))).toEqual({
        perceived: true,
        level: 'believe',
        propositionId: 'cue:believe',
        knower: { level: 'believe', basis: 'told', acknowledgment: 'deny' },
        observation: 100,
      })
      expect(calls.propositionSetKnower).toEqual([])
      expect(getProposition('cue:certain')?.content).toBe('原内容')
      expect(getKnower('cue:believe', 'obs')).toEqual({
        level: 'believe',
        basis: 'told',
        acknowledgment: 'deny',
      })
    })

    it('同级 suspect 不降级且保留原 basis/acknowledgment', () => {
      upsertProposition({
        id: 'cue:1',
        content: 'x',
        knowers: {
          obs: { level: 'suspect', basis: 'evidence', acknowledgment: 'accept' },
        },
      })
      const { api, calls } = enablePlugin({ trait: () => 40 })
      expect(api.perceiveCue(cueInput({ difficulty: 40 }))).toEqual({
        perceived: true,
        level: 'suspect',
        propositionId: 'cue:1',
        knower: { level: 'suspect', basis: 'evidence', acknowledgment: 'accept' },
        observation: 40,
      })
      expect(calls.propositionSetKnower).toEqual([])
    })

    it('已有更低 level 时升级并写入新 level/basis；unknown 也可升级', () => {
      upsertProposition({
        id: 'cue:upgrade',
        content: 'x',
        knowers: {
          obs: { level: 'suspect', basis: 'told', acknowledgment: 'deny' },
        },
      })
      upsertProposition({
        id: 'cue:unknown',
        content: 'x',
        knowers: { obs: { level: 'unknown', basis: 'told' } },
      })
      const { api, calls } = enablePlugin({ trait: () => 80 })
      expect(api.perceiveCue(cueInput({
        propositionId: 'cue:upgrade',
        difficulty: 60,
      }))).toEqual({
        perceived: true,
        level: 'believe',
        propositionId: 'cue:upgrade',
        knower: { level: 'believe', basis: 'inference' },
        observation: 80,
      })
      expect(getKnower('cue:upgrade', 'obs')).toEqual({
        level: 'believe',
        basis: 'inference',
      })
      expect(api.perceiveCue(cueInput({
        propositionId: 'cue:unknown',
        difficulty: 65,
        basis: 'evidence',
      }))).toEqual({
        perceived: true,
        level: 'suspect',
        propositionId: 'cue:unknown',
        knower: { level: 'suspect', basis: 'evidence' },
        observation: 80,
      })
      expect(calls.propositionSetKnower).toEqual([
        ['cue:upgrade', 'obs'],
        ['cue:unknown', 'obs'],
      ])
    })

    it('规范化 observerId/subjectId/propositionId 两侧空白', () => {
      const { api, calls } = enablePlugin({ trait: () => 60 })
      const result = api.perceiveCue({
        observerId: '  obs  ',
        subjectId: '  sub  ',
        propositionId: '  cue:trimmed  ',
        content: '线索',
        difficulty: 50,
      })
      expect(result.propositionId).toBe('cue:trimmed')
      expect(result.knower).toEqual({ level: 'suspect', basis: 'inference' })
      expect(calls.traitGet).toEqual([['obs', 'observation']])
      expect(calls.propositionSetKnower).toEqual([['cue:trimmed', 'obs']])
      expect(getKnower('cue:trimmed', 'obs')).toEqual({
        level: 'suspect',
        basis: 'inference',
      })
    })

    it('返回 knower 为独立拷贝，重复调用互不共享', () => {
      const { api } = enablePlugin({ trait: () => 80 })
      const first = api.perceiveCue(cueInput())
      expect(first.knower).toEqual({ level: 'believe', basis: 'inference' })
      first.knower!.level = 'unknown'
      first.level = null
      first.perceived = false
      expect(getKnower('cue:1', 'obs')).toEqual({ level: 'believe', basis: 'inference' })
      const second = api.perceiveCue(cueInput())
      expect(second).toEqual({
        perceived: true,
        level: 'believe',
        propositionId: 'cue:1',
        knower: { level: 'believe', basis: 'inference' },
        observation: 80,
      })
      expect(second).not.toBe(first)
      expect(second.knower).not.toBe(first.knower)
    })
  })

  describe('getEventKnowledge', () => {
    it('无知情时返回 null，有知情时返回 event:<id> 的 knower 独立拷贝', () => {
      seedEvent('ev1')
      const { api } = enablePlugin()
      expect(api.getEventKnowledge('ev1', 'a')).toBeNull()
      api.learnEvent({
        eventId: 'ev1',
        knowerId: 'a',
        basis: 'told',
        level: 'suspect',
        acknowledgment: 'accept',
      })
      const first = api.getEventKnowledge('  ev1  ', '  a  ')
      expect(first).toEqual({
        level: 'suspect',
        basis: 'told',
        acknowledgment: 'accept',
      })
      first!.level = 'unknown'
      expect(api.getEventKnowledge('ev1', 'a')).toEqual({
        level: 'suspect',
        basis: 'told',
        acknowledgment: 'accept',
      })
      expect(api.getEventKnowledge('ev1', 'a')).not.toBe(first)
      expect(api.getEventKnowledge('ev1', 'b')).toBeNull()
      expect(api.getEventKnowledge('missing', 'a')).toBeNull()
    })

    it('参数校验：空 eventId/charId 抛精确错误', () => {
      const { api } = enablePlugin()
      expect(() => api.getEventKnowledge('', 'a'))
        .toThrow('observation.getEventKnowledge: eventId 必须是非空字符串')
      expect(() => api.getEventKnowledge('   ', 'a'))
        .toThrow('observation.getEventKnowledge: eventId 必须是非空字符串')
      expect(() => api.getEventKnowledge(123 as unknown as string, 'a'))
        .toThrow('observation.getEventKnowledge: eventId 必须是非空字符串')
      expect(() => api.getEventKnowledge('ev1', ''))
        .toThrow('observation.getEventKnowledge: charId 必须是非空字符串')
      expect(() => api.getEventKnowledge('ev1', '  '))
        .toThrow('observation.getEventKnowledge: charId 必须是非空字符串')
      expect(() => api.getEventKnowledge('ev1', null as unknown as string))
        .toThrow('observation.getEventKnowledge: charId 必须是非空字符串')
    })
  })
})
