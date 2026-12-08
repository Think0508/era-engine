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
    .map(p => dirOf(p, ENGINE_DIR_RE))
    .filter((d): d is string => !!d && !enginePlugins.has(d))

  const modWithToml = new Set(
    Object.keys(modPluginTomls)
      .map(p => dirOf(p, MOD_PLUGIN_DIR_RE))
      .filter((d): d is string => !!d),
  )
  const modPluginOrphans = Object.keys(modIndexModules)
    .map(p => dirOf(p, MOD_PLUGIN_DIR_RE))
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
  const modIndexModules = import.meta.glob('/mods/*/plugins/*/index.ts') as Record<string, unknown>
  const modPluginTomls = import.meta.glob('/mods/*/plugins/*/plugin.toml') as Record<string, unknown>
  return buildPluginDiscovery(pluginModules, pluginTomls, modIndexModules, modPluginTomls)
}

/** 孤儿插件目录（有 index.ts 无 plugin.toml → 永远不会被加载）统一上报 */
export function warnMissingPluginTomls(discovery: PluginDiscovery): void {
  const orphans = [
    ...discovery.engineOrphans,
    ...discovery.modPluginOrphans.map(d => `${d}（mod 插件）`),
  ]
  if (orphans.length === 0) return
  errorReporter.report({
    source: 'plugin-discovery',
    severity: 'warning',
    message: `发现孤儿插件目录（有 index.ts 无 plugin.toml，永远不会被加载）：${orphans.join(', ')}`,
    suggestion: '为这些目录补 plugin.toml（[meta] id/name/version 必填），或删除目录',
  })
}
