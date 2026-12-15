import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearContextProviders, registerContextProvider } from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import type { EvaluationProfile, EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import type { EventFact } from '../event-fact-system/types'
import { createInteractionQuery, type InteractionQueryDeps } from './query'
import type { InteractionDefinitions } from './types'

const EVENT_ID = 'test:1'

function eventFact(overrides: Partial<EventFact> = {}): EventFact {
  return {
    id: EVENT_ID,
    kind: 'test',
    summary: '测试事件',
    actors: [
      { characterId: 'player', role: 'actor', intent: 'accidental' },
      { characterId: 'girl', role: 'present', intent: 'accidental' },
      { characterId: 'inn', role: 'present', intent: 'intentional' },
    ],
    perception: { visibility: { type: 'witnessed', witnessIds: ['girl', 'inn'] }, difficulty: 50 },
    constraints: {},
    facets: ['test'],
    intensity: 0,
    taboo: 0,
    relatedEventIds: [],
    ...overrides,
  }
}

function dimsFor(counterpartId: string | null): Record<string, number> {
  if (counterpartId === 'player') {
    return { threat_loss: 80, arousal: 0, social_face: 0, norm_conflict: 0, curiosity_opportunity: 0, attachment_love: 0, agency: 0, self_destruction: 0 }
  }
  if (counterpartId === 'inn') {
    return { threat_loss: 20, arousal: 100, social_face: 0, norm_conflict: 0, curiosity_opportunity: 0, attachment_love: 0, agency: 0, self_destruction: 0 }
  }
  return { threat_loss: 50, arousal: 50, social_face: 0, norm_conflict: 0, curiosity_opportunity: 0, attachment_love: 0, agency: 0, self_destruction: 0 }
}

function makeQuery(defs: InteractionDefinitions, event: EventFact, options: {
  traits?: Record<string, number>
  demoValues?: Record<string, number>
  providerRequests?: unknown[]
} = {}) {
  putDefinition('interaction', defs)
  const traits = options.traits ?? { resolve: 10, self_esteem: 10 }
  const deps: InteractionQueryDeps = {
    eventFact: { get: id => (id === event.id ? event : null) },
    observation: { getEventKnowledge: () => ({ level: 'believe', basis: 'witness' }) },
    evaluation: {
      evaluate: (subject: EvaluationSubject): EvaluationResult => {
        const ids = subject.counterpartIds ?? []
        const list: Array<string | null> = ids.length === 0 ? [null] : ids
        const profiles: EvaluationProfile[] = list.map(counterpartId => ({
          situationId: subject.situation.eventId,
          situationType: subject.situation.type,
          characterId: subject.characterId,
          counterpartId,
          dimensions: dimsFor(counterpartId),
          missingTraits: [],
          missingContexts: [],
          evidence: [],
        }))
        return { situation: subject.situation, characterId: subject.characterId, profiles }
      },
    },
    trait: { get: (_charId, role) => (Object.prototype.hasOwnProperty.call(traits, role) ? traits[role] : null) },
  }
  return createInteractionQuery(deps)
}

const TARGETING_DEFS: InteractionDefinitions = {
  schemaVersion: 3,
  rulePacks: {
    p: {
      situations: ['event'],
      actions: {
        single_action: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'single', when: 'demo.value >= 50' },
        },
        all_max: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', aggregate: 'max' },
        },
        all_mean: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', aggregate: 'mean' },
        },
        all_min: {
          executor: 'e', base: 0, threshold: 50, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', aggregate: 'min' },
        },
        all_sum: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', aggregate: 'sum' },
        },
        all_high: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', when: 'demo.value >= 50' },
        },
        all_none: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', when: 'demo.value >= 1000' },
        },
        missing_when: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', when: 'trait.nope >= 1' },
        },
        base_other_when: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          when: 'situation.other.intent == "accidental"',
        },
        target_other_when: {
          executor: 'e', base: 0, threshold: 0, dimensions: { threat_loss: 1 },
          targeting: { mode: 'all', when: 'situation.other.intent == "accidental"' },
        },
        self_action: {
          executor: 'e', base: 10, threshold: 0, dimensions: { threat_loss: 1 },
          when: 'situation.self.intent == "accidental"',
          targeting: { mode: 'self' },
        },
      },
    },
  },
}

