// parseModData 拆分后的共享工具：TOML 文件解析 + 插件默认层/mod 定义层合并。
import { parse as parseTOML } from '@iarna/toml'
import { deepMerge } from '../template'
import type { RawTomlMap } from '../mod-types'

export function parseFile(path: string, raw: string): Record<string, any> {
  try {
    return parseTOML(raw) as unknown as Record<string, any>
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`TOML 解析失败：${path}\n${reason}`, { cause: err })
  }
}

/** 插件默认层（Layer 1）+ mod 定义层（Layer 3）合并；同名 key deepMerge，skipDeepMerge 时后写覆盖。 */
export function createLoadMerged(rawTomlMap: RawTomlMap, modName: string) {
  return function loadMerged<T>(file: string, key: string, skipDeepMerge?: boolean): T | undefined {
    const paths = Object.keys(rawTomlMap).filter(p => p.endsWith('/' + file) || p === `/mods/${modName}/definitions/${file}`)
    if (paths.length === 0) return undefined
    let result: any = {}
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      if (skipDeepMerge) {
        result[key] = data[key] ?? result[key]
      } else {
        result = deepMerge(result, (data as any)[key] ?? {})
      }
    }
    return result as T
  }
}
