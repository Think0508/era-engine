import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getGameStateProviders } from '../../core/save-system'
import { bootTestPlugins } from '../../utils/test-helpers'
import { clearEventFacts, listEventFacts } from '../event-fact-system/store'
import type { EventFact } from '../event-fact-system/types'
import { clearPropositions } from '../proposition-system/store'
import { clearEvidence } from '../evidence-system/store'
import { clearResponseStates } from '../response-system/state'
import { clearPending, listPending } from './state'
import {
  MAX_CAUSAL_CHAIN,
  MAX_CAUSAL_DEPTH,
  REACTION_COOLDOWN_MINUTES,
  type InteractionAttemptResult,
  type InteractionDecision,
  type InteractionDefinitions,
  type InteractionExecuteResult,
} from './types'

const PLAYER = 'player'
const GIRL = 'test_girl'
const INN = 'innkeeper'

const HIGH_OBS = { 观察力: 90, 玩乐心: 50, 羞耻心: 30, 坚定度: 50, 自尊心: 50, 倒错度: 40 }

let savedDefinitions: InteractionDefinitions

function sceneReset(): void {
  clearEventFacts()
  clearPropositions()
  clearEvidence()
  clearResponseStates()
  clearPending()
  narrativeLog.clear()
  errorReporter.clear()
  gameContext.setTime({ year: 1, month: 1, day: 1, hour: 8, minute: 0 })
  gameContext.setLocation(entitySystem.get('location', 'town_square') as never)
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    if (!c?.id) continue
    if (c.id === PLAYER) continue
    const loc = c.id === GIRL || c.id === INN ? 'town_square' : 'prison_cell_1'
    pinChar(c.id, loc)
  }
  pinChar(PLAYER, 'town_square')
  for (const id of [PLAYER, GIRL, INN]) {
    pinChar(id, 'town_square', HIGH_OBS)
  }
  putDefinition('interaction', savedDefinitions)
}

function pinChar(id: string, location: string, traits: Record<string, number> = {}): void {
  const char = entitySystem.get('character', id) as any
  if (!char) throw new Error(`测试角色不存在：${id}`)
  char.current_location = location
  char.base = { ...(char.base ?? {}) }
  for (const [key, value] of Object.entries(traits)) char.base[key] = value
  const now = gameTimeToTotalMinutes(gameContext.getContext().time)
  char.ai_behavior = { id: 'wait', type: 'wait', start_time: now, duration: 10000 }
  char.state = 'wait'
  char.current_behavior = 'wait'
}

function attempt(input: Record<string, unknown>): InteractionAttemptResult {
  return apiSystem.callSync('interaction', 'attempt', input) as InteractionAttemptResult
}

function decide(input: Record<string, unknown>): InteractionDecision {
  return apiSystem.callSync('interaction', 'decide', input) as InteractionDecision
}

function actionFacts(): EventFact[] {
  return apiSystem.callSync('event-fact', 'list', { kind: 'action' }) as EventFact[]
}

function loopFacts(): EventFact[] {
  return (apiSystem.callSync('event-fact', 'list', {}) as EventFact[])
    .filter(f => f.results?.actionId === 'loop_action')
}

function customDefinitions(rulePacks: InteractionDefinitions['rulePacks']): InteractionDefinitions {
  return { schemaVersion: 3, rulePacks }
}

