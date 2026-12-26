// 注释：共享测试基座——指令/结算测试统一复用，避免各测试文件维护各自的 execCtx/reset 副本
// 历史教训（2026-08-08）：instruction-chat 的 resetChars 漏重置 sp_flag → 时停测试污染后续全部
// 测试（成功链静默全挂、排查数轮）。统一基座保证字段补全一次到位，新指令测试直接复用。

import { apiSystem } from '../core/api'
import { entitySystem } from '../core/entity-system'
import { eventBus } from '../core/event-bus'
import { conditionEngine } from '../core/condition-engine'
import { gameContext } from '../core/game-context'
import { commandRegistry } from '../core/command-registry'
import { bootEngine } from '../core/boot'
import { modLoader } from '../core/mod-loader'
import { PluginManager } from '../core/plugin-manager'
import type { ModSource } from '../core/mod-source'
import type { LocationData } from '../core/types'

export interface BootTestPluginsOptions {
  /** 覆盖玩家角色 id；默认 mod.playerCharacter ?? 'player' */
  playerId?: string
  /** 传给 bindingResolver 的绑定表；默认 mod.bindings（个别测试传 {} 隔离绑定） */
  bindings?: Record<string, Record<string, string>>
  /** 覆盖起始地点 id；null = 不设置地点；默认 mod.startingLocation ?? 第一个地点 */
  locationId?: string | null
  /** 设置选中角色；undefined = 不触碰 */
  selectedCharacterId?: string | null
  /** 外部 TOML 覆盖源（磁盘加载测试用） */
  modSource?: ModSource | null
  /** 插件加载前的测试专属准备（注册实体/地点等） */
  beforePlugins?: () => void | Promise<void>
}

export const TEST_LOCATION: LocationData = {
  id: 'town_square',
  name: '城镇广场',
  parent: 'town_area',
  type: 'town',
  tags: ['public'],
}

export function setTestLocation(location: LocationData = TEST_LOCATION): void {
  const copy = { ...location, tags: [...(location.tags ?? [])] }
  if (entitySystem.get('location', copy.id)) {
    entitySystem.unregister('location', copy.id)
  }
  entitySystem.register('location', copy.id, copy)
  const player = gameContext.getContext().player as any
  if (player) {
    player.current_location = copy.id
    player.travel = null
  }
  // Task 6 前无地图测试兼容缝：生产代码不得调用 setLocation
  gameContext.setLocation(copy)
}

/** 只做「发现全部引擎插件 → loadPlugins」；调用方自己完成 mod 加载与上下文准备 */
export async function loadAllTestPlugins(): Promise<PluginManager> {
  const { discoverPlugins } = await import('../core/plugin-discovery')
  const pluginManager = new PluginManager(apiSystem, eventBus, commandRegistry)
  const { enginePlugins } = discoverPlugins()
  await pluginManager.loadPlugins(enginePlugins, new Map(), {
    afterLoad: () => modLoader.applyDefinitionLoaders(),
  })
  return pluginManager
}

/**
 * 真实启动一遍引擎插件集（与 main.ts 同源：loadMod → bindings/condition → PluginManager）。
 * 集成测试统一复用，避免各自手写 boot 或手工镜像前提注册（镜像会漂移）。
 * 调用方负责按需重置额外状态（时间、选中角色等）。
 */
export async function bootTestPlugins(
  modName = 'test-mod',
  options: BootTestPluginsOptions = {},
): Promise<PluginManager> {
  const { mod, pluginManager } = await bootEngine(modName, {
    bindings: options.bindings,
    playerId: options.playerId,
    locationId: options.locationId,
    selectedCharacterId: options.selectedCharacterId,
    modSource: options.modSource,
    beforePlugins: options.beforePlugins,
  })
  // 注释：派生 location 以玩家实体为准；测试基座同步初始落位（null = 不放置）
  if (options.locationId !== null) {
    const playerId = options.playerId ?? mod.playerCharacter
    const player = playerId ? entitySystem.get('character', playerId) as any : null
    if (player && !player.current_location) {
      const start = options.locationId
        ? entitySystem.get('location', options.locationId)
        : entitySystem.get('location', mod.startingLocation ?? '')
      if (start) {
        player.current_location = (start as any).id
        player.travel = null
      }
    }
  }
  return pluginManager
}

