// h-config.toml 加载（owner: h-core）：插件默认层 + mod 层字段级 deepMerge。
import { deepMerge } from '../../core/template'
import { getDefinition } from '../../core/definition-registry'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { HConfig } from './h-config-types'

export function loadHConfig(rawTomlMap: RawTomlMap): HConfig {
  let result: HConfig = {}
  for (const path of Object.keys(rawTomlMap).filter(p => p.endsWith('/h-config.toml'))) {
    result = deepMerge(result, parseFile(path, rawTomlMap[path])) as HConfig
  }
  return result
}

const EMPTY_H_CONFIG: HConfig = {}

/** 当前 mod 的 H 系数配置（注册表单一来源；缺失时返回稳定的空配置）。 */
export function getHConfig(): HConfig {
  return getDefinition<HConfig>('h_config') ?? EMPTY_H_CONFIG
}
