// 注释：character-system 插件——角色属性管理、生命周期、character API
// 职责：初始化角色位置、离线/在线生命周期、character API
// （getLocation/关系/离线/属性读写）。位置写入统一走 map 公共 API。
// 不注册任何指令——纯服务插件
// 瘦身（2026-08-10 npc-ai-system 归位）：AI 移动 → npc-ai-system（行为块模型）；
// NPC spawns（npc.toml 路人生成）→ npc-ai-system；每日欲望增长 → npc-ai-system
// （原 core newday-settle 归位）。本插件只保留属性/生命周期/API 服务。

import type { PluginContext, CharacterEntity } from '../../core/types'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { bindingResolver } from '../../core/binding-resolver'
import { setEntityPath, ATTR } from '../../core/entity-utils'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { finalizeCharacterData } from '../../core/mod-parse'
import { errorReporter } from '../../core/error-reporter'
import { deepMerge } from '../../core/template'
import { registerContextProvider } from '../../core/context-registry'

// 注释：onLoad——角色系统不拥有关系数据（关系归 relationship-system）
export function onLoad(_ctx: PluginContext): void {
  // 保留空 onLoad：插件生命周期要求导出（无定义 loader / 初始化钩子）
}

// 注释：onEnable——初始化角色位置 + 注册 API + 监听事件
export async function onEnable(ctx: PluginContext): Promise<void> {
  // 注释：1. 初始化所有角色位置（经 map.placeActor 提交）
  await initCharacterLocations()

  // 注释：2. 注册 character API
  ctx.api.register('character', {
    // 注释：获取某地点的角色列表
    getCharactersAt: (locationId: string): CharacterEntity[] => {
      const result: CharacterEntity[] = []
      for (const char of entitySystem.getAll<CharacterEntity>('character')) {
        if ((char as any).current_location === locationId) {
          result.push(char)
        }
      }
      return result
    },
    // 注释：获取角色当前地点
    getLocation: (charId: string): string | null => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      return char?.current_location ?? null
    },
    // 注释：bindings 读写便捷封装
    getAttribute: (charId: string, attr: string): any => {
      return bindingResolver.get(charId, attr)
    },
    setAttribute: (charId: string, attr: string, value: any): void => {
      bindingResolver.set(charId, attr, value)
      // 注释：修改后 emit character:changed
      eventBus.emit('character:changed', { id: charId })
    },
    // 注释：直接修改角色字段（abilities/talents/factions 等非 attribute）
    setField: (charId: string, path: string, value: any): void => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return
      // 注释：按点路径设置字段（如 "abilities.华山剑法"）——
      // 2026-08-13 审计：原重复实现（`if (!obj[parts[i]]) obj[parts[i]] = {}`）会把
      // 中间路径的 0/空串覆盖成 {}（静默破坏数据）——统一走 entity-utils setEntityPath
      setEntityPath(char, path, value)
      eventBus.emit('character:changed', { id: charId })
    },
    getSex: (charId: string): number => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      return char?.base?.[ATTR.SEX] ?? 0
    },
    // 注释：角色离线生命周期（2026-08-10 前置）——离线 = 角色从活动世界消失
    // （装袋搬走/外勤/逃跑等未来指令的落点）。通用契约：先经 map.leaveWorld 离开世界
    // （取消旅行/清位置），再置位并发事件；各"在场活动状态"属主监听 character:offline。
    setOffline: async (charId: string, reason?: string): Promise<boolean> => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return false
      if (char.sp_flag?.offline) return true // 幂等：已处于目标状态
      const left = await apiSystem.call('map', 'leaveWorld', { actorId: charId, reason: reason ?? 'offline' })
      if (!left?.ok) {
        errorReporter.report({
          source: 'character-system', severity: 'warning',
          message: `setOffline 失败：角色 '${charId}' 无法离开世界（${left?.reason ?? 'unknown'}）`,
          suggestion: '检查角色是否存在以及 map-system 是否已加载',
        })
        return false
      }
      if (!char.sp_flag) char.sp_flag = {}
      char.sp_flag.offline = true
      eventBus.emit('character:offline', { id: charId, reason })
      eventBus.emit('character:changed', { id: charId })
      return true
    },
    // 注释：恢复在线——缺省位置用合法 home_locations 最高权重；落位失败保持 offline 并报告
    setOnline: async (charId: string, locationId?: string): Promise<boolean> => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return false
      if (!char.sp_flag?.offline) return true // 幂等：已处于目标状态
      const target = locationId ?? pickBestHomeLocation(char)
      if (!target) {
        errorReporter.report({
          source: 'character-system', severity: 'warning',
          message: `setOnline 失败：角色 '${charId}' 没有可用上线地点`,
          suggestion: '传入合法 place 或配置 behavior.home_locations 指向合法地点',
        })
        return false
      }
      char.sp_flag.offline = false
      const placed = await apiSystem.call('map', 'placeActor', { actorId: charId, target, reason: 'online' })
      if (!placed?.ok) {
        char.sp_flag.offline = true
        errorReporter.report({
          source: 'character-system', severity: 'warning',
          message: `setOnline 放置失败：角色 '${charId}' 到 '${target}'（${placed?.reason ?? 'unknown'}）`,
          suggestion: '检查目标是否为合法 place，且角色未处于旅行中',
        })
        return false
      }
      eventBus.emit('character:online', { id: charId })
      eventBus.emit('character:changed', { id: charId })
      return true
    },
    // 注释：查询角色是否离线
    isOffline: (charId: string): boolean => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      return char?.sp_flag?.offline === true
    },
    // 注释：⚠️ 2026-08-14 第五轮审查——重新初始化角色位置（世界重建后调用：
    // 新游戏 completeCreation 的 modLoader.resetWorld 清空实体并重建——位置分配
    // 只在 onEnable 跑一次，重建后 NPC current_location 全 undefined → 地图上
    // NPC 全部消失（静默）。已有位置跳过（幂等，读档不受影响）
    initLocations: async (): Promise<void> => {
      await initCharacterLocations()
    },
    // 注释：C7——运行时按模板实例化角色（模板怪物/临时 NPC）：模板数据（templates/
    // character/ 下的 TOML，或运行时注入）与 overrides 深合并，注册进 entitySystem
    //（随存档机制持久化），放置到指定地点。返回生成的实体 id；模板不存在 → errorReporter + null。
    // id 规则 {templateId}_{timestamp}_{随机后缀}——随机后缀防同毫秒同模板两次 spawn 撞 id
    spawnCharacter: async (templateId: string, atLocation: string, overrides?: Record<string, any>): Promise<string | null> => {
      const mod = modLoader.getMod() as any
      const templates = mod?.entities?.get?.('__templates_character__')
      const template = templates?.get?.(templateId)
      if (!template) {
        errorReporter.report({
          source: 'character-system', severity: 'error',
          message: `spawnCharacter 失败：模板 '${templateId}' 不存在`,
          suggestion: '检查 templates/character/ 目录下是否定义了该模板',
        })
        return null
      }
      const id = `${templateId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`
      // 注释：深拷贝模板（JSON 序列化隔离模板缓存，防运行时污染——registerEntities 同款）
      // 后按模板深合并规则并入 overrides（子覆盖父；对象深合并；数组替换）
      const data = deepMerge(JSON.parse(JSON.stringify(template)), overrides ?? {})
      // 注释：来源模板（2026-09-23 秘籍-经验经济）——运行时实例带上模板 ID，
      // 供"按种类"统计的机制使用（胜负经验的首杀账本：同一模板生成的敌人视为"这类敌人"）。
      // roster 角色本就在数据里写了 template 字段，两条路径语义一致。
      if (data.template === undefined) data.template = templateId
      // 注释：对象字面量一次性构造初始快照；位置由后续 map.placeActor 提交
      const initial = { ...data, id, current_location: null, travel: null }
      // 注释：C-1（audit-b Critical-1）——merge 后必须过 finalizeCharacterData——
      // 任何进入 entity-system 的角色都须契约最终化（attributes 默认值落位 /
      // abilities 简写展开 / talents 初始化），与 pendingSpawns
      // 激活路径同构。原实现直接注册：模板写 `abilities = { 华山剑法 = 3 }` 展开
      // 失败 → 实体裸数字入库，gain_ability_xp/checkUpgrade/UI 读到 xp/level
      // undefined 被静默丢弃（数字加属性不报错不生效）
      finalizeCharacterData(initial as CharacterEntity, mod)
      entitySystem.register('character', id, initial)
      const placed = await apiSystem.call('map', 'placeActor', { actorId: id, target: atLocation, reason: 'spawn' })
      if (!placed?.ok) {
        entitySystem.unregister('character', id)
        errorReporter.report({
          source: 'character-system', severity: 'error',
          message: `spawnCharacter 放置失败：角色 '${id}' 到 '${atLocation}'（${placed?.reason ?? 'unknown'}）`,
          suggestion: '检查 atLocation 是否为合法 place',
        })
        return null
      }
      return id
    },
  })

  // 注释：经验只读上下文目录（experience.<id>），供条件/考虑项引用。
  registerContextProvider('experience', () => null, {
    validateField: field => /^\d+$/.test(field),
    describeField: field => (/^\d+$/.test(field) ? { label: `经验 ${field}`, min: 0 } : null),
    resolveField: (request, field) => {
      if (!/^\d+$/.test(field)) return null
      const char = entitySystem.get<CharacterEntity>('character', request.subjectId) as any
      const raw = char?.experience?.[field]
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
    },
  })
}

