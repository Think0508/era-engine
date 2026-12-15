// 注释：character-system 插件——角色属性管理、生命周期、character API
// 职责：初始化角色 current_location、离线/在线生命周期、character API
// （getLocation/moveTo/关系/离线/属性读写）。不注册任何指令——纯服务插件
// 瘦身（2026-08-10 npc-ai-system 归位）：AI 移动 → npc-ai-system（行为块模型）；
// NPC spawns（npc.toml 路人生成）→ npc-ai-system；每日欲望增长 → npc-ai-system
// （原 core newday-settle 归位）。本插件只保留属性/生命周期/API 服务。

import type { PluginContext, CharacterEntity } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { bindingResolver } from '../../core/binding-resolver'
import { setEntityPath, ATTR } from '../../core/entity-utils'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { finalizeCharacterData } from '../../core/mod-parse'
import { errorReporter } from '../../core/error-reporter'
import { deepMerge } from '../../core/template'
import { registerDefinitionLoader, registerPostDefinitionValidator } from '../../core/definition-registry'
import { registerContextProvider } from '../../core/context-registry'
import { applyRelationRuntime, getRelationPairs, getRelationTypes, getRelationGroups, loadRelationDefinitions, validateCharacterRelations } from './relation-load'
import { resolveRelationPanel, resolveRelationAddress } from './relation-display'

// 注释：关系三档字符串映射（关系系统 v2）——与 mod-loader 的转换一致
const RELATION_SENTIMENT_MAP: Record<string, number> = { '正面': 1, '中立': 0, '负面': -1 }

// 注释：onLoad——注册关系定义 loader 与定义就绪后的运行时注入/校验
export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'relation',
    owner: 'character-system',
    load: (raw, _mod, modName) => loadRelationDefinitions(raw, modName),
  })
  registerPostDefinitionValidator({
    owner: 'character-system',
    run: (mod) => {
      applyRelationRuntime(mod)
      validateCharacterRelations(mod)
    },
  })
}

