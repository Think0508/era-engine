// sets.toml 加载（owner: set-system）。
// 2026-12-10 从 core/mod-parse/definitions.ts 迁出：core 只提供 definition-registry 与加载阶段。
import { getDefinition } from '../../core/definition-registry'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { SetDef } from './types'

/** mod 定义层的套装列表（definitions/sets.toml）。 */
export function loadSets(rawTomlMap: RawTomlMap, modName: string): SetDef[] {
  const setsPath = `/mods/${modName}/definitions/sets.toml`
  if (!(setsPath in rawTomlMap)) return []
  const data = parseFile(setsPath, rawTomlMap[setsPath])
  return (data.sets as SetDef[]) ?? []
}

/** 当前 mod 的套装定义（注册表单一来源）。 */
export function getSets(): SetDef[] {
  return getDefinition<SetDef[]>('set') ?? []
}
