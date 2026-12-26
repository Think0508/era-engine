import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { commandExecutor } from '../../core/command-executor'
import { putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getGameStateProviders } from '../../core/save-system'
import { bootTestPlugins, makeTestExecCtx } from '../../utils/test-helpers'
import { clearEventFacts } from '../event-fact-system/store'
import type { EventFact } from '../event-fact-system/types'
import { clearPropositions } from '../proposition-system/store'
import { loadInteractionDefinitions } from './load'
import { clearPending, listPending } from './state'
import type { InteractionAttemptResult, InteractionDefinitions, PendingReaction } from './types'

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

async function movePlayer(targetLocationId: string): Promise<void> {
  await apiSystem.call('map', 'movePlayer', { target: targetLocationId })
}

function actionFacts(): EventFact[] {
  return (apiSystem.callSync('event-fact', 'list', { kind: 'action' }) as EventFact[])
}

function reactionNarrations(): string[] {
  return narrativeLog
    .getEntries()
    .map(entry => entry.text)
    .filter(text => text.includes('刚才的事') || text.includes('你听说了吗'))
}

async function providerSnapshot(ids: string[]): Promise<Record<string, unknown>> {
  const providers = getGameStateProviders()
  const out: Record<string, unknown> = {}
  for (const id of ids) {
    const provider = providers.find(p => p.id === id)
    if (!provider) throw new Error(`缺少 provider '${id}'`)
    out[id] = JSON.parse(JSON.stringify(provider.serialize()))
  }
  return out
}

function restoreProviders(snapshot: Record<string, unknown>): void {
  const providers = getGameStateProviders()
  for (const [id, data] of Object.entries(snapshot)) {
    const provider = providers.find(p => p.id === id)
    if (!provider) throw new Error(`缺少 provider '${id}'`)
    provider.restore(data as Record<string, any>)
  }
}

