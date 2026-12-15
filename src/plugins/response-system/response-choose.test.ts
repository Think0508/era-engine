import { beforeEach, describe, expect, it } from 'vitest'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { clearGameStateProviders } from '../../core/save-system'
import type { PluginContext } from '../../core/types'
import type { EvaluationProfile } from '../evaluation-system/types'
import {
  clearEventFacts,
  getEventFact,
  listEventFacts,
  nextEventFactId,
  recordEventFact,
} from '../event-fact-system/store'
import type {
  EventFact,
  EventFactInput,
  EventVisibility,
} from '../event-fact-system/types'
import { onEnable } from './index'
import { loadResponseDefinitions } from './load'
import {
  clearResponseStates,
  getResponseState,
  listResponseStates,
} from './state'
import type {
  ActionResult,
  ChooseActionInput,
  ResponseDefinitions,
  ResponseOptions,
  ResponseState,
  ResponseStateInput,
} from './types'

const TEST_PATH = '/src/plugins/response-system/data/default/response.toml'

const TEST_DEFINITIONS = `
[families.tease]
label = "挑逗"
base = 10
threshold = 30
dimensions = { curiosity = 0.5, arousal = 0.5 }
traits = { playfulness = 0.1 }

[families.confront]
label = "对质"
base = 0
threshold = 100
dimensions = { threat = 1 }

[state]
pain = { threat = 0.4, norm = 0.4, face = 0.2 }
comfort = { love = 0.5, agency = 0.3, curiosity = 0.2 }
arousal = { arousal = 1.0 }

[state.acceptance]
encourage = 50
accept = 20
endure = -10
`

const DIMS = {
  threat: 45,
  norm: 5,
  face: 21,
  love: 58,
  agency: 57,
  curiosity: 80,
  arousal: 58,
}

function loadTestDefinitions(): ResponseDefinitions {
  return loadResponseDefinitions({ [TEST_PATH]: TEST_DEFINITIONS }, 'test-mod')
}

function profile(overrides: Partial<EvaluationProfile> = {}): EvaluationProfile {
  return {
    eventId: 'ev_discovery',
    characterId: 'wife',
    counterpartId: 'husband',
    dimensions: { ...DIMS },
    missingTraits: [],
    missingContexts: [],
    evidence: [],
    ...overrides,
  }
}

interface ChooseApi {
  getOptions: (characterId: string, eventId: string, counterpartId?: string) => ResponseOptions
  choose: (input: ChooseActionInput) => ActionResult
  deriveState: (characterId: string, eventId: string, counterpartId?: string) => ResponseState
  setState: (input: ResponseStateInput) => ResponseState
  getState: (characterId: string, targetId?: string | null) => ResponseState | null
  listStates: (characterId?: string) => ResponseState[]
}

interface Calls {
  namespaces: string[]
  evaluate: Array<[string, string, string | undefined]>
  traitGet: Array<[string, string]>
  eventFactNextId: string[]
  eventFactRecord: EventFactInput[]
}

function enablePlugin(options: {
  evaluate?: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
  traitGet?: (charId: string, role: string) => number | null
  eventFact?: {
    record?: (input: EventFactInput) => EventFact
    nextId?: (prefix: string) => string
  }
} = {}): { api: ChooseApi; calls: Calls } {
  const calls: Calls = {
    namespaces: [],
    evaluate: [],
    traitGet: [],
    eventFactNextId: [],
    eventFactRecord: [],
  }
  let registered: Record<string, unknown> = {}
  const ctx = {
    api: {
      bindSync: (namespace: string) => {
        calls.namespaces.push(namespace)
        if (namespace === 'evaluation') {
          return {
            evaluate: (eventId: string, characterId: string, counterpartId?: string) => {
              calls.evaluate.push([eventId, characterId, counterpartId])
              if (options.evaluate) return options.evaluate(eventId, characterId, counterpartId)
              return profile({
                eventId,
                characterId,
                counterpartId: counterpartId ?? null,
              })
            },
          }
        }
        if (namespace === 'trait') {
          return {
            get: (charId: string, role: string) => {
              calls.traitGet.push([charId, role])
              return options.traitGet ? options.traitGet(charId, role) : null
            },
          }
        }
        if (namespace === 'event-fact') {
          return {
            record: (input: EventFactInput) => {
              calls.eventFactRecord.push(input)
              if (options.eventFact?.record) return options.eventFact.record(input)
              return recordEventFact(input)
            },
            nextId: (prefix: string) => {
              calls.eventFactNextId.push(prefix)
              if (options.eventFact?.nextId) return options.eventFact.nextId(prefix)
              return nextEventFactId(prefix)
            },
          }
        }
        throw new Error(`测试未预期的 namespace '${namespace}'`)
      },
      register: (namespace: string, methods: Record<string, unknown>) => {
        if (namespace === 'response') registered = methods
      },
    },
  } as unknown as PluginContext
  onEnable(ctx)
  return { api: registered as unknown as ChooseApi, calls }
}

