import type { PluginContext } from '../../core/types'
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr, hasEntityAttr } from '../../core/entity-utils'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { getTraitDefinitions, loadTraitDefinitions } from './load'

function readTrait(charId: string, role: string): number | null {
  const roles = getTraitDefinitions().roles
  const def = Object.prototype.hasOwnProperty.call(roles, role) ? roles[role] : undefined
  if (!def) throw new Error(`trait: 未定义语义角色 '${role}'`)

  let raw: unknown
  let sourceLabel: '绑定值' | '属性值'
  if (bindingResolver.hasForPlugin('trait-system', role)) {
    // 注释：显式绑定优先；绑定属性缺失/角色缺失返回 null，不回退 canonical 属性
    raw = bindingResolver.getForPlugin('trait-system', charId, role)
    sourceLabel = '绑定值'
    if (raw === null || raw === undefined) return null
  } else if (def.attr) {
    const entity = entitySystem.get('character', charId)
    if (!entity || !hasEntityAttr(entity, def.attr)) return null
    raw = getEntityAttr(entity, def.attr)
    sourceLabel = '属性值'
    if (raw === null || raw === undefined) return null
  } else {
    return null
  }

  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(`trait: 角色 '${charId}' 的 '${role}' ${sourceLabel}不是有限数字`)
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
