// 模组加载器——入口壳（2026-08-15 E1 拆分）
// 依赖方向：mod-types ← mod-validate ← mod-parse ← mod-loader（无环；对既有 import 面零变化：
// 所有导出符号经 export * 透传，外部仍从 './mod-loader' 导入）
//
// 拆分前 mod-loader.ts 2507 行四段混合（types/parse/validate/class）；现：
//   mod-types.ts     schema 类型 + parseConversationRef/resolveConversation + RawTomlMap
//   mod-validate.ts  加载期校验（character-contract/关系/场景步骤/地点/天赋/能力升级）+ 关系规范化
//   mod-parse/       parseModData + 文件/条目解析 + 字符处理（finalizeCharacterData 等）
//   mod-loader.ts    本文件：glob 声明 + ModLoader class + modLoader 实例 + re-exports

import { parseModData } from './mod-parse'
import { configureAttributeEval, bumpDataVersion } from './attribute-eval'
import { errorReporter } from './error-reporter'
import { bindingResolver } from './binding-resolver'
import { conditionRegistry } from './condition-registry'
import { entitySystem } from './entity-system'
import { gameContext, gameTimeToTotalMinutes } from './game-context'
import { resetPendingSpawns } from './spawn-system'
import { eventBus } from './event-bus'
import { getCurrentMod, setCurrentMod } from './mod-state'
import { runDefinitionLoaders, clearDefinitionData, hasDefinitionLoaders, runPostDefinitionValidators, getDefinition } from './definition-registry'
import { SELF_LOADED_DATA_DIRS } from './data-paths'
import type { EntityData, LoadedMod, RawTomlMap } from './mod-types'
import type { ModSource } from './mod-source'

// Vite 要求 glob 字面量：以下两处与 data-paths 的契约一致
// （PLUGIN_DEFAULT_GLOB 仅作文档化常量，不能在 glob 处插值）
// 负模式是 SELF_LOADED_DATA_DIRS 的构建期对应物：这些 TOML 由插件自己 eager glob，
// 若仍留在动态 glob 里，同一模块 eager+dynamic 双所有权 → INEFFECTIVE_DYNAMIC_IMPORT
// （运行时跳过只省 raw 内存，消不掉构建警告）。新增 SELF_LOADED 条目时同步加负模式。
// 两处 glob 导出仅供所有权回归测试（mod-loader.test.ts B1）断言 loader 拥有哪些模块。
export const tomlModules = import.meta.glob([
  '/mods/**/*.toml',
  // h-bondage 自行 eager glob（SELF_LOADED_DATA_DIRS 登记）
  '!/mods/**/bondage/types.toml',
], {
  import: 'default',
  eager: false,
})

export const pluginDefaultModules = import.meta.glob([
  '/src/plugins/*/data/default/**/*.toml',
  // h-bondage / h-hypnosis 自行 eager glob（SELF_LOADED_DATA_DIRS 登记）
  '!/src/plugins/*/data/default/bondage/types.toml',
  '!/src/plugins/h-hypnosis/data/default/roleplay.toml',
], {
  import: 'default',
  eager: false,
})

// 注释：旧布局 JSON 仅作发现层：以 ?raw 懒加载原始文本交给 map-system 诊断（不在此解析）。
// 显式导出供所有权/回归测试注入合成路径。
export const legacyLayoutModules = import.meta.glob<string>('/mods/**/maps/layout/*.json', {
  query: '?raw',
  import: 'default',
  eager: false,
})

// 注释：C3：mod 自定义脚本（scripts/*.js，raw 文本）——Vite 8 语法 query:'?raw'；
// glob 参数必须是字面量（Vite 禁止变量插值），故用 /mods/*/scripts/*.js，
// loadMod 时按 mod 前缀过滤（同 tomlModules 模式）
const scriptModules = import.meta.glob<string>('/mods/*/scripts/*.js', {
  query: '?raw',
  import: 'default',
  eager: false,
})

// 注释：插件"自加载数据目录"登记表（B1，2026-08-15）——
// parseModData 只消费特定文件名模式（attributes/items/abilities/h-config/instructions/
// events/ai-targets/sleep 等，见 mod-parse/）；不匹配的插件默认数据不会被 core 消费。
// 若插件选择自己加载自己的数据（eager glob），必须在 loadMod 前把数据目录登记在此
// （常量见 data-paths.ts），否则其 raw 字符串会永久驻留 pluginDefaultCache。
// 新增此类数据目录时必须同步登记，否则视为回归（见 mod-loader.test.ts B1 回归测试）。

export class ModLoader {
  // 注释：最近一次 loadMod 的原始 TOML 层与模组名——插件在 onLoad 注册定义 loader 后，
  // 由 applyDefinitionLoaders 在 onEnable 之前补跑（2026-12-09 两阶段加载）。
  private rawTomlMap: RawTomlMap | null = null
  private loadedModName = ''
  // 外部 TOML 覆盖源（Tauri 磁盘等）；null = 只用打包内容（Web/开发/测试默认）。
  private modSource: ModSource | null = null

