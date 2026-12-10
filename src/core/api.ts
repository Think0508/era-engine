import { entitySystem } from './entity-system'
import { bindingResolver } from './binding-resolver'
import {
  saveGame as saveGameImpl,
  loadGame as loadGameImpl,
  getSaveSlots as getSaveSlotsImpl,
  getSaveHead as getSaveHeadImpl,
  deleteSave as deleteSaveImpl,
  exportSave as exportSaveImpl,
  importSave as importSaveImpl,
  getSaveMemory as getSaveMemoryImpl,
  setSaveMemory as setSaveMemoryImpl,
} from './save-system'
import { gameContext } from './game-context'
import { conditionEngine, setApiCallSync } from './condition-engine'
import { getUIText } from './ui-text'

type ApiMethod = (...args: any[]) => Promise<any>

class ApiSystem {
  private registry = new Map<string, Record<string, ApiMethod>>()

  register(namespace: string, methods: Record<string, ApiMethod>): void {
    const existing = this.registry.get(namespace)
    if (existing) {
      for (const key of Object.keys(methods)) {
        if (key in existing) {
          throw new Error(
            `API '${namespace}.${key}' is already registered (duplicate)`,
          )
        }
      }
      Object.assign(existing, methods)
    } else {
      this.registry.set(namespace, { ...methods })
    }
  }

  async call(namespace: string, method: string, ...args: any[]): Promise<any> {
    const ns = this.registry.get(namespace)
    if (!ns) {
      throw new Error(`API namespace '${namespace}' does not exist`)
    }
    const fn = ns[method]
    if (!fn) {
      throw new Error(`API method '${namespace}.${method}' does not exist`)
    }
    return fn(...args)
  }

  // 注释：同步调用已注册 API——仅限同步实现的方法（如 quest-system 的 getSceneStatus/getVar）；
  // 异步方法（返回 Promise）抛明确错误。条件引擎 resolvePath 等同步求值链用
  callSync(namespace: string, method: string, ...args: any[]): any {
    const ns = this.registry.get(namespace)
    if (!ns) {
      throw new Error(`API namespace '${namespace}' does not exist`)
    }
    const fn = ns[method]
    if (!fn) {
      throw new Error(`API method '${namespace}.${method}' does not exist`)
    }
    const result = fn(...args)
    if (result instanceof Promise) {
      throw new Error(`API method '${namespace}.${method}' is async and cannot be called synchronously`)
    }
    return result
  }

  has(namespace: string, method: string): boolean {
    const ns = this.registry.get(namespace)
    return !!ns && method in ns
  }

  /**
   * 类型门面（2026-12-10）：把 `call(namespace, method, ...)` 包装成 `T` 描述的方法调用。
   * T 由 owner 插件以**纯类型**导出（如 ability-progression/api-types.ts），消费方 `import type`，
   * 运行时仍走字符串 API——类型 import 不构成插件依赖。
   * 支持嵌套路径：`engine.bindings.get(...)` → `call('engine', 'bindings.get', ...)`；
   * 扁平名 `engine['bindings.get'](...)` 同样可用。
   */
  bind<T extends object>(namespace: string): T {
    return this.bindWith<T>(namespace, (ns, method, ...args) => this.call(ns, method, ...args))
  }

  /** 同 bind，但走 callSync（仅同步实现的方法）。 */
  bindSync<T extends object>(namespace: string): T {
    return this.bindWith<T>(namespace, (ns, method, ...args) => this.callSync(ns, method, ...args))
  }

  private bindWith<T extends object>(
    namespace: string,
    invoke: (ns: string, method: string, ...args: any[]) => any,
  ): T {
    const make = (path: string[]): any => {
      const fn = (...args: any[]) => invoke(namespace, path.join('.'), ...args)
      return new Proxy(fn, {
        get: (_target, prop) => {
          // 防 thenable / 意外协议探测：只把普通字符串属性当作方法路径。
          if (typeof prop !== 'string' || prop === 'then') return undefined
          return make([...path, prop])
        },
      })
    }
    return make([]) as T
  }

