// 注释：character-system 生命周期测试——真实插件 boot 集成（位置写入统一走 map API）
import { readFileSync } from 'node:fs'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { modLoader } from '../../core/mod-loader'

const GIRL = 'test_girl'

function nowMinutes(): number {
  return gameTimeToTotalMinutes(gameContext.getContext().time)
}

async function resetGirl(): Promise<void> {
  const girl = entitySystem.get('character', GIRL) as any
  if (!girl) return
  if (girl.sp_flag?.offline) {
    await apiSystem.call('character', 'setOnline', GIRL, 'town_square')
  }
  if (girl.travel) {
    await apiSystem.call('map', 'cancelTravel', { actorId: GIRL, atMinutes: nowMinutes(), reason: 'test_reset' })
  }
  if (girl.current_location !== 'town_square') {
    await apiSystem.call('map', 'teleport', {
      actorId: GIRL, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_reset',
    })
  }
}

describe('character lifecycle via map api', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  beforeEach(async () => {
    gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
    errorReporter.clear()
    await resetGirl()
  })

  it('初始化起始地点：玩家回退 mod.startingLocation，NPC 按 home 最高权重落位', () => {
    const player = entitySystem.get('character', 'player') as any
    expect(player.current_location).toBe('town_square')
    expect(gameContext.getContext().location?.id).toBe('town_square')
    const innkeeper = entitySystem.get('character', 'innkeeper') as any
    expect(innkeeper.current_location).toBe('tavern')
    const girl = entitySystem.get('character', GIRL) as any
    expect(girl.current_location).toBe('town_square')
  })

  it('initLocations：离线/已有位置跳过，合法 home 权重并列按 id 字典序，非法 home 跳过，无目标保持 unplaced', async () => {
    entitySystem.register('character', 'init_offline', {
      id: 'init_offline', name: '离线者', sp_flag: { offline: true },
      behavior: { home_locations: { town_square: 1 } },
    })
    entitySystem.register('character', 'init_tie', {
      id: 'init_tie', name: '并列者',
      behavior: { home_locations: { town_square: 1, tavern: 1 } },
    })
    entitySystem.register('character', 'init_invalid_home', {
      id: 'init_invalid_home', name: '非法家',
      behavior: { home_locations: { no_such_place: 10, tavern: 1 } },
    })
    entitySystem.register('character', 'init_noloc', { id: 'init_noloc', name: '无家者' })

    await apiSystem.call('character', 'initLocations')

    const offline = entitySystem.get('character', 'init_offline') as any
    const tie = entitySystem.get('character', 'init_tie') as any
    const invalid = entitySystem.get('character', 'init_invalid_home') as any
    const noloc = entitySystem.get('character', 'init_noloc') as any
    expect(offline.current_location).toBeUndefined()
    expect(tie.current_location).toBe('tavern') // tavern < town_square 字典序
    expect(invalid.current_location).toBe('tavern')
    expect(noloc.current_location).toBeUndefined()

    // 已有合法位置跳过（幂等）
    await apiSystem.call('map', 'teleport', {
      actorId: 'init_tie', target: 'town_square', atMinutes: nowMinutes(), reason: 'test',
    })
    await apiSystem.call('character', 'initLocations')
    expect(tie.current_location).toBe('town_square')
    expect(offline.current_location).toBeUndefined()
    expect(noloc.current_location).toBeUndefined()
  })

  it('setOffline 取消进行中的旅行且不进入任何地点', async () => {
    const char = entitySystem.get('character', GIRL) as any
    const at = nowMinutes()
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: GIRL, target: 'tavern', atMinutes: at, reason: 'test',
    })
    expect(started.ok).toBe(true)
    expect(char.travel).not.toBeNull()

    const arrived: any[] = []
    const sequence: string[] = []
    const arrivedHandler = (p: any) => { if (p.actorId === GIRL) arrived.push(p) }
    const offlineHandler = (p: any) => { if (p.id === GIRL) sequence.push('offline') }
    const changedHandler = (p: any) => { if (p.id === GIRL) sequence.push('changed') }
    eventBus.on('map:arrived', arrivedHandler)
    eventBus.on('character:offline', offlineHandler)
    eventBus.on('character:changed', changedHandler)
    try {
      await apiSystem.call('character', 'setOffline', GIRL, 'bagged')
    } finally {
      eventBus.off('map:arrived', arrivedHandler)
      eventBus.off('character:offline', offlineHandler)
      eventBus.off('character:changed', changedHandler)
    }
    expect(char.current_location).toBeNull()
    expect(char.travel).toBeNull()
    expect(char.sp_flag.offline).toBe(true)
    expect(arrived).toHaveLength(0)
    expect(sequence).toEqual(['offline', 'changed'])
  })

  it('setOnline 经 map.placeActor 落位，并保持 offline 标记与事件顺序', async () => {
    const char = entitySystem.get('character', GIRL) as any
    await apiSystem.call('character', 'setOffline', GIRL, 'bagged')
    const sequence: string[] = []
    const onlineHandler = (p: any) => { if (p.id === GIRL) sequence.push('online') }
    const changedHandler = (p: any) => { if (p.id === GIRL) sequence.push('changed') }
    eventBus.on('character:online', onlineHandler)
    eventBus.on('character:changed', changedHandler)
    try {
      await apiSystem.call('character', 'setOnline', GIRL, 'tavern')
    } finally {
      eventBus.off('character:online', onlineHandler)
      eventBus.off('character:changed', changedHandler)
    }
    expect(char.sp_flag.offline).toBe(false)
    expect(char.current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).not.toBe('tavern') // 玩家仍在 town_square
    expect(sequence).toEqual(['online', 'changed'])
  })

  it('setOnline 成功时返回 true', async () => {
    await apiSystem.call('character', 'setOffline', GIRL, 'bagged')
    const result = await apiSystem.call('character', 'setOnline', GIRL, 'tavern')
    expect(result).toBe(true)
  })

  it('setOnline 目标非法：保持 offline 且不写位置，返回 false，报告错误且不发在线事件', async () => {
    await apiSystem.call('character', 'setOffline', GIRL, 'bagged')
    errorReporter.clear()
    let onlineEvents = 0
    const handler = (p: any) => { if (p.id === GIRL) onlineEvents++ }
    eventBus.on('character:online', handler)
    let result: any
    try {
      result = await apiSystem.call('character', 'setOnline', GIRL, 'no_such_place')
    } finally {
      eventBus.off('character:online', handler)
    }
    const char = entitySystem.get('character', GIRL) as any
    expect(result).toBe(false)
    expect(char.sp_flag.offline).toBe(true)
    expect(char.current_location).toBeNull()
    expect(onlineEvents).toBe(0)
    expect(errorReporter.getErrors().some(e => e.message.includes('setOnline'))).toBe(true)
  })

  it('setOnline 无显式地点且无合法 home：返回 false，保持 offline 并报告错误', async () => {
    entitySystem.register('character', 'online_noloc', {
      id: 'online_noloc', name: '无家离线者', sp_flag: { offline: true },
    })
    errorReporter.clear()
    const result = await apiSystem.call('character', 'setOnline', 'online_noloc')
    const char = entitySystem.get('character', 'online_noloc') as any
    expect(result).toBe(false)
    expect(char.sp_flag.offline).toBe(true)
    expect(char.current_location).toBeUndefined()
    expect(errorReporter.getErrors().some(e => e.message.includes('setOnline'))).toBe(true)
  })

  it('setOffline/setOnline 返回 Promise<boolean> 成功标志；leaveWorld 失败不置 offline 并返回 false', async () => {
    const char = entitySystem.get('character', GIRL) as any
    const offlineOk = await apiSystem.call('character', 'setOffline', GIRL, 'bagged')
    expect(offlineOk).toBe(true)
    // 幂等已离线/已在线视为成功
    expect(await apiSystem.call('character', 'setOffline', GIRL, 'bagged')).toBe(true)
    const onlineOk = await apiSystem.call('character', 'setOnline', GIRL, 'tavern')
    expect(onlineOk).toBe(true)
    expect(await apiSystem.call('character', 'setOnline', GIRL, 'tavern')).toBe(true)
    // 不存在角色返回 false
    expect(await apiSystem.call('character', 'setOffline', 'no_such_char', 'test')).toBe(false)
    expect(await apiSystem.call('character', 'setOnline', 'no_such_char', 'tavern')).toBe(false)

    errorReporter.clear()
    const realCall = apiSystem.call.bind(apiSystem)
    const spy = vi.spyOn(apiSystem, 'call').mockImplementation(async (ns: string, method: string, ...args: any[]) => {
      if (ns === 'map' && method === 'leaveWorld') return { ok: false, reason: 'actor_not_found' }
      return realCall(ns, method, ...args)
    })
    let failed: any
    try {
      failed = await apiSystem.call('character', 'setOffline', GIRL, 'bagged')
    } finally {
      spy.mockRestore()
    }
    expect(failed).toBe(false)
    expect(char.sp_flag.offline).not.toBe(true)
    expect(char.current_location).toBe('tavern')
    expect(errorReporter.getErrors().some(e => e.message.includes('setOffline'))).toBe(true)
  })

  it('setOnline 缺省地点使用合法 home 最高权重（并列按 id 字典序）', async () => {
    entitySystem.register('character', 'online_home', {
      id: 'online_home', name: '离线归家者', sp_flag: { offline: true },
      behavior: { home_locations: { town_square: 1, tavern: 1 } },
    })
    const result = await apiSystem.call('character', 'setOnline', 'online_home')
    expect(result).toBe(true)
    const char = entitySystem.get('character', 'online_home') as any
    expect(char.sp_flag.offline).toBe(false)
    expect(char.current_location).toBe('tavern')
  })

  it('spawnCharacter 异步放置，失败时注销实体并报告错误', async () => {
    const mod = modLoader.getMod()!
    const templates = mod.entities.get('__templates_character__')!
    templates.set('task5_bandit', {
      id: 'task5_bandit', template: null, name: '山贼', base: { hp: 20 },
    })
    try {
      const id = await apiSystem.call('character', 'spawnCharacter', 'task5_bandit', 'town_square', { base: { hp: 30 } })
      expect(id).not.toBeNull()
      const spawned = entitySystem.get('character', id as string) as any
      expect(spawned).toBeDefined()
      expect(spawned.current_location).toBe('town_square')
      expect(spawned.travel).toBeNull()
      expect(spawned.base.hp).toBe(30)

      const countBefore = entitySystem.getAll('character').length
      errorReporter.clear()
      const failed = await apiSystem.call('character', 'spawnCharacter', 'task5_bandit', 'no_such_place')
      expect(failed).toBeNull()
      expect(entitySystem.getAll('character').length).toBe(countBefore)
      expect(errorReporter.getErrors().some(e => e.message.includes('spawnCharacter'))).toBe(true)
    } finally {
      templates.delete('task5_bandit')
    }
  })

  it('character.moveTo 已删除，强制移动统一走 map.teleport', () => {
    expect(apiSystem.has('character', 'moveTo')).toBe(false)
  })

  it('character-system 生产代码无 current_location 直接写入', () => {
    const source = readFileSync('src/plugins/character-system/index.ts', 'utf8')
    expect(source).not.toMatch(/\.current_location\s*=(?!=)/)
  })
})