  // 注释：插件默认层 rawTomlMap 缓存（2026-08-11 全量超时优化）——
  // 插件默认数据（attributes/items/instructions 等）每次 loadMod 全量 await loader() 是
  // 测试超时热点（单 fork 串行下每个文件重复解析）。loader() 结果（字符串）模块级缓存，
  // 首次 loadMod 解析一次，后续复用。生产零影响（只 loadMod 一次）；插件默认层本不在
  // HMR 监听范围（AGENTS §28 只监听 /mods/**），无热更新损失。
  // 注：插件自加载的大块数据（SELF_LOADED_DATA_DIRS 登记）不在此缓存内。
  private pluginDefaultCache = new Map<string, string>()

  /** 注入/清除外部 TOML 覆盖源（每次启动只设一次；切换需重启）。 */
  setModSource(source: ModSource | null): void {
    this.modSource = source
  }

  /** 外部 TOML 源：列出前缀下的路径（无源 → 空）。供自加载数据的插件复用同一来源。 */
  async listExternalModFiles(prefix: string): Promise<string[]> {
    if (!this.modSource) return []
    return this.modSource.list(prefix)
  }

  /** 外部 TOML 源：读取路径（无源/不存在 → null）。 */
  async readExternalModFile(path: string): Promise<string | null> {
    if (!this.modSource) return null
    return this.modSource.read(path)
  }

