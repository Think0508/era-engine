// items 定义加载（owner: inventory-system）：插件默认层 + mod 定义层合并
// （单文件 items.toml + 目录拆分），合并后统一做结构 schema / 字段检查 / 角色装备引用校验。
import { deepMerge } from '../../core/template'
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import { useRegistry } from '../../core/use-registry'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { S, validateSchema } from '../../core/mod-parse/schema'
import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import type { EquipmentSlot, ItemDef } from './types'

// mod 层文件定义的物品 id（use 校验只针对 mod 层；插件默认层由各自插件负责）
let modLayerIds = new Set<string>()

// 只校验结构字段；use/consume/price 等类型问题保持 warning（见 loadItemDefs 合并后字段检查），不进 schema。
const ITEM_SCHEMA = S.object({
  effects: S.optional(S.array(S.any())),
  tags: S.optional(S.array(S.string())),
  body_slot: S.optional(S.number()),
  body_auto_remove: S.optional(S.string()),
  manual_access: S.optional(S.object({
    manual: S.required(S.string()),
    cap: S.optional(S.number()),
  })),
})

export function loadItems(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): Record<string, ItemDef> {
  const { items, modLayerIds: layerIds } = loadItemDefs(rawTomlMap, modName)
  modLayerIds = layerIds

  // 注释：角色 equipment 引用物品存在性校验（2026-08-12 第三轮审计）——
  // roster/named 穿不存在的物品 → 服装前提恒显示"已穿"但物品定义缺失（静默），精准报错
  // 注意：放在 items 合并之后（角色加载先于 items，此处补校验）
  for (const [, char] of mod.entities.get('character') ?? []) {
    const equip = (char as any)?.equipment as Record<string, string> | undefined
    if (!equip) continue
    for (const [slot, itemId] of Object.entries(equip)) {
      if (!items[itemId]) {
        errorReporter.report({
          source: 'inventory-system',
          severity: 'error',
          message: `角色 '${(char as any).id ?? '?'}' 的 equipment.${slot} 引用了不存在的物品 '${itemId}'`,
          suggestion: `检查 items.toml / definitions/items/ 是否定义了该物品（可用物品示例：${Object.keys(items).slice(0, 5).join('、')}）`,
        })
      }
    }
  }
  return items
}

/** 当前 mod 的物品定义（注册表单一来源）。 */
export function getItems(): Record<string, ItemDef> {
  return getDefinition<Record<string, ItemDef>>('item') ?? {}
}

/** 装备槽位定义（equipment.toml）——插件默认 + mod override（整段覆盖，不深合并）。 */
export function loadEquipmentSlots(rawTomlMap: RawTomlMap, modName: string): EquipmentSlot[] {
  const data = createLoadMerged(rawTomlMap, modName)<{ slots?: EquipmentSlot[] }>('equipment.toml', 'slots', true)
  return data?.slots ?? []
}

export function getEquipmentSlots(): EquipmentSlot[] {
  return getDefinition<EquipmentSlot[]>('equipment_slot') ?? []
}

/** 物品 use 值校验：必须在所有插件 onLoad 注册 use 之后运行（post-definition validator）。 */
export function validateItemUses(): void {
  for (const itemId of modLayerIds) {
    const def = getItems()[itemId]
    if (!def) continue
    const useList = Array.isArray(def.use) ? def.use : typeof def.use === 'string' ? [def.use] : []
    for (const u of useList) {
      if (!useRegistry.has(u)) {
        errorReporter.report({
          source: 'inventory-system',
          severity: 'warning',
          message: `物品 '${itemId}' 的 use 值 '${u}' 未注册（插件注册后重校验）——无默认 UI 入口，请用指令或插件注册`,
        })
      }
    }
  }
}

