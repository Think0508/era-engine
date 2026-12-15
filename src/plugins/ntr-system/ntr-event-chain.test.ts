import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { bindingResolver } from '../../core/binding-resolver'
import { commandRegistry } from '../../core/command-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { clearGameStateProviders } from '../../core/save-system'
import type { CharacterEntity, PluginContext } from '../../core/types'
import * as characterSystem from '../character-system/index'
import { loadEvaluationDefinitions } from '../evaluation-system/load'
import * as evaluationSystem from '../evaluation-system/index'
import type { EvaluationProfile } from '../evaluation-system/types'
import * as eventFactSystem from '../event-fact-system/index'
import { clearEventFacts } from '../event-fact-system/store'
import type { EventFact, EventFactInput } from '../event-fact-system/types'
import * as observationSystem from '../observation-system/index'
import type {
  LearnEventInput,
  ObserveEventResult,
  PerceiveCueInput,
  PerceiveCueResult,
} from '../observation-system/types'
import * as propositionSystem from '../proposition-system/index'
import { clearPropositions } from '../proposition-system/store'
import type { KnowerState, Proposition } from '../proposition-system/types'
import { loadResponseDefinitions } from '../response-system/load'
import * as responseSystem from '../response-system/index'
import type { ResponseOptions } from '../response-system/types'
import { loadStakeDefinitions } from '../stake-system/load'
import * as stakeSystem from '../stake-system/index'
import { loadTraitDefinitions } from '../trait-system/load'
import * as traitSystem from '../trait-system/index'

interface EventFactApi {
  record: (input: EventFactInput) => EventFact
  get: (id: string) => EventFact | null
  canObserve: (id: string, charId: string) => boolean
}

interface ObservationApi {
  observeEvent: (eventId: string, observerId: string) => ObserveEventResult
  learnEvent: (input: LearnEventInput) => { propositionId: string; knower: KnowerState }
  perceiveCue: (input: PerceiveCueInput) => PerceiveCueResult
  getEventKnowledge: (eventId: string, charId: string) => KnowerState | null
}

interface EvaluationApi {
  evaluate: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
}

interface PropositionApi {
  get: (id: string) => Proposition | null
  getKnower: (id: string, charId: string) => KnowerState | null
}

interface ResponseApi {
  getOptions: (characterId: string, eventId: string, counterpartId?: string) => ResponseOptions
}

interface ChainApis {
  eventFact: EventFactApi
  observation: ObservationApi
  evaluation: EvaluationApi
  proposition: PropositionApi
  response: ResponseApi
}

const HUSBAND_BASE = {
  观察力: 40,
  倒错度: 70,
  玩乐心: 30,
  羞耻心: 50,
  自尊心: 60,
  贞操观: 80,
  道德感: 60,
  坚定度: 50,
  自制力: 40,
  自毁倾向: 20,
}

const WIFE_BASE = {
  观察力: 70,
  倒错度: 60,
  玩乐心: 80,
  羞耻心: 30,
  自尊心: 50,
  贞操观: 0,
  道德感: 0,
  坚定度: 50,
  自制力: 40,
  自毁倾向: 20,
}

const OTHER_BASE = {
  观察力: 0,
  倒错度: 0,
  玩乐心: 0,
  羞耻心: 0,
  自尊心: 0,
  贞操观: 0,
  道德感: 0,
  坚定度: 0,
  自制力: 0,
  自毁倾向: 0,
}

const HUSBAND_RELATIONS = {
  wife: { 好感度: 70, 情欲度: 60, 夫妻: 1 },
}

const WIFE_RELATIONS = {
  husband: { 好感度: 80, 情欲度: 50, 夫妻: 1 },
}