/**
 * 创建标准执行上下文。
 * engine.emit 转发真实 eventBus（产品路径：bridge 注入 gameContext.emit → eventBus）——
 * 否则 execution_start/end 被吞，衰减监听器/二段结算测不到（测试盲区）。
 * evaluateCondition/evaluatePremises 注入真实求值器（2026-08-13 审计修复——
 * 原恒 true 桩静默绕过条件门控，指令测试验证不了 condition/premises；失败返回 false 不抛）。
 */
export function makeTestExecCtx(overrides: any = {}): any {
  const execCtx: any = {
    uiStore: {
      selectedCharacterId: 'npc_1',
      selectCharacter: () => {},
      setActivePanel: () => {},
      clearSelection: () => {},
    },
    gameStore: { player: { id: 'player' } },
    api: apiSystem,
    engine: {
      setExecutionState: () => {},
      emit: async (event: string, payload?: any) => { await eventBus.emit(event, payload) },
    },
    // 注释：模拟 engine-ui-bridge 的选中同步（生产路径 uiStore 选中 → gameContext.selectedCharacterId）
    evalCtx: (): any => ({
      ...gameContext.getContext(),
      selectedCharacterId: execCtx.uiStore?.selectedCharacterId ?? undefined,
      sourceId: execCtx.sourceId ?? 'player',
    }),
    evaluateCondition: (expr: string): boolean => {
      try { return conditionEngine.evaluate(expr, execCtx.evalCtx()) } catch { return false }
    },
    evaluatePremises: (premises: string[]): boolean => {
      try { return conditionEngine.evaluatePremises(premises, execCtx.evalCtx()) } catch { return false }
    },
    sourceId: 'player',
    ...overrides,
  }
  return execCtx
}

/**
 * 全字段重置角色实体（镜像 applyAttributeDefaults 语义 + 测试可写字段）。
 * 必须覆盖：base 键集合 / abilities / talents / hypnosis / sp_flag / dead / body_items /
 * h_state / experience / action_info / current_location——漏任何一个都会跨测试污染。
 * 契约化（2026-08-09，标准角色契约 §5.1）：base 键集合 = 最小必需集 + 常用状态键，
 * 与 DEFAULT_NPC_BASE/DEFAULT_PLAYER_BASE 一致（一致性测试保证 ⊆ attributes.toml 定义）。
 * marks 已退役，不在此重置（2026-12-08 用户确认有意为之；读取方统一走 abilities）。
 */
export function resetCharacterEntity(char: any, baseKeys: Record<string, number> = {}): void {
  if (!char) return
  char.base = { ...baseKeys }
  char.abilities = {}
  char.talents = {}
  char.experience = {}
  char.sp_flag = {}
  // 注：marks 已退役，不重置（2026-12-08 用户确认有意为之；读取方统一走 abilities）
  char.favorite = { positions: {}, parts: {} }
  char.dead = undefined
  char.hypnosis = undefined
  char.body_items = undefined
  char.h_state = undefined
  char.action_info = {}
  char.current_location = 'town_square'
}

/** 标准 NPC base（契约 §5.1 异常级全量 + 常用状态键——setEntityAttr 只写已有键，缺失键会落到直接属性） */
export const DEFAULT_NPC_BASE: Record<string, number> = {
  体力: 80, 体力上限: 100, 气力: 50, 气力上限: 100,
  好感度: 0, 信赖度: 0,
  欲望值: 0, 射精欲: 0, 射精欲上限: 1000, 精液量: 100, 精液量上限: 100,
  好意: 0, 快乐: 0, 恐怖: 0, 皮肤: 0, 心理: 0, 胸部: 0, 阴蒂: 0, 阴茎: 0,
  阴道: 0, 后穴: 0, 子宫: 0, 口喉: 0, 尿道: 0,
  疲劳度: 0, 欲情: 0, 先导: 0, 润滑: 0, 苦痛: 0, 恭顺: 0, 羞耻: 0, 屈服: 0,
  习得: 0, 抑郁: 0, 反感: 0, 优越: 0,
}

/** 标准玩家 base（契约 §5.1 异常级全量 + 常用状态键） */
export const DEFAULT_PLAYER_BASE: Record<string, number> = {
  体力: 50, 体力上限: 100, 气力: 30, 气力上限: 100,
  好感度: 0, 信赖度: 0,
  欲望值: 0, 射精欲: 0, 射精欲上限: 1000, 精液量: 100, 精液量上限: 100,
  好意: 0, 快乐: 0, 皮肤: 0, 心理: 0, 疲劳度: 0,
}
