// 秘籍定义加载（owner: manual-system）：manuals.toml / manual-tiers.toml / manual-config.toml。
// 2026-12-10 从 core/mod-parse/definitions.ts 迁出：core 只提供 definition-registry 与加载阶段。
import { deepMerge } from '../../core/template'
import { getDefinition } from '../../core/definition-registry'
import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { ManualConfig, ManualDef, ManualTierTable } from './types'

/** 秘籍定义：单文件 manuals.toml + 目录拆分（插件默认层 + mod 定义层深合并）。 */
export function loadManuals(rawTomlMap: RawTomlMap, modName: string): Record<string, ManualDef> {
  let result: Record<string, ManualDef> = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    const isPluginDefault = path.startsWith('/src/plugins/')
    const isModData = path.startsWith(`/mods/${modName}/`)
    if (!isPluginDefault && !isModData) continue
    if (!path.endsWith('.toml')) continue
    const isManualFile = path.endsWith('/manuals.toml')
      || path.includes('/definitions/manuals/')
      || path.includes('/data/default/manuals/')
    if (!isManualFile) continue
    const data = parseFile(path, raw)
    result = deepMerge(result, (data as any).manuals ?? {})
  }
  return result
}

/** 品级表（manual-tiers.toml）。 */
export function loadManualTiers(rawTomlMap: RawTomlMap, modName: string): ManualTierTable {
  return createLoadMerged(rawTomlMap, modName)<ManualTierTable>('manual-tiers.toml', 'manual-tiers') ?? {}
}

/** 系统配置（manual-config.toml 的 [manual] 段）。 */
export function loadManualConfig(rawTomlMap: RawTomlMap, modName: string): ManualConfig {
  return createLoadMerged(rawTomlMap, modName)<ManualConfig>('manual-config.toml', 'manual') ?? {}
}

export function getManuals(): Record<string, ManualDef> {
  return getDefinition<Record<string, ManualDef>>('manual') ?? {}
}

export function getManualTiers(): ManualTierTable {
  return getDefinition<ManualTierTable>('manual_tier') ?? {}
}

export function getManualConfig(): ManualConfig {
  return getDefinition<ManualConfig>('manual_config') ?? {}
}