function loadItemDefs(
  rawTomlMap: RawTomlMap,
  modName: string,
): { items: Record<string, ItemDef>; modLayerIds: Set<string> } {
  const result: Record<string, ItemDef> = {}
  // 注释：插件默认层已合并过的 id——mod 覆盖插件默认合法（deepMerge mod 优先），不触发重复 error
  const pluginIds = new Set<string>()
  // 注释：mod 层文件定义的物品 id（revalidateItemUses 用——只重校验 mod 层，
  // 插件默认层物品的 use 由各自插件负责，不重复警告）
  const modLayerIds = new Set<string>()
  // 注释：每个 id 的最终来源文件（后写胜出）——合并后校验报错定位用
  const origin = new Map<string, string>()
  const isItemFile = (path: string) =>
    path.endsWith('/items.toml')
    || path.includes('/definitions/items/')
    || path.includes('/data/default/items/')
  const mergeInto = (path: string, raw: string, checkDuplicate: boolean) => {
    const data = parseFile(path, raw)
    const items = (data as any).items as Record<string, ItemDef> | undefined
    if (!items) return
    for (const [id, def] of Object.entries(items)) {
      if (!def || typeof def !== 'object' || Array.isArray(def)) {
        errorReporter.report({
          source: 'inventory-system',
          severity: 'error',
          file: path,
          message: `物品 '${id}' 的定义必须是表（items.${id}，实际是 ${Array.isArray(def) ? 'array' : typeof def}）`,
          suggestion: `用 [items."${id}"] 表写物品字段（name/type/...），不要写成标量或数组`,
        })
        continue
      }
      if (checkDuplicate && !pluginIds.has(id) && id in result) {
        errorReporter.report({
          source: 'inventory-system',
          severity: 'error',
          message: `物品 '${id}' 重复定义（${path}）——物品 id 必须在整个模组内唯一`,
          suggestion: '检查 definitions/items/ 下多个文件是否定义了同名物品，合并或改名',
        })
        continue
      }
      // 注释：mod 层首个定义后从 pluginIds 移除——后续 mod 文件再定义同一 id 视为 mod 间重复
      // （插件默认 + 一个 mod 文件 = 合法覆盖；插件默认 + 两个 mod 文件 = 第二个报重复 error）
      if (checkDuplicate) pluginIds.delete(id)
      if (checkDuplicate) modLayerIds.add(id)
      result[id] = deepMerge(result[id] ?? {}, def) as ItemDef
      origin.set(id, path)
      if (!checkDuplicate) pluginIds.add(id)
    }
  }
  // 插件默认层（data/default/items/*.toml + 插件内 items.toml）——同 id 覆盖合法
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith('/src/plugins/')) continue
    if (!isItemFile(path)) continue
    mergeInto(path, raw, false)
  }
  // mod 层（definitions/items.toml + definitions/items/*.toml）——文件间重复 error
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(`/mods/${modName}/`)) continue
    if (!isItemFile(path)) continue
    mergeInto(path, raw, true)
  }
  // 注释：合并完成后统一校验（mod 只覆盖一个字段时按合并结果判断；文件定位用最终来源）
  for (const id of Object.keys(result)) {
    const def = result[id]
    const file = origin.get(id) ?? ''
    if (!validateSchema(def, ITEM_SCHEMA, {
      file,
      path: `items.${id}`,
      suggestion: 'effects/tags 必须是数组，body_slot 是数字；见 docs/mod-file-guide.md 物品节',
    })) {
      delete result[id]
      modLayerIds.delete(id)
      continue
    }
    // 注释：字段检查只对 mod 层生效（插件默认数据假设自检合格）——与重复检查独立
    if (!modLayerIds.has(id)) continue
    if (typeof def.body_slot === 'number' && def.body_slot >= 0 && !def.body_auto_remove) {
      errorReporter.report({
        source: 'mod-loader',
        severity: 'error',
        message: `物品 '${id}' 缺少 body_auto_remove（${file}）——body_slot≥0 的物品必须声明 manual/h_end/expiry`,
      })
    }
    // 注释：use 兼容字符串与数组两种写法（grill Q2：use 数组化；旧数据有字符串写法）
    if (def.use !== undefined && !Array.isArray(def.use) && typeof def.use !== 'string') {
      errorReporter.report({
        source: 'mod-loader',
        severity: 'warning',
        message: `物品 '${id}' 的 use 必须是 string 或数组（${file}）`,
      })
    }
    // 注释：use 未注册检查不在此处（时序——插件自定义 use 在插件 onLoad 注册，晚于
    // mod 数据加载；见 revalidateItemUses()：插件注册后对 mod 层物品补跑，防误报）
    if (def.consume !== undefined && typeof def.consume !== 'boolean') {
      errorReporter.report({ source: 'mod-loader', severity: 'warning', message: `物品 '${id}' 的 consume 必须是 boolean（${file}）` })
    }
    for (const f of ['price', 'level', 'time_cost'] as const) {
      const v = (def as any)[f]
      if (v !== undefined && typeof v !== 'number') {
        errorReporter.report({ source: 'mod-loader', severity: 'warning', message: `物品 '${id}' 的 ${f} 必须是 number（${file}）` })
      }
    }
  }
  return { items: result, modLayerIds }
}