function baseInput(overrides: Partial<ChooseActionInput> = {}): ChooseActionInput {
  return {
    characterId: 'wife',
    eventId: 'ev_discovery',
    actionFamily: 'tease',
    counterpartId: 'husband',
    ...overrides,
  }
}

describe('response.choose', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearEventFacts()
    clearResponseStates()
    clearGameStateProviders()
    putDefinition('response', loadTestDefinitions())
  })

  describe('API wiring', () => {
    it('onEnable 绑定 event-fact/evaluation/trait 并注册完整 response API', () => {
      const { api, calls } = enablePlugin()
      expect(Object.keys(api)).toEqual([
        'getOptions',
        'choose',
        'deriveState',
        'setState',
        'getState',
        'listStates',
      ])
      for (const method of Object.values(api)) {
        expect(typeof method).toBe('function')
      }
      expect([...calls.namespaces].sort()).toEqual(['evaluation', 'event-fact', 'trait'])
    })
  })

  describe('success', () => {
    it('自动分配 action id，记录行动事件并持久化推导+覆盖后的响应状态', () => {
      const { api, calls } = enablePlugin()
      const input: ChooseActionInput = {
        characterId: 'wife',
        eventId: 'ev_discovery',
        actionFamily: 'tease',
        counterpartId: 'husband',
        state: { selfAwareness: 'recognized', externalDisplay: 'hint' },
      }
      const inputSnapshot = JSON.stringify(input)

      const result = api.choose(input)

      expect(result).toEqual({
        characterId: 'wife',
        sourceEventId: 'ev_discovery',
        actionFamily: 'tease',
        counterpartId: 'husband',
        actionEvent: {
          id: 'action:1',
          kind: 'action',
          summary: 'action:tease',
          participants: [
            { characterId: 'wife', role: 'actor' },
            { characterId: 'husband', role: 'target' },
          ],
          visibility: { type: 'private' },
          intent: 'intentional',
          facets: ['action', 'tease'],
          intensity: 0,
          taboo: 0,
          agency: {},
        },
        state: {
          characterId: 'wife',
          targetId: 'husband',
          sourceEventId: 'action:1',
          pain: 24,
          comfort: 62,
          arousal: 58,
          acceptance: 'accept',
          selfAwareness: 'recognized',
          externalDisplay: 'hint',
        },
      })

      expect(calls.evaluate).toEqual([['ev_discovery', 'wife', 'husband']])
      expect(calls.traitGet).toEqual([['wife', 'playfulness']])
      expect(calls.eventFactNextId).toEqual(['action'])
      expect(calls.eventFactRecord).toEqual([
        {
          id: 'action:1',
          kind: 'action',
          summary: 'action:tease',
          participants: [
            { characterId: 'wife', role: 'actor' },
            { characterId: 'husband', role: 'target' },
          ],
          visibility: { type: 'private' },
          intent: 'intentional',
          facets: ['action', 'tease'],
          agency: {},
        },
      ])

      expect(getEventFact('action:1')).toEqual(result.actionEvent)
      expect(getResponseState('wife', 'husband')).toEqual(result.state)
      expect(JSON.stringify(input)).toBe(inputSnapshot)

      // 返回值与 store 隔离：修改返回值不影响存储状态
      result.actionEvent.facets.push('mutated')
      result.actionEvent.participants[0].characterId = 'mutated'
      result.state.pain = 0
      result.state.selfAwareness = 'unknown'
      expect(getEventFact('action:1')).toEqual({
        id: 'action:1',
        kind: 'action',
        summary: 'action:tease',
        participants: [
          { characterId: 'wife', role: 'actor' },
          { characterId: 'husband', role: 'target' },
        ],
        visibility: { type: 'private' },
        intent: 'intentional',
        facets: ['action', 'tease'],
        intensity: 0,
        taboo: 0,
        agency: {},
      })
      expect(getResponseState('wife', 'husband')).toEqual({
        characterId: 'wife',
        targetId: 'husband',
        sourceEventId: 'action:1',
        pain: 24,
        comfort: 62,
        arousal: 58,
        acceptance: 'accept',
        selfAwareness: 'recognized',
        externalDisplay: 'hint',
      })
    })

    it('采用显式 resultEventId/summary/visibility，规范化 id 空白且无 counterpart 时只写 actor', () => {
      const { api, calls } = enablePlugin()
      const result = api.choose({
        characterId: '  wife  ',
        eventId: '  ev1  ',
        actionFamily: '  tease  ',
        resultEventId: '  action:custom  ',
        summary: '  自定义行动  ',
        visibility: { type: 'witnessed', witnessIds: ['w1', 'w1', 'w2'] },
      })

      expect(result).toEqual({
        characterId: 'wife',
        sourceEventId: 'ev1',
        actionFamily: 'tease',
        counterpartId: null,
        actionEvent: {
          id: 'action:custom',
          kind: 'action',
          summary: '自定义行动',
          participants: [{ characterId: 'wife', role: 'actor' }],
          visibility: { type: 'witnessed', witnessIds: ['w1', 'w2'] },
          intent: 'intentional',
          facets: ['action', 'tease'],
          intensity: 0,
          taboo: 0,
          agency: {},
        },
        state: {
          characterId: 'wife',
          targetId: null,
          sourceEventId: 'action:custom',
          pain: 24,
          comfort: 62,
          arousal: 58,
          acceptance: 'accept',
          selfAwareness: 'unknown',
          externalDisplay: 'unspoken',
        },
      })
      expect(calls.evaluate).toEqual([['ev1', 'wife', undefined]])
      expect(calls.eventFactNextId).toEqual([])
      expect(getEventFact('action:custom')).toEqual(result.actionEvent)
      expect(getResponseState('wife', null)).toEqual(result.state)
    })

    it('以评价 profile 的 counterpartId 作为目标（输入未提供 counterpart 时）', () => {
      const { api } = enablePlugin({
        evaluate: (eventId, characterId) =>
          profile({ eventId, characterId, counterpartId: 'husband', dimensions: { ...DIMS } }),
      })
      const result = api.choose({
        characterId: 'wife',
        eventId: 'ev_discovery',
        actionFamily: 'tease',
      })

      expect(result.counterpartId).toBe('husband')
      expect(result.actionEvent.participants).toEqual([
        { characterId: 'wife', role: 'actor' },
        { characterId: 'husband', role: 'target' },
      ])
      expect(result.state.targetId).toBe('husband')
      expect(getResponseState('wife', 'husband')).toEqual(result.state)
    })

    it('自动 id 从已有 action 事件之后递增', () => {
      recordEventFact({
        id: 'action:1',
        kind: 'action',
        summary: 'previous',
        participants: [{ characterId: 'wife', role: 'actor' }],
        visibility: { type: 'private' },
      })
      recordEventFact({
        id: 'action:3',
        kind: 'action',
        summary: 'previous 3',
        participants: [{ characterId: 'wife', role: 'actor' }],
        visibility: { type: 'private' },
      })
      const { api } = enablePlugin()
      const result = api.choose(baseInput())
      expect(result.actionEvent.id).toBe('action:4')
      expect(result.state.sourceEventId).toBe('action:4')
    })
  })

  describe('failures leave no state or event side effects', () => {
    it('参数校验：非对象 input、空 id、self counterpart、非法 resultEventId/summary', () => {
      const { api, calls } = enablePlugin()
      const cases: Array<[unknown, string]> = [
        [null, 'response.choose: input 必须是对象'],
        [undefined, 'response.choose: input 必须是对象'],
        ['wife', 'response.choose: input 必须是对象'],
        [123, 'response.choose: input 必须是对象'],
        [[], 'response.choose: input 必须是对象'],
        [{ eventId: 'ev1', actionFamily: 'tease' }, 'response.choose: characterId 必须是非空字符串'],
        [baseInput({ characterId: '' }), 'response.choose: characterId 必须是非空字符串'],
        [baseInput({ characterId: '   ' }), 'response.choose: characterId 必须是非空字符串'],
        [baseInput({ characterId: 123 as unknown as string }), 'response.choose: characterId 必须是非空字符串'],
        [{ characterId: 'wife', actionFamily: 'tease' }, 'response.choose: eventId 必须是非空字符串'],
        [baseInput({ eventId: '' }), 'response.choose: eventId 必须是非空字符串'],
        [baseInput({ eventId: '   ' }), 'response.choose: eventId 必须是非空字符串'],
        [baseInput({ eventId: null as unknown as string }), 'response.choose: eventId 必须是非空字符串'],
        [{ characterId: 'wife', eventId: 'ev1' }, 'response.choose: actionFamily 必须是非空字符串'],
        [baseInput({ actionFamily: '' }), 'response.choose: actionFamily 必须是非空字符串'],
        [baseInput({ actionFamily: '   ' }), 'response.choose: actionFamily 必须是非空字符串'],
        [baseInput({ actionFamily: 123 as unknown as string }), 'response.choose: actionFamily 必须是非空字符串'],
        [baseInput({ counterpartId: '' }), 'response.choose: counterpartId 必须是非空字符串'],
        [baseInput({ counterpartId: '   ' }), 'response.choose: counterpartId 必须是非空字符串'],
        [baseInput({ counterpartId: null as unknown as string }), 'response.choose: counterpartId 必须是非空字符串'],
        [baseInput({ counterpartId: 123 as unknown as string }), 'response.choose: counterpartId 必须是非空字符串'],
        [baseInput({ counterpartId: 'wife' }), 'response.choose: counterpartId 不能与 characterId 相同'],
        [baseInput({ counterpartId: ' wife ' }), 'response.choose: counterpartId 不能与 characterId 相同'],
        [baseInput({ resultEventId: '' }), 'response.choose: resultEventId 必须是非空字符串'],
        [baseInput({ resultEventId: '   ' }), 'response.choose: resultEventId 必须是非空字符串'],
        [baseInput({ resultEventId: null as unknown as string }), 'response.choose: resultEventId 必须是非空字符串'],
        [baseInput({ resultEventId: 123 as unknown as string }), 'response.choose: resultEventId 必须是非空字符串'],
        [baseInput({ summary: '' }), 'response.choose: summary 必须是非空字符串'],
        [baseInput({ summary: '   ' }), 'response.choose: summary 必须是非空字符串'],
        [baseInput({ summary: null as unknown as string }), 'response.choose: summary 必须是非空字符串'],
        [baseInput({ summary: 123 as unknown as string }), 'response.choose: summary 必须是非空字符串'],
      ]
      for (const [input, message] of cases) {
        expect(() => api.choose(input as ChooseActionInput)).toThrow(message)
      }
      expect(calls.evaluate).toEqual([])
      expect(calls.traitGet).toEqual([])
      expect(calls.eventFactNextId).toEqual([])
      expect(calls.eventFactRecord).toEqual([])
      expect(listEventFacts()).toEqual([])
      expect(listResponseStates()).toEqual([])
    })

    it('未知行动家族明确报错且不记录事件/状态', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.choose(baseInput({ actionFamily: 'unknown' })))
        .toThrow("response.choose: 未定义行动家族 'unknown'")
      expect(() => api.choose(baseInput({ actionFamily: 'toString' })))
        .toThrow("response.choose: 未定义行动家族 'toString'")
      expect(calls.eventFactNextId).toEqual([])
      expect(calls.eventFactRecord).toEqual([])
      expect(listEventFacts()).toEqual([])
      expect(listResponseStates()).toEqual([])
    })

    it('不可用行动明确报出 score 与 threshold 且不记录事件/状态', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.choose(baseInput({ actionFamily: 'confront' })))
        .toThrow("response.choose: 行动 'confront' 当前不可用（score 45 < threshold 100）")
      expect(calls.eventFactNextId).toEqual([])
      expect(calls.eventFactRecord).toEqual([])
      expect(listEventFacts()).toEqual([])
      expect(listResponseStates()).toEqual([])
    })

    it('非法 state override 在记录事件前抛错且无任何副作用', () => {
      const cases: Array<[unknown, string]> = [
        [{ unknownKey: 1 }, "response: 状态覆盖含未知字段 'unknownKey'"],
        [{ pain: 101 }, 'response: 状态覆盖 pain 必须是 0..100 的有限数字'],
        [{ comfort: -1 }, 'response: 状态覆盖 comfort 必须是 0..100 的有限数字'],
        [{ arousal: Number.NaN }, 'response: 状态覆盖 arousal 必须是 0..100 的有限数字'],
        [{ acceptance: 'love' }, "response: 状态覆盖 acceptance 'love' 非法"],
        [{ selfAwareness: 'maybe' }, "response: 状态覆盖 selfAwareness 'maybe' 非法"],
        [{ externalDisplay: 'louder' }, "response: 状态覆盖 externalDisplay 'louder' 非法"],
        ['bad', 'response: 状态覆盖必须是对象'],
        [null, 'response: 状态覆盖必须是对象'],
      ]
      for (const [state, message] of cases) {
        const { api, calls } = enablePlugin()
        expect(() =>
          api.choose(baseInput({ state: state as Partial<ChooseActionInput['state']> })),
        ).toThrow(message)
        expect(calls.eventFactNextId).toEqual([])
        expect(calls.eventFactRecord).toEqual([])
        expect(listEventFacts()).toEqual([])
        expect(listResponseStates()).toEqual([])
      }
    })

    it('非法 visibility 由 event-fact 校验拒绝且不写状态、不留下事件', () => {
      const badVisibilities: unknown[] = [
        { type: 'bogus' },
        { type: 'witnessed' },
        { type: 'witnessed', witnessIds: [''] },
        'public',
      ]
      for (const visibility of badVisibilities) {
        const { api } = enablePlugin()
        expect(() =>
          api.choose(baseInput({ visibility: visibility as EventVisibility })),
        ).toThrow(/^event-fact: /)
        expect(listEventFacts()).toEqual([])
        expect(listResponseStates()).toEqual([])
      }
    })

    it('重复的显式 resultEventId 抛错且不覆盖已有事件、不写状态', () => {
      const existing = recordEventFact({
        id: 'action:dup',
        kind: 'note',
        summary: 'existing',
        participants: [{ characterId: 'x', role: 'actor' }],
        visibility: { type: 'private' },
      })
      const { api, calls } = enablePlugin()
      expect(() =>
        api.choose(baseInput({ resultEventId: 'action:dup' })),
      ).toThrow("event-fact: 事件 'action:dup' 已存在")
      expect(listEventFacts()).toEqual([existing])
      expect(getEventFact('action:dup')).toEqual(existing)
      expect(listResponseStates()).toEqual([])
      expect(calls.eventFactNextId).toEqual([])
      expect(calls.eventFactRecord).toHaveLength(1)
    })

    it('定义未加载时先抛错且不调用评价/trait/event-fact', () => {
      clearDefinitionData()
      const { api, calls } = enablePlugin()
      expect(() => api.choose(baseInput()))
        .toThrow('response 定义尚未加载（缺少 response.toml）')
      expect(calls.evaluate).toEqual([])
      expect(calls.traitGet).toEqual([])
      expect(calls.eventFactNextId).toEqual([])
      expect(calls.eventFactRecord).toEqual([])
      expect(listEventFacts()).toEqual([])
      expect(listResponseStates()).toEqual([])
    })

    it('评价/trait/event-fact 错误原样传播且不写状态', () => {
      const evaluationFail = enablePlugin({
        evaluate: () => {
          throw new Error("evaluation.evaluate: 事件 'missing' 不存在")
        },
      })
      expect(() => evaluationFail.api.choose(baseInput({ eventId: 'missing' })))
        .toThrow("evaluation.evaluate: 事件 'missing' 不存在")
      expect(evaluationFail.calls.traitGet).toEqual([])
      expect(evaluationFail.calls.eventFactNextId).toEqual([])
      expect(listResponseStates()).toEqual([])

      const traitFail = enablePlugin({
        traitGet: (_charId, role) => {
          throw new Error(`trait: 未定义语义角色 '${role}'`)
        },
      })
      expect(() => traitFail.api.choose(baseInput()))
        .toThrow("trait: 未定义语义角色 'playfulness'")
      expect(traitFail.calls.eventFactNextId).toEqual([])
      expect(listResponseStates()).toEqual([])

      const recordFail = enablePlugin({
        eventFact: {
          record: () => {
            throw new Error('event-fact: 写入失败')
          },
        },
      })
      expect(() => recordFail.api.choose(baseInput()))
        .toThrow('event-fact: 写入失败')
      expect(listResponseStates()).toEqual([])
      expect(listEventFacts()).toEqual([])
    })
  })
})
