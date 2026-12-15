import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { clearContextProviders, registerContextProvider } from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import { clearEventFacts, getEventFact, recordEventFact } from '../event-fact-system/store'
import type { EventFactInput } from '../event-fact-system/types'
import * as evaluationSystem from './index'
import { loadEvaluationDefinitions } from './load'
import type { EvaluationDefinitions, EvaluationResult } from './types'

const registerRaw = (ns: string, methods: Record<string, any>): void => {
  apiSystem.register(ns, methods as never)
}


let traitValues: Record<string, Record<string, number>> = {}

function eventInput(overrides: Partial<EventFactInput> = {}): EventFactInput {
  return {
    id: 'ev1',
    kind: 'exposure',
    summary: '事件',
    actors: [
      { characterId: 'player', role: 'actor', intent: 'intentional' },
      { characterId: 'girl', role: 'target' },
      { characterId: 'guard', role: 'present' },
    ],
    perception: { visibility: { type: 'witnessed', witnessIds: ['girl', 'guard'] }, difficulty: 50 },
    facets: ['exposure', 'sexual'],
    constraints: { girl: { coerced: true }, guard: { couldPrevent: true } },
    ...overrides,
  }
}

function defaultDefinitions(): EvaluationDefinitions {
  const raw = readFileSync('src/plugins/evaluation-system/data/default/evaluation.toml', 'utf8')
  return loadEvaluationDefinitions({
    '/src/plugins/evaluation-system/data/default/evaluation.toml': raw,
  }, 'test-mod')
}

