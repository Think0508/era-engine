// 引擎启动装配的唯一实现：main.ts 与测试基座（src/utils/test-helpers.ts）共用。
// 顺序：loadMod → 上下文（玩家/地点）→ 插件发现 → onLoad/onEnable → 依赖/绑定校验。
import { modLoader } from './mod-loader'
import { bindingResolver } from './binding-resolver'
import { conditionRegistry } from './condition-registry'
import { gameContext } from './game-context'
import { entitySystem } from './entity-system'
import { commandRegistry } from './command-registry'
import { errorReporter } from './error-reporter'
import { apiSystem } from './api'
import { eventBus } from './event-bus'
import { PluginManager } from './plugin-manager'
import { discoverPlugins, loadModPlugins, warnMissingPluginTomls } from './plugin-discovery'
import { satisfies } from './semver'
import type { LoadedMod } from './mod-types'
import type { ModSource } from './mod-source'
import { registerCoreResettables } from './core-resettables'
import { resetRuntime } from './runtime-registry'

export interface BootOptions {
  /** 是否先清空全局状态（测试隔离用；生产启动传 false，避免吞掉启动早期的错误） */
  reset?: boolean
  /** 覆盖绑定表（测试隔离用）；缺省 = mod.bindings（loadMod 已加载） */
  bindings?: Record<string, Record<string, string>>
  playerId?: string
  /** null = 不设置地点；缺省 = mod.startingLocation ?? 第一个地点 */
  locationId?: string | null
  selectedCharacterId?: string | null
  /** 外部 TOML 覆盖源（Tauri 磁盘等）；缺省 = 只用打包内容 */
  modSource?: ModSource | null
  /** 插件加载前的测试专属准备 */
  beforePlugins?: () => void | Promise<void>
}

export interface BootResult {
  mod: LoadedMod
  pluginManager: PluginManager
}

export async function bootEngine(modName: string, options: BootOptions = {}): Promise<BootResult> {
  if (options.reset !== false) {
    // 启动前清理由 runtime-registry 统一登记（boot 域 = 原有的 entity/command/error/condition）。
    registerCoreResettables()
    resetRuntime('boot')
  }

  await modLoader.loadMod(modName, options.modSource)
  const mod = modLoader.getMod()
  if (!mod) throw new Error(`模组加载失败：${modName}`)

  // 正常路径 loadMod 已完成 bindings/condition 注册；只有测试覆盖绑定表时才重跑。
  if (options.bindings) {
    bindingResolver.loadBindings(options.bindings)
    conditionRegistry.clear()
    conditionRegistry.registerFromAttributes(mod.attributes)
    conditionRegistry.registerFromBindings(mod.bindings)
  }

  const playerId = options.playerId ?? mod.playerCharacter
  if (!playerId) {
    throw new Error(`模组 '${modName}' 未声明 meta.player_character：无法确定玩家角色`)
  }
  gameContext.setPlayer(playerId)
  if (options.selectedCharacterId !== undefined) {
    gameContext.setSelectedCharacterId(options.selectedCharacterId)
  }

  await options.beforePlugins?.()

  const discovery = discoverPlugins()
  warnMissingPluginTomls(discovery)
  const pluginManager = new PluginManager(apiSystem, eventBus, commandRegistry)
  const applyInitialLocation = (): void => {
    if (options.locationId === null) return
    const startLoc = options.locationId
      ? entitySystem.get('location', options.locationId)
      : entitySystem.get('location', mod.startingLocation ?? '')
        ?? entitySystem.getAll('location')[0]
        ?? null
    if (startLoc) gameContext.setLocation(startLoc as any)
  }
  await pluginManager.loadPlugins(discovery.enginePlugins, await loadModPlugins(modName), {
    afterLoad: async () => {
      modLoader.applyDefinitionLoaders()
      applyInitialLocation()
    },
  })

  // mod meta.toml 的 dependencies 此前只存不校验（2026-12-09 接线）。
  for (const dep of mod.dependencies ?? []) {
    const version = pluginManager.getPluginVersion(dep.plugin)
    if (version === undefined) {
      throw new Error(`模组 '${modName}' 依赖插件 '${dep.plugin}'，但它未启用或不存在`)
    }
    if (dep.version && !satisfies(version, dep.version)) {
      throw new Error(`模组 '${modName}' 需要插件 '${dep.plugin}' 版本 ${dep.version}，当前为 ${version}`)
    }
  }

  // 必需绑定：缺失或类型不符 = 精准报错并阻止进入游戏。
  // 绑定被测试显式覆盖（options.bindings）时跳过——那是隔离用的测试缝，不是真实模组配置。
  if (!options.bindings) {
    const bindingErrors = pluginManager.validateBindings(mod.id ?? modName, mod.attributes)
    if (bindingErrors.length > 0) {
      for (const message of bindingErrors) {
        errorReporter.report({
          source: 'boot',
          severity: 'error',
          message,
          suggestion: '在模组 bindings.toml 中补齐绑定，或调整插件的 required_attributes',
        })
      }
      throw new Error(`模组 '${modName}' 绑定校验失败：\n  ${bindingErrors.join('\n  ')}`)
    }
  }

  return { mod, pluginManager }
}
