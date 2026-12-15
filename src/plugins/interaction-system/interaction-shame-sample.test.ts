import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { bootTestPlugins } from '../../utils/test-helpers'
import { clearEventFacts } from '../event-fact-system/store'
import { clearPropositions } from '../proposition-system/store'
import { clearPending } from './state'
import { loadInteractionDefinitions } from './load'
import type { InteractionDecision, InteractionDefinitions } from './types'

const PLAYER = 'player'
const GIRL = 'test_girl'
const DEFAULT_PATH = '/src/plugins/interaction-system/data/default/interaction.toml'
const SAMPLE_PATH = '/mods/test-mod/definitions/interaction.toml'

function loadMergedDefinitions(): InteractionDefinitions {
  return loadInteractionDefinitions(
    {
      [DEFAULT_PATH]: readFileSync('src/plugins/interaction-system/data/default/interaction.toml', 'utf8'),
      [SAMPLE_PATH]: readFileSync('src/plugins/interaction-system/data/samples/shame.toml', 'utf8'),
    },
    'test-mod',
  )
}

function pinGirl(shame: number): void {
  const char = entitySystem.get('character', GIRL) as any
  const now = gameTimeToTotalMinutes(gameContext.getContext().time)
  char.current_location = 'town_square'
  char.base = { ...(char.base ?? {}) }
  char.base['观察力'] = 90
  char.base['玩乐心'] = 85
  char.base['羞耻心'] = shame
  char.base['坚定度'] = 30
  char.base['自尊心'] = 40
  char.base['倒错度'] = 60
  char.ai_behavior = { id: 'wait', type: 'wait', start_time: now, duration: 1000 }
  char.state = 'wait'
  char.current_behavior = 'wait'
}

function decide(eventId: string): InteractionDecision {
  return apiSystem.callSync('interaction', 'decide', {
    situation: { type: 'event', eventId },
    characterId: GIRL,
  }) as InteractionDecision
}

describe('交互模型 v3 羞耻样例（真实 boot 集成）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  afterAll(() => {
    clearPending()
  })

  it('低/高/负羞耻角色对同一事件得到不同行动空间、推荐与 trace，且查询无副作用', async () => {
    clearEventFacts()
    clearPropositions()
    clearPending()
    gameContext.setTime({ year: 1, month: 1, day: 1, hour: 8, minute: 0 })
    gameContext.setLocation(entitySystem.get('location', 'town_square') as never)
    const player = entitySystem.get('character', PLAYER) as any
    player.current_location = 'town_square'
    pinGirl(20)

    const original = getDefinition<InteractionDefinitions>('interaction')!
    putDefinition('interaction', loadMergedDefinitions())
    try {
      const attempt = apiSystem.callSync('interaction', 'attempt', {
        actorId: PLAYER,
        kind: 'exposure',
        summary: '玩家故意在旁人面前展示身姿。',
        observers: [GIRL],
        difficulty: 10,
        facets: ['exposure', 'sexual'],
      }) as { event: { id: string } }

      const snapshot = JSON.stringify(apiSystem.callSync('character', 'getLocation', GIRL))

      // 低羞耻：羞耻包不适用（pack when 未过 → trace.rejectedPacks），回到默认通用行动
      const low = decide(attempt.event.id)
      expect(low.options.some(o => o.actionId === 'shame_avoid')).toBe(false)
      expect(low.options.some(o => o.actionId === 'shame_flaunt')).toBe(false)
      expect(low.trace.rejectedPacks).toEqual(expect.arrayContaining([
        expect.objectContaining({ packId: 'shame_withdrawal', reason: 'guard' }),
      ]))
      expect(low.options.some(o => o.actionId === 'gossip')).toBe(true)
      expect(low.recommended).toEqual({ actionId: 'gossip', targetIds: [PLAYER] })

      // 高羞耻：回避进入行动空间并成为推荐；考虑项有归一化 breakdown
      pinGirl(85)
      const high = decide(attempt.event.id)
      const avoid = high.options.find(o => o.actionId === 'shame_avoid')
      expect(avoid).toBeDefined()
      expect(avoid!.available).toBe(true)
      expect(high.recommended).toEqual({ actionId: 'shame_avoid', targetIds: [PLAYER] })
      expect(avoid!.breakdown.terms.map(t => t.source)).toEqual([
        'trait.shame', 'dim.norm_conflict',
      ])
      expect(avoid!.breakdown.terms[0].normalized).toBeCloseTo(30 / 45)
      expect(high.options.some(o => o.actionId === 'shame_flaunt')).toBe(false)

      // 负羞耻：性质反转，羞耻反转包生效，倾向坦然展示
      pinGirl(-60)
      const beforeNegative = JSON.stringify(entitySystem.get('character', GIRL))
      const negative = decide(attempt.event.id)
      const flaunt = negative.options.find(o => o.actionId === 'shame_flaunt')
      expect(flaunt).toBeDefined()
      expect(flaunt!.available).toBe(true)
      expect(negative.recommended).toEqual({ actionId: 'shame_flaunt', targetIds: [PLAYER] })
      expect(negative.options.some(o => o.actionId === 'shame_avoid')).toBe(false)

      // 纯查询不改角色/地点
      expect(JSON.stringify(apiSystem.callSync('character', 'getLocation', GIRL))).toBe(snapshot)
      expect(JSON.stringify(entitySystem.get('character', GIRL))).toBe(beforeNegative)
    } finally {
      putDefinition('interaction', original)
    }
  })
})
