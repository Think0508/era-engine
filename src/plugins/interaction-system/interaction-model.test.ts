import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getGameStateProviders } from '../../core/save-system'
import { bootTestPlugins } from '../../utils/test-helpers'
import { clearEventFacts } from '../event-fact-system/store'
import type { EventFact } from '../event-fact-system/types'
import { clearPropositions } from '../proposition-system/store'
import { loadInteractionDefinitions } from './load'
import { clearPending, listPending } from './state'
import type {
  InteractionAppraisal,
  InteractionAttemptResult,
  InteractionDecision,
  InteractionDefinitions,
  InteractionExecuteResult,
} from './types'

const PLAYER = 'player'
const GIRL = 'test_girl'
const GUARD = 'guard'
const INN = 'innkeeper'

const GIRL_TRAITS = {
  观察力: 90,
  玩乐心: 85,
  羞耻心: 20,
  坚定度: 30,
  自尊心: 40,
  倒错度: 60,
}

const GUARD_TRAITS = {
  观察力: 90,
  玩乐心: 20,
  羞耻心: 50,
  坚定度: 90,
  自尊心: 80,
  倒错度: 30,
}

const INN_TRAITS = {
  观察力: 10,
  玩乐心: 10,
  羞耻心: 50,
  坚定度: 90,
  自尊心: 80,
  倒错度: 30,
}

let baseDefinitions: InteractionDefinitions

function defaultDefinitions(): InteractionDefinitions {
  return loadInteractionDefinitions({
    '/src/plugins/interaction-system/data/default/interaction.toml':
      readFileSync('src/plugins/interaction-system/data/default/interaction.toml', 'utf8'),
  }, 'test-mod')
}

function sceneLocation(id: string): any {
  return entitySystem.get('location', id)
}

function pinChar(id: string, location: string, traits: Record<string, number> = {}): void {
  const char = entitySystem.get('character', id) as any
  if (!char) throw new Error(`测试角色不存在：${id}`)
  char.current_location = location
  for (const [key, value] of Object.entries(traits)) {
    if (!char.base) char.base = {}
    char.base[key] = value
  }
  const now = gameTimeToTotalMinutes(gameContext.getContext().time)
  char.ai_behavior = { id: 'wait', type: 'wait', start_time: now, duration: 1000 }
  char.state = 'wait'
  char.current_behavior = 'wait'
}

function pinOtherNpcs(location = 'prison_cell_1'): void {
  for (const char of entitySystem.getAll('character')) {
    const c = char as any
    if (!c?.id || c.id === PLAYER) continue
    if ([GIRL, GUARD, INN].includes(c.id)) continue
    pinChar(c.id, location)
  }
}

function resetScene(): void {
  clearEventFacts()
  clearPropositions()
  clearPending()
  narrativeLog.clear()
  errorReporter.clear()
  gameContext.setTime({ year: 1, month: 1, day: 1, hour: 8, minute: 0 })
  gameContext.setLocation(sceneLocation('town_square'))
  const player = entitySystem.get('character', PLAYER) as any
  player.current_location = 'town_square'
  pinOtherNpcs()
  for (const id of [GIRL, GUARD, INN]) {
    pinChar(id, 'town_square')
  }
  putDefinition('interaction', baseDefinitions)
}

async function attemptExposure(observers: string[], difficulty = 50): Promise<InteractionAttemptResult> {
  return await apiSystem.call('interaction', 'attempt', {
    actorId: PLAYER,
    kind: 'exposure',
    summary: '玩家故意在旁人面前展示身姿。',
    observers,
    difficulty,
    reactionDelayMinutes: 30,
    facets: ['exposure', 'sexual'],
  }) as InteractionAttemptResult
}

async function evaluateApi(input: unknown): Promise<InteractionAppraisal> {
  return await apiSystem.call('interaction', 'evaluate', input) as InteractionAppraisal
}

async function decideApi(input: unknown): Promise<InteractionDecision> {
  return await apiSystem.call('interaction', 'decide', input) as InteractionDecision
}

async function executeApi(input: unknown): Promise<InteractionExecuteResult> {
  return await apiSystem.call('interaction', 'execute', input) as InteractionExecuteResult
}

function actionFacts(): EventFact[] {
  return apiSystem.callSync('event-fact', 'list', { kind: 'action' }) as EventFact[]
}

function reactionNarrations(): string[] {
  return narrativeLog
    .getEntries()
    .map(entry => entry.text)
    .filter(text => text.includes('刚才的事') || text.includes('你听说了吗'))
}

