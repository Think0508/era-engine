// 注释：新游戏完整链路集成测试（2026-08-14 第九轮审计）——
// 镜像"退出到标题→新的冒险"路径：resetWorld（干净世界）→ 关系初始数据重放 →
// initLocations（NPC 落位）→ 存档 → 读档 → 世界状态正确。
// 覆盖链路缺陷（NPC 消失/旧会话关系污染）回归防线

import { describe, it, expect, beforeAll } from 'vitest'
import { modLoader } from '../core/mod-loader'
import { entitySystem } from '../core/entity-system'
import { apiSystem } from '../core/api'
import { bindingResolver } from '../core/binding-resolver'
import { gameContext } from '../core/game-context'
import { commandRegistry } from '../core/command-registry'
import { errorReporter } from '../core/error-reporter'
import { loadAllTestPlugins } from '../utils/test-helpers'

async function bootPlugins() {
  await loadAllTestPlugins()
}

// 注释：模拟 CharacterCreation.completeCreation 的世界初始化（与 UI 层同源）
async function initNewGameWorld(): Promise<void> {
  const mod = modLoader.getMod()
  gameContext.reset()
  modLoader.resetWorld()
  const playerId = mod?.playerCharacter ?? 'player'
  const playerEntity = entitySystem.get('character', playerId) as any
  if (playerEntity) gameContext.setPlayer(playerId)
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  try {
    apiSystem.callSync('relationship', 'resetToInitial')
  } catch {
    // 插件未就绪
  }
  try {
    await apiSystem.call('character', 'initLocations')
  } catch {
    // 注释：插件未就绪静默
  }
}

describe('新游戏完整链路（世界初始化→存档→读档）', () => {
  beforeAll(async () => {
    entitySystem.clear()
    commandRegistry.clear()
    errorReporter.clear()
    await modLoader.loadMod('test-mod')
    const mod = modLoader.getMod()!
    bindingResolver.loadBindings(mod.bindings)
    await bootPlugins()
  })

  it('世界初始化：NPC 落位 + 玩家干净 + 初始关系重放 + 时间 day1', async () => {
    // 先制造"旧会话污染"（模拟上次游戏留下的运行时数据）
    const dirty = entitySystem.get('character', 'player') as any
    dirty.current_location = 'tavern'
    dirty.base.hp = 1
    const rel = (await import('../plugins/relationship-system/store')).adjustValue
    rel('innkeeper', 'player', 'affection', 100, { origin: 'old-session' })

    await initNewGameWorld()

    // 玩家经 character.initLocations → map.placeActor 落到 mod 起始地点
    const player = entitySystem.get('character', 'player') as any
    expect(player.current_location).toBe('town_square')
    expect(player.base.hp).toBe(200) // test-mod 初始 hp
    // 当前地点 = 从玩家位置派生的起始地点
    expect(gameContext.getContext().location?.id).toBe('town_square')
    // 时间 = day1 8:00
    expect(gameContext.getContext().time.day).toBe(1)
    // NPC 已落位（initLocations）
    const innkeeper = entitySystem.get('character', 'innkeeper') as any
    expect(innkeeper.current_location).toBeTruthy()
  })

  it('新游戏重放初始关系：旧会话的增量被清掉，种子值恢复', async () => {
    const { getValue } = await import('./relationship-system/store')
    expect(getValue('innkeeper', 'player', 'affection')).toBe(50)
  })

  it('存档→读档：世界状态往返一致', async () => {
    // 注释：真实 saveGame/loadGame（IndexedDB）由 save-system.test.ts 覆盖
    // （fake-indexeddb + happy-dom 组合稳定）；本测试聚焦"新游戏世界 → 序列化 → 恢复"
    // 的数据往返（构造等价 SaveData，与 e2e-flow 同策略）
    const { restoreFromSave } = await import('../core/save-system')
    // 制造一点运行时状态
    const player = entitySystem.get('character', 'player') as any
    player.current_location = 'tavern'
    player.travel = null

    const ctx = gameContext.getContext()
    const saveData = {
      modId: 'test-mod',
      modVersion: '1.0.0',
      gameTime: { ...ctx.time },
      characters: entitySystem.getAll('character').map(c => JSON.parse(JSON.stringify(c))),
      gameState: {},
      uiState: { foldStates: {} },
    }

    // 模拟重启：清世界
    entitySystem.clear()
    gameContext.reset()

    // 读档恢复
    await restoreFromSave(saveData as any)
    const restored = entitySystem.get('character', 'player') as any
    expect(restored).toBeDefined()
    expect(restored.current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).toBe('tavern')
    expect(gameContext.getContext().time.day).toBe(1)
  })

  it('真实 character-creation.initWorldAndEnter：玩家获得 current_location 且 movePlayer 可用', async () => {
    const { initWorldAndEnter } = await import('../ui/services/character-creation')
    let syncedLocation: any = null
    let syncedChars: any[] = []
    const gameStore: any = {
      setPlayer: () => {},
      setLocation: (loc: any) => { syncedLocation = loc },
      setTime: () => {},
      setCharactersAtLocation: (chars: any[]) => { syncedChars = chars },
      setCalendar: () => {},
      setEquipmentSlots: () => {},
      pushMode: () => {},
    }
    await initWorldAndEnter({ name: '测试者' }, gameStore)
    const player = entitySystem.get('character', 'player') as any
    expect(player.current_location).toBe('town_square')
    expect(gameContext.getContext().location?.id).toBe('town_square')
    expect(syncedLocation?.id).toBe('town_square')
    expect(syncedChars.some(c => c.id === 'player')).toBe(true)

    const moved = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(moved.ok).toBe(true)
    expect(player.current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).toBe('tavern')
  })
})
