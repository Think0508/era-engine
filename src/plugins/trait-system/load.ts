import { createLoadMerged } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { TraitDefinitions, TraitRoleDef } from './types'

export function loadTraitDefinitions(rawTomlMap: RawTomlMap, modName: string): TraitDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const roles = loadMerged<Record<string, TraitRoleDef>>('trait.toml', 'roles') ?? {}
  for (const [role, def] of Object.entries(roles)) {
    if (!def || typeof def.min !== 'number' || typeof def.max !== 'number'
      || !Number.isFinite(def.min) || !Number.isFinite(def.max) || def.min > def.max) {
      throw new Error(`trait.toml: roles."${role}" 的 min/max 非法（需有限数字且 min <= max）`)
    }
  }
  return { roles }
}

export function getTraitDefinitions(): TraitDefinitions {
  const defs = getDefinition<TraitDefinitions>('trait')
  if (!defs) throw new Error('trait 定义尚未加载（缺少 trait.toml）')
  return defs
}
