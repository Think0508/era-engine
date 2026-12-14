import { createLoadMerged } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { TraitDefinitions, TraitRoleDef } from './types'

const ALLOWED_ROLE_KEYS = new Set(['min', 'max', 'attr'])

export function loadTraitDefinitions(rawTomlMap: RawTomlMap, modName: string): TraitDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const roles = loadMerged<Record<string, TraitRoleDef>>('trait.toml', 'roles') ?? {}
  for (const [role, def] of Object.entries(roles)) {
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      throw new Error(`trait.toml: roles."${role}" 的 min/max 非法（需有限数字且 min <= max）`)
    }
    for (const key of Object.keys(def)) {
      if (!ALLOWED_ROLE_KEYS.has(key)) {
        throw new Error(`trait.toml: roles."${role}" 含未知字段 '${key}'（仅允许 min/max/attr）`)
      }
    }
    if (typeof def.min !== 'number' || typeof def.max !== 'number'
      || !Number.isFinite(def.min) || !Number.isFinite(def.max) || def.min > def.max) {
      throw new Error(`trait.toml: roles."${role}" 的 min/max 非法（需有限数字且 min <= max）`)
    }
    if ('attr' in def) {
      const attr: unknown = (def as { attr?: unknown }).attr
      if (typeof attr !== 'string' || attr.trim() === '') {
        throw new Error(`trait.toml: roles."${role}" 的 attr 非法（需非空字符串）`)
      }
      def.attr = attr.trim()
    }
  }
  return { roles }
}

export function getTraitDefinitions(): TraitDefinitions {
  const defs = getDefinition<TraitDefinitions>('trait')
  if (!defs) throw new Error('trait 定义尚未加载（缺少 trait.toml）')
  return defs
}
