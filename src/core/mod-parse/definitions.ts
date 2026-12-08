// definitions/ 数据桶合集：物品/能力之外的全部静态定义（sets/status/battle/abilities/
// manuals/relations/talents/gain-rules/achievements/counters），保持原加载顺序。
import { errorReporter } from '../error-reporter'
import { deepMerge } from '../template'
import { normalizeRelationGroups, normalizeRelations, validateRelations } from '../mod-validate'
import type {
  LoadedMod, RawTomlMap, AbilityDef, TalentDef,
  SetDef, StatusEffectDef, JuelDef,
  GainRuleDef, AchievementDef,
  CounterDef, CounterViewDef, BattleEffectDef,
  ManualDef, ManualTierTable, ManualConfig,
} from '../mod-types'
import { createLoadMerged, parseFile } from './shared'

export function loadDefinitions(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const loadMerged = createLoadMerged(rawTomlMap, modName)

  // 注释：加载 sets.toml
  const setsPath = `/mods/${modName}/definitions/sets.toml`
  if (setsPath in rawTomlMap) {
    const data = parseFile(setsPath, rawTomlMap[setsPath])
    mod.sets = (data.sets as SetDef[]) ?? []
  }

  // 注释：加载 status-effects.toml
  const statusData = loadMerged<Record<string, StatusEffectDef>>('status-effects.toml', 'status-effects')
  if (statusData) mod.statusEffects = statusData

  // 注释：加载 battle-effects.toml（战斗效果定义库，combat-wuxia 消费）——
  // 插件默认 + mod 定义 deepMerge（与 status-effects 同构的通用数据桶）
  const battleEffectData = loadMerged<Record<string, BattleEffectDef>>('battle-effects.toml', 'effects')
  if (battleEffectData) mod.battleEffects = battleEffectData

  // 注释：加载 abilities——单文件 abilities.toml（插件默认 + mod definitions）+ 目录拆分
  // definitions/abilities/*.toml 与 data/default/abilities/*.toml（2026-08-11：几百技能按
  // 类别/门派分文件维护）；同名字段 mod 覆盖插件默认（rawTomlMap 插件默认先插入）
  function loadAbilityDefs(): Record<string, AbilityDef> {
    let result: Record<string, AbilityDef> = {}
    for (const [path, raw] of Object.entries(rawTomlMap)) {
      const isPluginDefault = path.startsWith('/src/plugins/')
      const isModData = path.startsWith(`/mods/${modName}/`)
      if (!isPluginDefault && !isModData) continue
      const isAbilityFile = path.endsWith('/abilities.toml')
        || path.includes('/definitions/abilities/')
        || path.includes('/data/default/abilities/')
      if (!isAbilityFile || !path.endsWith('.toml')) continue
      const data = parseFile(path, raw)
      result = deepMerge(result, (data as any).abilities ?? {})
    }
    return result
  }

  // 注释：加载 abilities.toml（插件默认 + mod 定义 deepMerge；支持目录拆分）
  mod.abilities = loadAbilityDefs()

  // 注释：加载 manuals——秘籍定义（2026-09-23 秘籍-技能系统）
  // 单文件 manuals.toml + 目录拆分 definitions/manuals/*.toml 与 data/default/manuals/*.toml
  // （大量秘籍按门派/类型分文件维护），与 abilities 同构的三层 override
  function loadManualDefs(): Record<string, ManualDef> {
    let result: Record<string, ManualDef> = {}
    for (const [path, raw] of Object.entries(rawTomlMap)) {
      const isPluginDefault = path.startsWith('/src/plugins/')
      const isModData = path.startsWith(`/mods/${modName}/`)
      if (!isPluginDefault && !isModData) continue
      if (!path.endsWith('.toml')) continue
      const isManualFile = path.endsWith('/manuals.toml')
        || path.includes('/definitions/manuals/')
        || path.includes('/data/default/manuals/')
      if (!isManualFile) continue
      const data = parseFile(path, raw)
      result = deepMerge(result, (data as any).manuals ?? {})
    }
    return result
  }
  mod.manuals = loadManualDefs()

  // 注释：加载 manual-tiers.toml（品级表）与 manual-config.toml（属性名与数值系数）——
  // 与 status-effects / battle-effects 同构的通用数据桶（插件默认层 + mod 覆盖）
  const tierData = loadMerged<ManualTierTable>('manual-tiers.toml', 'manual-tiers')
  if (tierData) mod.manualTiers = tierData
  const manualCfg = loadMerged<ManualConfig>('manual-config.toml', 'manual')
  if (manualCfg) mod.manualConfig = manualCfg

  // 注释：加载 juels.toml（宝珠定义，插件默认 + mod 覆盖）
  const juelData = loadMerged<Record<string, JuelDef>>('juels.toml', 'juels')
  if (juelData) mod.juelDefs = juelData

  // 注释：加载 ability-upgrades.toml（condition 模式升级路径）——只并入升级相关字段
  const upgradeData = loadMerged<Record<string, Partial<AbilityDef>>>('ability-upgrades.toml', 'abilities')
  if (upgradeData) {
    for (const [abilityId, patch] of Object.entries(upgradeData)) {
      if (!patch || typeof patch !== 'object') continue
      if (!mod.abilities[abilityId]) {
        errorReporter.report({
          source: 'mod-loader',
          severity: 'warning',
          message: `ability-upgrades.toml 定义了未声明的能力 '${abilityId}' 的升级路径（abilities.toml 无此能力），跳过`,
        })
        continue
      }
      const target = mod.abilities[abilityId]
      // 注释：patch 只在 mod（abilities.toml）未显式写该字段时应用——否则 mod override 失效
      // （插件默认层 ability-upgrades.toml 无条件覆盖 mod 的 mode/upgrades 会违反三层 override 铁律）
      if (patch.mode !== undefined && target.mode === undefined) target.mode = patch.mode
      if (patch.upgrades !== undefined && target.upgrades === undefined) target.upgrades = patch.upgrades
      if (patch.extra_needs !== undefined && target.extra_needs === undefined) target.extra_needs = patch.extra_needs
      if (patch.sex_need !== undefined && target.sex_need === undefined) target.sex_need = patch.sex_need
    }
  }

  // 注释：加载 relations.toml 三段（types/pairs/groups，关系系统 v2）
  const relData = loadMerged<Record<string, any>>('relations.toml', 'types')
  if (relData) mod.relationTypes = relData
  const pairData = loadMerged<Record<string, any>>('relations.toml', 'pairs')
  if (pairData) mod.relationPairs = pairData
  const groupData = loadMerged<Record<string, any>>('relations.toml', 'groups')
  if (groupData) mod.relationGroups = normalizeRelationGroups(mod, groupData)
  validateRelations(mod, modName)
  // 注释：关系三档转换补全（关系系统 v2）——roster/named 角色在 finalize 时 relations.toml
  // 尚未加载（loadCharacters 先于本段），此处补转换（幂等：数值不变，字符串 "正面"→1 等）
  for (const [, char] of mod.entities.get('character') ?? []) {
    normalizeRelations(char as any, mod.relationTypes, `mods/${modName}/characters/`)
  }

  // 注释：加载 talents.toml（插件默认 + mod 定义 deepMerge）
  const talentData = loadMerged<Record<string, TalentDef>>('talents.toml', 'talents')
  if (talentData) mod.talentDefs = talentData

  // 注释：加载 talent-gains.toml（素质获得：gain_type + needs）——并入已有天赋定义的 gain 字段
  const talentGainData = loadMerged<Record<string, Partial<TalentDef>>>('talent-gains.toml', 'talents')
  if (talentGainData) {
    for (const [talentId, patch] of Object.entries(talentGainData)) {
      if (!patch || typeof patch !== 'object' || !patch.gain) continue
      if (!mod.talentDefs[talentId]) {
        errorReporter.report({
          source: 'mod-loader',
          severity: 'warning',
          message: `talent-gains.toml 定义了未声明的素质 '${talentId}' 的获得条件（talents.toml 无此素质），跳过`,
        })
        continue
      }
      const target = mod.talentDefs[talentId]
      // 注释：字段级"已定义则不覆盖"——mod 在 talents.toml 写的 gain 优先于
      // talent-gains.toml（插件默认层无条件覆盖会违反三层 override 铁律）
      target.gain = { ...target.gain }
      if (patch.gain.needs !== undefined && target.gain.needs === undefined) target.gain.needs = patch.gain.needs
      if (patch.gain.gain_type !== undefined && target.gain.gain_type === undefined) target.gain.gain_type = patch.gain.gain_type
      if (patch.gain.replace !== undefined && target.gain.replace === undefined) target.gain.replace = patch.gain.replace
    }
  }

  // 注释：加载 gain-rules.toml（条件→获得 规则；gain-rule-system 消费）——
  // 按 id 去重合并（插件默认层 + mod 定义层；mod 同名 id 覆盖插件默认）
  // 数组语义：[[rules]] 平铺；同文件内重复 id → 加载期 error（数据错误）
  function loadGainRules(): Record<string, GainRuleDef> {
    const result: Record<string, GainRuleDef> = {}
    const paths = Object.keys(rawTomlMap).filter(p =>
      p.endsWith('/gain-rules.toml') || p === `/mods/${modName}/definitions/gain-rules.toml`)
    const seen = new Map<string, string>() // id → 首次定义文件（同文件内重复 id 报错）
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      const rules = data.rules
      // 注释：2026-08-16 三轮审查——结构错误显式报错（原 as any[] 对对象结构
      // for...of 抛无文件名的 TypeError，违反"文件名+行号"铁律）
      if (rules !== undefined && !Array.isArray(rules)) {
        throw new Error(`${path}: [[rules]] 必须是数组（TOML 用 [[rules]] 声明规则列表）`)
      }
      for (const rule of (rules as any[]) ?? []) {
        if (!rule || typeof rule !== 'object' || !rule.id) {
          throw new Error(`${path}: gain-rules.toml 的 [[rules]] 条目缺少 id 字段`)
        }
        if (seen.has(rule.id) && seen.get(rule.id) === path) {
          throw new Error(`${path}: 规则 '${rule.id}' 重复定义（同文件内 id 必须唯一）`)
        }
        seen.set(rule.id, path)
        result[rule.id] = rule as GainRuleDef
      }
    }
    return result
  }
  mod.gainRules = loadGainRules()

  // 注释：加载 achievements.toml（成就定义；gain-rule-system 消费）——同上按 id 去重合并
  function loadAchievements(): Record<string, AchievementDef> {
    const result: Record<string, AchievementDef> = {}
    const paths = Object.keys(rawTomlMap).filter(p =>
      p.endsWith('/achievements.toml') || p === `/mods/${modName}/definitions/achievements.toml`)
    const seen = new Map<string, string>()
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      const list = data.achievements
      if (list !== undefined && !Array.isArray(list)) {
        throw new Error(`${path}: [[achievements]] 必须是数组（TOML 用 [[achievements]] 声明成就列表）`)
      }
      for (const a of (list as any[]) ?? []) {
        if (!a || typeof a !== 'object' || !a.id) {
          throw new Error(`${path}: achievements.toml 的 [[achievements]] 条目缺少 id 字段`)
        }
        if (seen.has(a.id) && seen.get(a.id) === path) {
          throw new Error(`${path}: 成就 '${a.id}' 重复定义（同文件内 id 必须唯一）`)
        }
        seen.set(a.id, path)
        result[a.id] = a as AchievementDef
      }
    }
    return result
  }
  mod.achievements = loadAchievements()

  // 注释：加载 counters.toml（计数器+视图定义；counter-system 消费）——同上按 id 去重合并。
  // 文件含 [[counters]]（计数器声明）与 [[views]]（只读视图声明）两个数组段
  function loadCounters(): { defs: Record<string, CounterDef>; views: Record<string, CounterViewDef> } {
    const defs: Record<string, CounterDef> = {}
    const views: Record<string, CounterViewDef> = {}
    const paths = Object.keys(rawTomlMap).filter(p =>
      p.endsWith('/counters.toml') || p === `/mods/${modName}/definitions/counters.toml`)
    const seenD = new Map<string, string>()
    const seenV = new Map<string, string>()
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      const counters = data.counters
      if (counters !== undefined && !Array.isArray(counters)) {
        throw new Error(`${path}: [[counters]] 必须是数组（TOML 用 [[counters]] 声明计数器列表）`)
      }
      for (const c of (counters as any[]) ?? []) {
        if (!c || typeof c !== 'object' || !c.id) {
          throw new Error(`${path}: counters.toml 的 [[counters]] 条目缺少 id 字段`)
        }
        const scope = (c.scope as string) || 'character'
        if (!['player', 'character', 'global'].includes(scope)) {
          throw new Error(`${path}: 计数器 '${c.id}' 的 scope '${scope}' 非法（player/character/global）`)
        }
        // 去重键 = scope:id——同一 id 可分别声明 player/character 两个 scope（不同实体方向），
        // 同 scope 同 id 才冲突
        const dedupKey = `${scope}:${c.id}`
        if (seenD.has(dedupKey) && seenD.get(dedupKey) === path) {
          throw new Error(`${path}: 计数器 '${c.id}'（scope=${scope}）重复定义（同文件内同 scope 下 id 必须唯一）`)
        }
        seenD.set(dedupKey, path)
        defs[dedupKey] = c as CounterDef
      }
      const viewList = data.views
      if (viewList !== undefined && !Array.isArray(viewList)) {
        throw new Error(`${path}: [[views]] 必须是数组（TOML 用 [[views]] 声明视图列表）`)
      }
      for (const v of (viewList as any[]) ?? []) {
        if (!v || typeof v !== 'object' || !v.id) {
          throw new Error(`${path}: counters.toml 的 [[views]] 条目缺少 id 字段`)
        }
        if (seenV.has(v.id) && seenV.get(v.id) === path) {
          throw new Error(`${path}: 视图 '${v.id}' 重复定义（同文件内 id 必须唯一）`)
        }
        seenV.set(v.id, path)
        views[v.id] = v as CounterViewDef
      }
    }
    return { defs, views }
  }
  const loadedCounters = loadCounters()
  mod.counterDefs = loadedCounters.defs
  mod.counterViews = loadedCounters.views
}
