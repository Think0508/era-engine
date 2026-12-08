// attributes.toml（合并后逐条校验）+ bindings.toml。
import { deepMerge } from '../template'
import { S, validateSchema } from './schema'
import { parseFile } from './shared'
import type { AttributeDefinition, LoadedMod, RawTomlMap } from '../mod-types'

// 只校验结构；语义（category 命名空间等）由 character-contract 负责。
const ATTRIBUTE_SCHEMA = S.object({
  type: S.required(S.string()),
  category: S.optional(S.string()),
  default: S.optional(S.any()),
  compute: S.optional(S.string()),
  display: S.optional(S.boolean()),
  display_group: S.optional(S.string()),
  daily_reset: S.optional(S.boolean()),
  level_thresholds: S.optional(S.array(S.number())),
  sex: S.optional(S.enum('male', 'female')),
})

export function loadAttributes(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const paths = Object.keys(rawTomlMap).filter(p =>
    p.endsWith('/attributes.toml') &&
    (p.startsWith('/src/plugins/') || p === `/mods/${modName}/definitions/attributes.toml`))
  let merged: Record<string, AttributeDefinition> = {}
  const origin = new Map<string, string>()
  for (const path of paths) {
    const data = parseFile(path, rawTomlMap[path])
    const attrs = data.attributes
    if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
      for (const key of Object.keys(attrs)) origin.set(key, path)
    }
    merged = deepMerge(merged, attrs ?? {}) as Record<string, AttributeDefinition>
  }
  for (const [name, def] of Object.entries(merged)) {
    const file = origin.get(name)
    if (!file) continue
    if (!validateSchema(def, ATTRIBUTE_SCHEMA, {
      file,
      path: `attributes.${name}`,
      suggestion: '属性定义至少需要 type（如 "number"）；见 docs/mod-file-guide.md §4',
    })) continue
    mod.attributes[name] = def
  }
}

export function loadBindings(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const bindPath = `/mods/${modName}/bindings.toml`
  if (!(bindPath in rawTomlMap)) return
  const data = parseFile(bindPath, rawTomlMap[bindPath])
  mod.bindings = (data.bindings as Record<string, Record<string, string>>) ?? {}
}
