import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { bootTestPlugins } from '../../utils/test-helpers'

const PLAYER = 'player'
const spawnedIds = (): string[] =>
  entitySystem.getAll('character')
    .map((c: any) => c.id as string)
    .filter(id => id.startsWith('npc_town_square_'))

async function emitPlayerTravelArrival(): Promise<void> {
  await eventBus.emit('map:arrived', {
    actorId: PLAYER,
    from: 'tavern',
    to: 'town_square',
    method: 'travel',
    reason: 'eta',
    occurredAt: 0,
  })
}

describe('npc spawns on map:arrived', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  beforeEach(() => {
    errorReporter.clear()
    for (const id of spawnedIds()) entitySystem.unregister('character', id)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('玩家旅行到达触发路人生成，经 map.placeActor 落位且不污染模板数据', async () => {
    const mod = modLoader.getMod() as any
    const templates = mod.entities.get('__templates_character__')
    const templateBefore = JSON.parse(JSON.stringify(templates.get('base-human')))
    const callSpy = vi.spyOn(apiSystem, 'call')

    await emitPlayerTravelArrival()

    const ids = spawnedIds()
    expect(ids.length).toBeGreaterThan(0)
    const npcId = ids[ids.length - 1]
    const npc = entitySystem.get('character', npcId) as any
    expect(npc.current_location).toBe('town_square')
    expect(npc.travel).toBeNull()
    expect(callSpy.mock.calls.some(([ns, method, arg]) =>
      ns === 'map' && method === 'placeActor'
      && arg?.actorId === npcId && arg?.target === 'town_square' && arg?.reason === 'npc_spawn',
    )).toBe(true)

    const templateAfter = templates.get('base-human')
    expect(templateAfter.current_location).toBeUndefined()
    expect(templateAfter.travel).toBeUndefined()
    expect(JSON.parse(JSON.stringify(templateAfter))).toEqual(templateBefore)
  })

  it('placeActor 失败时回滚已注册角色并报告 error', async () => {
    const originalCall = apiSystem.call.bind(apiSystem)
    vi.spyOn(apiSystem, 'call').mockImplementation(async (namespace: string, method: string, ...args: any[]) => {
      if (namespace === 'map' && method === 'placeActor') {
        return { ok: false, reason: 'invalid_target' }
      }
      return originalCall(namespace, method, ...args)
    })
    const before = new Set(entitySystem.getAll('character').map((c: any) => c.id))

    await emitPlayerTravelArrival()

    const added = entitySystem.getAll('character')
      .map((c: any) => c.id as string)
      .filter(id => !before.has(id))
    expect(added).toEqual([])
    expect(errorReporter.getErrors().some(e =>
      e.severity === 'error' && e.source === 'npc-ai-system'
      && e.message.includes('invalid_target'),
    )).toBe(true)
  })

  it('非玩家或非旅行/传送到达不触发生成', async () => {
    const callSpy = vi.spyOn(apiSystem, 'call')
    await eventBus.emit('map:arrived', {
      actorId: 'innkeeper', from: 'tavern', to: 'town_square',
      method: 'travel', reason: 'eta', occurredAt: 0,
    })
    await eventBus.emit('map:arrived', {
      actorId: PLAYER, from: 'tavern', to: 'town_square',
      method: 'cancel', reason: 'cancel', occurredAt: 0,
    })
    expect(spawnedIds()).toEqual([])
    expect(callSpy.mock.calls.some(([ns, method]) => ns === 'map' && method === 'placeActor')).toBe(false)
  })
})
