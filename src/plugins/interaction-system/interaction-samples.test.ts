import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearContextProviders, registerContextProvider } from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import type { EvaluationProfile, EvaluationResult, EvaluationSubject } from '../evaluation-system/types'
import type { EventFact } from '../event-fact-system/types'
import { loadEvaluationDefinitions } from '../evaluation-system/load'
import { loadTraitDefinitions } from '../trait-system/load'
import { createInteractionQuery, type InteractionQueryDeps } from './query'
import {
  loadInteractionDefinitions,
  validateInteractionCrossReferences,
  validateInteractionRuntimeReferences,
} from './load'
import type { InteractionDecision, InteractionDefinitions } from './types'

const DEFAULT_PATH = '/src/plugins/interaction-system/data/default/interaction.toml'

function readDefault(plugin: string, file = 'interaction.toml'): string {
  return readFileSync(`src/plugins/${plugin}/data/default/${file}`, 'utf8')
}

function readSample(name: string): string {
  return readFileSync(`src/plugins/interaction-system/data/samples/${name}.toml`, 'utf8')
}

function rawAllDefaults(): Record<string, string> {
  return {
    [DEFAULT_PATH]: readDefault('interaction-system'),
    '/src/plugins/ntr-system/data/default/interaction.toml': readDefault('ntr-system'),
    '/src/plugins/h-exposure/data/default/interaction.toml': readDefault('h-exposure'),
    '/src/plugins/evidence-system/data/default/interaction.toml': readDefault('evidence-system'),
  }
}

function loadAll(modExtra?: string): InteractionDefinitions {
  return loadInteractionDefinitions({
    ...rawAllDefaults(),
    ...(modExtra !== undefined ? { '/mods/test-mod/definitions/interaction.toml': modExtra } : {}),
  }, 'test-mod')
}

function defaultEvaluation() {
  return loadEvaluationDefinitions({
    '/src/plugins/evaluation-system/data/default/evaluation.toml': readDefault('evaluation-system', 'evaluation.toml'),
  }, 'test-mod')
}

function defaultTrait() {
  return loadTraitDefinitions({
    '/src/plugins/trait-system/data/default/trait.toml': readDefault('trait-system', 'trait.toml'),
  }, 'test-mod')
}

function registerNtrStub(): void {
  registerContextProvider('ntr', (request) => ({
    'role.stakeholder': 1,
    'role.bonded': 0,
    'role.third': 0,
    'involvement.realized': 1,
    'involvement.attempt': 0,
    'involvement.actorCount': 2,
    'knowledge.level': 3,
    'event.voluntary': 1,
    'subject.violation': 0,
    'subject.permitted': 0,
    ...(request.otherId
      ? {
          'pair.bonded': 1,
          'pair.third': 0,
          'pair.partner': 1,
          'pair.involved': 1,
          'pair.agreement.exclusive': 1,
          'pair.agreement.open': 0,
          'pair.agreement.permission': 0,
          'pair.violation': 0,
          'pair.permitted': 0,
          'pair.perceivedClaim': 0.3,
          'pair.voluntary': 1,
        }
      : {}),
  }))
}

function dims(overrides: Record<string, number> = {}): Record<string, number> {
  return {
    threat_loss: 20,
    norm_conflict: 30,
    arousal: 30,
    social_face: 30,
    curiosity_opportunity: 30,
    attachment_love: 20,
    agency: 50,
    self_destruction: 20,
    ...overrides,
  }
}

function eventFact(overrides: Partial<EventFact> = {}): EventFact {
  return {
    id: 'event:1',
    kind: 'exposure',
    summary: '事件',
    actors: [
      { characterId: 'player', role: 'actor', intent: 'intentional' },
      { characterId: 'girl', role: 'present' },
    ],
    perception: { visibility: { type: 'witnessed', witnessIds: ['girl'] }, difficulty: 50 },
    constraints: {},
    facets: [],
    intensity: 0,
    taboo: 0,
    relatedEventIds: [],
    ...overrides,
  }
}

