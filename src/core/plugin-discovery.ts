// 注释：插件发现的唯一实现（2026-12-08，工作流 E）——main.ts 与测试基座共用。
// 只使用 eager glob：plugin.toml 若同时被 eager 与 lazy 引入，Vite 会报
// INEFFECTIVE_DYNAMIC_IMPORT（构建警告）。mod 专属插件目前只做孤儿检测，保持 lazy。

import { errorReporter } from './error-reporter'

export interface DiscoveredPlugin {
  toml: string
  module?: any
}

export interface PluginDiscovery {
  enginePlugins: Map<string, DiscoveredPlugin>
  engineOrphans: string[]
  modPluginOrphans: string[]
}

const ENGINE_DIR_RE = /\/src\/plugins\/([^/]+)\//
const MOD_PLUGIN_DIR_RE = /\/mods\/[^/]+\/plugins\/([^/]+)\//

// 注释：mod 专属插件保持 lazy——只有 active mod 的插件会被 import。
// 与 buildPluginDiscovery 的孤儿检测共用同一份 glob，避免重复声明。
const modIndexModules = import.meta.glob('/mods/*/plugins/*/index.ts') as Record<string, () => Promise<unknown>>
const modPluginTomls = import.meta.glob('/mods/*/plugins/*/plugin.toml', {
  import: 'default',
}) as Record<string, () => Promise<unknown>>

function dirOf(filePath: string, re: RegExp): string | undefined {
  return filePath.match(re)?.[1]
}

/** 纯函数：由 glob 结果构建发现结果，便于单测 */
export function buildPluginDiscovery(
  pluginModules: Record<string, unknown>,
  pluginTomls: Record<string, string>,
  modIndexModules: Record<string, unknown> = {},
  modPluginTomls: Record<string, unknown> = {},
): PluginDiscovery {
  const enginePlugins = new Map<string, DiscoveredPlugin>()
  for (const [p, toml] of Object.entries(pluginTomls)) {
    const dir = dirOf(p, ENGINE_DIR_RE)
    if (!dir) continue
    enginePlugins.set(dir, { toml, module: pluginModules[`/src/plugins/${dir}/index.ts`] })
  }
  const engineOrphans = Object.keys(pluginModules)
    .map((p) => dirOf(p, ENGINE_DIR_RE))
    .filter((d): d is string => !!d && !enginePlugins.has(d))

  const modWithToml = new Set(
    Object.keys(modPluginTomls)
      .map((p) => dirOf(p, MOD_PLUGIN_DIR_RE))
      .filter((d): d is string => !!d),
  )
  const modPluginOrphans = Object.keys(modIndexModules)
    .map((p) => dirOf(p, MOD_PLUGIN_DIR_RE))
    .filter((d): d is string => !!d && !modWithToml.has(d))

  return { enginePlugins, engineOrphans, modPluginOrphans }
}

/** 真实环境：唯一的 import.meta.glob 声明处 */
export function discoverPlugins(): PluginDiscovery {
  const pluginModules = import.meta.glob('/src/plugins/*/index.ts', { eager: true }) as Record<string, unknown>
  const pluginTomls = import.meta.glob('/src/plugins/*/plugin.toml', {
    import: 'default',
    eager: true,
  }) as Record<string, string>
  return buildPluginDiscovery(pluginModules, pluginTomls, modIndexModules, modPluginTomls)
}

export interface ModPluginFilePair {
  id: string
  indexPath: string
  tomlPath: string
}

/** 纯函数：某个 mod 的插件文件对（index.ts 与 plugin.toml 必须成对） */
export function modPluginFilePairsOf(
  modName: string,
  indexPaths: string[],
  tomlPaths: string[],
): ModPluginFilePair[] {
  const prefix = `/mods/${modName}/plugins/`
  const tomlByPlugin = new Map<string, string>()
  for (const p of tomlPaths) {
    if (!p.startsWith(prefix) || !p.endsWith('/plugin.toml')) continue
    const id = p.slice(prefix.length).split('/')[0]
    if (id) tomlByPlugin.set(id, p)
  }
  const pairs: ModPluginFilePair[] = []
  for (const p of indexPaths) {
    if (!p.startsWith(prefix) || !p.endsWith('/index.ts')) continue
    const id = p.slice(prefix.length).split('/')[0]
    const tomlPath = id ? tomlByPlugin.get(id) : undefined
    if (id && tomlPath) pairs.push({ id, indexPath: p, tomlPath })
  }
  return pairs
}

/** 真实环境：加载某个 mod 的专属插件源码（lazy import，只加载该 mod） */
export async function loadModPlugins(modName: string): Promise<Map<string, DiscoveredPlugin>> {
  const result = new Map<string, DiscoveredPlugin>()
  for (const { id, indexPath, tomlPath } of modPluginFilePairsOf(
    modName,
    Object.keys(modIndexModules),
    Object.keys(modPluginTomls),
  )) {
    const [toml, module] = await Promise.all([
      modPluginTomls[tomlPath](),
      modIndexModules[indexPath](),
    ])
    result.set(id, { toml: toml as string, module })
  }
  return result
}

/** 孤儿插件目录（有 index.ts 无 plugin.toml → 永远不会被加载）统一上报 */
export function warnMissingPluginTomls(discovery: PluginDiscovery): void {
  const orphans = [...discovery.engineOrphans, ...discovery.modPluginOrphans.map((d) => `${d}（mod 插件）`)]
  if (orphans.length === 0) return
  errorReporter.report({
    source: 'plugin-discovery',
    severity: 'warning',
    message: `发现孤儿插件目录（有 index.ts 无 plugin.toml，永远不会被加载）：${orphans.join(', ')}`,
    suggestion: '为这些目录补 plugin.toml（[meta] id/name/version 必填），或删除目录',
  })
}
