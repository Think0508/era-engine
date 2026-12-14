import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { bindingResolver } from '../../core/binding-resolver'
import { commandRegistry } from '../../core/command-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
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
import { clearResponseStates } from '../response-system/state'
import type {
  ActionResult,
  ChooseActionInput,
  ResponseOptions,
  ResponseState,
} from '../response-system/types'
import { loadStakeDefinitions } from '../stake-system/load'
import * as stakeSystem from '../stake-system/index'
import { loadTraitDefinitions } from '../trait-system/load'
import * as traitSystem from '../trait-system/index'

interface EventFactApi {
  record: (input: EventFactInput) => EventFact
  get: (id: string) => EventFact | null
  canObserve: (id: string, charId: string) => boolean
  nextId: (prefix: string) => string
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
}

interface ResponseApi {
  getOptions: (characterId: string, eventId: string, counterpartId?: string) => ResponseOptions
  choose: (input: ChooseActionInput) => ActionResult
  getState: (characterId: string, targetId?: string | null) => ResponseState | null
  listStates: (characterId?: string) => ResponseState[]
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
  clearResponseStates()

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

function runPreChooseChain(apis: ChainApis): void {
  // 1. 暴露事件 + 知情（wife 目击、husband 被告知）
  apis.eventFact.record({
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
  expect(apis.observation.observeEvent('ev_exposed', 'wife')).toEqual({
    observed: true,
    propositionId: 'event:ev_exposed',
    knower: { level: 'certain', basis: 'witness' },
  })
  expect(apis.observation.learnEvent({
    eventId: 'ev_exposed',
    knowerId: 'husband',
    basis: 'told',
  })).toEqual({
    propositionId: 'event:ev_exposed',
    knower: { level: 'believe', basis: 'told' },
  })

  // 2. 丈夫评价
  const husbandEval = apis.evaluation.evaluate('ev_exposed', 'husband', 'wife')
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

  // 3. 发现事件 + wife 察觉线索 + wife 评价
  apis.eventFact.record({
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
  expect(apis.observation.perceiveCue({
    observerId: 'wife',
    subjectId: 'husband',
    propositionId: 'cue:husband_aroused',
    content: '丈夫似乎因这件事而兴奋',
    difficulty: 40,
  })).toEqual({
    perceived: true,
    level: 'believe',
    propositionId: 'cue:husband_aroused',
    knower: { level: 'believe', basis: 'inference' },
    observation: 70,
  })

  const wifeEval = apis.evaluation.evaluate('ev_discovery', 'wife', 'husband')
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

  // 4. 行动选项：tease 可用
  const options = apis.response.getOptions('wife', 'ev_discovery', 'husband')
  expect(options.options.map(option => option.family)).toEqual([
    'observe_probe',
    'tease',
    'arrange_encourage',
    'confront',
    'hide_deny',
    'leave',
  ])
  const tease = options.options.find(option => option.family === 'tease')
  expect(tease).toEqual({
    family: 'tease',
    label: '挑逗、试探性满足',
    score: 87,
    threshold: 35,
    available: true,
    evidence: [
      'tease:dimension:curiosity_opportunity=80',
      'tease:dimension:arousal=58',
      'tease:dimension:attachment_love=58',
      'tease:trait:playfulness=80',
      'tease:trait:perversion=60',
    ],
  })
}

describe('Phase 3 端到端：行动执行 → 行动事件 → 响应状态持久化 → 新事件下一轮', () => {
  let apis: ChainApis
  let snapshots: Record<string, unknown>

  beforeEach(() => {
    ({ apis, snapshots } = setupChain())
  })

  it('选择行动后记录行动事件、持久化响应状态、可序列化恢复，且新事件可进入观察/评价', () => {
    runPreChooseChain(apis)

    // choose 前无响应状态
    expect(apis.response.getState('wife', 'husband')).toBeNull()
    expect(apis.response.listStates('wife')).toEqual([])

    // 1. 选择行动（不传 resultEventId，自动 action:1）
    const result = apis.response.choose({
      characterId: 'wife',
      eventId: 'ev_discovery',
      actionFamily: 'tease',
      counterpartId: 'husband',
      state: { selfAwareness: 'recognized', externalDisplay: 'hint' },
    })
    expect(result.characterId).toBe('wife')
    expect(result.sourceEventId).toBe('ev_discovery')
    expect(result.actionFamily).toBe('tease')
    expect(result.counterpartId).toBe('husband')

    // 2. 行动事件精确字段
    const expectedActionEvent: EventFact = {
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
    }
    expect(result.actionEvent).toEqual(expectedActionEvent)
    expect(apis.eventFact.get('action:1')).toEqual(expectedActionEvent)
    expect(apis.eventFact.nextId('action')).toBe('action:2')
    expect(apis.eventFact.canObserve('action:1', 'wife')).toBe(true)
    expect(apis.eventFact.canObserve('action:1', 'husband')).toBe(true)
    expect(apis.eventFact.canObserve('action:1', 'other')).toBe(false)

    // 3. 响应状态精确推导值 + 覆盖项
    const expectedState: ResponseState = {
      characterId: 'wife',
      targetId: 'husband',
      sourceEventId: 'action:1',
      pain: 24,
      comfort: 62,
      arousal: 58,
      acceptance: 'accept',
      selfAwareness: 'recognized',
      externalDisplay: 'hint',
    }
    expect(result.state).toEqual(expectedState)

    // 4. getState 返回等值副本，store 按 (characterId, targetId) 持久化
    const stored = apis.response.getState('wife', 'husband')
    expect(stored).toEqual(expectedState)
    expect(stored).not.toBe(result.state)
    stored!.pain = 0
    expect(apis.response.getState('wife', 'husband')).toEqual(expectedState)
    expect(apis.response.listStates('wife')).toEqual([expectedState])

    // 5. gameState provider 序列化 → 清空 → 恢复往返
    const provider = getGameStateProviders().find(item => item.id === 'response-system')
    expect(provider).toBeDefined()
    const payload = provider!.serialize()
    expect(payload).toEqual({ states: [expectedState] })

    provider!.restore(undefined as never)
    expect(apis.response.getState('wife', 'husband')).toBeNull()

    provider!.restore(JSON.parse(JSON.stringify(payload)))
    expect(apis.response.getState('wife', 'husband')).toEqual(expectedState)

    // 非法 restore 抛错且保留旧状态
    expect(() => provider!.restore({ states: 'not-an-array' }))
      .toThrow('response: restore 数据必须是数组')
    expect(apis.response.getState('wife', 'husband')).toEqual(expectedState)

    // 缺 states 的 restore 清空
    provider!.restore({})
    expect(apis.response.getState('wife', 'husband')).toBeNull()

    provider!.restore(payload)
    expect(apis.response.getState('wife', 'husband')).toEqual(expectedState)

    // 6. 新事件进入下一轮：husband 作为 target 参与者可见（private）
    const observedAction = apis.observation.observeEvent('action:1', 'husband')
    expect(observedAction).toEqual({
      observed: true,
      propositionId: 'event:action:1',
      knower: { level: 'certain', basis: 'witness' },
    })
    expect(apis.observation.getEventKnowledge('action:1', 'husband')).toEqual({
      level: 'certain',
      basis: 'witness',
    })
    expect(apis.proposition.get('event:action:1')).toEqual({
      id: 'event:action:1',
      content: 'action:tease',
      knowers: { husband: { level: 'certain', basis: 'witness' } },
    })

    // 新行动事件可被评价
    const husbandActionEval = apis.evaluation.evaluate('action:1', 'husband', 'wife')
    expect(husbandActionEval.eventId).toBe('action:1')
    expect(husbandActionEval.characterId).toBe('husband')
    expect(husbandActionEval.counterpartId).toBe('wife')
    expect(husbandActionEval.missingTraits).toEqual([])
    expect(husbandActionEval.dimensions).toEqual({
      threat_loss: 45,
      norm_conflict: 47,
      arousal: 38,
      social_face: 28,
      curiosity_opportunity: 24,
      attachment_love: 44,
      agency: 57,
      self_destruction: 24,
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
