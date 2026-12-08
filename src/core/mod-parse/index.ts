// 模组数据解析（2026-08-15 E1 拆分——mod-loader 解析段独立）
// 依赖方向：mod-types ← mod-validate ← mod-parse ← mod-loader（无环）
import type { Effect } from '../effect-type-registry'
import { deepMerge } from '../template'
import { errorReporter } from '../error-reporter'
import type {
  LoadedMod, RawTomlMap, HConfig, HInstruction,
  MigrationStep, AITargetDef, AIBehaviorSpec, AIWorkTypeDef, AIEntertainmentTypeDef,
  SleepConfig, RandomEventDef,
} from '../mod-types'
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
import { createLoadMerged, loadEntriesByPrefix, parseFile } from './shared'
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

  // 注释：插件默认层 + mod 定义层合并（同名 key deepMerge；skipDeepMerge 时后写覆盖）
  const loadMerged = createLoadMerged(rawTomlMap, modName)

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

  // 注释：加载 h-config.toml（插件默认 + mod 覆盖，字段级 deepMerge）
  for (const path of Object.keys(rawTomlMap).filter(p => p.endsWith('/h-config.toml'))) {
    const data = parseFile(path, rawTomlMap[path])
    mod.hConfig = deepMerge(mod.hConfig, data) as HConfig
  }

  // 注释：加载指令——单路径 instructions/，插件默认层（Layer 1）+ mod 定义层（Layer 3）
  // 按 id 去重：mod 覆盖插件默认（rawTomlMap 中插件默认先插入，mod 后插入，Map.set 后写胜出）
  const instructionsMap = new Map<string, HInstruction>()
  let effectBlocks: Record<string, Effect> = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    const isPluginDefault = path.startsWith('/src/plugins/')
    const isModData = path.startsWith(`/mods/${modName}/`)
    if (!isPluginDefault && !isModData) continue
    if (!path.includes('/instructions/') || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw)
    const blocks = (data as any).effect_blocks as Record<string, Effect> | undefined
    if (blocks) effectBlocks = { ...effectBlocks, ...blocks }
    const instructions = (data.instructions as HInstruction[]) ?? []
    for (const inst of instructions) {
      if (!inst?.id) continue
      if (instructionsMap.has(inst.id)) {
        // 注释：同层重复 id → 后读文件胜出，警告提示作者（跨层覆盖是预期行为，不警告）
        errorReporter.report({
          source: 'mod-loader',
          severity: 'warning',
          file: path,
          message: `指令 id '${inst.id}' 重复（已在其他 instructions/ 文件中定义），后读文件覆盖`,
          suggestion: '同层指令 id 必须唯一；mod 覆盖插件默认请用同 id 但只在 mod 层定义',
        })
      }
      instructionsMap.set(inst.id, inst)
    }
  }
  mod.instructions = [...instructionsMap.values()]
  mod.effectBlocks = effectBlocks

  // 注释：加载存档迁移 steps（audit-f 修复，2026-08-12）——mods/[mod]/migrations/*.toml
  // 的 [[migrations]] 条目平铺合并（按文件遍历顺序）；读档时 migrateSaveData 执行
  // （此前迁移零生产调用 = 静默从未生效）
  const migrations: MigrationStep[] = []
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(`/mods/${modName}/`)) continue
    if (!path.includes('/migrations/') || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw)
    const steps = (data.migrations as MigrationStep[] | undefined) ?? []
    for (const step of steps) {
      if (step && (step.rename || step.default || step.transform)) {
        migrations.push(step)
      }
    }
  }
  mod.migrations = migrations

  // 注释：加载 NPC AI 数据（npc-ai-system 消费）——插件默认（Layer 1）+ mod 定义（Layer 3）
  // ai-targets：累积式追加（插件默认 + mod 定义全部并入——erArk config_target 单表语义；
  // 注意与 loadMerged"后写胜出"不同，目标表是注册表不是覆盖表）
  const aiTargets: AITargetDef[] = []
  for (const path of Object.keys(rawTomlMap)) {
    if (!path.endsWith('/ai-targets.toml')) continue
    const data = parseFile(path, rawTomlMap[path])
    const targets = (data.targets as AITargetDef[]) ?? []
    for (const t of targets) {
      if (!t?.id) {
        errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: 'ai-targets.toml 目标缺少 id 字段，跳过' })
        continue
      }
      if (aiTargets.some(existing => existing.id === t.id)) {
        errorReporter.report({ source: 'mod-loader', severity: 'warning', file: path, message: `AI 目标 id '${t.id}' 重复，后者覆盖` })
        aiTargets.splice(aiTargets.findIndex(e => e.id === t.id), 1)
      }
      aiTargets.push(t)
    }
  }
  mod.aiTargets = aiTargets
  // 注释：ai-behaviors/ai-work/ai-entertainment：字段级 deepMerge（mod 覆盖插件默认）
  const aiBehaviorsData = loadMerged<Record<string, AIBehaviorSpec>>('ai-behaviors.toml', 'behaviors')
  if (aiBehaviorsData) mod.aiBehaviors = aiBehaviorsData
  const aiWorkData = loadMerged<Record<string, AIWorkTypeDef>>('ai-work.toml', 'work_types')
  if (aiWorkData) mod.aiWorkTypes = aiWorkData
  const aiEntertainmentData = loadMerged<Record<string, AIEntertainmentTypeDef>>('ai-entertainment.toml', 'entertainment_types')
  if (aiEntertainmentData) mod.aiEntertainmentTypes = aiEntertainmentData

  // 注释：加载睡眠配置（sleep-system 消费）——顶层字段，字段级 deepMerge（mod 覆盖插件默认）
  for (const path of Object.keys(rawTomlMap).filter(p => p.endsWith('/sleep.toml'))) {
    const data = parseFile(path, rawTomlMap[path])
    mod.sleepConfig = deepMerge(mod.sleepConfig, data) as SleepConfig
  }

  // 注释：加载随机事件（random-event-system 消费）——累积式追加（插件默认层 +
  // mod 定义全部并入，同 ai-targets 注册表语义；文件按行为分：definitions/events/*.toml）
  const events: RandomEventDef[] = []
  for (const path of Object.keys(rawTomlMap)) {
    const isEventsFile = path.endsWith('/events.toml') || path.includes('/events/')
    if (!isEventsFile || !path.endsWith('.toml')) continue
    const data = parseFile(path, rawTomlMap[path])
    const list = (data.events as RandomEventDef[]) ?? []
    for (const ev of list) {
      if (!ev?.id) {
        errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: 'events 文件条目缺 id 字段，跳过' })
        continue
      }
      if (!ev?.behavior) {
        errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: `事件 '${ev.id}' 缺 behavior 字段，跳过` })
        continue
      }
      if (events.some(existing => existing.id === ev.id)) {
        errorReporter.report({ source: 'mod-loader', severity: 'warning', file: path, message: `事件 id '${ev.id}' 重复，后者覆盖` })
        events.splice(events.findIndex(e => e.id === ev.id), 1)
      }
      events.push(ev)
    }
  }
  mod.events = events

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