function enableWith(definitions: EvaluationDefinitions = defaultDefinitions()): void {
  apiSystem.clear()
  clearEventFacts()
  clearContextProviders()
  putDefinition('evaluation', definitions)
  registerRaw('event-fact', { get: (id: string) => getEventFact(id) })
  registerRaw('trait', {
    get: (charId: string, role: string) => {
      if (!Object.prototype.hasOwnProperty.call(traitValues, charId)) return null
      const map = traitValues[charId]
      return Object.prototype.hasOwnProperty.call(map, role) ? map[role] : null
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
  evaluationSystem.onEnable(ctx)
}

function evaluate(subject: unknown): EvaluationResult {
  return apiSystem.callSync('evaluation', 'evaluate', subject) as EvaluationResult
}

describe('evaluation-system v4', () => {
  beforeEach(() => {
    traitValues = {}
    clearDefinitionData()
  })
  afterEach(() => {
    clearDefinitionData()
    clearContextProviders()
    clearEventFacts()
    apiSystem.clear()
  })

  it('默认 evaluation.toml 可加载 8 维；evaluate 接受 EvaluationSubject 并按 counterpart 返回画像', () => {
    enableWith()
    traitValues.girl = { shame: 50, chastity: 60, morality: 50, perversion: 40, playfulness: 30, self_esteem: 60, resolve: 40, self_control: 50, self_destruction: 20, observation: 30 }
    traitValues.guard = { shame: 20, chastity: 80, morality: 70, perversion: 10, playfulness: 20, self_esteem: 70, resolve: 70, self_control: 60, self_destruction: 10, observation: 40 }
    recordEventFact(eventInput())
    const result = evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl' })
    expect(result.situation).toEqual({ type: 'event', eventId: 'ev1' })
    expect(result.characterId).toBe('girl')
    expect(result.profiles.map(p => p.counterpartId)).toEqual(['player', 'guard'])
    for (const profile of result.profiles) {
      expect(profile.situationId).toBe('ev1')
      expect(profile.situationType).toBe('event')
      expect(profile.characterId).toBe('girl')
      expect(Object.keys(profile.dimensions).sort()).toEqual([
        'agency', 'arousal', 'attachment_love', 'curiosity_opportunity',
        'norm_conflict', 'self_destruction', 'social_face', 'threat_loss',
      ])
      for (const value of Object.values(profile.dimensions)) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(100)
      }
    }
    recordEventFact(eventInput({ id: 'solo', actors: [{ characterId: 'girl', role: 'actor' }] }))
    const solo = evaluate({ situation: { type: 'event', eventId: 'solo' }, characterId: 'girl' })
    expect(solo.profiles).toHaveLength(1)
    expect(solo.profiles[0].counterpartId).toBeNull()
    const explicit = evaluate({
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: ['guard'],
    })
    expect(explicit.profiles.map(p => p.counterpartId)).toEqual(['guard'])
    const selfOnly = evaluate({
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: [],
    })
    expect(selfOnly.profiles).toHaveLength(1)
    expect(selfOnly.profiles[0].counterpartId).toBeNull()
  })

  it('公式：facets + traits + context + constraints agency；缺失 trait/context 贡献 0 并追踪', () => {
    traitValues.girl = { shame: 50 }
    enableWith({
      dimensions: {
        threat: {
          label: '威胁',
          base: 5,
          facets: { exposure: 10, sexual: 4, other: 99 },
          traits: { shame: 0.5, missing_role: 1 },
          context: { 'stake.partner': 0.25, 'stake.investment': 0.5, 'stake.missingKey': 1 },
          agency: { coerced: -20, couldPrevent: 10 },
        },
      },
    })
    registerContextProvider('stake', request => {
      if (request.otherId !== 'player') return null
      return { partner: 80, investment: 20 }
    })
    recordEventFact(eventInput())
    const result = evaluate({
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: ['player', 'guard'],
    })
    const [withPartner, withoutPartner] = result.profiles
    expect(withPartner.dimensions.threat).toBe(54)
    expect(withPartner.evidence).toEqual([
      'threat:facet:exposure',
      'threat:facet:sexual',
      'threat:trait:shame=50',
      'threat:context:stake.partner=80',
      'threat:context:stake.investment=20',
      'threat:agency:coerced',
    ])
    expect(withPartner.missingTraits).toEqual(['missing_role'])
    expect(withPartner.missingContexts).toEqual(['stake.missingKey'])
    expect(withoutPartner.dimensions.threat).toBe(24)
    expect(withoutPartner.missingContexts.sort()).toEqual(['stake.investment', 'stake.missingKey', 'stake.partner'])
  })

  it('上下文提供者按 counterpart 独立请求且 request.situation 是 SituationSnapshot', () => {
    const requests: unknown[] = []
    enableWith({
      dimensions: { d: { context: { 'probe.value': 1 } } },
    })
    registerContextProvider('probe', request => {
      requests.push(request)
      if (!request.otherId) return null
      return { value: request.otherId === 'player' ? 100 : 25 }
    })
    recordEventFact(eventInput())
    const result = evaluate({
      situation: { type: 'claim', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: ['player', 'guard'],
    })
    expect(result.profiles[0].dimensions.d).toBe(100)
    expect(result.profiles[1].dimensions.d).toBe(25)
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({
      subjectId: 'girl',
      otherId: 'player',
      situation: {
        type: 'claim',
        id: 'ev1',
        kind: 'exposure',
        facets: ['exposure', 'sexual'],
        perception: { visibility: { type: 'witnessed', witnessIds: ['girl', 'guard'] }, difficulty: 50 },
      },
    })
    expect((requests[1] as any).otherId).toBe('guard')
  })

  it('contextValues 可补充并覆盖 provider 字段', () => {
    enableWith({ dimensions: { d: { context: { 'extra.score': 1 } } } })
    registerContextProvider('extra', () => ({ score: 10 }))
    recordEventFact(eventInput())

    const provided = evaluate({
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: ['player'],
      contextValues: { 'extra.score': 80 },
    })
    expect(provided.profiles[0].dimensions.d).toBe(80)
    expect(provided.profiles[0].evidence).toContain('d:context:extra.score=80')

    const defaulted = evaluate({
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: ['player'],
    })
    expect(defaulted.profiles[0].dimensions.d).toBe(10)

    expect(() => evaluate({
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      contextValues: { 'extra.score': 'x' },
    })).toThrow("contextValues['extra.score'] 必须是有限数字")
  })

  it('上下文提供者异常包装为 evaluation 错误；trait 非法值明确报错', () => {
    enableWith({
      dimensions: { d: { context: { 'boom.x': 1 } } },
    })
    registerContextProvider('boom', () => { throw new Error('炸了') })
    recordEventFact(eventInput())
    expect(() => evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl' }))
      .toThrow("evaluation: 上下文提供者 'boom' 执行失败：炸了")

    traitValues.girl = { bad: 'x' as never }
    enableWith({ dimensions: { d: { traits: { bad: 1 } } } })
    recordEventFact(eventInput({ id: 'ev2' }))
    expect(() => evaluate({ situation: { type: 'event', eventId: 'ev2' }, characterId: 'girl' }))
      .toThrow("evaluation: 语义角色 'bad' 的读取值不是有限数字")
  })

  it('输入校验错误前缀明确', () => {
    enableWith()
    recordEventFact(eventInput())
    expect(() => evaluate(null)).toThrow('evaluation.evaluate: subject 必须是对象')
    expect(() => evaluate({ situation: { type: 'bad', eventId: 'ev1' }, characterId: 'girl' })).toThrow("situation.type 'bad' 不支持")
    expect(() => evaluate({ situation: null, characterId: 'girl' })).toThrow('situation 必须是对象')
    expect(() => evaluate({ situation: { type: 'event', eventId: '' }, characterId: 'girl' })).toThrow('situation.eventId 必须是非空字符串')
    expect(() => evaluate({ situation: { type: 'event', eventId: 'missing' }, characterId: 'girl' })).toThrow("事件 'missing' 不存在")
    expect(() => evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: '' })).toThrow('characterId 必须是非空字符串')
    expect(() => evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl', counterpartIds: 'x' })).toThrow('counterpartIds 必须是字符串数组')
    expect(() => evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl', counterpartIds: ['girl'] })).toThrow('counterpartId 不能与 characterId 相同')
    expect(() => evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl', counterpartIds: [''] })).toThrow('counterpartIds[0] 必须是非空字符串')
  })

  it('API 仅注册 evaluate，无状态且不写事件/实体', () => {
    enableWith()
    const entry = apiSystem.list().find(item => item.namespace === 'evaluation')
    expect(entry?.methods).toEqual(['evaluate'])
    recordEventFact(eventInput())
    const before = JSON.stringify(getEventFact('ev1'))
    evaluate({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl' })
    expect(JSON.stringify(getEventFact('ev1'))).toBe(before)
  })
})
