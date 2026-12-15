// 角色创建完成后的世界初始化。
// 从 CharacterCreation.vue 抽出（2026-12-09）：UI 组件只负责流程与展示，
// core 的写操作集中在这里，组件不再直接 import gameContext/entitySystem/modLoader。
import { gameContext } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import { modLoader } from '../../core/mod-loader'
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import type { useGameStore } from '../stores/game-store'

type GameStore = ReturnType<typeof useGameStore>

export async function initWorldAndEnter(
  creationData: Record<string, any>,
  gameStore: GameStore,
): Promise<void> {
  const mod = modLoader.getMod()
  gameContext.reset()
  // 干净世界：entitySystem.clear + 从 mod 初始数据重建（避免新游戏继承旧会话实体）
  modLoader.resetWorld()
  const playerId = mod?.playerCharacter
  if (!playerId) {
    throw new Error('当前模组未声明 meta.player_character，无法创建玩家角色')
  }
  const playerEntity = entitySystem.get('character', playerId) as any
  if (playerEntity) {
    if (creationData.name && creationData.name !== '玩家') {
      playerEntity.name = creationData.name
    }
    gameContext.setPlayer(playerId)
  }
  const startLoc = mod?.startingLocation
    ? entitySystem.get('location', mod.startingLocation)
    : null
  const loc = startLoc ?? mod?.locations.values().next().value ?? null
  if (loc) gameContext.setLocation(loc as any)
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  // 新游戏重放初始关系（清掉旧会话关系；经插件 API 调用，插件未加载时跳过）
  try {
    apiSystem.callSync('relationship', 'resetToInitial')
  } catch (err) {
    errorReporter.report({
      source: 'character-creation',
      severity: 'warning',
      message: `新游戏重放初始关系失败：${err instanceof Error ? err.message : String(err)}`,
      suggestion: '确认 relationship-system 插件已启用且 relationship 定义加载成功',
    })
  }
  // 世界重建后重跑 NPC 位置分配（onEnable 只跑一次；插件未就绪时跳过）
  try {
    await apiSystem.call('character', 'initLocations')
  } catch {
    // API 不可用（插件未加载）
  }

  // Pinia 同步（core 是 source of truth）
  const ctx = gameContext.getContext()
  gameStore.setPlayer(ctx.player ? JSON.parse(JSON.stringify(ctx.player)) : null)
  gameStore.setLocation(ctx.location)
  gameStore.setTime(ctx.time)
  const chars = entitySystem
    .getAll('character')
    .filter(c => (c as any).current_location === ctx.location?.id)
  gameStore.setCharactersAtLocation(JSON.parse(JSON.stringify(chars)))
  gameStore.setCalendar(mod?.calendar ? {
    month_names: mod.calendar.month_names,
    weekday_names: mod.calendar.weekday_names,
    hour_names: mod.calendar.hour_names,
  } : null)
  try {
    gameStore.setEquipmentSlots(apiSystem.callSync('inventory', 'getEquipmentSlots'))
  } catch {
    gameStore.setEquipmentSlots([])
  }
  gameStore.pushMode('daily_menu')
}