describe('interaction-system v3 集成（真实 boot）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    savedDefinitions = getDefinition<InteractionDefinitions>('interaction')!
  })
  afterAll(() => {
    clearPending()
  })
  beforeEach(() => {
    sceneReset()
  })
  afterEach(() => {
    putDefinition('interaction', savedDefinitions)
  })

  it('多目标 execute/pending：all 聚合、显式 targetIds 子集、self 模式与 target 校验', async () => {
    putDefinition('interaction', customDefinitions({
      multi: {
        situations: ['event'],
        actions: {
          group_done: {
            label: '群体行动', executor: 'multi_done', base: 100, threshold: 0,
            targeting: { mode: 'all', aggregate: 'mean' },
          },
          group_wait: {
            label: '群体等待', executor: 'multi_wait', base: 100, threshold: 0,
            targeting: { mode: 'all', aggregate: 'max' },
          },
          single_wait: {
            label: '单人等待', executor: 'multi_wait', base: 100, threshold: 0,
            targeting: { mode: 'single' },
          },
          self_act: {
            label: '自身行动', executor: 'self_done', base: 100, threshold: 0,
            targeting: { mode: 'self' },
          },
        },
      },
    }))
    const seen: Array<{ actionId: string; targetIds: string[]; primary: string | null }> = []
    await apiSystem.call('interaction', 'registerExecutor', 'multi_done', (context: any) => {
      seen.push({ actionId: context.actionId, targetIds: [...context.targetIds], primary: context.primaryTargetId })
      return { status: 'done', summary: 'multi done', results: { multi: true }, payload: { extra: 1 } }
    })
    await apiSystem.call('interaction', 'registerExecutor', 'multi_wait', (context: any) => {
      seen.push({ actionId: context.actionId, targetIds: [...context.targetIds], primary: context.primaryTargetId })
      return { status: 'wait' }
    })
    await apiSystem.call('interaction', 'registerExecutor', 'self_done', (context: any) => {
      seen.push({ actionId: context.actionId, targetIds: [...context.targetIds], primary: context.primaryTargetId })
      return { status: 'done', summary: 'self done' }
    })

    const event = attempt({
      actorId: PLAYER,
      kind: 'event',
      summary: '群体事件',
      observers: [GIRL, INN],
      difficulty: 10,
      facets: ['group'],
    }).event
    const situation = { type: 'event', eventId: event.id }

    // all：默认选中全部其他参与者 player + inn
    const groupDecision = decide({ situation, characterId: GIRL })
    const groupOption = groupDecision.options.find(o => o.actionId === 'group_done')!
    expect(groupOption.targetIds).toEqual([PLAYER, INN])
    expect(groupOption.targets.map(t => t.targetId)).toEqual([PLAYER, INN])
    expect(groupDecision.appraisal.counterparts.map(c => c.counterpartId)).toEqual([PLAYER, INN])
    const done = await apiSystem.call('interaction', 'execute', {
      situation, characterId: GIRL, actionId: 'group_done',
    }) as InteractionExecuteResult
    expect(done.status).toBe('done')
    if (done.status !== 'done') return
    expect(done.targetIds).toEqual([PLAYER, INN])
    expect(done.actionEvent.actors).toEqual([
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
      { characterId: PLAYER, role: 'target' },
      { characterId: INN, role: 'target' },
    ])
    expect(done.actionEvent.results).toMatchObject({
      actionId: 'group_done',
      targetIds: [PLAYER, INN],
      multi: true,
    })
    expect(done.actionEvent.payload).toEqual({ extra: 1 })
    expect(seen[seen.length - 1]).toEqual({
      actionId: 'group_done', targetIds: [PLAYER, INN], primary: PLAYER,
    })

    // 显式 targetIds 子集：仅 inn
    const subset = await apiSystem.call('interaction', 'execute', {
      situation, characterId: GIRL, actionId: 'group_done', targetIds: [INN],
    }) as InteractionExecuteResult
    expect(subset.status).toBe('done')
    if (subset.status !== 'done') return
    expect(subset.targetIds).toEqual([INN])
    expect(subset.actionEvent.actors).toEqual([
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
      { characterId: INN, role: 'target' },
    ])

    // all + wait → pending 带多目标
    const waiting = await apiSystem.call('interaction', 'execute', {
      situation, characterId: GIRL, actionId: 'group_wait',
    }) as InteractionExecuteResult
    expect(waiting.status).toBe('waiting')
    if (waiting.status !== 'waiting') return
    expect(waiting.targetIds).toEqual([PLAYER, INN])
    expect(waiting.pending.targetIds).toEqual([PLAYER, INN])
    expect(listPending({ characterId: GIRL, sourceEventId: event.id })).toHaveLength(1)

    // self：无目标
    const self = await apiSystem.call('interaction', 'execute', {
      situation, characterId: GIRL, actionId: 'self_act',
    }) as InteractionExecuteResult
    expect(self.status).toBe('done')
    if (self.status !== 'done') return
    expect(self.targetIds).toEqual([])
    expect(self.actionEvent.actors).toEqual([
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
    ])
    await expect(apiSystem.call('interaction', 'execute', {
      situation, characterId: GIRL, actionId: 'self_act', targetIds: [PLAYER],
    })).rejects.toThrow("行动 'self_act' 不支持指定目标")

    // single 模式显式多目标不匹配
    await expect(apiSystem.call('interaction', 'execute', {
      situation, characterId: GIRL, actionId: 'single_wait', targetIds: [PLAYER, INN],
    })).rejects.toThrow("指定的目标 'innkeeper' 不在行动 'single_wait' 的可选目标内")
  })

  it('行动→感知→信念→新事实回环：outcome 事实字段与因果链，深度/链长/冷却防护终止循环', async () => {
    putDefinition('interaction', customDefinitions({
      loop: {
        situations: ['event'],
        actions: {
          loop_action: {
            label: '传播', executor: 'loop_done', base: 100, threshold: 0,
            targeting: { mode: 'single' },
            outcome: {
              kind: 'touch',
              facets: ['action', 'loop'],
              visibility: 'present',
              perception: { difficulty: 50 },
              payload: { kindTag: 'loop' },
              results: { looped: true },
            },
          },
        },
      },
    }))
    await apiSystem.call('interaction', 'registerExecutor', 'loop_done', () => ({
      status: 'done', summary: 'loop action', results: {}, payload: {},
    }))

    const startTotal = gameTimeToTotalMinutes(gameContext.getContext().time)
    const start = attempt({
      actorId: PLAYER,
      kind: 'event',
      summary: '起点事件',
      observers: [GIRL],
      difficulty: 10,
      facets: ['start'],
      reactionDelayMinutes: 30,
    }).event
    await gameContext.advanceTime(30)

    const factsAfterFirst = loopFacts()
    expect(factsAfterFirst).toHaveLength(1)
    const first = factsAfterFirst[0]
    expect(first.kind).toBe('touch')
    expect(first.facets).toEqual(['action', 'loop'])
    expect(first.perception.visibility).toEqual({
      type: 'witnessed',
      witnessIds: [INN, PLAYER].sort(),
    })
    expect(first.perception.difficulty).toBe(50)
    expect(first.payload).toEqual({ kindTag: 'loop' })
    expect(first.results).toMatchObject({
      actionId: 'loop_action',
      executor: 'loop_done',
      sourceEventId: start.id,
      looped: true,
      targetIds: [PLAYER],
    })
    expect(first.relatedEventIds).toEqual([start.id])
    expect(first.causality).toEqual({
      rootEventId: start.id,
      parentEventId: start.id,
      depth: 1,
      chain: [start.id],
    })
    expect(first.occurredAt).toBe(startTotal + 30)
    // 目击者（PLAYER/INN，排除 actor GIRL）感知并形成信念 + 待办
    for (const observerId of [PLAYER, INN]) {
      expect(apiSystem.callSync('observation', 'getEventKnowledge', first.id, observerId)).not.toBeNull()
      const pending = listPending({ characterId: observerId })
      expect(pending).toHaveLength(1)
      expect(pending[0]).toMatchObject({
        sourceEventId: first.id,
        targetIds: [GIRL],
        situationType: 'event',
        rootEventId: start.id,
        causalDepth: 1,
        actionId: null,
      })
    }

    // 继续推进多轮：深度到 MAX_CAUSAL_DEPTH 后不再排新待办，循环有界终止
    for (let i = 0; i < 6; i++) {
      await gameContext.advanceTime(30)
    }
    const allFacts = loopFacts()
    expect(allFacts.length).toBeGreaterThan(1)
    expect(allFacts.length).toBeLessThan(60)
    const maxDepth = Math.max(...allFacts.map(f => f.causality?.depth ?? 0))
    expect(maxDepth).toBe(MAX_CAUSAL_DEPTH + 1)
    expect(listPending()).toEqual([])
    const depths = allFacts.map(f => f.causality?.depth)
    expect(depths.every(depth => depth !== undefined && depth <= MAX_CAUSAL_DEPTH + 1)).toBe(true)
  })

  it('循环防护：同因果链冷却窗口内不再排期；链长超限拒绝排期', () => {
    const now = gameTimeToTotalMinutes(gameContext.getContext().time)
    apiSystem.callSync('event-fact', 'record', {
      id: 'root:1',
      kind: 'root',
      summary: 'root',
      actors: [{ characterId: PLAYER, role: 'actor' }],
      perception: { visibility: { type: 'public' }, difficulty: 0 },
      occurredAt: now,
    })
    apiSystem.callSync('event-fact', 'record', {
      id: 'action:cool',
      kind: 'action',
      summary: 'recent action',
      actors: [{ characterId: GIRL, role: 'actor' }],
      perception: { visibility: { type: 'private' }, difficulty: 0 },
      causality: { rootEventId: 'root:1', parentEventId: 'root:1', depth: 1, chain: ['root:1'] },
      occurredAt: now,
    })
    apiSystem.callSync('event-fact', 'record', {
      id: 'ev:cool',
      kind: 'test',
      summary: 'cool event',
      actors: [
        { characterId: PLAYER, role: 'actor' },
        { characterId: GIRL, role: 'present' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: [GIRL] }, difficulty: 10 },
      causality: { rootEventId: 'root:1', parentEventId: 'root:1', depth: 1, chain: ['root:1'] },
      occurredAt: now,
    })
    const cooled = apiSystem.callSync('interaction', 'ingest', {
      eventId: 'ev:cool',
      observers: [GIRL],
      reactionDelayMinutes: REACTION_COOLDOWN_MINUTES - 1,
    }) as InteractionAttemptResult
    expect(cooled.perceivedBy).toEqual([GIRL])
    expect(cooled.scheduledReactionIds).toEqual([])
    expect(listPending({ characterId: GIRL })).toEqual([])

    // 链长超限：即使没有冷却也拒绝
    const longChain = Array.from({ length: MAX_CAUSAL_CHAIN }, (_, i) => `e${i}`)
    apiSystem.callSync('event-fact', 'record', {
      id: 'ev:chain',
      kind: 'test',
      summary: 'long chain',
      actors: [
        { characterId: PLAYER, role: 'actor' },
        { characterId: GIRL, role: 'present' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: [GIRL] }, difficulty: 10 },
      causality: {
        rootEventId: 'e0',
        parentEventId: longChain[longChain.length - 1],
        depth: 2,
        chain: longChain,
      },
      occurredAt: now,
    })
    const chained = apiSystem.callSync('interaction', 'ingest', {
      eventId: 'ev:chain',
      observers: [GIRL],
      reactionDelayMinutes: 30,
    }) as InteractionAttemptResult
    expect(chained.perceivedBy).toEqual([GIRL])
    expect(chained.scheduledReactionIds).toEqual([])

    // 深度超限
    for (const [id, depth] of [['ev:deep', MAX_CAUSAL_DEPTH + 2]] as const) {
      apiSystem.callSync('event-fact', 'record', {
        id,
        kind: 'test',
        summary: 'deep',
        actors: [
          { characterId: PLAYER, role: 'actor' },
          { characterId: INN, role: 'present' },
        ],
        perception: { visibility: { type: 'witnessed', witnessIds: [INN] }, difficulty: 10 },
        causality: { rootEventId: 'root:deep', parentEventId: 'p', depth, chain: ['root:deep', 'p'] },
        occurredAt: now,
      })
      const deep = apiSystem.callSync('interaction', 'ingest', {
        eventId: id, observers: [INN], reactionDelayMinutes: 30,
      }) as InteractionAttemptResult
      expect(deep.perceivedBy).toEqual([INN])
      expect(deep.scheduledReactionIds).toEqual([])
    }
  })

  it('interaction.ingest：外部事件事实经感知/信念/排期进入后台；校验错误明确', () => {
    const event = apiSystem.callSync('event-fact', 'record', {
      id: 'ingest:1',
      kind: 'discovery',
      summary: '记录的事件',
      actors: [
        { characterId: PLAYER, role: 'actor', intent: 'intentional' },
        { characterId: GIRL, role: 'present' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: [GIRL] }, difficulty: 20 },
      facets: ['exposure'],
      payload: { claim: { content: '传闻', truth: 'false' } },
      occurredAt: gameTimeToTotalMinutes(gameContext.getContext().time),
    }) as EventFact
    const result = apiSystem.callSync('interaction', 'ingest', {
      eventId: event.id,
      observers: [GIRL],
      reactionDelayMinutes: 15,
    }) as InteractionAttemptResult
    expect(result.perceivedBy).toEqual([GIRL])
    expect(result.scheduledReactionIds).toHaveLength(1)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', event.id, GIRL)).toMatchObject({
      level: 'believe', basis: 'witness', source: event.id,
    })
    expect(apiSystem.callSync('proposition', 'getKnower', `claim:${event.id}`, GIRL)).toMatchObject({
      level: 'believe', basis: 'told', source: event.id,
    })
    const pending = listPending({ characterId: GIRL })[0]
    expect(pending).toMatchObject({
      sourceEventId: event.id,
      targetIds: [PLAYER],
      situationType: 'event',
      reactionDelayMinutes: 15,
      causalDepth: 0,
    })
    expect(() => apiSystem.callSync('interaction', 'ingest', null)).toThrow('interaction.ingest: input 必须是对象')
    expect(() => apiSystem.callSync('interaction', 'ingest', { eventId: '' })).toThrow('eventId 必须是非空字符串')
    expect(() => apiSystem.callSync('interaction', 'ingest', { eventId: 'missing' })).toThrow("情境事件 'missing' 不存在")
    expect(() => apiSystem.callSync('interaction', 'ingest', { eventId: event.id, observers: ['ghost'] })).toThrow("观察者 'ghost' 不存在")
    expect(() => apiSystem.callSync('interaction', 'ingest', { eventId: event.id, situationType: 'bad' })).toThrow('situationType')
  })

  it('真实默认规则包 + evidence/leverage provider：威胁/把柄规则按 leverage 派生字段评分', () => {
    // 命题与证据：女孩持有针对玩家的照片证据，玩家完全相信
    apiSystem.callSync('proposition', 'upsert', {
      id: 'p_rec',
      content: '玩家做了某件丑事',
      truth: 'true',
      knowers: { [PLAYER]: { level: 'certain', basis: 'witness' } },
    })
    apiSystem.callSync('evidence', 'record', {
      kind: 'photo',
      summary: '照片',
      propositionId: 'p_rec',
      holderIds: [GIRL],
      targetIds: [PLAYER],
      strength: 80,
    })
    expect(apiSystem.callSync('evidence', 'getLeverage', GIRL, PLAYER)).toMatchObject({
      total: 80, proof: 80, exposure: 100,
    })
    // 玩家作为被威胁方（subject）感知到女孩（counterpart）的威胁：incoming = girl→player 的 leverage
    const event = attempt({
      actorId: GIRL,
      kind: 'threat',
      summary: '女孩威胁玩家',
      observers: [PLAYER],
      difficulty: 10,
      facets: ['threat', 'coercion'],
      threat: { demand: '照我说的做', credibility: 80 },
    }).event
    const decision = decide({
      situation: { type: 'threat', eventId: event.id },
      characterId: PLAYER,
      counterpartIds: [GIRL],
    })
    const ids = decision.options.map(o => o.actionId)
    expect(ids).toEqual(expect.arrayContaining(['threat_comply', 'leverage_comply', 'leverage_defy']))
    const comply = decision.options.find(o => o.actionId === 'leverage_comply')!
    expect(comply.available).toBe(true)
    const totalTerm = comply.breakdown.terms.find(t => t.source === 'leverage.incomingTotal')
    expect(totalTerm).toMatchObject({
      source: 'leverage.incomingTotal',
      value: 80,
      normalized: 0.8,
      contribution: 48,
      skipped: null,
    })
    expect(comply.evidence.some(line => line.includes('leverage.incomingTotal=80 norm=0.8'))).toBe(true)
    // 欺骗情境：claim_truths=false 命中 deception 域包
    const deceptionEvent = attempt({
      actorId: GIRL,
      kind: 'claim',
      summary: '女孩撒谎',
      observers: [PLAYER],
      difficulty: 10,
      facets: ['deception'],
      deception: { content: '这是真的', truth: 'false' },
    }).event
    const deceptionDecision = decide({
      situation: { type: 'deception', eventId: deceptionEvent.id },
      characterId: PLAYER,
      counterpartIds: [GIRL],
    })
    expect(deceptionDecision.options.map(o => o.actionId)).toEqual(expect.arrayContaining([
      'deception_believe', 'deception_doubt', 'deception_verify',
    ]))
  })

  it('h-core 真实入口：interaction_attempt 效果参数（selected 目标）只记录事实/信念/待办，不写目标关系', async () => {
    // 指令数据接入代表性触摸/亲吻入口
    const obscenity = readFileSync('src/plugins/native-instructions/data/default/instructions/obscenity.toml', 'utf8')
    for (const marker of ['instruction:touch_head', 'instruction:touch_breast', 'instruction:touch_buttocks']) {
      const block = obscenity.slice(obscenity.lastIndexOf('[[instructions]]', obscenity.indexOf(marker)), obscenity.indexOf(marker) + 400)
      expect(block).toContain('type = "interaction_attempt"')
    }
    const kissIndex = obscenity.indexOf('id = "kiss"')
    expect(obscenity.slice(kissIndex, kissIndex + 2400)).toContain('type = "interaction_attempt"')

    pinChar(INN, 'prison_cell_1')
    const girlBefore = JSON.stringify(entitySystem.get('character', GIRL))
    const playerBefore = JSON.stringify(entitySystem.get('character', PLAYER))
    const ctx = {
      sourceId: PLAYER,
      uiStore: {
        selectedCharacterId: GIRL,
        selectCharacter: () => {},
        setActivePanel: () => {},
        clearSelection: () => {},
      },
      _targetIds: [GIRL],
    }
    await apiSystem.call('effect-system', 'execute', [{
      type: 'interaction_attempt',
      params: {
        kind: 'touch',
        summary: '玩家抚摸目标的胸部。',
        facets: ['touch', 'sexual', 'obscenity'],
        difficulty: 50,
        reactionDelayMinutes: 30,
        intent: 'intentional',
        target: 'selected',
      },
    }], ctx)
    const facts = listEventFacts({ kind: 'touch' })
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({
      kind: 'touch',
      summary: '玩家抚摸目标的胸部。',
      actors: [
        { characterId: PLAYER, role: 'actor', intent: 'intentional' },
        { characterId: GIRL, role: 'target' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: [GIRL] }, difficulty: 50 },
      facets: ['touch', 'sexual', 'obscenity'],
    })
    expect(listPending({ characterId: GIRL })).toHaveLength(1)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', facts[0].id, GIRL)).not.toBeNull()
    // 交互入口不写角色实体关系/状态
    expect(JSON.stringify(entitySystem.get('character', GIRL))).toBe(girlBefore)
    expect(JSON.stringify(entitySystem.get('character', PLAYER))).toBe(playerBefore)
  })

  it('存档往返：事实/命题/证据/响应状态/待办经 provider 序列化恢复后续跑', async () => {
    apiSystem.callSync('proposition', 'upsert', { id: 'p_save', content: '存档命题', truth: 'true' })
    apiSystem.callSync('evidence', 'record', {
      id: 'ev_save', kind: 'note', summary: '纸条', holderIds: [GIRL], strength: 60,
    })
    apiSystem.callSync('response', 'setState', {
      characterId: GIRL, targetId: PLAYER, sourceEventId: 'ev:1',
      pain: 10, comfort: 50, arousal: 30,
      acceptance: 'accept', selfAwareness: 'recognized', externalDisplay: 'hint',
    })
    const result = attempt({
      actorId: PLAYER, kind: 'exposure', summary: '公开事件', observers: [GIRL],
      difficulty: 10, facets: ['exposure'], reactionDelayMinutes: 30,
    })
    const ids = [
      'event-fact-system', 'proposition-system', 'interaction-system',
      'evidence-system', 'response-system',
    ]
    const providers = getGameStateProviders()
    const snapshot: Record<string, unknown> = {}
    for (const id of ids) {
      const provider = providers.find(p => p.id === id)!
      snapshot[id] = JSON.parse(JSON.stringify(provider.serialize()))
      expect(snapshot[id]).toBeTruthy()
    }
    expect(snapshot['interaction-system']).toMatchObject({
      pending: [expect.objectContaining({ targetIds: [PLAYER], rootEventId: result.event.id })],
    })
    clearEventFacts()
    clearPropositions()
    clearEvidence()
    clearResponseStates()
    clearPending()
    for (const id of ids) {
      providers.find(p => p.id === id)!.restore(snapshot[id] as Record<string, any>)
    }
    expect(apiSystem.callSync('event-fact', 'get', result.event.id)).not.toBeNull()
    expect(apiSystem.callSync('proposition', 'get', 'p_save')).not.toBeNull()
    expect(apiSystem.callSync('evidence', 'get', 'ev_save')).not.toBeNull()
    expect(apiSystem.callSync('response', 'getState', GIRL, PLAYER)).toMatchObject({ pain: 10 })
    expect(listPending({ characterId: GIRL })).toHaveLength(1)
    // 读档后继续推进时间：待办仍会执行并形成行动事实
    await gameContext.advanceTime(30)
    expect(actionFacts().length).toBeGreaterThan(0)
  })
})