describe('interaction-system 时间驱动后台交互（集成）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    baseDefinitions = defaultDefinitions()
  })

  beforeEach(() => {
    resetScene()
  })

  afterAll(() => {
    clearPending()
  })

  it('感知门控：在场不等于知道；未注意到者无信念、无待办反应', async () => {
    pinChar(GIRL, 'town_square', { ...GIRL_TRAITS, 观察力: 0 })
    pinChar(GUARD, 'town_square', { ...GUARD_TRAITS, 观察力: 10 })
    pinChar(INN, 'town_square', INN_TRAITS)

    const result = await attemptExposure([GIRL, GUARD, INN], 60)
    expect(result.event.kind).toBe('exposure')
    expect(result.event.perception.visibility.type).toBe('witnessed')
    expect(result.perceivedBy).toEqual([])
    expect(result.scheduledReactionIds).toEqual([])
    expect(listPending()).toEqual([])
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, GIRL)).toBeNull()
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, GUARD)).toBeNull()
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, INN)).toBeNull()

    await gameContext.advanceTime(90)
    expect(actionFacts()).toEqual([])
    expect(reactionNarrations()).toEqual([])
  })

  it('后台自主运转：玩家离开后 NPC 按特质分叉反应，告知他人并在玩家回来时自然反馈', async () => {
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(GUARD, 'town_square', GUARD_TRAITS)
    pinChar(INN, 'town_square', INN_TRAITS)

    const result = await attemptExposure([GIRL, GUARD, INN], 50)
    expect(result.perceivedBy.sort()).toEqual([GUARD, GIRL].sort())
    expect(result.scheduledReactionIds).toHaveLength(2)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, INN)).toBeNull()
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, GIRL)?.level).toBe('believe')
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, GUARD)?.basis).toBe('witness')

    await movePlayer('tavern')
    narrativeLog.clear()
    await gameContext.advanceTime(25)

    const girlAction = actionFacts().find(f => f.results?.actionId === 'gossip')
    expect(girlAction).toBeDefined()
    expect(girlAction?.results?.recipientId).toBe(INN)
    expect(girlAction?.actors.map(a => a.characterId)).toContain(INN)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, INN)).toMatchObject({
      level: 'believe',
      basis: 'told',
    })
    expect(reactionNarrations()).toEqual([])

    const waiting = listPending()
    expect(waiting.find(p => p.characterId === GUARD)?.actionId).toBe('confront')
    expect(waiting.find(p => p.characterId === INN)?.actionId).toBeNull()
    expect(waiting.map(p => p.characterId).sort()).toEqual([GUARD, INN].sort())

    await gameContext.advanceTime(30)
    expect(reactionNarrations()).toEqual([])
    expect(listPending().map(p => p.characterId).sort()).toEqual([GUARD, INN].sort())
    expect(listPending().every(p => p.actionId === 'confront')).toBe(true)

    await movePlayer('town_square')
    const texts = narrativeLog.getEntries().map(e => e.text)
    expect(texts.some(t => t.includes('卫兵') && t.includes('刚才的事'))).toBe(true)
    expect(texts.some(t => t.includes('酒馆老板') && t.includes('刚才的事'))).toBe(true)
    expect(listPending()).toEqual([])
    expect(actionFacts().filter(f => f.results?.actionId === 'confront')).toHaveLength(2)
    expect(apiSystem.callSync('event-fact', 'list', { kind: 'action' }).length).toBe(3)
  })

  it('读档恢复：待办反应与信念保留，读档后仍会继续后台运转', async () => {
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(GUARD, 'town_square', GUARD_TRAITS)
    pinChar(INN, 'town_square', INN_TRAITS)

    const result = await attemptExposure([GIRL, GUARD, INN], 50)
    await movePlayer('tavern')
    expect(listPending()).toHaveLength(2)

    const snapshot = await providerSnapshot([
      'event-fact-system',
      'proposition-system',
      'interaction-system',
    ])
    const pendingBefore: PendingReaction[] = listPending()
    clearEventFacts()
    clearPropositions()
    clearPending()
    restoreProviders(snapshot)

    expect(listPending()).toEqual(pendingBefore)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, GIRL)).not.toBeNull()
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, INN)).toBeNull()

    narrativeLog.clear()
    await gameContext.advanceTime(30)
    const gossip = actionFacts().find(f => f.results?.actionId === 'gossip')
    expect(gossip).toBeDefined()
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, INN)?.basis).toBe('told')
  })

  it('真实指令样例：test_exposure_attempt 通过 interaction_attempt 效果进入通用层', async () => {
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(GUARD, 'prison_cell_1', GUARD_TRAITS)
    pinChar(INN, 'prison_cell_1', INN_TRAITS)

    const ctx = makeTestExecCtx({ sourceId: PLAYER })
    await commandExecutor.execute('test_exposure_attempt', ctx)

    const exposures = apiSystem.callSync('event-fact', 'list', { kind: 'exposure' }) as EventFact[]
    expect(exposures).toHaveLength(1)
    expect(exposures[0].summary).toContain('展示身姿')
    expect(apiSystem.callSync('observation', 'getEventKnowledge', exposures[0].id, GIRL)).not.toBeNull()
    expect(listPending().map(p => p.characterId)).toEqual([GIRL])
  })

  it('领域插件可注册自定义执行器：数据定义选择它，内核统一记录行动事实与叙事', async () => {
    pinChar(GIRL, 'town_square', GUARD_TRAITS)
    pinChar(GUARD, 'prison_cell_1', GUARD_TRAITS)
    pinChar(INN, 'prison_cell_1', INN_TRAITS)

    const original = baseDefinitions
    const customDefinitions: InteractionDefinitions = {
      ...original,
      rulePacks: {
        ...original.rulePacks,
        default: {
          ...original.rulePacks.default,
          actions: {
            ...original.rulePacks.default.actions,
            custom_outcome: {
              label: '自定义结果',
              executor: 'test_custom_executor',
              base: 100,
              threshold: 0,
            },
          },
        },
      },
    }
    putDefinition('interaction', customDefinitions)

    let seen: Record<string, unknown> | null = null
    await apiSystem.call('interaction', 'registerExecutor', 'test_custom_executor', (context: any) => {
      seen = {
        actionId: context.actionId,
        actorId: context.actorId,
        targetIds: context.targetIds,
        primaryTargetId: context.primaryTargetId,
        sourceEventId: context.sourceEvent.id,
        situationType: context.situation.type,
      }
      return {
        status: 'done',
        summary: 'custom action done',
        results: { custom: true },
        narrativeParams: { customParam: 'yes' },
      }
    })

    try {
      const result = await attemptExposure([GIRL], 50)
      await gameContext.advanceTime(30)

      expect(seen).toMatchObject({
        actionId: 'custom_outcome',
        actorId: GIRL,
        targetIds: [PLAYER],
        primaryTargetId: PLAYER,
        sourceEventId: result.event.id,
        situationType: 'event',
      })
      const action = actionFacts().find(f => f.results?.sourceEventId === result.event.id)
      expect(action?.summary).toBe('custom action done')
      expect(action?.results).toMatchObject({
        actionId: 'custom_outcome',
        executor: 'test_custom_executor',
        custom: true,
      })
      expect(action?.actors).toEqual([
        { characterId: GIRL, role: 'actor', intent: 'intentional' },
        { characterId: PLAYER, role: 'target' },
      ])
    } finally {
      putDefinition('interaction', original)
    }
  })

  it('威胁/欺骗薄切片：主张写入结构化 payload 与命题真值/证据，仅注意到者形成信念并由自己的行动回应', async () => {
    pinChar(GIRL, 'town_square', GUARD_TRAITS)
    pinChar(INN, 'town_square', INN_TRAITS)
    pinChar(GUARD, 'prison_cell_1', GUARD_TRAITS)

    const result = await apiSystem.call('interaction', 'attempt', {
      actorId: PLAYER,
      kind: 'threat',
      summary: '玩家声称手里有小师妹的把柄，要她答应一件事。',
      observers: [GIRL, INN],
      difficulty: 50,
      reactionDelayMinutes: 10,
      facets: ['threat', 'coercion'],
      results: { demand: '答应一件事' },
      claim: {
        content: '玩家掌握着小师妹的把柄。',
        truth: 'false',
        evidenceRefs: ['evidence:note-1'],
      },
    }) as InteractionAttemptResult

    expect(result.perceivedBy).toEqual([GIRL])
    expect(result.event.payload).toMatchObject({
      claim: {
        id: `claim:${result.event.id}`,
        truth: 'false',
        evidenceRefs: ['evidence:note-1'],
      },
    })
    expect(result.event.results?.demand).toBe('答应一件事')
    expect(apiSystem.callSync('proposition', 'get', `claim:${result.event.id}`)).toMatchObject({
      truth: 'false',
      category: 'claim',
      source: result.event.id,
      evidenceRefs: ['evidence:note-1'],
    })
    expect(apiSystem.callSync('proposition', 'getKnower', `claim:${result.event.id}`, GIRL)).toMatchObject({
      level: 'believe',
      basis: 'told',
      evidenceRefs: ['evidence:note-1'],
    })
    expect(apiSystem.callSync('observation', 'getEventKnowledge', result.event.id, INN)).toBeNull()
    expect(apiSystem.callSync('proposition', 'getKnower', `claim:${result.event.id}`, INN)).toBeNull()

    await gameContext.advanceTime(10)
    const response = actionFacts().find(f => f.results?.sourceEventId === result.event.id)
    expect(response?.results?.actionId).toBe('confront')
    expect(response?.actors).toEqual([
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
      { characterId: PLAYER, role: 'target' },
    ])
    expect(listPending({ sourceEventId: result.event.id })).toEqual([])
  })

  it('负载层：只处理有到期待办的角色，不为无关 NPC 生成反应', async () => {
    pinChar(GIRL, 'town_square', GIRL_TRAITS)
    pinChar(INN, 'town_square', INN_TRAITS)
    pinChar(GUARD, 'prison_cell_1', GUARD_TRAITS)
    pinOtherNpcs('prison_cell_1')

    const result = await attemptExposure([GIRL], 50)
    expect(result.scheduledReactionIds).toHaveLength(1)
    await movePlayer('tavern')
    await gameContext.advanceTime(30)
    expect(actionFacts()).toHaveLength(1)
    expect(listPending().map(p => p.characterId)).toEqual([INN])
    for (const id of [GUARD]) {
      expect(listPending({ characterId: id })).toEqual([])
    }
  })

  it('负载层：批量到期反应按确定性顺序处理，时间推进开销有界', async () => {
    pinChar(GIRL, 'town_square', GUARD_TRAITS)
    pinChar(GUARD, 'town_square', GUARD_TRAITS)
    pinChar(INN, 'prison_cell_1', INN_TRAITS)
    pinOtherNpcs('prison_cell_1')

    for (let i = 0; i < 50; i++) {
      await attemptExposure([GIRL, GUARD], 50)
    }
    expect(listPending()).toHaveLength(100)

    await movePlayer('tavern')
    narrativeLog.clear()
    const started = performance.now()
    await gameContext.advanceTime(25)
    const elapsed = performance.now() - started

    const pending = listPending()
    expect(pending).toHaveLength(100)
    expect(pending.every(p => p.actionId === 'confront')).toBe(true)
    expect(narrativeLog.getEntries().some(e => e.text.includes('刚才的事'))).toBe(false)
    expect(listPending({ characterId: INN })).toEqual([])
    expect(elapsed).toBeLessThan(5000)
  })
})
