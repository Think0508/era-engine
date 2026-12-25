import type { PluginContext } from '../../core/types'
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr, hasEntityAttr } from '../../core/entity-utils'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { registerContextProvider } from '../../core/context-registry'
import { getTraitDefinitions, loadTraitDefinitions } from './load'
import { sampleTraits } from './sampling'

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
  // 上下文目录 provider：trait.<role> 只读字段，带语义角色范围元数据（供条件/考虑项归一化与校验）
  registerContextProvider(
    'trait',
    request => {
      const roles = getTraitDefinitions().roles
      const values: Record<string, number> = {}
      for (const role of Object.keys(roles)) {
        const value = readTrait(request.subjectId, role)
        if (value !== null) values[role] = value
      }
      return values
    },
    {
      fields: () => {
        try {
          const roles = getTraitDefinitions().roles
          const fields: Record<string, { label: string; min: number; max: number }> = {}
          for (const [role, def] of Object.entries(roles)) {
            fields[role] = { label: def.attr ?? role, min: def.min, max: def.max }
          }
          return fields
        } catch {
          return {}
        }
      },
      resolveField: (request, field) => readTrait(request.subjectId, field),
    },
  )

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
    /** 按 copula 相关结构采样一整套个体值（用于随机生成角色）。 */
    sample: (): Record<string, number> => sampleTraits(getTraitDefinitions()),
  })
}
