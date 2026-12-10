import TOML from '@iarna/toml'
import type { PluginContext } from './types'
import type { ApiSystem } from './api'
import type { EventBus } from './event-bus'
import { conditionRegistry } from './condition-registry'
import type { CommandRegistry, CommandDef } from './command-registry'
import { resolveDataDependencies, type DataDependencyInfo } from './data-dependencies'
import { errorReporter } from './error-reporter'
import { satisfies } from './semver'
import { bindingResolver } from './binding-resolver'

interface PluginMeta {
  id: string
  name: string
  version: string
  extends?: string
  description?: string
}

interface PluginDef {
  meta: PluginMeta
  dependencies: { plugin: string; version: string }[]
  requiredAttributes: Record<string, { type: string; description: string }>
  conditionFields: Record<string, { type: string; description: string }>
  events: { listen: { name: string; description: string }[] }
  ui: Record<string, any>
  // 注释：data_dependencies——provides 和 depends_on
  dataDependencies: { provides: string[]; dependsOn: string[] }
  source: 'engine' | 'mod'
}

class PluginManager {
  private apiSystem: ApiSystem
  private eventBus: EventBus
  private commandRegistry: CommandRegistry | null
  private plugins = new Map<string, PluginDef>()
  private activeParentApis = new Map<string, Record<string, any>>()
  private disabledPlugins = new Set<string>()

  constructor(
    apiSystem: ApiSystem,
    eventBus: EventBus,
    commandRegistry: CommandRegistry | null = null,
  ) {
    this.apiSystem = apiSystem
    this.eventBus = eventBus
    this.commandRegistry = commandRegistry
  }

  // 注释：声明式依赖校验（2026-12-09）——dependencies 此前只被边界脚本消费，
  // 运行时从不检查；缺插件/版本不匹配时插件继续启用，直到调用 API 才炸。
  private validateDeclaredDependencies(defs: Map<string, PluginDef>): void {
    for (const def of defs.values()) {
      if (this.disabledPlugins.has(def.meta.id)) continue
      for (const dep of def.dependencies) {
        if (!dep?.plugin) continue
        const file = `src/plugins/${def.meta.id}/plugin.toml`
        const target = defs.get(dep.plugin)
        if (!target) {
          errorReporter.report({
            source: 'plugin-manager', severity: 'error', file,
            message: `插件 '${def.meta.id}' 依赖的插件 '${dep.plugin}' 不存在`,
            suggestion: '删掉该 dependencies 声明，或补齐插件目录',
          })
          this.disabledPlugins.add(def.meta.id)
          break
        }
        try {
          if (dep.version && !satisfies(target.meta.version, dep.version)) {
            errorReporter.report({
              source: 'plugin-manager', severity: 'error', file,
              message: `插件 '${def.meta.id}' 需要 '${dep.plugin}' 版本 ${dep.version}，当前为 ${target.meta.version}`,
              suggestion: `调整 ${dep.plugin} 的 version 或 ${def.meta.id} 的版本范围`,
            })
            this.disabledPlugins.add(def.meta.id)
            break
          }
        } catch (e) {
          errorReporter.report({
            source: 'plugin-manager', severity: 'error', file,
            message: `依赖版本范围无法解析：${(e as Error).message}`,
            suggestion: '使用 x.y.z / ^x.y.z / >=x.y.z 等合法范围',
          })
          this.disabledPlugins.add(def.meta.id)
          break
        }
      }
    }
  }

  // 注释：依赖/继承链上的失败必须级联禁用，而不是留下缺父 API 的插件。
  private cascadeDisabled(defs: Map<string, PluginDef>): void {
    let changed = true
    while (changed) {
      changed = false
      for (const def of defs.values()) {
        if (this.disabledPlugins.has(def.meta.id)) continue
        const upstream = [def.meta.extends, ...def.dependencies.map((d) => d.plugin)].filter(Boolean) as string[]
        if (upstream.some((id) => this.disabledPlugins.has(id))) {
          this.disabledPlugins.add(def.meta.id)
          changed = true
        }
      }
    }
  }

  /** 必填绑定校验：插件 onEnable 后调用；返回缺失/类型不符的绑定错误文本。 */
  validateBindings(modName: string, attributes?: Record<string, { type?: string }>): string[] {
    const errors: string[] = []
    for (const [id, def] of this.plugins) {
      errors.push(...bindingResolver.validateRequired(id, def.requiredAttributes, modName, attributes))
    }
    return errors
  }

  /** 已启用插件的版本（mod 依赖校验用）。 */
  getPluginVersion(id: string): string | undefined {
    return this.plugins.get(id)?.meta.version
  }

  parsePluginToml(pluginId: string, rawToml: string): PluginDef {
    const data = TOML.parse(rawToml) as any
    if (!data.meta?.id || !data.meta?.name || !data.meta?.version) {
      throw new Error(
        `Plugin '${pluginId}': plugin.toml missing meta.id / meta.name / meta.version`,
      )
    }

    // 注释：data_dependencies 解析
    const dd = data.data_dependencies || {}
    return {
      meta: data.meta,
      dependencies: data.dependencies || data.meta?.dependencies || [],
      requiredAttributes: data.required_attributes || {},
      conditionFields: data.condition_fields || {},
      events: data.events || { listen: [] },
      ui: data.ui || {},
      dataDependencies: {
        provides: dd.provides || [],
        dependsOn: dd.depends_on || [],
      },
      source: 'engine',
    }
  }