function readDefault(plugin: string, file: string): string {
  return readFileSync(`src/plugins/${plugin}/data/default/${file}`, 'utf8')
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

function setupChain(): { apis: ChainApis; snapshots: Record<string, unknown> } {
  entitySystem.clear()
  apiSystem.clear()
  eventBus.clear()
  commandRegistry.clear()
  clearDefinitionData()
  clearGameStateProviders()
  clearPropositions()
  clearEventFacts()

  bindingResolver.loadBindings({
    'trait-system': {
      observation: '观察力',
      perversion: '倒错度',
      playfulness: '玩乐心',
      shame: '羞耻心',
      self_esteem: '自尊心',
      chastity: '贞操观',
      morality: '道德感',
      resolve: '坚定度',
      self_control: '自制力',
      self_destruction: '自毁倾向',
    },
  })

  entitySystem.register('character', 'husband', {
    id: 'husband',
    base: { ...HUSBAND_BASE },
    relations: { wife: { ...HUSBAND_RELATIONS.wife } },
  })
  entitySystem.register('character', 'wife', {
    id: 'wife',
    base: { ...WIFE_BASE },
    relations: { husband: { ...WIFE_RELATIONS.husband } },
  })
  entitySystem.register('character', 'other', {
    id: 'other',
    base: { ...OTHER_BASE },
    relations: {},
  })

  const ctx = makeContext()

  // onLoad：按依赖顺序注册各定义 loader / resettable
  characterSystem.onLoad(ctx)
  traitSystem.onLoad(ctx)
  stakeSystem.onLoad(ctx)
  eventFactSystem.onLoad(ctx)
  evaluationSystem.onLoad(ctx)
  responseSystem.onLoad(ctx)

  putDefinition('trait', loadTraitDefinitions({
    '/src/plugins/trait-system/data/default/trait.toml': readDefault('trait-system', 'trait.toml'),
  }, 'test-mod'))
  putDefinition('stake', loadStakeDefinitions({
    '/src/plugins/stake-system/data/default/stake.toml': readDefault('stake-system', 'stake.toml'),
  }, 'test-mod'))
  putDefinition('evaluation', loadEvaluationDefinitions({
    '/src/plugins/evaluation-system/data/default/evaluation.toml': readDefault('evaluation-system', 'evaluation.toml'),
  }, 'test-mod'))
  putDefinition('response', loadResponseDefinitions({
    '/src/plugins/response-system/data/default/response.toml': readDefault('response-system', 'response.toml'),
  }, 'test-mod'))

  // onEnable：按依赖顺序启用真实插件
  characterSystem.onEnable(ctx)
  traitSystem.onEnable(ctx)
  stakeSystem.onEnable(ctx)
  propositionSystem.onEnable(ctx)
  eventFactSystem.onEnable(ctx)
  observationSystem.onEnable(ctx)
  evaluationSystem.onEnable(ctx)
  responseSystem.onEnable(ctx)

  const snapshots: Record<string, unknown> = {}
  for (const id of ['husband', 'wife', 'other']) {
    snapshots[id] = JSON.parse(JSON.stringify(entitySystem.get('character', id)))
  }

  return {
    apis: {
      eventFact: apiSystem.bindSync<EventFactApi>('event-fact'),
      observation: apiSystem.bindSync<ObservationApi>('observation'),
      evaluation: apiSystem.bindSync<EvaluationApi>('evaluation'),
      proposition: apiSystem.bindSync<PropositionApi>('proposition'),
      response: apiSystem.bindSync<ResponseApi>('response'),
    },
    snapshots,
  }
}

describe('最小事件链端到端', () => {
  let apis: ChainApis
  let snapshots: Record<string, unknown>

  beforeEach(() => {
    ({ apis, snapshots } = setupChain())
  })

  it('暴露/被占便宜 → 知情 → 丈夫评价 → 妻子察觉 → 妻子评价 → 行动选项，且角色实体不被写入', () => {
    // 1. 记录「妻子暴露/被占便宜」事件：private、参与者 wife/other
    const exposed = apis.eventFact.record({
      id: 'ev_exposed',
      kind: 'exposure',
      summary: '妻子在他人面前暴露并被占便宜',
      participants: [
        { characterId: 'wife', role: 'participant' },
        { characterId: 'other', role: 'perpetrator' },
      ],
      visibility: { type: 'private' },
      facets: ['exposure', 'sexual', 'violation'],
    })
    expect(exposed).toMatchObject({
      id: 'ev_exposed',
      kind: 'exposure',
      summary: '妻子在他人面前暴露并被占便宜',
      participants: [
        { characterId: 'wife', role: 'participant' },
        { characterId: 'other', role: 'perpetrator' },
      ],
      visibility: { type: 'private' },
      facets: ['exposure', 'sexual', 'violation'],
    })
    expect(apis.eventFact.get('ev_exposed')).toEqual(exposed)
    expect(apis.eventFact.canObserve('ev_exposed', 'wife')).toBe(true)
    expect(apis.eventFact.canObserve('ev_exposed', 'husband')).toBe(false)

    // 2a. wife 作为参与者目击事件 → event:ev_exposed knower certain/witness
    const observed = apis.observation.observeEvent('ev_exposed', 'wife')
    expect(observed).toEqual({
      observed: true,
      propositionId: 'event:ev_exposed',
      knower: { level: 'certain', basis: 'witness' },
    })

    // 2b. husband 被告知（told）→ event:ev_exposed knower believe/told
    const learned = apis.observation.learnEvent({
      eventId: 'ev_exposed',
      knowerId: 'husband',
      basis: 'told',
    })
    expect(learned).toEqual({
      propositionId: 'event:ev_exposed',
      knower: { level: 'believe', basis: 'told' },
    })
    expect(apis.observation.getEventKnowledge('ev_exposed', 'wife')).toEqual({
      level: 'certain',
      basis: 'witness',
    })
    expect(apis.observation.getEventKnowledge('ev_exposed', 'husband')).toEqual({
      level: 'believe',
      basis: 'told',
    })
    expect(apis.proposition.get('event:ev_exposed')).toEqual({
      id: 'event:ev_exposed',
      content: '妻子在他人面前暴露并被占便宜',
      knowers: {
        wife: { level: 'certain', basis: 'witness' },
        husband: { level: 'believe', basis: 'told' },
      },
    })

    // 3. husband 评价：高贞操/道德/羞耻 + 高倒错 → arousal 高，threat_loss/norm_conflict 非零
    const husbandEval = apis.evaluation.evaluate('ev_exposed', 'husband', 'wife')
    expect(husbandEval.eventId).toBe('ev_exposed')
    expect(husbandEval.characterId).toBe('husband')
    expect(husbandEval.counterpartId).toBe('wife')
    expect(husbandEval.missingTraits).toEqual([])
    expect(husbandEval.dimensions).toEqual({
      threat_loss: 75,
      norm_conflict: 72,
      arousal: 73,
      social_face: 38,
      curiosity_opportunity: 34,
      attachment_love: 49,
      agency: 57,
      self_destruction: 29,
    })
    expect(husbandEval.dimensions.arousal).toBeGreaterThan(40)
    expect(husbandEval.dimensions.threat_loss).toBeGreaterThan(0)
    expect(husbandEval.dimensions.norm_conflict).toBeGreaterThan(0)
    expect(husbandEval.evidence).toContain('threat_loss:facet:exposure')
    expect(husbandEval.evidence).toContain('threat_loss:facet:violation')
    expect(husbandEval.evidence).toContain('threat_loss:context:stake.partner=100')
    expect(husbandEval.evidence).toContain('norm_conflict:facet:sexual')
    expect(husbandEval.evidence).toContain('norm_conflict:trait:chastity=80')
    expect(husbandEval.evidence).toContain('arousal:facet:sexual')
    expect(husbandEval.evidence).toContain('arousal:trait:perversion=70')

    // 4. 记录观察事件 ev_discovery（wife 观察 husband），wife 察觉线索 → believe + inference
    const discovery = apis.eventFact.record({
      id: 'ev_discovery',
      kind: 'observation',
      summary: '妻子注意到丈夫得知后身体起了反应',
      participants: [
        { characterId: 'wife', role: 'observer' },
        { characterId: 'husband', role: 'subject' },
      ],
      visibility: { type: 'private' },
      facets: ['partner_arousal', 'opportunity'],
    })
    expect(discovery).toMatchObject({
      id: 'ev_discovery',
      kind: 'observation',
      summary: '妻子注意到丈夫得知后身体起了反应',
      participants: [
        { characterId: 'wife', role: 'observer' },
        { characterId: 'husband', role: 'subject' },
      ],
      visibility: { type: 'private' },
      facets: ['partner_arousal', 'opportunity'],
    })
    expect(apis.eventFact.get('ev_discovery')).toEqual(discovery)

    const cue = apis.observation.perceiveCue({
      observerId: 'wife',
      subjectId: 'husband',
      propositionId: 'cue:husband_aroused',
      content: '丈夫似乎因这件事而兴奋',
      difficulty: 40,
    })
    expect(cue).toEqual({
      perceived: true,
      level: 'believe',
      propositionId: 'cue:husband_aroused',
      knower: { level: 'believe', basis: 'inference' },
      observation: 70,
    })
    expect(apis.proposition.get('cue:husband_aroused')).toEqual({
      id: 'cue:husband_aroused',
      content: '丈夫似乎因这件事而兴奋',
      knowers: { wife: { level: 'believe', basis: 'inference' } },
    })
    expect(apis.proposition.getKnower('cue:husband_aroused', 'wife')).toEqual({
      level: 'believe',
      basis: 'inference',
    })

    // 5. wife 评价：好奇/机会与唤起高
    const wifeEval = apis.evaluation.evaluate('ev_discovery', 'wife', 'husband')
    expect(wifeEval.characterId).toBe('wife')
    expect(wifeEval.counterpartId).toBe('husband')
    expect(wifeEval.missingTraits).toEqual([])
    expect(wifeEval.dimensions).toEqual({
      threat_loss: 45,
      norm_conflict: 5,
      arousal: 58,
      social_face: 21,
      curiosity_opportunity: 80,
      attachment_love: 58,
      agency: 57,
      self_destruction: 22,
    })
    expect(wifeEval.dimensions.curiosity_opportunity).toBeGreaterThanOrEqual(70)
    expect(wifeEval.dimensions.arousal).toBeGreaterThan(40)
    expect(wifeEval.evidence).toContain('curiosity_opportunity:facet:opportunity')
    expect(wifeEval.evidence).toContain('curiosity_opportunity:facet:partner_arousal')
    expect(wifeEval.evidence).toContain('curiosity_opportunity:trait:playfulness=80')
    expect(wifeEval.evidence).toContain('threat_loss:context:stake.partner=100')

    // 6. 行动家族：observe_probe / tease / arrange_encourage 可用
    const options = apis.response.getOptions('wife', 'ev_discovery', 'husband')
    expect(options.characterId).toBe('wife')
    expect(options.eventId).toBe('ev_discovery')
    expect(options.counterpartId).toBe('husband')
    expect(options.evaluation).toEqual(wifeEval)
    expect(options.options.map(option => option.family)).toEqual([
      'observe_probe',
      'tease',
      'arrange_encourage',
      'confront',
      'hide_deny',
      'leave',
    ])
    for (const family of ['observe_probe', 'tease', 'arrange_encourage']) {
      const option = options.options.find(item => item.family === family)
      expect(option).toBeDefined()
      expect(option!.available).toBe(true)
    }
    const probe = options.options.find(item => item.family === 'observe_probe')
    expect(probe).toEqual({
      family: 'observe_probe',
      label: '观察、试探、求证',
      score: 88,
      threshold: 30,
      available: true,
      evidence: [
        'observe_probe:dimension:curiosity_opportunity=80',
        'observe_probe:dimension:threat_loss=45',
        'observe_probe:trait:observation=70',
        'observe_probe:trait:playfulness=80',
      ],
    })

    // 7. 角色实体未被写入 NTR/stake/progress/knowledge 字段，关系保持原样
    for (const id of ['husband', 'wife', 'other']) {
      const entity = entitySystem.get('character', id)
      expect(entity).toEqual(snapshots[id])
      expect(Object.keys(entity!).sort()).toEqual(['base', 'id', 'relations'])
      expect(
        Object.keys(entity!).some(key => /ntr|stake|progress|know|proposition/i.test(key)),
      ).toBe(false)
    }
    expect(entitySystem.get<CharacterEntity>('character', 'husband')?.relations).toEqual(HUSBAND_RELATIONS)
    expect(entitySystem.get<CharacterEntity>('character', 'wife')?.relations).toEqual(WIFE_RELATIONS)
  })
})