// 注释：onEnable——初始化角色位置 + 注册 API + 监听事件
export function onEnable(ctx: PluginContext): void {
  // 注释：1. 初始化所有角色 current_location（home_locations 最高权重）
  initCharacterLocations()

  // 注释：2. 注册 character API
  ctx.api.register('character', {    // 注释：获取某地点的角色列表
    // 注释：关系组展开表（UI/条件聚合 any(group:xxx) 用）——UI 不再直接 import 插件内部模块
    getRelationGroups: () => getRelationGroups(),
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
    // 注释：角色关系（关系系统 v2）——有向、多关系；kind=relation 三档（-1/0/1 或 字符串）
    getRelation: (charId: string, targetId: string, relationType: string): number => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      return char?.relations?.[targetId]?.[relationType] ?? 0
    },
    getRelations: (charId: string, targetId: string): Record<string, number> => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      return { ...(char?.relations?.[targetId] ?? {}) }
    },
    getSex: (charId: string): number => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      return char?.base?.[ATTR.SEX] ?? 0
    },
    // 注释：设置关系——value 接受数值（sentiment 任意数；relation 型 -1/0/1）
    // 或字符串档位（"正面"/"中立"/"负面"，仅 relation 型）。新类型 → relation:added；
    // 已存在类型 → relation:changed。payload 带 panel（成对名）/address（单方称呼）。
    setRelation: (charId: string, targetId: string, relationType: string, value: number | string): void => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return
      const def = getRelationTypes()[relationType]
      let numValue: number
      if (typeof value === 'string') {
        // 字符串档位：三档 map 转换（kind=relation）；sentiment 型明确报错；
        // def 未知（测试/未定义类型）时按三档宽松处理
        const mapped = RELATION_SENTIMENT_MAP[value]
        if (mapped === undefined) {
          errorReporter.report({
            source: 'character-system',
            severity: 'error',
            message: `关系 '${relationType}' 的档位值 '${value}' 非法（只接受 正面/中立/负面 或 1/0/-1）`,
          })
          return
        }
        if (def?.kind === 'sentiment') {
          errorReporter.report({
            source: 'character-system',
            severity: 'error',
            message: `关系 '${relationType}' 是数值型（kind=sentiment），不接受字符串档位`,
          })
          return
        }
        numValue = mapped
      } else {
        numValue = value
      }
      if (!char.relations) char.relations = {}
      if (!char.relations[targetId]) char.relations[targetId] = {}
      const existed = char.relations[targetId][relationType] !== undefined
      char.relations[targetId][relationType] = numValue
      const display = relationDisplayOf(charId, targetId, relationType)
      eventBus.emit(existed ? 'relation:changed' : 'relation:added', {
        character: charId,
        target: targetId,
        type: relationType,
        sentiment: numValue,
        panel: display.panel,
        address: display.address,
      })
      eventBus.emit('character:changed', { id: charId })
    },
    // 注释：删除关系条目（解除关系——与设 0=中立 区分）。发 relation:removed。
    removeRelation: (charId: string, targetId: string, relationType: string): void => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char?.relations?.[targetId]) return
      if (char.relations[targetId][relationType] === undefined) return
      delete char.relations[targetId][relationType]
      if (Object.keys(char.relations[targetId]).length === 0) {
        delete char.relations[targetId]
      }
      const display = relationDisplayOf(charId, targetId, relationType)
      eventBus.emit('relation:removed', {
        character: charId,
        target: targetId,
        type: relationType,
        panel: display.panel,
        address: display.address,
      })
      eventBus.emit('character:changed', { id: charId })
    },
    // 注释：关系称呼（关系系统 v2）——panel 成对名（关系面板显示）/ address 单方称呼
    getRelationPanel: (charId: string, targetId: string, relationType: string): string => {
      return relationDisplayOf(charId, targetId, relationType).panel
    },
    getRelationAddress: (charId: string, targetId: string, relationType: string): string => {
      return relationDisplayOf(charId, targetId, relationType).address
    },
    // 注释：强制移动角色（AI 或脚本用）
    moveTo: (charId: string, locationId: string): void => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return
      char.current_location = locationId
      eventBus.emit('character:changed', { id: charId })
    },
    // 注释：角色离线生命周期（2026-08-10 前置）——离线 = 角色从活动世界消失
    // （装袋搬走/外勤/逃跑等未来指令的落点）。通用契约：只清位置 + 发事件，
    // 各"在场活动状态"属主（follow/h-core/status…）监听 character:offline 清自己的领域。
    setOffline: (charId: string, reason?: string): void => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return
      if (char.sp_flag?.offline) return // 幂等
      if (!char.sp_flag) char.sp_flag = {}
      char.sp_flag.offline = true
      char.current_location = null
      eventBus.emit('character:offline', { id: charId, reason })
      eventBus.emit('character:changed', { id: charId })
    },
    // 注释：恢复在线——缺省位置用 home_locations 最高权重
    setOnline: (charId: string, locationId?: string): void => {
      const char = entitySystem.get<CharacterEntity>('character', charId)
      if (!char) return
      if (!char.sp_flag?.offline) return // 幂等
      char.sp_flag.offline = false
      char.current_location = locationId ?? pickBestHomeLocation(char)
      eventBus.emit('character:online', { id: charId })
      eventBus.emit('character:changed', { id: charId })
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
    initLocations: (): void => {
      initCharacterLocations()
    },
    // 注释：C7——运行时按模板实例化角色（模板怪物/临时 NPC）：模板数据（templates/
    // character/ 下的 TOML，或运行时注入）与 overrides 深合并，注册进 entitySystem
    //（随存档机制持久化），放置到指定地点。返回生成的实体 id；模板不存在 → errorReporter + null。
    // id 规则 {templateId}_{timestamp}_{随机后缀}——随机后缀防同毫秒同模板两次 spawn 撞 id
    spawnCharacter: (templateId: string, atLocation: string, overrides?: Record<string, any>): string | null => {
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
      data.id = id
      data.current_location = atLocation
      // 注释：来源模板（2026-09-23 秘籍-经验经济）——运行时实例带上模板 ID，
      // 供"按种类"统计的机制使用（胜负经验的首杀账本：同一模板生成的敌人视为"这类敌人"）。
      // roster 角色本就在数据里写了 template 字段，两条路径语义一致。
      if (data.template === undefined) data.template = templateId
      // 注释：C-1（audit-b Critical-1）——merge 后必须过 finalizeCharacterData——
      // 任何进入 entity-system 的角色都须契约最终化（attributes 默认值落位 /
      // abilities 简写展开 / talents 初始化 / relations 归一化），与 pendingSpawns
      // 激活路径同构。原实现直接注册：模板写 `abilities = { 华山剑法 = 3 }` 展开
      // 失败 → 实体裸数字入库，gain_ability_xp/checkUpgrade/UI 读到 xp/level
      // undefined 被静默丢弃（数字加属性不报错不生效）
      finalizeCharacterData(data as CharacterEntity, mod)
      entitySystem.register('character', id, data)
      return id
    },
  })

  // 注释：关系与经验只读上下文目录（relation.<type> / experience.<id>），
  // 字段合法性按当前 mod 关系定义/数值经验 id 校验；供条件/考虑项引用。
  registerContextProvider('relation', () => null, {
    validateField: field => Object.prototype.hasOwnProperty.call(getRelationTypes(), field),
    describeField: field => {
      const def = getRelationTypes()[field]
      if (!def) return null
      if (def.kind === 'relation') return { label: def.name ?? field, min: -1, max: 1 }
      return { label: def.name ?? field, min: def.min ?? 0, max: def.max ?? 100 }
    },
    resolveField: (request, field) => {
      const def = getRelationTypes()[field]
      if (!def) return null
      if (!request.otherId) return null
      const char = entitySystem.get<CharacterEntity>('character', request.subjectId) as any
      const stored = char?.relations?.[request.otherId]?.[field]
      if (typeof stored === 'number' && Number.isFinite(stored)) return stored
      return typeof def.default === 'number' ? def.default : 0
    },
  })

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