  sortByExtends(defs: Map<string, PluginDef>): PluginDef[] {
    const sorted: PluginDef[] = []
    const visited = new Set<string>()
    const visiting = new Set<string>()

    const visit = (id: string) => {
      if (visited.has(id)) return
      if (visiting.has(id)) {
        const chain = [...visiting, id].join(' -> ')
        throw new Error(`Circular plugin inheritance detected: ${chain}`)
      }
      visiting.add(id)
      const def = defs.get(id)
      if (!def) throw new Error(`Plugin '${id}' definition not found`)
      if (def.meta.extends) {
        visit(def.meta.extends)
      }
      visiting.delete(id)
      visited.add(id)
      sorted.push(def)
    }

    for (const id of defs.keys()) {
      visit(id)
    }
    return sorted
  }

  async loadPlugins(
    enginePlugins: Map<string, { toml: string; module?: any }>,
    modPlugins: Map<string, { toml: string; module?: any }>,
    options: { afterLoad?: () => void | Promise<void> } = {},
  ): Promise<void> {
    this.plugins.clear()
    this.disabledPlugins.clear()
    this.activeParentApis.clear()

    const allDefs = new Map<string, PluginDef>()
    for (const [id, data] of enginePlugins) {
      try {
        allDefs.set(id, this.parsePluginToml(id, data.toml))
      } catch (e) {
        errorReporter.report({ source: 'plugin-manager', severity: 'warning', message: `插件 '${id}' 解析失败：${(e as Error).message}`, suggestion: '检查 plugin.toml 语法与 [meta] 必填字段' })
        this.disabledPlugins.add(id)
      }
    }
    for (const [id, data] of modPlugins) {
      try {
        const def = this.parsePluginToml(id, data.toml)
        def.source = 'mod'
        allDefs.set(id, def)
      } catch (e) {
        errorReporter.report({ source: 'plugin-manager', severity: 'warning', message: `模组插件 '${id}' 解析失败：${(e as Error).message}` })
        this.disabledPlugins.add(id)
      }
    }

    let sorted: PluginDef[]
    this.validateDeclaredDependencies(allDefs)
    this.cascadeDisabled(allDefs)
    try {
      sorted = this.sortByExtends(allDefs)
    } catch (e) {
      errorReporter.report({ source: 'plugin-manager', severity: 'warning', message: `插件 extends 排序失败：${(e as Error).message}` })
      sorted = [...allDefs.values()]
    }

    // 注释：data_dependencies topo-sort——重新按数据依赖排序 onEnable 顺序
    // 被依赖的插件（如 character-system）排在依赖者（如 map-system）之前
    const enabledDefs = sorted.filter(d => !this.disabledPlugins.has(d.meta.id))
    const ddInfos: DataDependencyInfo[] = enabledDefs.map(d => ({
      pluginId: d.meta.id,
      provides: d.dataDependencies.provides,
      dependsOn: d.dataDependencies.dependsOn,
    }))
    const ddOrder = resolveDataDependencies(ddInfos)
    // 注释：按 data_dependencies 顺序重排（extends 顺序作为同依赖级的 fallback）
    const ddSorted: PluginDef[] = []
    for (const id of ddOrder) {
      const def = allDefs.get(id)
      if (def && !this.disabledPlugins.has(id)) {
        ddSorted.push(def)
      }
    }
    // 注释：补上 ddOrder 遗漏的（无 data_dependencies 的且 extends 排序过的）
    for (const def of sorted) {
      if (!ddSorted.includes(def) && !this.disabledPlugins.has(def.meta.id)) {
        ddSorted.push(def)
      }
    }
    sorted = ddSorted

    for (const def of sorted) {
      if (this.disabledPlugins.has(def.meta.id)) continue
      if (def.meta.extends && this.disabledPlugins.has(def.meta.extends)) {
        this.disabledPlugins.add(def.meta.id)
        continue
      }
      try {
        const ctx = this.createContext(def)
        const data = enginePlugins.get(def.meta.id) || modPlugins.get(def.meta.id)
        if (data?.module?.onLoad) {
          await data.module.onLoad(ctx)
        }
      } catch (e) {
        errorReporter.report({ source: 'plugin-manager', severity: 'warning', message: `插件 '${def.meta.id}' onLoad 失败：${(e as Error).message}`, suggestion: '插件已禁用（错误隔离），检查其 onLoad 实现' })
        this.disabledPlugins.add(def.meta.id)
      }
    }

    // 注释：全部插件 onLoad 完成 → 运行插件注册的定义 loader（数据 schema 归插件），
    // 再进入 onEnable（此时插件可以读取自己的定义）。
    await options.afterLoad?.()

    for (const def of sorted) {
      if (this.disabledPlugins.has(def.meta.id)) continue
      if (def.meta.extends && this.disabledPlugins.has(def.meta.extends)) {
        this.disabledPlugins.add(def.meta.id)
        continue
      }
      try {
        const ctx = this.createContext(def)
        const data = enginePlugins.get(def.meta.id) || modPlugins.get(def.meta.id)
        if (data?.module?.onEnable) {
          await data.module.onEnable(ctx)
        }
        this.plugins.set(def.meta.id, def)

        if (Object.keys(def.conditionFields).length > 0) {
          conditionRegistry.registerFromPlugin(def.meta.id, def.conditionFields)
        }

        // 注释：将 plugin.toml [ui] 段的指令注册到 CommandRegistry
        // handler 类指令（JS 脚本路径）Phase 6-7 跳过 + warning（需沙箱 Phase 11）
        this.registerPluginUICommands(def)
      } catch (e) {
        errorReporter.report({ source: 'plugin-manager', severity: 'warning', message: `插件 '${def.meta.id}' onEnable 失败：${(e as Error).message}`, suggestion: '插件已禁用（错误隔离），检查其 onEnable 实现' })
        this.disabledPlugins.add(def.meta.id)
      }
    }

    // 注释：全部插件启用完毕 → 生命周期事件（此时 condition_fields/premises 已全部注册，
    // 依赖它们的延迟校验（如指令 condition/premises）监听此事件）
    await this.eventBus.emit('game:plugins_loaded', {})
  }