function setupDemo(values: Record<string, number> = { player: 100, inn: 10 }, requests: unknown[] = []): void {
  registerContextProvider('demo', request => {
    requests.push(request)
    if (!request.otherId) return { value: 999 }
    return { value: values[request.otherId] ?? 0 }
  }, {
    fields: { value: { min: 0, max: 100 } },
  })
}

function decide(defs: InteractionDefinitions, event: EventFact, options: Parameters<typeof makeQuery>[2] = {}) {
  return makeQuery(defs, event, options).decideSituation({
    situation: { type: 'event', eventId: event.id },
    characterId: 'girl',
  })
}

describe('interaction-system v3 多目标 targeting / self / 聚合', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearContextProviders()
  })
  afterEach(() => {
    clearContextProviders()
    clearDefinitionData()
  })

  it('single/all(max|mean|min|sum)/self 的 targetIds、score、available 与每目标 breakdown', () => {
    setupDemo()
    const decision = decide(TARGETING_DEFS, eventFact())
    const byId = Object.fromEntries(decision.options.map(o => [o.actionId, o]))

    expect(byId.single_action.targetIds).toEqual(['player'])
    expect(byId.single_action.targets.map(t => [t.targetId, t.score])).toEqual([['player', 80]])
    expect(byId.single_action.score).toBe(80)

    for (const id of ['all_max', 'all_mean', 'all_min', 'all_sum']) {
      expect(byId[id].targetIds).toEqual(['player', 'inn'])
      expect(byId[id].targets.map(t => [t.targetId, t.score])).toEqual([['player', 80], ['inn', 20]])
    }
    expect(byId.all_max.score).toBe(80)
    expect(byId.all_max.available).toBe(true)
    expect(byId.all_mean.score).toBe(50)
    expect(byId.all_min.score).toBe(20)
    expect(byId.all_min.available).toBe(false)
    expect(byId.all_sum.score).toBe(100)
    // 聚合 breakdown 的 terms 合并
    expect(byId.all_mean.breakdown.terms[0].contribution).toBe(50)
    expect(byId.all_sum.breakdown.terms[0].contribution).toBe(100)
    // 多目标 evidence 带 target 前缀
    expect(byId.all_max.evidence.some(line => line.startsWith('target=player:'))).toBe(true)
    expect(byId.all_max.evidence.some(line => line.startsWith('target=inn:'))).toBe(true)

    // self 模式：不取目标、用主体基础画像（threat_loss 50 + base 10 = 60）
    expect(byId.self_action.targetIds).toEqual([])
    expect(byId.self_action.targets).toEqual([])
    expect(byId.self_action.score).toBe(60)
    expect(byId.self_action.available).toBe(true)
    expect(byId.self_action.evidence.some(line => line.includes('dim.threat_loss'))).toBe(true)
  })

  it('targeting.when 按每目标作用域过滤；全部不通过进 trace（target_guard / target_missing_input）', () => {
    setupDemo()
    const decision = decide(TARGETING_DEFS, eventFact())
    const byId = Object.fromEntries(decision.options.map(o => [o.actionId, o]))
    expect(byId.all_high.targetIds).toEqual(['player'])
    expect(byId.all_high.score).toBe(80)
    expect(byId.all_high.targets).toHaveLength(1)
    expect(decision.options.some(o => o.actionId === 'all_none')).toBe(false)
    expect(decision.options.some(o => o.actionId === 'missing_when')).toBe(false)
    expect(decision.trace.rejectedActions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actionId: 'all_none',
        reason: 'target_guard',
        expression: 'demo.value >= 1000',
      }),
      expect.objectContaining({
        actionId: 'missing_when',
        reason: 'target_missing_input',
        missing: ['trait.nope'],
      }),
    ]))
    expect(decision.trace.missingContexts).toContain('trait.nope')
  })

  it('action.when 是 subject/situation 级（other 缺失 fail-closed）；target 条件放 targeting.when 按每目标求值', () => {
    setupDemo()
    const decision = decide(TARGETING_DEFS, eventFact())
    expect(decision.options.some(o => o.actionId === 'base_other_when')).toBe(false)
    expect(decision.trace.rejectedActions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actionId: 'base_other_when',
        reason: 'missing_input',
        expression: 'situation.other.intent == "accidental"',
        missing: ['situation.other.intent'],
      }),
    ]))
    // 每目标：player intent accidental 通过；inn intentional 被过滤
    const targetOther = decision.options.find(o => o.actionId === 'target_other_when')!
    expect(targetOther.targetIds).toEqual(['player'])
    expect(targetOther.score).toBe(80)
    // self_action 的 when 读 situation.self.intent（girl = accidental）通过
    expect(decision.options.some(o => o.actionId === 'self_action')).toBe(true)
  })

  it('每目标独立 provider 请求（otherId 不同）且同一目标内缓存', () => {
    const requests: unknown[] = []
    setupDemo({ player: 100, inn: 10 }, requests)
    const defs: InteractionDefinitions = {
      schemaVersion: 3,
      rulePacks: {
        p: {
          situations: ['event'],
          actions: {
            probe: {
              executor: 'e', base: 0, threshold: 0,
              context: { 'demo.value': 1 },
              considerations: [{ source: 'demo.value', weight: 10 }],
              targeting: { mode: 'all' },
            },
          },
        },
      },
    }
    decide(defs, eventFact(), { providerRequests: requests })
    // 每目标一次 resolve（scope 内缓存：context 与 consideration 共用 demo.value）→ 2 次
    expect(requests).toHaveLength(2)
    expect(requests.map((r: any) => r.otherId)).toEqual(['player', 'inn'])
    expect((requests[0] as any).subjectId).toBe('girl')
    expect((requests[0] as any).situation).toMatchObject({ type: 'event', id: EVENT_ID })
  })

  it('match 扩展：intents（任一 actor）/roles/facets_all/facets_any/kinds/claim_truths 与 situations', () => {
    const defs: InteractionDefinitions = {
      schemaVersion: 3,
      rulePacks: {
        event_pack: {
          situations: ['event'],
          match: {
            kinds: ['test'],
            facetsAll: ['test'],
            facetsAny: ['test'],
            intents: ['intentional'],
            roles: ['actor'],
          },
          actions: { hit: { executor: 'e', base: 0, threshold: 0, targeting: { mode: 'self' } } },
        },
        offer_pack: {
          situations: ['offer'],
          actions: { offer_hit: { executor: 'e', base: 0, threshold: 0, targeting: { mode: 'self' } } },
        },
        claim_pack: {
          situations: ['claim', 'deception'],
          match: { claimTruths: ['false'] },
          actions: { claim_hit: { executor: 'e', base: 0, threshold: 0, targeting: { mode: 'self' } } },
        },
      },
    }
    const eventResult = decide(defs, eventFact())
    expect(eventResult.options.map(o => o.actionId)).toEqual(['hit'])
    // 不匹配 intentional intent（所有 actor 都非 intentional）
    const noIntent = decide(defs, eventFact({
      actors: [
        { characterId: 'player', role: 'actor', intent: 'accidental' },
        { characterId: 'girl', role: 'present', intent: 'accidental' },
      ],
    }))
    expect(noIntent.options.map(o => o.actionId)).toEqual([])
    // offer situation
    const offerEvent = eventFact({ payload: { offer: { content: 'x' } } })
    const offerQuery = makeQuery(defs, offerEvent)
    const offerResult = offerQuery.decideSituation({
      situation: { type: 'offer', eventId: offerEvent.id },
      characterId: 'girl',
      counterpartIds: ['player'],
    })
    expect(offerResult.options.map(o => o.actionId)).toEqual(['offer_hit'])
    // claim_truths false命中，true不命中
    const falseEvent = eventFact({ id: 'claim:1', payload: { claim: { content: 'x', truth: 'false' } } })
    const falseQuery = makeQuery(defs, falseEvent)
    expect(falseQuery.decideSituation({
      situation: { type: 'claim', eventId: falseEvent.id },
      characterId: 'girl',
      counterpartIds: ['player'],
    }).options.map(o => o.actionId)).toEqual(['claim_hit'])
    const trueEvent = eventFact({ id: 'claim:2', payload: { claim: { content: 'x', truth: 'true' } } })
    const trueQuery = makeQuery(defs, trueEvent)
    expect(trueQuery.decideSituation({
      situation: { type: 'claim', eventId: trueEvent.id },
      characterId: 'girl',
      counterpartIds: ['player'],
    }).options).toEqual([])
  })
})
