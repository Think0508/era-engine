import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { setEntityAttr } from '../../core/entity-utils'
import { errorReporter } from '../../core/error-reporter'
import { gameContext } from '../../core/game-context'
import { bootTestPlugins } from '../../utils/test-helpers'
import { clearEventFacts } from '../event-fact-system/store'
import { clearPending } from '../interaction-system/state'
import { clearPropositions } from '../proposition-system/store'

const A = 'player'
const B = 'test_girl'
const C = 'innkeeper'

function setup(): void {
  for (const id of [A, B, C]) {
    const entity = entitySystem.get('character', id) as {
      current_location?: string
      sp_flag?: Record<string, unknown>
    }
    if (!entity) continue
    entity.current_location = 'town_square'
    if (entity.sp_flag) entity.sp_flag.offline = false
    setEntityAttr(entity as never, '观察力', 50)
  }
  gameContext.setLocation(entitySystem.get('location', 'town_square') as never)
}

function recordGenericEvent(id: string, difficulty = 30): void {
  apiSystem.callSync('event-fact', 'record', {
    id,
    kind: 'generic',
    summary: 'B 与 C 发生了某件值得注意的事',
    actors: [
      { characterId: B, role: 'subject', intent: 'intentional' },
      { characterId: C, role: 'partner', intent: 'intentional' },
    ],
    perception: { visibility: { type: 'public' }, difficulty },
    facets: ['generic'],
    locationId: 'town_square',
  })
}

describe('situation-awareness 通用编排', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    const bootErrors = errorReporter.getErrors().filter(item => item.severity === 'error')
    expect(bootErrors.map(item => `${item.source}: ${item.message}`)).toEqual([])
  })

  afterAll(() => {
    clearEventFacts()
    clearPropositions()
    clearPending()
  })

  beforeEach(() => {
    clearEventFacts()
    clearPropositions()
    clearPending()
    errorReporter.clear()
    setup()
  })

  it('observeEventAtLocation：同地点非参与者按观察力 vs 难度自动观察并排期待办', () => {
    recordGenericEvent('ev_observe', 30)
    const observers = apiSystem.callSync(
      'situation-awareness',
      'observeEventAtLocation',
      'ev_observe',
      'town_square',
      [B, C],
    ) as string[]
    expect(observers).toContain(A)
    const knowledge = apiSystem.callSync('observation', 'getEventKnowledge', 'ev_observe', A) as
      { level: string; basis: string } | null
    // 观察力 50 - 难度 30 = 20 → believe / witness
    expect(knowledge?.level).toBe('believe')
    expect(knowledge?.basis).toBe('witness')
    expect(apiSystem.callSync('interaction', 'listPending', { characterId: A }).length).toBeGreaterThan(0)
  })

  it('runKnowledgeDisplayPass：观察力足够者自动获得二阶知情（通用神态泄漏）', async () => {
    recordGenericEvent('ev_display', 30)
    apiSystem.callSync('observation', 'learnEvent', {
      eventId: 'ev_display',
      knowerId: A,
      basis: 'witness',
      level: 'certain',
    })
    setEntityAttr(entitySystem.get('character', B) as never, '观察力', 95)
    apiSystem.callSync('situation-awareness', 'runKnowledgeDisplayPass')
    const meta = apiSystem.callSync(
      'proposition',
      'getKnower',
      `knowledge:${A}:event:ev_display`,
      B,
    ) as { level: string; basis: string } | null
    expect(meta?.level).toBe('believe')
    expect(meta?.basis).toBe('inference')
  })

  it('仅接受 travel/teleport 到达，其他 method 不观察也不调度', async () => {
    const observed: string[] = []
    apiSystem.callSync('situation-awareness', 'registerActivitySource', {
      id: 'method_filter_source',
      listActiveAtLocation: (locationId: string) => { observed.push(locationId); return [] },
    })
    await eventBus.emit('map:arrived' as any, {
      actorId: A, from: 'town_square', to: 'tavern', method: 'bogus', reason: 'test', occurredAt: 0,
    })
    expect(observed).toEqual([])
    await eventBus.emit('map:arrived', {
      actorId: A, from: 'town_square', to: 'tavern', method: 'teleport', reason: 'test', occurredAt: 0,
    })
    expect(observed).toEqual(['tavern'])
    await new Promise(resolve => setTimeout(resolve, 0))
  })

  it('真实 movePlayer 到达触发定点观察；cancel 忽略；NPC 到达同样观察所在地活动', async () => {
    const observed: string[] = []
    apiSystem.callSync('situation-awareness', 'registerActivitySource', {
      id: 'real_arrival_source',
      listActiveAtLocation: (locationId: string) => { observed.push(locationId); return [] },
    })
    const player = entitySystem.get('character', A) as any
    player.current_location = 'town_square'
    player.travel = null
    const moved = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(moved.ok).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(observed).toEqual(['tavern'])

    observed.length = 0
    await eventBus.emit('map:arrived', {
      actorId: A, from: 'tavern', to: 'town_square', method: 'cancel', reason: 'cancel', occurredAt: 0,
    })
    expect(observed).toEqual([])

    await eventBus.emit('map:arrived', {
      actorId: C, from: 'test_girl', to: 'town_square', method: 'travel', reason: 'eta', occurredAt: 0,
    })
    expect(observed).toEqual(['town_square'])
    await new Promise(resolve => setTimeout(resolve, 0))
  })

  it('同批 N 个到达各自定点观察，全量 knowledge display 只调度一次', async () => {
    const observed: string[] = []
    apiSystem.callSync('situation-awareness', 'registerActivitySource', {
      id: 'batch_test_source',
      listActiveAtLocation: (locationId: string) => { observed.push(locationId); return [] },
    })
    const spy = vi.spyOn(apiSystem, 'callSync')
    const fullScans = () => spy.mock.calls.filter(([ns, method, filter]) => ns === 'event-fact' && method === 'list' && filter === undefined).length
    for (const actorId of ['batch_a', 'batch_b', 'batch_c']) {
      await eventBus.emit('map:arrived', {
        actorId, from: 'town_square', to: 'tavern', method: 'travel', reason: 'eta', occurredAt: 0,
      })
    }
    expect(observed).toEqual(['tavern', 'tavern', 'tavern'])
    expect(fullScans()).toBe(0)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fullScans()).toBe(1)
    for (const actorId of ['batch_d', 'batch_e']) {
      await eventBus.emit('map:arrived', {
        actorId, from: 'town_square', to: 'tavern', method: 'teleport', reason: 'story', occurredAt: 0,
      })
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fullScans()).toBe(2)
    spy.mockRestore()
  })
})