  // 注释：将 plugin.toml [ui] 段的 location_commands/character_commands/main_menu 注册到 CommandRegistry
  private registerPluginUICommands(def: PluginDef): void {
    if (!this.commandRegistry) return
    const groups: { tomlKey: string; group: 'location_commands' | 'character_commands' | 'main_menu' }[] = [
      { tomlKey: 'location_commands', group: 'location_commands' },
      { tomlKey: 'character_commands', group: 'character_commands' },
      { tomlKey: 'main_menu', group: 'main_menu' },
    ]
    for (const { tomlKey, group } of groups) {
      const cmds = def.ui[tomlKey] as any[]
      if (!Array.isArray(cmds)) continue
      for (const cmd of cmds) {
        // 注释：handler 类指令（JS 脚本路径）Phase 6-7 跳过
        if (cmd.handler && !cmd.effects) {
          errorReporter.report({
            source: 'plugin-manager',
            severity: 'warning',
            message: `插件 '${def.meta.id}': 指令 '${cmd.id}' 是 handler 类（JS 脚本），Phase 6-7 暂不支持（需沙箱 Phase 11）`,
          })
          continue
        }
        try {
          this.commandRegistry!.register({
            id: cmd.id,
            label: cmd.label,
            group,
            modes: cmd.modes || [],
            condition: cmd.condition,
            priority: cmd.priority ?? 0,
            effects: cmd.effects,
            source: `plugin:${def.meta.id}`,
          })
        } catch (e) {
          errorReporter.report({
            source: 'plugin-manager',
            severity: 'warning',
            message: `插件 '${def.meta.id}': 注册指令 '${cmd.id}' 失败: ${(e as Error).message}`,
          })
        }
      }
    }
  }

  private createContext(def: PluginDef): PluginContext {
    let parentApi: Record<string, any> | null = null
    if (def.meta.extends) {
      parentApi = this.activeParentApis.get(def.meta.extends) || null
    }

    return {
      api: {
        register: (ns: string, methods: Record<string, Function>) => {
          this.apiSystem.register(ns, methods as any)
          this.activeParentApis.set(def.meta.id, methods)
        },
        call: (ns: string, method: string, ...args: any[]) =>
          this.apiSystem.call(ns, method, ...args),
        bind: <T extends object>(ns: string): T => this.apiSystem.bind<T>(ns),
        bindSync: <T extends object>(ns: string): T => this.apiSystem.bindSync<T>(ns),
      },
      // 注释：commands——插件动态注册指令，写入 CommandRegistry
      commands: {
        register: (cmd: CommandDef) => {
          if (this.commandRegistry) {
            this.commandRegistry.register(cmd)
          }
        },
        unregister: (id: string) => {
          if (this.commandRegistry) {
            this.commandRegistry.unregister(id)
          }
        },
      },
      parent: parentApi ? { api: parentApi } : null,
      events: {
        // 注释：priority 第三参转发（types.ts 已声明；此前丢失——follow-system 等
        // 需要"先于默认 0 优先级的监听器"（如先瞬移跟随者再触发对话 greet））
        on: (event: string, handler: Function, priority?: number) =>
          this.eventBus.on(event, handler as any, priority),
        off: (event: string, handler: Function) =>
          this.eventBus.off(event, handler as any),
        emit: (event: string, payload: any) =>
          this.eventBus.emit(event, payload),
      },
    }
  }

  getPluginDef(id: string): PluginDef | undefined {
    return this.plugins.get(id)
  }

  getDisabledPlugins(): string[] {
    return [...this.disabledPlugins]
  }
}

export { PluginManager }