// 注释：是否有合法当前位置（读档/重建时已有位置跳过初始化）
function hasValidCurrentLocation(c: any): boolean {
  if (typeof c.current_location !== 'string' || c.current_location.length === 0) return false
  return apiSystem.callSync('map', 'getPlace', c.current_location) !== null
}

// 注释：初始化目标——合法 home 最高权重，否则玩家回退 mod.startingLocation
async function chooseInitialPlace(c: any): Promise<string | null> {
  const home = pickBestHomeLocation(c)
  if (home) return home
  const mod = modLoader.getMod()
  if (!mod) return null
  if (c.id !== mod.playerCharacter) return null
  return typeof mod.startingLocation === 'string' ? mod.startingLocation : null
}

// 注释：初始化所有角色位置——统一经 map.placeActor 提交
async function initCharacterLocations(): Promise<void> {
  for (const char of entitySystem.getAll('character') as any[]) {
    if (!char) continue
    if (char.sp_flag?.offline) continue
    if (char.travel || hasValidCurrentLocation(char)) continue
    const target = await chooseInitialPlace(char)
    if (!target) continue
    const res = await apiSystem.call('map', 'placeActor', { actorId: char.id, target, reason: 'init' })
    if (!res?.ok) {
      errorReporter.report({
        source: 'character-system', severity: 'warning',
        message: `初始化角色 '${char.id}' 位置到 '${target}' 失败：${res?.reason ?? 'unknown'}`,
        suggestion: '检查角色的 home_locations 与 mod starting_location 是否指向合法 place',
      })
    }
  }
}

// 注释：选合法 home_locations 权重最高的地点（并列按地点 id 字典序，非法地点跳过）
function pickBestHomeLocation(c: any): string | null {
  const homeLocations = c.behavior?.home_locations
  if (!homeLocations) return null
  let bestLocation: string | null = null
  let bestWeight = -1
  for (const [locId, weight] of Object.entries(homeLocations)) {
    const numericWeight = weight as number
    const valid = apiSystem.callSync('map', 'getPlace', locId) !== null
    if (!valid) continue
    if (numericWeight > bestWeight
      || (numericWeight === bestWeight && (bestLocation === null || locId < bestLocation))) {
      bestWeight = numericWeight
      bestLocation = locId
    }
  }
  return bestLocation
}