// 注释：初始化所有角色 current_location——home_locations 按权重选最高
function initCharacterLocations(): void {
  for (const char of entitySystem.getAll('character')) {
    const c = char as any
    if (c.current_location) continue // 注释：已有值跳过（读档情况）
    // 注释：离线角色不重放回地图（读档/启动时 sp_flag.offline 持久化）
    if (c.sp_flag?.offline) continue
    const best = pickBestHomeLocation(c)
    if (best) c.current_location = best
  }
}

// 注释：选 home_locations 权重最高的地点（null = 无 home_locations）
function pickBestHomeLocation(c: any): string | null {
  const homeLocations = c.behavior?.home_locations
  if (!homeLocations) return null
  let bestLocation: string | null = null
  let bestWeight = -1
  for (const [locId, weight] of Object.entries(homeLocations)) {
    if ((weight as number) > bestWeight) {
      bestWeight = weight as number
      bestLocation = locId
    }
  }
  return bestLocation
}

// 注释：关系称呼生成（关系系统 v2）——按 类型 → pair 词表 + 端 + 双方性别 生成
// panel 成对名（关系面板显示，big 词+small 词组合）+ address 单方称呼（口上 {relation_display}）
// 纯类型（无 pair）：panel/address = 类型显示名
function relationDisplayOf(charId: string, targetId: string, relationType: string): { panel: string; address: string } {
  const def = getRelationTypes()[relationType]
  const pair = def?.pair ? getRelationPairs()[def.pair] : undefined
  const genderOf = (id: string): number => {
    const c = entitySystem.get<CharacterEntity>('character', id)
    return c?.base?.[ATTR.SEX] ?? 0
  }
  if (!pair) {
    // 纯类型（无端对词表）：panel/address 都用类型显示名
    const name = def?.name ?? relationType
    return { panel: name, address: name }
  }
  if (!def?.side) {
    // 对称类型（夫妻/恋人）：panel 固定；address 按 charId 性别（丈夫/妻子）
    return {
      panel: typeof pair.panel === 'string' ? pair.panel : relationType,
      address: resolveRelationAddress(pair, null, genderOf(charId)),
    }
  }
  // 端对型：charId 是 side 端（big/small）
  const charGender = genderOf(charId)
  const targetGender = genderOf(targetId)
  const bigGender = def.side === 'big' ? charGender : targetGender
  const smallGender = def.side === 'big' ? targetGender : charGender
  return {
    panel: resolveRelationPanel(pair, { bigGender, smallGender }),
    address: resolveRelationAddress(pair, def.side, charGender),
  }
}