function makeQuery(defs: InteractionDefinitions, event: EventFact, options: {
  traits?: Record<string, number>
  dims?: Record<string, number>
} = {}) {
  const traits = options.traits ?? {
    resolve: 30,
    self_esteem: 40,
    playfulness: 60,
    shame: 20,
    observation: 40,
    perversion: 40,
    courage: 30,
    intelligence: 40,
    self_control: 50,
    morality: 40,
    attachment: 30,
  }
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
          dimensions: dims(options.dims),
          missingTraits: [],
          missingContexts: [],
          evidence: [],
        }))
        return { situation: subject.situation, characterId: subject.characterId, profiles }
      },
    },
    trait: {
      get: (_charId, role) => (Object.prototype.hasOwnProperty.call(traits, role) ? traits[role] : null),
    },
  }
  putDefinition('interaction', defs)
  return createInteractionQuery(deps)
}

function decide(
  defs: InteractionDefinitions,
  event: EventFact,
  input: { situation?: { type: 'event' | 'claim' | 'offer' | 'threat' | 'deception'; eventId: string }; characterId?: string } = {},
  options: { traits?: Record<string, number>; dims?: Record<string, number> } = {},
): InteractionDecision {
  const query = makeQuery(defs, event, options)
  return query.decideSituation({
    situation: input.situation ?? { type: 'event', eventId: event.id },
    characterId: input.characterId ?? 'girl',
  })
}

