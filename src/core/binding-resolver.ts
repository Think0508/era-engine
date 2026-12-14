import { entitySystem } from './entity-system'
import { getEntityAttr, setEntityAttr, hasEntityAttr, readRawAttr } from './entity-utils'

type RequiredAttr = { type: string; description: string }

class BindingResolver {
  private bindings: Map<string, Record<string, string>> = new Map()

  loadBindings(rawBindings: Record<string, Record<string, string>>): void {
    this.bindings.clear()
    for (const [pluginId, mapping] of Object.entries(rawBindings)) {
      this.bindings.set(pluginId, mapping)
    }
  }

  get(entityId: string, pluginKey: string): any {
    const entity = entitySystem.get('character', entityId)
    if (!entity) return null

    const mapping = this.findMapping(pluginKey)
    if (!mapping) return null

    const attrKey = mapping[pluginKey]
    if (!attrKey) return null

    // 注释：audit-a I2——原只读 entity.base，绑定到 social/combat/economy 类属性读恒 null。
    // 跨命名空间读取；缺失（任何命名空间都无此键）→ null（既有语义保留）
    return hasEntityAttr(entity, attrKey) ? getEntityAttr(entity, attrKey) : null
  }

  /**
   * 绑定键 → **裸值**读取（2026-09-22，属性有效值层清扫）。
   *
   * `get()` 返回的是**有效值**（基础值 + `compute` 派生 + 修正栈）。凡是「读出来加一点再写回
   * `set()`」的读-改-写，都必须用本方法读：否则修正/派生会被烘焙进基础值并反复叠加（无界膨胀）。
   * 解析规则与 `get()` 完全一致（同名解析 + 存在性判定），只是底层换成 `readRawAttr`。
   */
  getRaw(entityId: string, pluginKey: string): any {
    const entity = entitySystem.get('character', entityId)
    if (!entity) return null

    const mapping = this.findMapping(pluginKey)
    if (!mapping) return null

    const attrKey = mapping[pluginKey]
    if (!attrKey) return null

    return hasEntityAttr(entity, attrKey) ? readRawAttr(entity, attrKey) : null
  }

  /**
   * 插件是否声明了某个绑定键（只查本插件的映射表，不查实体/属性是否存在）。
   * 用于区分「显式绑定了但属性缺失 → null」与「未绑定 → 可回退 canonical」。
   */
  hasForPlugin(pluginId: string, pluginKey: string): boolean {
    const mapping = this.bindings.get(pluginId)
    return mapping !== undefined && Object.prototype.hasOwnProperty.call(mapping, pluginKey)
  }

  // 注释：按插件读自己的绑定映射（2026-08-10）——get() 跨插件搜索首个含 key 的映射，
  // 多个插件绑同名通用键（如 combat-base 与 follow-system 都绑 hp）时会读错属性（静默）。
  // 语义归属明确的读取方（本插件声明的绑定）必须用此方法。
  getForPlugin(pluginId: string, entityId: string, pluginKey: string): any {
    const entity = entitySystem.get('character', entityId)
    if (!entity) return null

    const mapping = this.bindings.get(pluginId)
    if (!mapping) return null

    const attrKey = mapping[pluginKey]
    if (!attrKey) return null

    return hasEntityAttr(entity, attrKey) ? getEntityAttr(entity, attrKey) : null
  }

  // 注释：`getForPlugin` 的**裸值**读法（2026-09-23 审计 Fix 2「读-加-写回」清扫）——
  // `getRaw` 只做跨插件同名键解析，而绑同名键的插件（sleep-system 与 h-time-stop 都绑 sanity）
  // 必须按自己的映射读，否则会读错属性。凡「读出来加一点再写回 setForPlugin」的插件内读-改-写
  // 都必须用本方法（语义与 getRaw 完全一致，只是映射来源换成插件自己的）。
  getRawForPlugin(pluginId: string, entityId: string, pluginKey: string): any {
    const entity = entitySystem.get('character', entityId)
    if (!entity) return null

    const mapping = this.bindings.get(pluginId)
    if (!mapping) return null

    const attrKey = mapping[pluginKey]
    if (!attrKey) return null

    return hasEntityAttr(entity, attrKey) ? readRawAttr(entity, attrKey) : null
  }

  set(entityId: string, pluginKey: string, value: any): void {
    const entity = entitySystem.get('character', entityId)
    if (!entity) throw new Error(`角色 ${entityId} 不存在`)

    const mapping = this.findMapping(pluginKey)
    if (!mapping) throw new Error(`找不到 ${pluginKey} 的绑定`)

    const attrKey = mapping[pluginKey]
    // 注释：audit-a I2——原直写 entity.base[attrKey]：属性存在于 social 等命名空间时
    // 产生 base 副本双真相源。setEntityAttr 会写回键已存在的命名空间；键不存在于任何
    // 命名空间时返回 false → 落 base（既有"无键落 base"语义保留）
    if (!setEntityAttr(entity, attrKey, value)) {
      if (!entity.base) entity.base = {}
      entity.base[attrKey] = value
    }
  }

  // 注释：按插件写自己的绑定映射（2026-08-11，与 getForPlugin 对称）——
  // set() 跨插件 findMapping 首键胜出，多插件绑同名通用键时写入目标可能错属性
  setForPlugin(pluginId: string, entityId: string, pluginKey: string, value: any): boolean {
    const entity = entitySystem.get('character', entityId)
    if (!entity) return false

    const mapping = this.bindings.get(pluginId)
    if (!mapping) return false

    const attrKey = mapping[pluginKey]
    if (!attrKey) return false

    if (!setEntityAttr(entity, attrKey, value)) {
      if (!entity.base) entity.base = {}
      entity.base[attrKey] = value
    }
    return true
  }

  private findMapping(pluginKey: string): Record<string, string> | null {
    for (const mapping of this.bindings.values()) {
      if (pluginKey in mapping) return mapping
    }
    return null
  }

  validateRequired(
    pluginId: string,
    required: Record<string, RequiredAttr>,
    modName: string,
    attributes?: Record<string, { type?: string }>,
  ): string[] {
    const errors: string[] = []
    const mapping = this.bindings.get(pluginId)

    for (const key of Object.keys(required)) {
      const bound = mapping?.[key]
      if (!bound) {
        errors.push(
          `模组 '${modName}' 缺少绑定：插件 '${pluginId}' 需要 '${key}'，请检查 bindings.toml`,
        )
        continue
      }
      if (!attributes) continue
      const def = attributes[bound]
      if (!def) {
        errors.push(
          `模组 '${modName}' 的绑定 '${pluginId}.${key}' 指向不存在的属性 '${bound}'`,
        )
      } else if (required[key].type && def.type && required[key].type !== def.type) {
        errors.push(
          `模组 '${modName}' 的绑定 '${pluginId}.${key}' 类型不匹配：插件要求 ${required[key].type}，属性 '${bound}' 是 ${def.type}`,
        )
      }
    }
    return errors
  }
}

export const bindingResolver = new BindingResolver()