  /** 诊断用：当前注册的 namespace/method 快照（排序稳定，便于对比重启前后）。 */
  list(): { namespace: string; methods: string[] }[] {
    return [...this.registry.entries()]
      .map(([namespace, methods]) => ({ namespace, methods: Object.keys(methods).sort() }))
      .sort((a, b) => (a.namespace < b.namespace ? -1 : a.namespace > b.namespace ? 1 : 0))
  }

  clear(): void {
    this.registry.clear()
    this.registerEngineAPI()
  }

  registerEngineAPI(): void {
    this.register('engine', {
      getEntity: async (type: string, id: string) =>
        entitySystem.get(type, id),
      'bindings.get': async (entityId: string, key: string) =>
        bindingResolver.get(entityId, key),
      'bindings.set': async (entityId: string, key: string, value: any) => {
        bindingResolver.set(entityId, key, value)
      },
      saveGame: async (slot: string, label?: string) => {
        // 注释：2026-08-12 全面审计：原为空实现 stub（静默成功、实际丢档）——转调 save-system
        await saveGameImpl(slot, null, label)
      },
      loadGame: async (slot: string) => {
        return loadGameImpl(slot)
      },
      // 注释：audit-h 修复（2026-08-12）——文档宣称的 engine API 补齐：
      // enterMode/exitMode/getSaveSlots/deleteSave 此前从未注册，按文档调用即抛错
      enterMode: async (mode: string) => {
        await gameContext.enterMode(mode)
      },
      exitMode: async () => {
        await gameContext.exitMode()
      },
      getSaveSlots: async (modId?: string) => {
        return getSaveSlotsImpl(modId)
      },
      // 注释：存档扩展 API（2026-08-14 存档系统完整复刻）——头部/导入导出/界面记忆
      getSaveHead: async (slotId: string) => {
        return getSaveHeadImpl(slotId)
      },
      exportSave: async (slotId: string) => {
        return exportSaveImpl(slotId)
      },
      importSave: async (json: string) => {
        return importSaveImpl(json)
      },
      getSaveMemory: async (modId?: string) => {
        return getSaveMemoryImpl(modId)
      },
      setSaveMemory: async (mem: any, modId?: string) => {
        setSaveMemoryImpl(mem, modId)
      },
      // 注释：世界观文案查询（mod [ui_text] 覆盖 → 引擎默认 → 原 key）
      'uiText.get': async (key: string) => {
        return getUIText(key)
      },
      deleteSave: async (slotId: string) => {
        await deleteSaveImpl(slotId)
      },
      // 注释：前提注册/求值（condition-engine 能力暴露——mod 插件注册自定义前提
      // 不再依赖 h-core 插件；'premises.evaluate' 供动态求值场景）
      // opts.intentional：有意覆盖/镜像（mod override、跨插件防御性镜像）——不触发多 owner 警告
      'premises.register': async (id: string, handler: any, opts?: { intentional?: boolean }) => {
        conditionEngine.registerPremise(id, handler, opts)
      },
      'premises.evaluate': async (premises: string[], ctx: any) => {
        return conditionEngine.evaluatePremises(premises, ctx)
      },
      'premises.getRegisteredIds': async () => {
        return conditionEngine.getRegisteredPremiseIds()
      },
      // 注释：能力查询不在此重复注册——`abilities` namespace 由 ability-progression
      // （能力定义/角色的 owner）提供 getByTag/hasTag（2026-12-10 去重）。
    })
  }
}

export { ApiSystem }

export const apiSystem = new ApiSystem()
apiSystem.registerEngineAPI()

// 条件引擎的同步 API 解析器由此注入：condition-engine 不能反向 import api（core 内部环）。
setApiCallSync((namespace: string, method: string, ...args: any[]) =>
  apiSystem.callSync(namespace, method, ...args),
)
