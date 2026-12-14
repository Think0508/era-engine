import type { PluginContext } from '../../core/types'
import { bindingResolver } from '../../core/binding-resolver'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { getTraitDefinitions, loadTraitDefinitions } from './load'

function readTrait(charId: string, role: string): number | null {
  const def = getTraitDefinitions().roles[role]
  if (!def) throw new Error(`trait: 未定义语义角色 '${role}'`)

  const raw = bindingResolver.getForPlugin('trait-system', charId, role)
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(`trait: 角色 '${charId}' 的 '${role}' 绑定值不是有限数字`)
  }
  return Math.min(def.max, Math.max(def.min, raw))
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'trait',
    owner: 'trait-system',
    load: (raw, _mod, modName) => loadTraitDefinitions(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('trait', {
    get: (charId: string, role: string): number | null => readTrait(charId, role),
    listRoles: (): string[] => Object.keys(getTraitDefinitions().roles),
    getAll: (charId: string): Record<string, number | null> => {
      const result: Record<string, number | null> = {}
      for (const role of Object.keys(getTraitDefinitions().roles)) {
        result[role] = readTrait(charId, role)
      }
      return result
    },
  })
}