function snapshotProviders(): Record<string, unknown> {
  const providers = getGameStateProviders()
  const out: Record<string, unknown> = {}
  for (const id of ['event-fact-system', 'proposition-system', 'interaction-system']) {
    const provider = providers.find(p => p.id === id)
    if (!provider) throw new Error(`缺少 provider '${id}'`)
    out[id] = JSON.parse(JSON.stringify(provider.serialize()))
  }
  return out
}

describe('interaction-model 可调用 API（真实 boot 集成）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    baseDefinitions = defaultDefinitions()
  })

  beforeEach(() => {
    resetScene()
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(GUARD, 'prison_cell_1', GUARD_TRAITS)
    pinChar(INN, 'town_square', INN_TRAITS)
  })

  afterAll(() => {
    clearPending()
  })

  it('evaluate/decide 是纯查询：不改事实/命题/待办且重复调用结果一致', async () => {
    const attempt = await attemptExposure([GIRL], 50)
    const input = {
      situation: { type: 'event', eventId: attempt.event.id },
      characterId: GIRL,
    }
    const before = snapshotProviders()
    const narrationsBefore = narrativeLog.getEntries().length

    const appraisal = await evaluateApi(input)
    const decision = await decideApi(input)
    const decisionAgain = await decideApi(input)

    expect(snapshotProviders()).toEqual(before)
    expect(narrativeLog.getEntries().length).toBe(narrationsBefore)
    expect(decisionAgain).toEqual(decision)

    expect(appraisal.situation).toEqual({ type: 'event', eventId: attempt.event.id })
    expect(appraisal.characterId).toBe(GIRL)
    expect(appraisal.known).toBe(true)
    expect(appraisal.situationSnapshot.id).toBe(attempt.event.id)
    expect(appraisal.profile.counterpartId).toBeNull()
    expect(appraisal.counterparts.map(c => c.counterpartId)).toEqual([PLAYER])
    expect(appraisal.counterparts[0].known).toBe(true)
    expect(appraisal.profile.situationId).toBe(attempt.event.id)
    expect(appraisal.profile.dimensions).toBeTypeOf('object')
    expect(appraisal.profile.evidence.length).toBeGreaterThan(0)

    expect(decision.appraisal).toEqual(appraisal)
    expect(decision.recommended).toEqual({ actionId: 'gossip', targetIds: [PLAYER] })
    const gossip = decision.options.find(option => option.actionId === 'gossip')!
    const confront = decision.options.find(option => option.actionId === 'confront')!
    expect(gossip.rulePackId).toBe('default')
    expect(gossip.available).toBe(true)
    expect(gossip.targetIds).toEqual([PLAYER])
    expect(gossip.targets).toHaveLength(1)
    expect(gossip.resultKeys).toEqual(['gossip_share'])
    expect(gossip.narrative).toEqual({
      event: 'interaction:reaction',
      params: ['actionId', 'actionLabel', 'sourceEventId', 'outcomeEventId'],
    })
    expect(confront.available).toBe(true)
    expect(decision.trace.missingContexts).toEqual([])

    const sum = gossip.breakdown.base
      + gossip.breakdown.terms.reduce((total, term) => total + term.contribution, 0)
    expect(gossip.score).toBe(
      Math.min(100, Math.max(0, Math.round((sum + gossip.breakdown.addTotal) * gossip.breakdown.mulProduct))),
    )
    expect(gossip.breakdown.rawScore).toBeCloseTo(sum, 10)
  })

  it('execute 完成选定行动：记录行动事实、回显结果键、按玩家可见性叙事并消费既有待办', async () => {
    const attempt = await attemptExposure([GIRL], 50)
    const result = await executeApi({
      situation: { type: 'event', eventId: attempt.event.id },
      characterId: GIRL,
      actionId: 'gossip',
    })
    expect(result.status).toBe('done')
    if (result.status !== 'done') return
    expect(result.actionId).toBe('gossip')
    expect(result.targetIds).toEqual([INN])
    expect(result.actionEvent.kind).toBe('action')
    expect(result.actionEvent.actors).toEqual([
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
      { characterId: INN, role: 'target' },
    ])
    expect(result.actionEvent.results).toMatchObject({
      actionId: 'gossip',
      executor: 'share_information',
      sourceEventId: attempt.event.id,
      resultKeys: ['gossip_share'],
      recipientId: INN,
    })
    expect(result.actionEvent.causality).toEqual({
      rootEventId: attempt.event.id,
      parentEventId: attempt.event.id,
      depth: 1,
      chain: [attempt.event.id],
    })
    expect(reactionNarrations().some(text => text.includes('你听说了吗'))).toBe(true)
    expect(listPending({ characterId: GIRL, sourceEventId: attempt.event.id })).toEqual([])
    expect(listPending({ characterId: INN, sourceEventId: attempt.event.id })).toHaveLength(1)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', attempt.event.id, INN)).toMatchObject({
      level: 'believe',
      basis: 'told',
    })
  })

  it('execute 需要等待时落为既定 actionId 的 pending，之后相遇完成', async () => {
    const attempt = await attemptExposure([GIRL], 50)
    await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(actionFacts()).toEqual([])

    const waiting = await executeApi({
      situation: { type: 'event', eventId: attempt.event.id },
      characterId: GIRL,
      actionId: 'confront',
    })
    expect(waiting.status).toBe('waiting')
    if (waiting.status !== 'waiting') return
    expect(waiting.targetIds).toEqual([PLAYER])
    expect(waiting.pending.actionId).toBe('confront')
    expect(waiting.pending.characterId).toBe(GIRL)
    expect(waiting.pending.sourceEventId).toBe(attempt.event.id)
    expect(waiting.pending.targetIds).toEqual([PLAYER])
    expect(waiting.pending.situationType).toBe('event')
    expect(waiting.pending.rootEventId).toBe(attempt.event.id)
    expect(waiting.pending.causalDepth).toBe(0)
    const pending = listPending({ characterId: GIRL, sourceEventId: attempt.event.id })
    expect(pending).toHaveLength(1)
    expect(pending[0].actionId).toBe('confront')
    expect(actionFacts()).toEqual([])

    await apiSystem.call('map', 'movePlayer', { target: 'town_square' })
    const facts = actionFacts()
    expect(facts).toHaveLength(1)
    expect(facts[0].actors).toEqual([
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
      { characterId: PLAYER, role: 'target' },
    ])
    expect(facts[0].results).toMatchObject({
      actionId: 'confront',
      executor: 'wait_for_target',
      sourceEventId: attempt.event.id,
      resultKeys: ['confrontation'],
    })
    expect(listPending({ characterId: GIRL, sourceEventId: attempt.event.id })).toEqual([])
    expect(reactionNarrations().some(text => text.includes('刚才的事'))).toBe(true)
  })

  it('plugins_loaded 运行期引用校验：未注册执行器/未声明叙事事件/未注册上下文提供者报错', async () => {
    const original = baseDefinitions
    errorReporter.clear()
    putDefinition('interaction', {
      schemaVersion: 3,
      rulePacks: {
        bad: {
          situations: ['event'],
          actions: {
            a: { executor: 'missing_exec' },
            b: { executor: 'wait_for_target', narrativeEvent: 'nope:event' },
            c: { executor: 'share_information', context: { 'missing_provider.f': 1 } },
          },
        },
      },
    })
    try {
      await eventBus.emit('game:plugins_loaded', {})
      const messages = errorReporter
        .getErrorsBySource('interaction-system')
        .map(report => report.message)
      expect(messages).toContain("interaction: 规则包 'bad' 的行动 'a' 引用了未注册执行器 'missing_exec'")
      expect(messages).toContain("interaction: 规则包 'bad' 的行动 'b' 引用了未声明的叙事事件 'nope:event'")
      expect(messages).toContain(
        "interaction: 规则包 'bad' 的行动 'c' 引用了未注册的上下文提供者 'missing_provider'（'missing_provider.f'）",
      )
    } finally {
      putDefinition('interaction', original)
      errorReporter.clear()
    }
  })

  it('execute 校验信念、行动空间与可用性，并支持 cancel 结果', async () => {
    const unperceived = await attemptExposure([GIRL], 100)
    await expect(
      executeApi({
        situation: { type: 'event', eventId: unperceived.event.id },
        characterId: GIRL,
        actionId: 'confront',
      }),
    ).rejects.toThrow(`interaction.execute: 角色 '${GIRL}' 尚未知晓情境事件 '${unperceived.event.id}'，不能据此行动`)

    resetScene()
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(INN, 'town_square', INN_TRAITS)
    const attempt = await attemptExposure([GIRL], 50)
    const situation = { type: 'event', eventId: attempt.event.id }

    await expect(
      executeApi({ situation, characterId: GIRL, actionId: 'nope' }),
    ).rejects.toThrow(`interaction.execute: 行动 'nope' 不在情境事件 '${attempt.event.id}' 的行动空间中`)
    await expect(
      executeApi({ situation: { type: 'event', eventId: 'nope:1' }, characterId: GIRL, actionId: 'confront' }),
    ).rejects.toThrow("interaction.execute: 情境事件 'nope:1' 不存在")
    await expect(
      executeApi({ situation, characterId: GIRL }),
    ).rejects.toThrow('interaction.execute: actionId 必须是非空字符串')
    await expect(
      executeApi({ situation, characterId: GIRL, actionId: 'confront', targetIds: [GIRL] }),
    ).rejects.toThrow('interaction.execute: targetIds 不能包含 characterId 自身')

    const original = baseDefinitions
    try {
      putDefinition('interaction', {
        ...original,
        rulePacks: {
          default: {
            ...original.rulePacks.default,
            actions: {
              ...original.rulePacks.default.actions,
              blocked_action: {
                label: '门槛太高',
                executor: 'wait_for_target',
                base: 0,
                threshold: 100,
              },
              cancel_action: {
                label: '主动取消',
                executor: 'test_cancel_executor',
                base: 100,
                threshold: 0,
              },
            },
          },
        },
      })
      await apiSystem.call('interaction', 'registerExecutor', 'test_cancel_executor', () => ({
        status: 'cancel',
      }))
      await expect(
        executeApi({ situation, characterId: GIRL, actionId: 'blocked_action' }),
      ).rejects.toThrow("interaction.execute: 行动 'blocked_action' 当前不可用（score=0 < threshold=100）")
      const cancelled = await executeApi({ situation, characterId: GIRL, actionId: 'cancel_action' })
      expect(cancelled).toEqual({ status: 'cancelled', actionId: 'cancel_action', targetIds: [PLAYER] })
      expect(actionFacts()).toEqual([])
    } finally {
      putDefinition('interaction', original)
    }
  })

  it('attempt 结构化 claim/offer/threat/deception payload：写入 event.payload 与命题真值/证据，仅感知者形成 told 信念', async () => {
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(INN, 'town_square', { ...INN_TRAITS, 观察力: 90 })
    const attempt = await apiSystem.call('interaction', 'attempt', {
      actorId: PLAYER,
      kind: 'threat',
      summary: '玩家威胁小师妹。',
      observers: [GIRL, INN],
      difficulty: 50,
      facets: ['threat', 'coercion'],
      claim: { content: '我手里有你的把柄', truth: 'false', evidenceRefs: ['evidence:1'] },
      threat: { demand: '答应我一件事', credibility: 70, evidenceIds: ['evidence:1'] },
      offer: { content: '事成之后有好处', value: 30 },
      deception: { propositionId: 'deception:1', content: '这就是证据', truth: 'false' },
    }) as InteractionAttemptResult
    expect(attempt.event.payload).toMatchObject({
      claim: {
        content: '我手里有你的把柄',
        truth: 'false',
        evidenceRefs: ['evidence:1'],
      },
      threat: { demand: '答应我一件事', credibility: 70, evidenceIds: ['evidence:1'] },
      offer: { content: '事成之后有好处', value: 30 },
      deception: { propositionId: 'deception:1', content: '这就是证据', truth: 'false', evidenceRefs: [] },
    })
    const prop = apiSystem.callSync('proposition', 'get', `claim:${attempt.event.id}`) as any
    expect(prop).toMatchObject({
      category: 'claim',
      truth: 'false',
      source: attempt.event.id,
      evidenceRefs: ['evidence:1'],
    })
    expect(apiSystem.callSync('proposition', 'get', 'deception:1')).toMatchObject({
      category: 'deception',
      truth: 'false',
      source: attempt.event.id,
    })
    expect(apiSystem.callSync('proposition', 'getKnower', `claim:${attempt.event.id}`, GIRL)).toMatchObject({
      level: 'believe',
      basis: 'told',
      source: attempt.event.id,
      evidenceRefs: ['evidence:1'],
    })
    expect(attempt.perceivedBy.sort()).toEqual([GIRL, INN].sort())
    expect(listPending({ sourceEventId: attempt.event.id })).toHaveLength(2)
  })
  it('旅行中 current_location=null 的玩家不会成为同地点观察者', async () => {
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    const player = entitySystem.get('character', PLAYER) as any
    player.current_location = null
    player.travel = {
      id: 'travel:test', origin: 'town_square', destination: 'tavern',
      route: ['town_square_tavern:forward'], startedAt: 0, arriveAt: 10,
    }
    try {
      const attempt = await apiSystem.call('interaction', 'attempt', {
        actorId: GIRL,
        kind: 'exposure',
        summary: '她在城镇广场做出了引人注意的举动。',
        difficulty: 50,
        reactionDelayMinutes: 30,
        facets: ['exposure'],
      }) as InteractionAttemptResult
      expect(attempt.event.actors.some((a: any) => a.characterId === PLAYER)).toBe(false)
    } finally {
      player.travel = null
    }
  })

})
