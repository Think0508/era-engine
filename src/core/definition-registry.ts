// 定义类型注册表：插件拥有自己的数据 schema/loader，core 只提供加载阶段与层叠。
// 背景（2026-12-09）：mod 数据先于插件加载，因此插件在 onLoad 注册 loader，
// 由 boot 在「全部 onLoad 之后、onEnable 之前」调用 runDefinitionLoaders。
import { errorReporter } from './error-reporter'
import type { LoadedMod, RawTomlMap } from './mod-types'

export interface DefinitionLoader {
  /** 唯一类型名（如 'body_shape'），同时是读取时的 key */
  type: string
  /** 拥有该类型的插件 id（诊断用） */
  owner: string
  /** 从原始 TOML 层解析出该类型的定义并返回（不直接改 mod） */
  load(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): unknown
}

// 注意：modLoader.loadMod 会清空已解析定义；正常启动由 boot 重新运行 loader，
// 测试/热重载在 loadMod 之后必须再调用 modLoader.applyDefinitionLoaders()。
const loaders = new Map<string, DefinitionLoader>()
const definitions = new Map<string, unknown>()
const definitionFailures = new Map<string, unknown>()
const postValidators = new Map<string, PostDefinitionValidator>()

/** 定义加载后的跨类型校验（如物品 × 秘籍、物品 × 属性修正）。每个 owner 一条。 */
export interface PostDefinitionValidator {
  owner: string
  run(mod: LoadedMod, modName: string): void
}

/** 重复注册：同 owner 视为重复启动（幂等覆盖），不同 owner 是所有权冲突。 */
export function registerDefinitionLoader(loader: DefinitionLoader): void {
  const existing = loaders.get(loader.type)
  if (existing && existing.owner !== loader.owner) {
    throw new Error(
      `定义类型 '${loader.type}' 已由插件 '${existing.owner}' 注册，插件 '${loader.owner}' 不能重复拥有`,
    )
  }
  loaders.set(loader.type, loader)
}

export function clearDefinitionData(): void {
  definitions.clear()
  definitionFailures.clear()
}

/** 当前 mod 的已解析定义（只读）。 */
export function getDefinition<T>(type: string): T | undefined {
  return definitions.get(type) as T | undefined
}

/** 本轮定义加载中该类型是否已尝试并失败（供同 owner 的后续 loader 避免重复报同一错误）。 */
export function hasDefinitionLoadFailure(type: string): boolean {
  return definitionFailures.has(type)
}

/** 写入/替换一个定义值（loader 与测试注入共用；热重载也走这里）。 */
export function putDefinition(type: string, value: unknown): void {
  definitions.set(type, value)
}

/** 是否已有插件注册过定义 loader（用于 loadMod 重载时自动补跑）。 */
export function hasDefinitionLoaders(): boolean {
  return loaders.size > 0
}

export function registerPostDefinitionValidator(validator: PostDefinitionValidator): void {
  postValidators.set(validator.owner, validator)
}

/** 在全部定义 loader 之后运行跨类型校验。单个失败不阻断其他 owner。 */
export function runPostDefinitionValidators(mod: LoadedMod, modName: string): void {
  for (const validator of postValidators.values()) {
    try {
      validator.run(mod, modName)
    } catch (err) {
      errorReporter.report({
        source: 'definition-registry',
        severity: 'error',
        file: `src/plugins/${validator.owner}/plugin.toml`,
        message: `插件 '${validator.owner}' 的定义后校验失败：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查该 owner 的数据引用与 loader 输出',
      })
    }
  }
}

/** 在插件 onLoad 全部完成后运行注册的 loader。单个失败不阻断其他类型。 */
export function runDefinitionLoaders(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  definitions.clear()
  definitionFailures.clear()
  for (const loader of loaders.values()) {
    try {
      definitions.set(loader.type, loader.load(rawTomlMap, mod, modName))
    } catch (err) {
      definitionFailures.set(loader.type, err)
      errorReporter.report({
        source: 'definition-registry',
        severity: 'error',
        file: `src/plugins/${loader.owner}/plugin.toml`,
        message: `定义类型 '${loader.type}'（owner: ${loader.owner}）加载失败：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查该类型的数据文件与 loader 的 schema 校验',
      })
    }
  }
}
