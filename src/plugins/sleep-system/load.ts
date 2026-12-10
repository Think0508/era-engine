// sleep.toml 加载（owner: sleep-system）：插件默认层 + mod 层字段级 deepMerge。
import { deepMerge } from '../../core/template'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { SleepConfig } from './types'

export function loadSleepConfig(rawTomlMap: RawTomlMap): SleepConfig {
  let result: SleepConfig = {}
  for (const path of Object.keys(rawTomlMap).filter(p => p.endsWith('/sleep.toml'))) {
    const data = parseFile(path, rawTomlMap[path])
    result = deepMerge(result, data) as SleepConfig
  }
  return result
}