describe('interaction-system 域默认规则包（多默认层）与样例迁移', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearContextProviders()
  })
  afterEach(() => {
    clearContextProviders()
    clearDefinitionData()
  })

  it('默认层合并：action id 全局唯一并带域前缀，跨定义/运行期引用校验通过', () => {
    const defs = loadAll()
    const allActions = Object.values(defs.rulePacks).flatMap(pack => Object.keys(pack.actions))
    expect(new Set(allActions).size).toBe(allActions.length)
    expect(allActions).toEqual(expect.arrayContaining([
      'confront', 'gossip', 'offer_accept', 'offer_decline', 'offer_negotiate',
      'ntr_confront', 'ntr_confide', 'ntr_hide_deny', 'ntr_observe_probe', 'ntr_tease', 'ntr_arrange_encourage', 'ntr_leave',
      'ntr_confess', 'ntr_report', 'ntr_continue', 'ntr_end', 'ntr_pursue', 'ntr_withdraw',
      'exposure_confront', 'exposure_spread', 'exposure_probe', 'exposure_tease', 'exposure_join',
      'threat_defy', 'threat_seek_help', 'threat_comply', 'leverage_comply', 'leverage_defy', 'leverage_expose',
      'deception_believe', 'deception_doubt', 'deception_verify',
    ]))
    expect(() => validateInteractionCrossReferences(defs, defaultEvaluation(), defaultTrait())).not.toThrow()
    const issues = validateInteractionRuntimeReferences(defs, {
      hasExecutor: id => ['wait_for_target', 'share_information', 'ntr_complete', 'ntr_disclose'].includes(id),
      narrativeEventIds: new Set(['interaction:reaction']),
      hasContextProvider: id => ['stake', 'evidence', 'leverage', 'response', 'ntr'].includes(id),
      hasContextField: (provider, field) => {
        if (provider === 'stake') return ['romantic', 'sexual', 'partner', 'exclusiveExpectation', 'investment', 'confidence'].includes(field)
        if (provider === 'leverage') return ['total', 'proof', 'exposure', 'count', 'incomingTotal', 'incomingProof', 'incomingExposure', 'incomingCount'].includes(field)
        if (provider === 'evidence') return ['count', 'strength', 'exposure'].includes(field) || field.startsWith('kind.') || field.startsWith('proposition.')
        if (provider === 'response') return ['pain', 'comfort', 'arousal', 'acceptance', 'selfAwareness', 'externalDisplay'].includes(field)
        if (provider === 'ntr') return true
        return false
      },
      hasFieldRange: (provider, field) => {
        if (provider === 'leverage') return ['total', 'proof', 'exposure', 'count', 'incomingTotal', 'incomingProof', 'incomingExposure', 'incomingCount'].includes(field)
        if (provider === 'evidence') return ['count', 'strength', 'exposure'].includes(field)
        return false
      },
    })
    expect(issues).toEqual([])
  })

  it('offer 通用规则（interaction-system 默认层）按 offer 情境命中并给出选项', () => {
    const defs = loadAll()
    const event = eventFact({
      payload: { offer: { content: '今晚陪我', terms: '一次就好', value: 60 } },
    })
    const decision = decide(defs, event, { situation: { type: 'offer', eventId: event.id } })
    const ids = decision.options.map(o => o.actionId).sort()
    expect(ids).toEqual(['offer_accept', 'offer_decline', 'offer_negotiate'])
    expect(decision.recommended?.actionId).toBeTruthy()
    expect(decision.recommended?.targetIds).toEqual(['player'])
  })

  it('暴露域默认包：facets exposure/public_exposure/discovered 命中 exposure_* 行动', () => {
    const defs = loadAll()
    const event = eventFact({ facets: ['exposure', 'sexual'] })
    const decision = decide(defs, event)
    expect(decision.options.map(o => o.actionId)).toEqual(expect.arrayContaining([
      'exposure_confront', 'exposure_spread', 'exposure_probe', 'exposure_tease', 'exposure_join',
    ]))
    // 默认包规则仍可用
    expect(decision.options.map(o => o.actionId)).toEqual(expect.arrayContaining(['confront', 'gossip']))
    const other = decide(defs, eventFact({ facets: ['sexual'] }))
    expect(other.options.map(o => o.actionId).sort()).toEqual(['confront', 'gossip'])
  })

  it('NTR 域默认包：结构 context 门控 ntr_* 行动并使用 stake provider 加权', () => {
    registerContextProvider('stake', () => ({
      romantic: 80, sexual: 40, partner: 60, exclusiveExpectation: 30, investment: 50, confidence: 60,
    }))
    registerNtrStub()
    const defs = loadAll()
    const event = eventFact({ facets: ['infidelity'] })
    const decision = decide(defs, event)
    const ids = decision.options.map(o => o.actionId)
    expect(ids).toEqual(expect.arrayContaining([
      'ntr_confront', 'ntr_confide', 'ntr_hide_deny', 'ntr_observe_probe',
      'ntr_tease', 'ntr_arrange_encourage', 'ntr_leave',
    ]))
    // ntr_confront: base5 + threat20*.2=4 + attachment20*.15=3 + social30*.15=4.5 + norm30*.1=3
    // + resolve30*.2=6 + self_esteem40*.15=6 + morality40*.1=4 + stake.partner60*.15=9 + stake.romantic80*.1=8 = 52.5 → 53
    expect(decision.options.find(o => o.actionId === 'ntr_confront')!.score).toBe(53)
  })

  it('威胁/把柄域默认包：leverage 上下文考虑项驱动 threat_*/leverage_* 行动；claim_truths 过滤欺骗包', () => {
    let leverageTotal = 70
    registerContextProvider('leverage', () => ({
      total: leverageTotal, proof: 80, exposure: 90, count: 2,
      incomingTotal: leverageTotal, incomingProof: 80, incomingExposure: 90, incomingCount: 2,
    }), {
      fields: {
        total: { min: 0, max: 100 },
        proof: { min: 0, max: 100 },
        exposure: { min: 0, max: 100 },
        count: { min: 0, max: 100 },
        incomingTotal: { min: 0, max: 100 },
        incomingProof: { min: 0, max: 100 },
        incomingExposure: { min: 0, max: 100 },
        incomingCount: { min: 0, max: 100 },
      },
    })
    registerContextProvider('evidence', () => ({ count: 2, strength: 80, exposure: 90 }), {
      fields: { count: { min: 0, max: 100 }, strength: { min: 0, max: 100 }, exposure: { min: 0, max: 100 } },
    })
    const defs = loadAll()
    const threat = eventFact({
      kind: 'threat',
      facets: ['threat', 'coercion'],
      payload: { threat: { demand: '答应我' } },
    })
    const high = decide(defs, threat, { situation: { type: 'threat', eventId: threat.id } })
    expect(high.options.map(o => o.actionId)).toEqual(expect.arrayContaining([
      'threat_defy', 'threat_seek_help', 'threat_comply', 'leverage_comply', 'leverage_defy', 'leverage_expose',
    ]))
    const complyHigh = high.options.find(o => o.actionId === 'threat_comply')!
    // base10 + threat20*.35=7 + agency50*-.2=-10 + social30*.1=3 + self_control50*.15=7.5 = 17.5
    // + leverage.total normalized 70/100*50=35 = 52.5 + modifier leverage.total>=60 add15 = 67.5 → 68
    expect(complyHigh.score).toBe(68)
    const complyLow = decide(defs, threat, { situation: { type: 'threat', eventId: threat.id } })
    void complyLow
    leverageTotal = 20
    const low = decide(defs, threat, { situation: { type: 'threat', eventId: threat.id } })
    const complyLowOption = low.options.find(o => o.actionId === 'threat_comply')!
    // 17.5 + 20/100*50=10 = 27.5 → 28（modifier 不满足）
    expect(complyLowOption.score).toBe(28)

    // 欺骗：truth=false 命中 deception_*；truth=true 不命中
    const falseDeception = eventFact({
      id: 'deception:1',
      kind: 'claim',
      facets: ['deception'],
      payload: { deception: { content: '假的', truth: 'false' } },
    })
    const falseDecision = decide(defs, falseDeception, {
      situation: { type: 'deception', eventId: falseDeception.id },
    })
    expect(falseDecision.options.map(o => o.actionId)).toEqual(expect.arrayContaining([
      'deception_believe', 'deception_doubt', 'deception_verify',
    ]))
    const trueClaim = eventFact({
      id: 'claim:true',
      kind: 'claim',
      payload: { claim: { content: '真的', truth: 'true' } },
    })
    const trueDecision = decide(defs, trueClaim, { situation: { type: 'claim', eventId: trueClaim.id } })
    expect(trueDecision.options.some(o => o.actionId.startsWith('deception_'))).toBe(false)
  })

  it('mod 层可覆盖域规则字段/新增行动；shame 样例已迁移为 schema v3', () => {
    registerNtrStub()
    const defs = loadAll(`
schema_version = 3
[rule_packs.ntr.actions.ntr_confront]
label = "MOD 对质"
threshold = 10
[rule_packs.mod_custom]
situations = ["event"]
match = { facets_any = ["infidelity"] }
[rule_packs.mod_custom.actions.mod_custom_act]
label = "模组定制"
executor = "wait_for_target"
base = 100
threshold = 0
`)
    expect(defs.rulePacks.ntr.actions.ntr_confront.label).toBe('MOD 对质')
    expect(defs.rulePacks.ntr.actions.ntr_confront.threshold).toBe(10)
    expect(defs.rulePacks.ntr.actions.ntr_confront.executor).toBe('wait_for_target')
    const decision = decide(defs, eventFact({ facets: ['infidelity'] }))
    expect(decision.options.find(o => o.actionId === 'ntr_confront')!.label).toBe('MOD 对质')
    expect(decision.options.find(o => o.actionId === 'mod_custom_act')).toBeDefined()

    const shame = loadInteractionDefinitions({
      [DEFAULT_PATH]: readDefault('interaction-system'),
      '/mods/test-mod/definitions/interaction.toml': readSample('shame'),
    }, 'test-mod')
    expect(shame.schemaVersion).toBe(3)
    expect(shame.rulePacks.shame_withdrawal.situations).toEqual(['event'])
    expect(Object.keys(shame.rulePacks)).toEqual(expect.arrayContaining(['default', 'offer', 'shame_withdrawal', 'shame_shameless']))
  })
})
