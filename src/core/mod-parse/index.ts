// 模组数据解析（2026-08-15 E1 拆分——mod-loader 解析段独立）
// 依赖方向：mod-types ← mod-validate ← mod-parse ← mod-loader（无环）
import type { LoadedMod, RawTomlMap } from '../mod-types'
import {
  validateCharacterContract,
  validateAbilityUpgrades,
  validateAbilityXpGrowth,
  validateLocations,
  validateTalents,
  validateAttributeMods,
  validateManualDefs,
} from '../mod-validate'
import { loadBodyShape } from './body-shape'
import { loadItems } from './items'
import { loadMaps } from './maps'
import { loadConversations } from './conversations'
import { loadScenes } from './scenes'
import { loadWorldConfig } from './world-config'
import { createEmptyMod, loadMeta } from './meta'
import { loadAttributes, loadBindings } from './attributes'
import { loadEntriesByPrefix } from './shared'
import { loadRuntimeData } from './runtime-data'
import { loadDefinitions } from './definitions'
import { loadStyles } from './styles'
import {
  finalizeCharacterDefinitions,
  loadCharacterData,
  loadNpcSpawns,
} from './characters'

export { finalizeCharacterData, fillMissingAttributes } from './characters'
export { collectPluginDefaultStyles } from './styles'

/**
 * 角色契约校验（标准角色契约 spec §10.1 决策 11a，加载时执行）：
 * ① 裸字段检查（通用机制，core 不认具体名）：属性承载命名空间（base/params/abilities/talents）
 *    中的键必须在合并定义集（attributes/abilities/talents/status-effects/relations）中存在
 * ② 插件注册的校验器（如 h-core 的"最小必需集"）——具体字段名在插件层声明
 * 校验失败一律 warning+建议（errorReporter），不阻止加载
 */
export function parseModData(modName: string, rawTomlMap: RawTomlMap): LoadedMod {
  const mod = createEmptyMod()
  loadMeta(rawTomlMap, mod, modName)
  loadAttributes(rawTomlMap, mod, modName)
  loadBindings(rawTomlMap, mod, modName)

  const itemTemplatePrefix = `/mods/${modName}/templates/item/`
  mod.entities.set(
    '__templates_item__',
    loadEntriesByPrefix(rawTomlMap, itemTemplatePrefix),
  )

  loadCharacterData(rawTomlMap, mod, modName)

  loadMaps(rawTomlMap, mod, modName)

  loadWorldConfig(rawTomlMap, mod, modName)

  // 注释：加载定义数据——插件默认（Layer 1）+ mod 定义（Layer 3）
  // 插件默认在 /src/plugins/*/data/default/ 下，mod 定义在 /mods/${modName}/definitions/
  // 同名字段：mod 覆盖插件默认

  loadNpcSpawns(rawTomlMap, mod, modName)

  loadConversations(rawTomlMap, mod, modName)

  // 注释：加载 items（插件默认 + mod 定义合并、合并后边界校验、装备引用校验）
  loadItems(rawTomlMap, mod, modName)

  // 注释：定义数据桶（sets/status/battle/abilities/manuals/relations/talents/
  // gain-rules/achievements/counters）——见 definitions.ts（保持原加载顺序）
  loadDefinitions(rawTomlMap, mod, modName)

  // 注释：加载 body-shape.toml（身材档位表；body-shape-system 消费）——
  // 插件默认层（data/default/） + mod definitions 层，按 维度(chest/hip)→档位名 deepMerge
  // （mod 可覆盖默认层的 min/max/default）。结构错误（非数组/缺字段）→ error（文件名+行号）；
  // 档位表本身不单调/缺默认档 → warning（运行时按 min 排序收边兜底）。
  loadBodyShape(rawTomlMap, mod, modName)

  // 注释：升级路径校验（须在 talents 加载之后——needs 引用 talent 名需要 talentDefs 就绪）
  validateAbilityUpgrades(mod, modName)
  // 注释：成长曲线校验（2026-09-23）——未知 xp_curve 在运行期会被静默当 100 XP/级
  validateAbilityXpGrowth(mod)

  // 注释：加载 styles.toml（命名样式注册表）——插件默认层 → mod 层同名键整体覆盖
  // （合并语义见 styles.ts）
  loadStyles(rawTomlMap, mod, modName)

  // 注释：加载 scenes（quests/ + events/）、内嵌对话与引用校验——见 scenes.ts
  loadScenes(rawTomlMap, mod, modName)

  finalizeCharacterDefinitions(mod)

  loadRuntimeData(rawTomlMap, mod, modName)

  // 注释：校验 locations——exit.target 和 parent 必须存在
  validateLocations(mod, modName)
  validateTalents(mod, modName)
  // 注释：声明式属性修正声明校验（属性有效值层 计划二）——items/abilities/talentDefs 合并结果
  validateAttributeMods(mod)
  // 注释：秘籍定义校验（2026-09-23 秘籍-技能系统）——须在 attributes 注册之后
  // （requires/layer_requires 的 condition 走 conditionRegistry.validateExpression）
  validateManualDefs(mod)
  // 注释：角色契约校验（裸字段 warning + 插件注册的必需集校验器）
  validateCharacterContract(mod, modName)

  return mod
}

// 注释：步骤图拓扑校验（audit-e I3/I6，2026-08-15）——步骤引用字段
//（next/on_win/on_lose/else/on_fail/goto.target/objective.on_fail）必须指向本场景内
// 存在的 step id；objective 步骤必须有 objective 字段；combat 步骤必须声明 next 或
// on_win/on_lose 之一（否则胜利后挂起）+ enemies 非空（否则秒胜直通）；goto 步骤
// 必须有 target；step id 不得重复。terminal 步骤（无 next 的 reward/dialogue 等）
// 合法不报。`next`/`on_win`/`on_lose` 空字符串 = 显式结束标记（立即 completeScene），
// 合法不报（2026-08-15：替代旧 `next = "不存在的id"` 哨兵写法——旧哨兵仍可运行但
// 加载期会报未定义引用 error）。TOML 路径（parseModData 解析循环）与 quest-system
// registerScene 运行时路径共用。返回上报的 error 数量（调用方据此决定是否拒绝注册）