  async loadMod(modName: string, modSource: ModSource | null = this.modSource): Promise<LoadedMod> {
    // 本次加载的源对后续阶段（自加载数据的插件）同样可见。
    this.modSource = modSource
    // 新模组 = 新定义快照；避免未经过 boot 的调用读到上一个模组的定义。
    clearDefinitionData()
    const rawTomlMap: RawTomlMap = {}
    // 注释：Layer 1——插件默认数据（优先级最低；缓存复用避免重复解析）
    for (const [path, loader] of Object.entries(pluginDefaultModules)) {
      // 注释：B1——跳过插件自加载数据目录（见 SELF_LOADED_DATA_DIRS）：
      // 该数据由插件自己 glob+parse，parseModData 不消费，排除避免 raw 字符串永久驻留（纯死内存）
      if (SELF_LOADED_DATA_DIRS.some(dir => path.includes(dir))) continue
      let raw = this.pluginDefaultCache.get(path)
      if (raw === undefined) {
        raw = await loader() as string
        this.pluginDefaultCache.set(path, raw)
      }
      rawTomlMap[path] = raw
    }
    // 注释：Layer 3——mod 定义数据（优先级最高，同名覆盖 plugin defaults）
    const prefix = `/mods/${modName}/`
    for (const [path, loader] of Object.entries(tomlModules)) {
      if (path.startsWith(prefix)) {
        rawTomlMap[path] = await loader() as string
      }
    }
    // 注释：Layer 4（可选）——外部磁盘 TOML 覆盖层（ADR-0032）。只覆盖文本，
    // 不新增 mod 插件/资源/脚本；路径已由 ModSource 排序，保证覆盖顺序确定。
    if (modSource) {
      for (const path of await modSource.list(prefix)) {
        const raw = await modSource.read(path)
        if (raw !== null) rawTomlMap[path] = raw
      }
    }
    // 注释：旧 maps/layout/*.json 仅合并原始文本供 map-system 产生迁移诊断，不在此解析。
    for (const [path, loader] of Object.entries(legacyLayoutModules)) {
      if (path.startsWith(prefix)) {
        rawTomlMap[path] = await loader() as string
      }
    }
    const mod = parseModData(modName, rawTomlMap)
    this.rawTomlMap = rawTomlMap
    this.loadedModName = modName
    // 注释：C3：加载 mod 自定义脚本（raw 文本，按文件名索引）——副作用区（glob 惰性加载
    // 需 await；parseModData 保持纯函数无 glob 副作用）。test-mod 无 scripts/ 目录时
    // glob 返回空对象，scripts 保持 parseModData 的空 Map
    const scripts = new Map<string, string>()
    const scriptPrefix = `/mods/${modName}/scripts/`
    for (const [path, loader] of Object.entries(scriptModules)) {
      if (!path.startsWith(scriptPrefix)) continue
      const name = path.slice(scriptPrefix.length)
      if (name) scripts.set(name, await loader() as string)
    }
    mod.scripts = scripts
    this.registerEntities(mod)
    bindingResolver.loadBindings(mod.bindings)
    conditionRegistry.clear()
    conditionRegistry.registerFromAttributes(mod.attributes)
    // 属性有效值层加载期校验：声明的 compute 脚本必须真实存在
    for (const [attrName, def] of Object.entries((mod.attributes ?? {}) as Record<string, any>)) {
      const f = def?.compute
      if (typeof f !== 'string' || f.length === 0) continue
      if (!scripts.has(f)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error',
          message: `属性 '${attrName}' 的 compute 脚本 '${f}' 不存在`,
          suggestion: `在 mods/${modName}/scripts/ 下创建 ${f}（签名：(base, attrs) => number，必须同步）`,
        })
      }
    }
    // 属性有效值层：注入属性定义（哪些属性允许 compute/修正）与脚本解析器（compute 脚本按文件名取）
    configureAttributeEval({
      definitions: mod.attributes as Record<string, { compute?: string }>,
      scriptResolver: (fileName: string) => scripts.get(fileName),
      // 声明式来源（装备/被动技能/天赋的 attribute_mods）需要读 mod 定义——core 不能 import
      // mod-loader（成环），故由这里注入定义快照。items 用 getter：物品定义由 inventory-system
      // 在插件 onLoad 之后加载，快照会在定义就绪前冻结。
      defs: {
        get items() {
          return getDefinition<Record<string, any>>('item') ?? {}
        },
        get abilities() {
          return getDefinition<Record<string, any>>('ability') ?? {}
        },
        get talentDefs() {
          return getDefinition<Record<string, any>>('talent') ?? {}
        },
      },
      // 运行时修正的到期判定需要"当前游戏分钟"——core 不 import game-context，故在此注入。
      // ⚠️ 必须是**惰性闭包**（每次调用现读游戏时间）：快照一次会让所有运行时条目按 loadMod 那一刻
      //    判定到期，时间推进后 D3「到点自己消失」静默失效。
      nowMinutes: () => gameTimeToTotalMinutes(gameContext.getContext().time),
    })
    // 属性有效值层：mod 数据（重）加载 = 属性定义变更 → 所有实体的有效值缓存必须失效
    bumpDataVersion()
    conditionRegistry.registerFromBindings(mod.bindings)
    // 注释：关系组/关系类型的运行时注入由 character-system 在定义加载后完成
    // （post definition validator：gameContext + conditionRegistry）
    setCurrentMod(mod)
    // 注释：重载（测试/热更新）时 loader 已由上一轮插件注册，这里立即补齐定义；
    // 首次启动时 loader 尚未注册（插件在 loadMod 之后加载），由 boot 的 afterLoad 阶段运行。
    if (hasDefinitionLoaders()) this.applyDefinitionLoaders()
    // 注释：audit-i 修复——新模组加载 = 新世界边界：清空 spawn 激活记录
    // （processedIds 跨 loadMod 残留 → 同 id pending 在新世界永不激活，静默）。
    // 运行时调用无循环问题（spawn-system 顶层不访问 modLoader 实例）
    resetPendingSpawns()
    // 注释：C1（2026-08-15）——模组数据重载通知（插件层监听重载口上等数据；
    // 启动时序 loadMod 先于插件 onEnable → 启动时无监听者，不产生重复加载）
    await eventBus.emit('game:mod_loaded', { mod: modName })
    return mod
  }

  private registerEntities(mod: LoadedMod): void {
    // 注释：⚠️ 2026-08-14 第四轮审查——深拷贝注册：entitySystem 持有运行时可变实体，
    // 直接存 mod.entities 的引用会让运行时修改（移动/物品/状态）污染静态初始数据——
    // "退出到标题→新游戏"需干净的初始世界，污染后无法重建。mod.entities/locations
    // 保持纯净模板（读档恢复/新游戏重置的数据源）
    const characters = mod.entities.get('character')
    if (!characters) return
    for (const [id, data] of characters) {
      entitySystem.register('character', id, JSON.parse(JSON.stringify(data)))
    }
  }

  private syncLocationEntities(mod: LoadedMod): void {
    for (const [id, data] of mod.locations) {
      if (entitySystem.get('location', id)) entitySystem.unregister('location', id)
      entitySystem.register('location', id, JSON.parse(JSON.stringify(data)))
    }
  }

  // 注释：重建世界实体（新游戏/退出到标题后的干净世界）——entitySystem.clear +
  // 从 mod 初始数据深拷贝注册。不重新解析 TOML（插件默认层 + mod 定义全量解析代价不可接受；
  // 且插件自加载的大块数据本不在 rawTomlMap，见 SELF_LOADED_DATA_DIRS——重建世界
  // 无需重载静态数据）。mod.entities 因深拷贝注册保持纯净，可直接作重建来源）
  resetWorld(): void {
    const mod = getCurrentMod()
    const catalogIds = new Set(mod?.locations.keys() ?? [])
    const extras: { id: string; data: EntityData }[] = []
    for (const id of entitySystem.getAllIds('location')) {
      if (catalogIds.has(id)) continue
      const data = entitySystem.get('location', id)
      if (data) extras.push({ id, data: JSON.parse(JSON.stringify(data)) })
    }
    entitySystem.clear()
    if (mod) this.registerEntities(mod)
    for (const extra of extras) {
      entitySystem.register('location', extra.id, extra.data)
    }
    if (mod) this.syncLocationEntities(mod)
  }

  getMod(): LoadedMod | null {
    return getCurrentMod()
  }

  /** 插件 onLoad 之后、onEnable 之前运行插件注册的定义 loader 与跨类型校验。 */
  applyDefinitionLoaders(): void {
    const mod = getCurrentMod()
    if (!mod || !this.rawTomlMap) return
    runDefinitionLoaders(this.rawTomlMap, mod, this.loadedModName)
    runPostDefinitionValidators(mod, this.loadedModName)
    this.syncLocationEntities(mod)
  }
}

export const modLoader = new ModLoader()
