import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearContextProviders, registerContextProvider } from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import type { EvaluationProfile, EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import type { EventFact } from '../event-fact-system/types'
import { createInteractionQuery, type InteractionQueryDeps } from './query'
import type { InteractionDefinitions } from './types'

const EVENT_ID = 'exposure:1'

function eventFact(overrides: Partial<EventFact> = {}): EventFact {
  return {
    id: EVENT_ID,
    kind: 'exposure',
    summary: '事件摘要',
    actors: [
      { characterId: 'player', role: 'actor', intent: 'intentional' },
      { characterId: 'girl', role: 'present', intent: 'accidental' },
      { characterId: 'guard', role: 'present' },
    ],
    perception: { visibility: { type: 'witnessed', witnessIds: ['girl', 'guard'] }, difficulty: 50 },
    constraints: { girl: { couldLeave: true } },
    facets: ['exposure', 'sexual'],
    intensity: 10,
    taboo: 20,
    relatedEventIds: [],
    ...overrides,
  }
}

interface HarnessOptions {
  known?: boolean
  traits?: Record<string, number>
  profileOverride?: (counterpartId: string | null) => Partial<EvaluationProfile>
  events?: EventFact[]
}

function profile(
  subject: EvaluationSubject,
  counterpartId: string | null,
  override?: Partial<EvaluationProfile>,
): EvaluationProfile {
  const baseDims = {
    threat_loss: 10,
    norm_conflict: 40,
    arousal: 40,
    social_face: 40,
    curiosity_opportunity: 40,
    attachment_love: 5,
    agency: 60,
    self_destruction: 40,
  }
  return {
    situationId: subject.situation.eventId,
    situationType: subject.situation.type,
    characterId: subject.characterId,
    counterpartId,
    dimensions: { ...baseDims },
    missingTraits: [],
    missingContexts: [],
    evidence: [],
    ...override,
  }
}

function createHarness(options: HarnessOptions = {}) {
  const events = new Map((options.events ?? [eventFact()]).map(e => [e.id, e]))
  const traits = options.traits ?? { resolve: 30, self_esteem: 40, playfulness: 85, shame: 20 }
  const evaluationCalls: EvaluationSubject[] = []
  const knowledgeCalls: Array<{ eventId: string; characterId: string }> = []
  const deps: InteractionQueryDeps = {
    eventFact: { get: id => events.get(id) ?? null },
    observation: {
      getEventKnowledge: (eventId, characterId) => {
        knowledgeCalls.push({ eventId, characterId })
        return options.known === false ? null : { level: 'believe', basis: 'witness' }
      },
    },
    evaluation: {
      evaluate: (subject: EvaluationSubject): EvaluationResult => {
        evaluationCalls.push(subject)
        const ids = subject.counterpartIds ?? []
        const list: Array<string | null> = ids.length === 0 ? [null] : ids
        return {
          situation: subject.situation,
          characterId: subject.characterId,
          profiles: list.map(id => profile(subject, id, options.profileOverride?.(id))),
        }
      },
    },
    trait: {
      get: (_charId, role) => (Object.prototype.hasOwnProperty.call(traits, role) ? traits[role] : null),
    },
  }
  return {
    query: createInteractionQuery(deps),
    events,
    evaluationCalls,
    knowledgeCalls,
    deps,
  }
}

const DEFAULT_DEFINITIONS: InteractionDefinitions = {
  schemaVersion: 3,
  rulePacks: {
    default: {
      label: '通用',
      situations: ['event'],
      actions: {
        confront: {
          label: '找当事人问清楚',
          executor: 'wait_for_target',
          base: 0,
          threshold: 30,
          dimensions: { social_face: 0.35, threat_loss: 0.25, norm_conflict: 0.2, attachment_love: 0.1 },
          traits: { resolve: 0.4, self_esteem: 0.2 },
        },
        gossip: {
          label: '找人说说',
          executor: 'share_information',
          base: 0,
          threshold: 25,
          dimensions: { curiosity_opportunity: 0.35, social_face: 0.15, threat_loss: -0.1 },
          traits: { playfulness: 0.5, shame: -0.1 },
        },
      },
    },
  },
}

describe('interaction query 服务（v3 evaluate / decide）', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearContextProviders()
    putDefinition('interaction', DEFAULT_DEFINITIONS)
  })
  afterEach(() => {
    clearContextProviders()
    clearDefinitionData()
  })

  it('evaluate 返回情境快照、基础画像、每目标 counterparts、known 与独立快照', () => {
    const h = createHarness()
    const input = { situation: { type: 'event', eventId: EVENT_ID }, characterId: ' girl ' }
    const result = h.query.evaluateSituation(input)
    expect(result.situation).toEqual({ type: 'event', eventId: EVENT_ID })
    expect(result.characterId).toBe('girl')
    expect(result.known).toBe(true)
    expect(result.situationSnapshot).toMatchObject({
      type: 'event',
      id: EVENT_ID,
      kind: 'exposure',
      actors: expect.arrayContaining([{ characterId: 'girl', role: 'present', intent: 'accidental' }]),
    })
    expect(result.profile.counterpartId).toBeNull()
    expect(result.counterparts.map(c => c.counterpartId)).toEqual(['player', 'guard'])
    expect(result.counterparts.every(c => c.known === true)).toBe(true)
    expect(result.counterparts[0].profile.counterpartId).toBe('player')
    expect(result.trace.situationSnapshot).toEqual(result.situationSnapshot)
    expect(result.trace.situationSnapshot).not.toBe(result.situationSnapshot)
    // 两次评价调用：base（[]）+ 目标列表
    expect(h.evaluationCalls).toEqual([
      { situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl', counterpartIds: [] },
      { situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl', counterpartIds: ['player', 'guard'] },
    ])
    expect(h.knowledgeCalls).toEqual([{ eventId: EVENT_ID, characterId: 'girl' }])
  })

  it('known=false 不阻止纯查询；counterpartIds 显式指定/空数组', () => {
    const h = createHarness({ known: false })
    const result = h.query.evaluateSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
      counterpartIds: ['guard'],
    })
    expect(result.known).toBe(false)
    expect(result.counterparts.map(c => c.counterpartId)).toEqual(['guard'])
    expect(result.counterparts[0].known).toBe(false)
    const decision = h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
    })
    expect(decision.appraisal.known).toBe(false)
    expect(decision.recommended).toEqual({ actionId: 'gossip', targetIds: ['player'] })
    const noTargets = h.query.evaluateSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
      counterpartIds: [],
    })
    expect(noTargets.counterparts).toEqual([])
  })

  it('evaluate 不解析行动级上下文提供者', () => {
    let calls = 0
    registerContextProvider('unused', () => { calls++; return { x: 1 } })
    const h = createHarness()
    h.query.evaluateSituation({ situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl' })
    expect(calls).toBe(0)
  })

  it('decide 返回排序行动空间、推荐 {actionId,targetIds}、叙事契约与确定性', () => {
    const h = createHarness()
    const input = { situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl' }
    const first = h.query.decideSituation(input)
    const second = h.query.decideSituation(input)
    expect(second).toEqual(first)
    // 单目标默认 targeting=single：选择最高分目标 player
    expect(first.options.map(o => [o.actionId, o.score, o.available, o.targetIds])).toEqual([
      ['gossip', 60, true, ['player']],
      ['confront', 45, true, ['player']],
    ])
    expect(first.recommended).toEqual({ actionId: 'gossip', targetIds: ['player'] })
    expect(first.options[0].breakdown.terms[0]).toMatchObject({
      source: 'dim.curiosity_opportunity',
      weight: 0.35,
      value: 40,
      contribution: 14,
      skipped: null,
    })
    expect(first.options[0].targets).toHaveLength(1)
    expect(first.options[0].targets[0].targetId).toBe('player')
    expect(first.options[0].narrative).toEqual({
      event: 'interaction:reaction',
      params: ['actionId', 'actionLabel', 'sourceEventId', 'outcomeEventId'],
    })
    expect(first.trace.missingContexts).toEqual([])
    expect(first.trace.rejectedPacks).toEqual([])
    expect(first.trace.rejectedActions).toEqual([])
  })

  it('provider 按目标独立请求/缓存；上下文权重按 provider 解析；缺失记 trace', () => {
    putDefinition('interaction', {
      schemaVersion: 3,
      rulePacks: {
        demo: {
          situations: ['event'],
          actions: {
            a: {
              executor: 'wait_for_target',
              base: 10,
              threshold: 0,
              context: { 'demo.alpha': 1, 'demo.beta': 0.5, 'missing.field': 2 },
            },
          },
        },
      },
    })
    const requests: unknown[] = []
    registerContextProvider('demo', request => {
      requests.push(request)
      return { alpha: request.otherId === 'player' ? 4 : 6, beta: 10 }
    })
    const h = createHarness({
      profileOverride: _id => ({
        dimensions: { threat_loss: 10, norm_conflict: 40, arousal: 40, social_face: 40, curiosity_opportunity: 40, attachment_love: 5, agency: 60, self_destruction: 40, },
      }),
    })
    void h
    // 让目标分数不同以验证每目标独立评分：用 provider 决定
    const decision = h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
    })
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({ subjectId: 'girl', otherId: 'player', situation: { type: 'event', id: EVENT_ID } })
    expect(requests[1]).toMatchObject({ subjectId: 'girl', otherId: 'guard' })
    // player: 10 + 4*1 + 10*0.5 = 19；guard: 10 + 6 + 5 = 21
    const option = decision.options[0]
    expect(option.score).toBe(21)
    expect(option.targetIds).toEqual(['guard'])
    expect(option.targets).toHaveLength(1)
    expect(option.targets[0].targetId).toBe('guard')
    expect(option.targets[0].score).toBe(21)
    expect(decision.trace.missingContexts).toEqual(['missing.field'])
    // 每个目标一次 provider 请求（同一目标内多个 term 复用缓存）
    const byAction = new Map<string, number>()
    for (const request of requests) {
      const id = (request as any).otherId
      byAction.set(id, (byAction.get(id) ?? 0) + 1)
    }
    expect(byAction.get('player')).toBe(1)
    expect(byAction.get('guard')).toBe(1)
  })

  it('contextValues 透传给 evaluation 与交互作用域，并覆盖 provider 字段', () => {
    putDefinition('interaction', {
      schemaVersion: 3,
      rulePacks: {
        demo: {
          situations: ['event'],
          actions: {
            a: {
              executor: 'wait_for_target',
              base: 0,
              threshold: 0,
              context: { 'demo.alpha': 1 },
            },
          },
        },
      },
    })
    registerContextProvider('demo', () => ({ alpha: 10 }))
    const h = createHarness()
    const decision = h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
      counterpartIds: ['player'],
      contextValues: { 'demo.alpha': 80 },
    })

    expect(decision.options[0].score).toBe(80)
    expect(decision.options[0].targetIds).toEqual(['player'])
    expect(h.evaluationCalls[0].contextValues).toEqual({ 'demo.alpha': 80 })
    expect(h.evaluationCalls[1].contextValues).toEqual({ 'demo.alpha': 80 })

    expect(() => h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
      contextValues: { 'demo.alpha': 'x' },
    })).toThrow("contextValues['demo.alpha'] 必须是有限数字")
  })

  it('上下文提供者异常包装为 interaction 显式错误', () => {
    putDefinition('interaction', {
      schemaVersion: 3,
      rulePacks: {
        p: {
          situations: ['event'],
          actions: { a: { executor: 'wait_for_target', context: { 'boom.field': 1 } } },
        },
      },
    })
    registerContextProvider('boom', () => { throw new Error('炸了') })
    const h = createHarness()
    expect(() => h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
    })).toThrow("interaction: 上下文提供者 'boom' 执行失败：炸了")
  })

  it('未注册 provider/字段缺失按 0 处理并记 trace', () => {
    putDefinition('interaction', {
      schemaVersion: 3,
      rulePacks: {
        p: {
          situations: ['event'],
          actions: { a: { executor: 'wait_for_target', base: 5, threshold: 0, context: { 'nope.field': 1 } } },
        },
      },
    })
    const h = createHarness()
    const decision = h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
    })
    expect(decision.options[0].score).toBe(5)
    expect(decision.options[0].targets[0].breakdown.terms[0]).toMatchObject({
      source: 'nope.field', value: null, contribution: 0, skipped: 'missing',
    })
    expect(decision.trace.missingContexts).toEqual(['nope.field'])
  })

  it('输入与 situation 类型校验错误', () => {
    const h = createHarness()
    expect(() => h.query.evaluateSituation(null)).toThrow('interaction.evaluate: input 必须是对象')
    expect(() => h.query.evaluateSituation({ situation: { type: 'bad', eventId: 'x' }, characterId: 'girl' }))
      .toThrow("situation.type 'bad' 不支持")
    expect(() => h.query.evaluateSituation({ situation: { type: 'event', eventId: ' ' }, characterId: 'girl' }))
      .toThrow('situation.eventId 必须是非空字符串')
    expect(() => h.query.evaluateSituation({ situation: { type: 'event', eventId: 'nope:1' }, characterId: 'girl' }))
      .toThrow("情境事件 'nope:1' 不存在")
    expect(() => h.query.evaluateSituation({ situation: { type: 'event', eventId: EVENT_ID }, characterId: '' }))
      .toThrow('characterId 必须是非空字符串')
    expect(() => h.query.evaluateSituation({
      situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl', counterpartIds: ['girl'],
    })).toThrow('counterpartIds 不能包含 characterId 自身')
    expect(() => h.query.evaluateSituation({
      situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl', counterpartIds: 'x',
    })).toThrow('counterpartIds 必须是字符串数组')
    expect(() => h.query.decideSituation(undefined)).toThrow('interaction.decide: input 必须是对象')
    expect(() => h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID }, characterId: 'girl',
    }, { detail: 'weird' as never })).toThrow("options.detail 必须是 'summary' 或 'full'")
    // claim/offer/threat/deception 类型都受支持
    for (const type of ['claim', 'offer', 'threat', 'deception']) {
      expect(h.query.evaluateSituation({
        situation: { type, eventId: EVENT_ID }, characterId: 'girl',
      }).situation.type).toBe(type)
    }
  })

  it('缺少 interaction 定义时 decide 显式报错（evaluate 不依赖规则定义）', () => {
    clearDefinitionData()
    const h = createHarness()
    expect(() => h.query.evaluateSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
    })).not.toThrow()
    expect(() => h.query.decideSituation({
      situation: { type: 'event', eventId: EVENT_ID },
      characterId: 'girl',
    })).toThrow('interaction 定义尚未加载')
  })
})
