// 模组数据解析（2026-08-15 E1 拆分——mod-loader 解析段独立）
// 依赖方向：mod-types ← mod-validate ← mod-parse ← mod-loader（无环）
import { parse as parseTOML } from '@iarna/toml'
import type { Edge, EntityData, LocationData, MapLayout, MoveConfig } from '../types'
import type { Effect } from '../effect-type-registry'
import { resolveTemplate, deepMerge } from '../template'
import { ATTR } from '../entity-utils'
import { errorReporter } from '../error-reporter'
import {
  modNamedCharactersPrefix,
  modSceneDialoguePath,
  modCharacterDialoguePath,
  modTalkStylesPath,
  PLUGIN_DEFAULT_STYLES_RE,
} from '../data-paths'
import { parseConversationRef, resolveConversation } from '../mod-types'
import type {
  LoadedMod, RawTomlMap, Quest, Conversation, ConversationRef, HConfig, HInstruction,
  MigrationStep, AITargetDef, AIBehaviorSpec, AIWorkTypeDef, AIEntertainmentTypeDef,
  SleepConfig, RandomEventDef, AbilityDef, TalentDef, EquipmentSlot, CalendarConfig,
  NpcSpawn, ReactiveLine, ConversationNode, ItemDef, SetDef, StatusEffectDef, JuelDef,
  AttributeDefinition, ModDependency, PendingSpawn, GainRuleDef, AchievementDef,
  CounterDef, CounterViewDef, BodyShapeDef, BodyShapeTierDef, BattleEffectDef,
  ManualDef, ManualTierTable, ManualConfig,
} from '../mod-types'
import {
  validateCharacterContract,
  validateSceneSteps,
  validateRelations,
  validateAbilityUpgrades,
  validateAbilityXpGrowth,
  validateLocations,
  validateTalents,
  validateAttributeMods,
  validateManualDefs,
  normalizeRelationGroups,
  normalizeRelations,
} from '../mod-validate'

function parseFile(path: string, raw: string): Record<string, any> {
  try {
    return parseTOML(raw) as unknown as Record<string, any>
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`TOML 解析失败：${path}\n${reason}`, { cause: err })
  }
}

/**
 * 插件默认层 [styles] 收集（2026-08-23）：
 * 各插件 data/default/talk/styles.toml（随 pluginDefaultModules glob 进入 rawTomlMap，
 * Layer 1 优先级；mod 层同名键整体覆盖）。多插件同名键按 rawTomlMap 顺序后者覆盖前者。
 * 路径形态：/src/plugins/{插件}/data/default/talk/styles.toml
 */
export function collectPluginDefaultStyles(rawTomlMap: RawTomlMap): Record<string, Record<string, any>> {
  const defaultStyles: Record<string, Record<string, any>> = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!PLUGIN_DEFAULT_STYLES_RE.test(path)) continue
    const data = parseFile(path, raw)
    const styles = data.styles as Record<string, Record<string, any>> | undefined
    if (styles && typeof styles === 'object') {
      for (const [name, fields] of Object.entries(styles)) {
        if (fields && typeof fields === 'object') defaultStyles[name] = fields
      }
    }
  }
  return defaultStyles
}

// 注释：解析 meta.toml [ui_text] 段（key → 文本；空值视为未配置，回退引擎默认）
function parseUiTexts(metaSection: Record<string, any>): Record<string, string> {
  const raw = metaSection.ui_text
  if (!raw || typeof raw !== 'object') return {}
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && value !== '') {
      result[key] = value
    }
  }
  return result
}

function loadEntriesByPrefix(
  rawTomlMap: RawTomlMap,
  prefix: string,
): Map<string, EntityData> {
  const result = new Map<string, EntityData>()
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (path.startsWith(prefix) && path.endsWith('.toml')) {
      const data = parseFile(path, raw) as EntityData
      const id = (data.id as string) ?? path.slice(prefix.length, -5)
      result.set(id, data)
    }
  }
  return result
}

function loadLocations(
  rawTomlMap: RawTomlMap,
  modName: string,
): Map<string, LocationData> {
  const result = new Map<string, LocationData>()
  const prefix = `/mods/${modName}/maps/locations/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw) as any
    // Support both [[locations]] array and single-object file
    const entries: any[] = data.locations ?? [data]
    for (const loc of entries) {
      if (!loc.id) {
        throw new Error(`${path}: location 缺少 id 字段`)
      }
      if (loc.parent === undefined) {
        loc.parent = null
      }
      // Silently ignore exits — new format uses parent chain + graph
      delete loc.exits
      result.set(loc.id, loc as LocationData)
    }
  }
  return result
}

function loadGraph(
  rawTomlMap: RawTomlMap,
  modName: string,
): Edge[] {
  const result: Edge[] = []
  const prefix = `/mods/${modName}/maps/graph/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw) as any
    const edges = (data.edges as Edge[]) ?? []
    for (const edge of edges) {
      if (!edge.from || !edge.to) {
        throw new Error(`${path}: edge 缺少 from 或 to 字段`)
      }
      result.push(edge)
    }
  }
  return result
}

/**
 * 将 attributes.toml 中定义的默认值同步到角色实体
 * 命名空间 = category 的值：
 *   category="ability" → entity.abilities[name] = { level, xp: 0 }
 *   category="parameter" → entity.params[name] = defaultValue
 *   其他 category → entity[category][name] = defaultValue
 */
function applyAttributeDefaults(
  entity: EntityData,
  attributes: Record<string, AttributeDefinition>,
): void {
  for (const [attrName, def] of Object.entries(attributes)) {
    const defaultValue = def.default ?? 0
    if (def.category === 'ability') {
      if (!entity.abilities) entity.abilities = {}
      if (entity.abilities[attrName] === undefined) {
        entity.abilities[attrName] = { level: defaultValue as number, xp: 0 }
      }
    } else {
      const nsMap: Record<string, string> = { parameter: 'params', ability: 'abilities' }
      const ns = nsMap[def.category] ?? def.category
      if (!entity[ns]) entity[ns] = {}
      if (entity[ns][attrName] === undefined) {
        entity[ns][attrName] = defaultValue
      }
    }
  }
}

/**
 * 读档/运行时补齐缺失属性（标准角色契约 spec §10.1 决策 11b）：
 * 缺字段 → 用 attributes default 按 canonical 命名空间补齐 + warning（不静默）。
 * 供 save-system restoreFromSave 等恢复路径调用。
 * 返回补齐的属性个数（读档汇总行统计用）。
 */
export function fillMissingAttributes(
  char: EntityData,
  attributes: Record<string, AttributeDefinition>,
  source: string,
): number {
  if (!char || !attributes) return 0
  const nsMap: Record<string, string> = { parameter: 'params', ability: 'abilities' }
  let filledCount = 0
  for (const [attrName, def] of Object.entries(attributes)) {
    const defaultValue = def.default ?? 0
    const ns = def.category === 'ability' ? 'abilities' : (nsMap[def.category ?? ''] ?? def.category ?? 'base')
    if (!char[ns]) char[ns] = {}
    if (char[ns][attrName] !== undefined) continue
    char[ns][attrName] = def.category === 'ability' ? { level: defaultValue as number, xp: 0 } : defaultValue
    filledCount++
    errorReporter.report({
      source: 'save-system',
      severity: 'warning',
      message: `${source}：角色 '${char.id}' 缺属性 '${attrName}'，已用默认值 ${defaultValue} 补齐（命名空间 ${ns}）`,
      suggestion: '在角色数据或存档迁移中补该字段；补齐值来自 attributes.toml 默认',
    })
  }
  return filledCount
}

/**
 * 角色契约校验（标准角色契约 spec §10.1 决策 11a，加载时执行）：
 * ① 裸字段检查（通用机制，core 不认具体名）：属性承载命名空间（base/params/abilities/talents）
 *    中的键必须在合并定义集（attributes/abilities/talents/status-effects/relations）中存在
 * ② 插件注册的校验器（如 h-core 的"最小必需集"）——具体字段名在插件层声明
 * 校验失败一律 warning+建议（errorReporter），不阻止加载
 */
export function parseModData(modName: string, rawTomlMap: RawTomlMap): LoadedMod {
  const metaPath = `/mods/${modName}/meta.toml`
  if (!(metaPath in rawTomlMap)) {
    throw new Error(
      `模组 '${modName}' 不存在：找不到 ${metaPath}（请检查 era-engine.config.toml 中的 active_mod 是否指向有效的模组目录）`,
    )
  }

  const meta = parseFile(metaPath, rawTomlMap[metaPath])
  const metaSection = meta.meta
  if (!metaSection) {
    throw new Error(
      `${metaPath}：缺少 [meta] 段，请添加 [meta] 并包含 id、name、version 字段`,
    )
  }

  const mod: LoadedMod = {
    id: (metaSection.id as string) ?? '',
    name: (metaSection.name as string) ?? '',
    version: (metaSection.version as string) ?? '',
    dependencies: (metaSection.dependencies as ModDependency[]) ?? [],
    startingLocation: (metaSection.starting_location as string) ?? undefined,
    playerCharacter: (metaSection.player_character as string) ?? undefined,
    title: (metaSection.title as string) ?? undefined,
    description: (metaSection.description as string) ?? undefined,
    titleImage: (metaSection.title_image as string) ?? undefined,
    // 注释：counter-system 消费（counters.toml；插件默认层 + mod 层按 id 合并）
    counterDefs: {},
    counterViews: {},
    loadingImage: (metaSection.loading_image as string) ?? undefined,
    loadingVideo: (metaSection.loading_video as string) ?? undefined,
    // 注释：升级结算开关（erArk base_setting[1]/[2] 语义）——缺省全开
    upgradeSettings: {
      player_sleep: (metaSection.upgrade_on_player_sleep as boolean | undefined) ?? true,
      npc_sleep: (metaSection.upgrade_on_npc_sleep as boolean | undefined) ?? true,
      npc_h_end: (metaSection.upgrade_on_npc_h_end as boolean | undefined) ?? true,
    },
    // 注释：世界观文案（顶层 [ui_text] 段，key → 文本；空值视为未配置回退默认）
    uiTexts: parseUiTexts(meta),
    sleepConfig: {},
    entities: new Map(),
    locations: new Map(),
    graph: [],
    layouts: new Map(),
    bindings: {},
    theme: {},
    attributes: {},
    equipmentSlots: [],
    calendar: null,
    npcSpawns: [],
    sceneDialogue: [],
    characterDialogue: [],
    characterSpecificDialogue: new Map(),
    conversations: {
      character: new Map(),
      global: new Map(),
      quest: new Map(),
      event: new Map(),
      scene: new Map(),
    },
    // 注释：Phase 8-10 新增
    items: {},
    sets: [],
    statusEffects: {},
    battleEffects: {},
    juelDefs: {},
    abilities: {},
    // 注释：秘籍-技能系统（2026-09-23）——定义桶的初值（加载在 abilities 之后）
    manuals: {},
    manualTiers: {},
    manualConfig: {},
    quests: new Map(),
    // 注释：C3：mod 自定义脚本（parseModData 只给空 Map——脚本 glob 加载在 loadMod 副作用区）
    scripts: new Map(),
    talentDefs: {},
    gainRules: {},
    achievements: {},
    styles: {},
    relationTypes: {},
    relationPairs: {},
    relationGroups: {},
    moveConfig: { parent_time_cost: 10, child_time_cost: 5, edge_default_time_cost: 10 },
    // 注释：Phase H
    hConfig: {},
    instructions: [],
    // 注释：NPC AI（npc-ai-system 消费）
    aiTargets: [],
    aiBehaviors: {},
    aiWorkTypes: {},
    aiEntertainmentTypes: {},
    // 注释：随机事件（random-event-system 消费）
    events: [],
  }

  // 注释：合并插件默认 + mod 定义的属性
  // Layer 1: /src/plugins/*/data/default/attributes.toml
  // Layer 3: /mods/${modName}/definitions/attributes.toml
  for (const path of Object.keys(rawTomlMap).filter(p => p.endsWith('/attributes.toml') && (p.startsWith('/src/plugins/') || p === `/mods/${modName}/definitions/attributes.toml`))) {
    const data = parseFile(path, rawTomlMap[path])
    mod.attributes = deepMerge(mod.attributes, (data.attributes as Record<string, AttributeDefinition>) ?? {}) as Record<string, AttributeDefinition>
  }

  const bindPath = `/mods/${modName}/bindings.toml`
  if (bindPath in rawTomlMap) {
    const data = parseFile(bindPath, rawTomlMap[bindPath])
    mod.bindings =
      (data.bindings as Record<string, Record<string, string>>) ?? {}
  }

  const charTemplatePrefix = `/mods/${modName}/templates/character/`
  mod.entities.set(
    '__templates_character__',
    loadEntriesByPrefix(rawTomlMap, charTemplatePrefix),
  )

  const itemTemplatePrefix = `/mods/${modName}/templates/item/`
  mod.entities.set(
    '__templates_item__',
    loadEntriesByPrefix(rawTomlMap, itemTemplatePrefix),
  )

  const rosterPath = `/mods/${modName}/characters/roster.toml`
  const characters = new Map<string, EntityData>()
  const pendingSpawns: PendingSpawn[] = []
  if (rosterPath in rawTomlMap) {
    const data = parseFile(rosterPath, rawTomlMap[rosterPath])
    const roster = (data.roster as EntityData[]) ?? []
    const templates = mod.entities.get('__templates_character__')!
    for (const entry of roster) {
      const spawnCondition = entry.spawn_condition as string | undefined
      let resolved: EntityData = { ...entry }
      if (entry.template) {
        try {
          const parentTemplate = resolveTemplate(
            entry.template as string,
            templates,
          )
          resolved = deepMerge(parentTemplate, entry)
        } catch (e) {
          throw new Error(
            `${rosterPath}: 角色 '${entry.id}' 的模板 '${entry.template}' 解析失败: ${(e as Error).message}`,
            { cause: e },
          )
        }
      }
      // 注释：契约最终化（默认值 + abilities 展开 + talents 初始化）——
      // pendingSpawns 也在此完成（spawn 激活时数据已完整）
      finalizeCharacterData(resolved, mod)

      if (spawnCondition) {
        // 注释：条件激活角色——暂不注册，等待条件满足后动态创建
        delete resolved.spawn_condition
        pendingSpawns.push({ id: entry.id as string, data: resolved, condition: spawnCondition })
      } else {
        characters.set(entry.id as string, resolved)
      }
    }
  }
  // 注释：加载 named 角色（characters/named/{charId}/base.toml）
  // 同名 ID 覆盖 roster 条目（升级路径：roster → named）
  const namedPrefix = modNamedCharactersPrefix(modName)
  const templates = mod.entities.get('__templates_character__')!
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    const rest = path.startsWith(namedPrefix) ? path.slice(namedPrefix.length) : ''
    if (!rest.endsWith('/base.toml')) continue
    const charId = rest.split('/')[0]
    if (!charId) continue
    const data = parseFile(path, raw) as EntityData
    let resolved: EntityData = { ...data }
    if (data.template) {
      try {
        const parentTemplate = resolveTemplate(data.template as string, templates)
        resolved = deepMerge(parentTemplate, data)
      } catch (e) {
        throw new Error(
          `${path}: 角色 '${charId}' 的模板 '${data.template}' 解析失败: ${(e as Error).message}`,
          { cause: e },
        )
      }
    }
    // 注释：契约最终化（默认值 + abilities 展开 + talents 初始化）
    finalizeCharacterData(resolved, mod)
    characters.set(charId, resolved)
  }

  mod.entities.set('character', characters)
  if (pendingSpawns.length > 0) mod.pendingSpawns = pendingSpawns

  mod.locations = loadLocations(rawTomlMap, modName)
  mod.graph = loadGraph(rawTomlMap, modName)

  // 注释：加载视觉地图 layout JSON
  const layoutPrefix = `/mods/${modName}/maps/layout/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(layoutPrefix) || !path.endsWith('.json')) continue
    const data = parseFile(path, raw) as MapLayout
    const layoutId = path.slice(layoutPrefix.length).replace(/\.json$/, '')
    mod.layouts.set(layoutId, data)
  }

  // 注释：加载移动配置（插件默认 + mod override）
  const moveData = loadMerged<{ move: MoveConfig }>('move.toml', 'move')
  if (moveData?.move) mod.moveConfig = moveData.move

  const themePath = `/mods/${modName}/theme.toml`
  if (themePath in rawTomlMap) {
    mod.theme = parseFile(themePath, rawTomlMap[themePath]) as Record<
      string,
      Record<string, string>
    >
  }

  // 注释：加载定义数据——插件默认（Layer 1）+ mod 定义（Layer 3）
  // 插件默认在 /src/plugins/*/data/default/ 下，mod 定义在 /mods/${modName}/definitions/
  // 同名字段：mod 覆盖插件默认
  function loadMerged<T>(file: string, key: string, skipDeepMerge?: boolean): T | undefined {
    const paths = Object.keys(rawTomlMap).filter(p => p.endsWith('/' + file) || p === `/mods/${modName}/definitions/${file}`)
    if (paths.length === 0) return undefined
    let result: any = {}
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      if (skipDeepMerge) {
        result[key] = data[key] ?? result[key]
      } else {
        result = deepMerge(result, (data as any)[key] ?? {})
      }
    }
    return result as T
  }

  // 注释：equipment.toml 和 calendar.toml 是 mod 文化/显示层定义
  const equipmentData = loadMerged<{ slots: EquipmentSlot[] }>('equipment.toml', 'slots', true)
  if (equipmentData?.slots) mod.equipmentSlots = equipmentData.slots

  const calendarPath = `/mods/${modName}/definitions/calendar.toml`
  if (calendarPath in rawTomlMap) {
    const data = parseFile(calendarPath, rawTomlMap[calendarPath])
    const cal = data.calendar as CalendarConfig | undefined
    if (cal) {
      mod.calendar = {
        month_names: cal.month_names ?? [],
        weekday_names: cal.weekday_names ?? [],
        hour_names: cal.hour_names,
      }
    }
  }

  // 注释：加载 npc.toml（spawns）
  const npcPath = `/mods/${modName}/characters/npc.toml`
  if (npcPath in rawTomlMap) {
    const data = parseFile(npcPath, rawTomlMap[npcPath])
    mod.npcSpawns = (data.spawns as NpcSpawn[]) ?? []
  }

  // 注释：加载场景通用口上
  const sceneDialoguePath = modSceneDialoguePath(modName)
  if (sceneDialoguePath in rawTomlMap) {
    const data = parseFile(sceneDialoguePath, rawTomlMap[sceneDialoguePath])
    mod.sceneDialogue = (data.scene_lines as ReactiveLine[]) ?? []
  }

  // 注释：加载角色通用口上
  const charDialoguePath = modCharacterDialoguePath(modName)
  if (charDialoguePath in rawTomlMap) {
    const data = parseFile(charDialoguePath, rawTomlMap[charDialoguePath])
    mod.characterDialogue = (data.character_lines as ReactiveLine[]) ?? []
  }

  // 注释：加载角色专属口上
  function loadDialogueForPrefix(prefix: string): void {
    for (const [path, raw] of Object.entries(rawTomlMap)) {
      if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
      const rest = path.slice(prefix.length)
      const parts = rest.split('/')
      if (parts.length < 2) continue
      const charId = parts[0]
      if (parts.length === 2 && parts[1] === 'dialogue.toml') {
        const data = parseFile(path, raw)
        const lines = (data.lines as ReactiveLine[]) ?? []
        mod.characterSpecificDialogue.set(charId, lines)
      }
    }
  }
  // 角色专属口上只扫规范化位置 characters/named/{charId}/（2026-08-23 移除旧结构 dialogue/ 兼容，
  // 夹具已迁移，无真实 mod 使用旧结构）
  loadDialogueForPrefix(modNamedCharactersPrefix(modName))

  // 注释：加载 conversation（4 种来源）
  function parseConversation(path: string, raw: string, name: string): Conversation {
    const data = parseFile(path, raw)
    return {
      id: (data.id as string) ?? name.replace(/\.toml$/, ''),
      condition: data.condition as string | undefined,
      nodes: (data.nodes as ConversationNode[]) ?? [],
    }
  }

  // 注释：1. 角色 conversation（characters/named/{charId}/conversations/[{subdir}/]{name}.toml）
  for (const prefix of [modNamedCharactersPrefix(modName)]) {
    for (const [path, raw] of Object.entries(rawTomlMap)) {
      if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
      const rest = path.slice(prefix.length)
      const convIdx = rest.indexOf('/conversations/')
      if (convIdx < 0) continue
      const charId = rest.slice(0, convIdx)
      const name = rest.slice(convIdx + '/conversations/'.length).replace(/\.toml$/, '')
      if (!charId || !name) continue
      const conv = parseConversation(path, raw, name)
      if (!mod.conversations.character.has(charId)) {
        mod.conversations.character.set(charId, new Map())
      }
      mod.conversations.character.get(charId)!.set(name, conv)
    }
  }

  // 注释：2. 全局 conversation（conversations/{name}.toml）
  const globalConvPrefix = `/mods/${modName}/conversations/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(globalConvPrefix) || !path.endsWith('.toml')) continue
    const name = path.slice(globalConvPrefix.length).replace(/\.toml$/, '')
    const conv = parseConversation(path, raw, name)
    mod.conversations.global.set(name, conv)
  }

  // 注释：3. quest/event conversation（quests/munu/**/conversations/{path}.toml）
  for (const type of ['quest', 'event'] as const) {
    const convDir = `/mods/${modName}/${type}s/`
    for (const [path, raw] of Object.entries(rawTomlMap)) {
      if (!path.startsWith(convDir) || !path.endsWith('.toml')) continue
      if (!path.includes('/conversations/')) continue
      const relPath = path.slice(convDir.length)
      const convPath = relPath.replace(/\.toml$/, '')
      const conv = parseConversation(path, raw, convPath.split('/').pop()!)
      mod.conversations[type].set(convPath, conv)
    }
  }

  // 注释：mod 层文件定义的物品 id（revalidateItemUses 用——只重校验 mod 层，
  // 插件默认层物品的 use 由各自插件负责，不重复警告）
  const modLayerIds = new Set<string>()

  // 注释：加载 items——单文件 items.toml（插件默认 + mod definitions）+ 目录拆分
  // definitions/items/*.toml 与 data/default/items/*.toml（2026-08-12：物品按类别分文件）；
  // 合并规则：插件默认先合并（同 id 覆盖合法），mod 文件间同 id 重复 → error（文件名+行号）
  function loadItemDefs(): Record<string, ItemDef> {
    const result: Record<string, ItemDef> = {}
    // 注释：插件默认层已合并过的 id——mod 覆盖插件默认合法（deepMerge mod 优先），不触发重复 error
    const pluginIds = new Set<string>()
    const isItemFile = (path: string) =>
      path.endsWith('/items.toml')
      || path.includes('/definitions/items/')
      || path.includes('/data/default/items/')
    const mergeInto = (path: string, raw: string, checkDuplicate: boolean) => {
      const data = parseFile(path, raw)
      const items = (data as any).items as Record<string, ItemDef> | undefined
      if (!items) return
      // 注释：字段校验只对 mod 层生效（插件默认数据假设自检合格）——与 checkDuplicate 独立
      const shouldValidate = path.startsWith('/mods/')
      for (const [id, def] of Object.entries(items)) {
        if (!def || typeof def !== 'object') continue
        if (checkDuplicate && !pluginIds.has(id) && id in result) {
          errorReporter.report({
            source: 'mod-loader',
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
        if (!checkDuplicate) pluginIds.add(id)
        if (!shouldValidate) continue
        // 注释：物品字段校验（grill Q8 定案）——用合并结果判断（mod 覆盖插件默认时继承未覆盖字段）
        const merged = result[id] as ItemDef | undefined
        if (typeof merged?.body_slot === 'number' && merged.body_slot >= 0 && !merged.body_auto_remove) {
          errorReporter.report({
            source: 'mod-loader',
            severity: 'error',
            message: `物品 '${id}' 缺少 body_auto_remove（${path}）——body_slot≥0 的物品必须声明 manual/h_end/expiry`,
          })
        }
        // 注释：use 兼容字符串与数组两种写法（grill Q2：use 数组化；旧数据有字符串写法）
        if (def.use !== undefined && !Array.isArray(def.use) && typeof def.use !== 'string') {
          errorReporter.report({
            source: 'mod-loader',
            severity: 'warning',
            message: `物品 '${id}' 的 use 必须是 string 或数组（${path}）`,
          })
        }
        // 注释：use 未注册检查不在此处（时序——插件自定义 use 在插件 onLoad 注册，晚于
        // mod 数据加载；见 revalidateItemUses()：插件注册后对 mod 层物品补跑，防误报）
        if (def.consume !== undefined && typeof def.consume !== 'boolean') {
          errorReporter.report({ source: 'mod-loader', severity: 'warning', message: `物品 '${id}' 的 consume 必须是 boolean（${path}）` })
        }
        for (const f of ['price', 'level', 'time_cost'] as const) {
          const v = (def as any)[f]
          if (v !== undefined && typeof v !== 'number') {
            errorReporter.report({ source: 'mod-loader', severity: 'warning', message: `物品 '${id}' 的 ${f} 必须是 number（${path}）` })
          }
        }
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
    return result
  }
  mod.items = loadItemDefs()
  // 注释：mod 层物品 id 集合——revalidateItemUses 补跑用（use 校验时序：插件注册后执行）
  mod.modItemLayerIds = modLayerIds

  // 注释：角色 equipment 引用物品存在性校验（2026-08-12 第三轮审计）——
  // roster/named 穿不存在的物品 → 服装前提恒显示"已穿"但物品定义缺失（静默），精准报错
  // 注意：放在 items 合并之后（角色加载先于 items，此处补校验）
  for (const [, char] of mod.entities.get('character') ?? []) {
    const equip = (char as any)?.equipment as Record<string, string> | undefined
    if (!equip) continue
    for (const [slot, itemId] of Object.entries(equip)) {
      if (!mod.items[itemId]) {
        errorReporter.report({
          source: 'mod-loader',
          severity: 'error',
          message: `角色 '${(char as any).id ?? '?'}' 的 equipment.${slot} 引用了不存在的物品 '${itemId}'`,
          suggestion: `检查 items.toml / definitions/items/ 是否定义了该物品（可用物品示例：${Object.keys(mod.items).slice(0, 5).join('、')}）`,
        })
      }
    }
  }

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

  // 注释：加载 body-shape.toml（身材档位表；body-shape-system 消费）——
  // 插件默认层（data/default/） + mod definitions 层，按 维度(chest/hip)→档位名 deepMerge
  // （mod 可覆盖默认层的 min/max/default）。结构错误（非数组/缺字段）→ error（文件名+行号）；
  // 档位表本身不单调/缺默认档 → warning（运行时按 min 排序收边兜底）。
  function loadBodyShape(): BodyShapeDef {
    const result: BodyShapeDef = {}
    let penisPath = 'body-shape.toml'
    let vaginaPath = 'body-shape.toml'
    let heightPath = 'body-shape.toml'
    let weightPath = 'body-shape.toml'
    let bodyFatPath = 'body-shape.toml'
    let shoulderPath = 'body-shape.toml'
    let circumferencePath = 'body-shape.toml'
    let legPath = 'body-shape.toml'
    let malePath = 'body-shape.toml'
    let acgPath = 'body-shape.toml'

    // 注释：阴茎 model/fallback 的字段级合并（mod 可只覆盖其中一个字段/通道）。
    const mergePenisChannel = (prev: any, raw: any, path: string, dim: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.penis.model.${dim}] 必须是表`)
      }
      return { ...(prev ?? {}), ...raw }
    }
    const mergePenisModel = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.penis.model] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      for (const key of ['reference_state', 'anchor_normal_max', 'theoretical_max']) {
        if (raw[key] !== undefined) out[key] = raw[key]
      }
      for (const ch of ['length', 'girth']) {
        if (raw[ch] !== undefined) out[ch] = mergePenisChannel(out[ch], raw[ch], path, ch)
      }
      return out
    }
    const mergePenisFallback = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.penis.fallback] 必须是表`)
      }
      return { ...(prev ?? {}), ...raw }
    }
    const mergeHeightFallback = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.height.fallback] 必须是表`)
      }
      return { ...(prev ?? {}), ...raw }
    }
    const mergeWeightFallback = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.weight.fallback] 必须是表`)
      }
      return { ...(prev ?? {}), ...raw }
    }
    const mergeBodyFatFallback = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.body_fat.fallback] 必须是表`)
      }
      return { ...(prev ?? {}), ...raw }
    }
    const mergeShoulderFallback = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.shoulder.fallback] 必须是表`)
      }
      return { ...(prev ?? {}), ...raw }
    }

    // 注释：generation/growth 字段级合并（表递归合并，数组整体替换）。
    const deepMergePenis = (prev: any, raw: any): any => {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw
      const out: any = { ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {}) }
      for (const [k, v] of Object.entries(raw)) {
        if (v === null) { delete out[k]; continue }
        out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMergePenis(out[k], v) : v
      }
      return out
    }
    const mergePenisGeneration = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.penis.generation] 必须是表`)
      }
      return deepMergePenis(prev, raw)
    }
    const mergePenisGrowth = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.penis.growth] 必须是表`)
      }
      return deepMergePenis(prev, raw)
    }
    // 注释：女性阴道——sex/比例标量覆盖，fallback 字段级，generation/growth 递归合并。
    const mergeVagina = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.vagina] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      for (const key of ['sex', 'inner_ratio', 'outer_ratio']) {
        if (raw[key] !== undefined) out[key] = raw[key]
      }
      if (raw.fallback !== undefined) {
        if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
          throw new Error(`${path}: [body_shape.vagina.fallback] 必须是表`)
        }
        out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
      }
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.vagina.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.vagina.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }
    // 注释：女性体重（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
    const mergeWeight = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.weight] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) out.fallback = mergeWeightFallback(prev?.fallback, raw.fallback, path)
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.weight.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.weight.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }
    // 注释：女性体脂率（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
    const mergeBodyFat = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.body_fat] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) out.fallback = mergeBodyFatFallback(prev?.fallback, raw.fallback, path)
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.body_fat.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.body_fat.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }
    // 注释：女性肩宽（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
    const mergeShoulder = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.shoulder] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) out.fallback = mergeShoulderFallback(prev?.fallback, raw.fallback, path)
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.shoulder.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.shoulder.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }

    // 注释：女性围度（独立算法库）——sex 标量覆盖，fallback 字段级，generation/d/child 递归合并。
    const mergeCircumference = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.circumference] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) {
        if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
          throw new Error(`${path}: [body_shape.circumference.fallback] 必须是表`)
        }
        out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
      }
      for (const key of ['generation', 'd', 'child'] as const) {
        if (raw[key] !== undefined) {
          if (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key])) {
            throw new Error(`${path}: [body_shape.circumference.${key}] 必须是表`)
          }
          out[key] = deepMergePenis(prev?.[key], raw[key])
        }
      }
      return out
    }

    // 注释：女性腿长（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
    const mergeLeg = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.leg] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) {
        if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
          throw new Error(`${path}: [body_shape.leg.fallback] 必须是表`)
        }
        out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
      }
      for (const key of ['generation', 'growth'] as const) {
        if (raw[key] !== undefined) {
          if (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key])) {
            throw new Error(`${path}: [body_shape.leg.${key}] 必须是表`)
          }
          out[key] = deepMergePenis(prev?.[key], raw[key])
        }
      }
      return out
    }

    // 注释：男性四量——各子段字段级合并（身高档位沿用女性共享 tier 表；子段复用对应 merge）。
    const mergeMale = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.male] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      for (const key of ['height', 'weight', 'body_fat', 'shoulder'] as const) {
        if (raw[key] === undefined) continue
        if (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key])) {
          throw new Error(`${path}: [body_shape.male.${key}] 必须是表`)
        }
        const base = prev?.[key]
        if (key === 'weight') out.weight = mergeWeight(base, raw.weight, path)
        else if (key === 'body_fat') out.body_fat = mergeBodyFat(base, raw.body_fat, path)
        else if (key === 'shoulder') out.shoulder = mergeShoulder(base, raw.shoulder, path)
        else {
          const m: any = { ...(base ?? {}) }
          if (raw.height.sex !== undefined) m.sex = raw.height.sex
          if (raw.height.fallback !== undefined) m.fallback = mergeHeightFallback(base?.fallback, raw.height.fallback, path)
          if (raw.height.generation !== undefined) m.generation = deepMergePenis(base?.generation, raw.height.generation)
          if (raw.height.growth !== undefined) m.growth = deepMergePenis(base?.growth, raw.height.growth)
          out.height = m
        }
      }
      return out
    }

    // 注释：ACG 段——身高复用男性身高合并（含自带的 tiers/default）；体重/体脂用 ACG 生成规则；
    // 肩宽/围度/腿长复用既有 merge；timing/archetypes 字段级合并（数组整体替换）。
    const mergeAcgHeight = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.acg.height] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.default !== undefined) out.default = raw.default
      if (raw.tiers !== undefined) {
        if (!raw.tiers || typeof raw.tiers !== 'object' || Array.isArray(raw.tiers)) {
          throw new Error(`${path}: [body_shape.acg.height.tiers] 必须是表（档位名 → {min,max}）`)
        }
        const tiers: any = {}
        for (const [name, t] of Object.entries(raw.tiers as Record<string, any>)) {
          if (!t || typeof t !== 'object' || Array.isArray(t) ||
              !isNum(t.min) || !isNum(t.max) || !(t.min < t.max)) {
            throw new Error(`${path}: [body_shape.acg.height.tiers] 档 '${name}' 需含数字 min<max`)
          }
          tiers[name] = { min: t.min, max: t.max }
        }
        out.tiers = { ...(prev?.tiers ?? {}), ...tiers }
      }
      if (raw.fallback !== undefined) out.fallback = mergeHeightFallback(prev?.fallback, raw.fallback, path)
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.acg.height.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.acg.height.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }
    const mergeAcgWeight = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.acg.weight] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) out.fallback = mergeWeightFallback(prev?.fallback, raw.fallback, path)
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.acg.weight.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.acg.weight.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }
    const mergeAcgBodyFat = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.acg.body_fat] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.sex !== undefined) out.sex = raw.sex
      if (raw.fallback !== undefined) out.fallback = mergeBodyFatFallback(prev?.fallback, raw.fallback, path)
      if (raw.generation !== undefined) {
        if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
          throw new Error(`${path}: [body_shape.acg.body_fat.generation] 必须是表`)
        }
        out.generation = deepMergePenis(prev?.generation, raw.generation)
      }
      if (raw.growth !== undefined) {
        if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
          throw new Error(`${path}: [body_shape.acg.body_fat.growth] 必须是表`)
        }
        out.growth = deepMergePenis(prev?.growth, raw.growth)
      }
      return out
    }
    const mergeAcg = (prev: any, raw: any, path: string): any => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: [body_shape.acg] 必须是表`)
      }
      const out: any = { ...(prev ?? {}) }
      if (raw.archetypes_enabled !== undefined) out.archetypes_enabled = raw.archetypes_enabled
      if (raw.timing !== undefined) {
        if (!raw.timing || typeof raw.timing !== 'object' || Array.isArray(raw.timing)) {
          throw new Error(`${path}: [body_shape.acg.timing] 必须是表`)
        }
        out.timing = { ...(prev?.timing ?? {}), ...raw.timing }
      }
      if (raw.archetypes !== undefined) {
        if (!raw.archetypes || typeof raw.archetypes !== 'object' || Array.isArray(raw.archetypes)) {
          throw new Error(`${path}: [body_shape.acg.archetypes] 必须是表`)
        }
        const arch: any = { ...(prev?.archetypes ?? {}) }
        for (const [name, a] of Object.entries(raw.archetypes as Record<string, any>)) {
          if (!a || typeof a !== 'object' || Array.isArray(a)) {
            throw new Error(`${path}: [body_shape.acg.archetypes.${name}] 必须是表`)
          }
          const merged: any = { ...(arch[name] ?? {}), ...a }
          if (a.bias !== undefined) {
            if (!a.bias || typeof a.bias !== 'object' || Array.isArray(a.bias)) {
              throw new Error(`${path}: [body_shape.acg.archetypes.${name}.bias] 必须是表`)
            }
            merged.bias = deepMergePenis(arch[name]?.bias, a.bias)
          }
          if (a.optional !== undefined) merged.optional = a.optional
          if (a.examples !== undefined) merged.examples = a.examples
          arch[name] = merged
        }
        out.archetypes = arch
      }
      if (raw.height !== undefined) out.height = mergeAcgHeight(prev?.height, raw.height, path)
      if (raw.weight !== undefined) out.weight = mergeAcgWeight(prev?.weight, raw.weight, path)
      if (raw.body_fat !== undefined) out.body_fat = mergeAcgBodyFat(prev?.body_fat, raw.body_fat, path)
      if (raw.shoulder !== undefined) out.shoulder = mergeShoulder(prev?.shoulder, raw.shoulder, path)
      if (raw.circumference !== undefined) out.circumference = mergeCircumference(prev?.circumference, raw.circumference, path)
      if (raw.leg !== undefined) out.leg = mergeLeg(prev?.leg, raw.leg, path)
      return out
    }
    const isNum = (v: any): boolean => typeof v === 'number' && Number.isFinite(v)
    const isPair = (v: any): boolean =>
      Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) && v[0] < v[1]
    const weightsSumTo1 = (w: Record<string, any>): boolean => {
      let sum = 0
      for (const v of Object.values(w)) {
        if (!isNum(v) || v < 0) return false
        sum += v
      }
      return Math.abs(sum - 1) <= 1e-3
    }
    const validateCoefficientGen = (c: any, label: string, path: string): void => {
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        throw new Error(`${path}: [body_shape.penis.generation.${label}] 必须是表`)
      }
      for (const part of ['main', 'low', 'high'] as const) {
        const p: any = c[part]
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
          throw new Error(`${path}: [body_shape.penis.generation.${label}.${part}] 必须是表`)
        }
        const keys = part === 'main' ? ['weight', 'mean', 'sd', 'min', 'max'] : ['weight', 'min', 'max']
        for (const k of keys) {
          if (!isNum(p[k])) throw new Error(`${path}: [body_shape.penis.generation.${label}.${part}] ${k} 必须是有限数字`)
        }
        if (!(p.min < p.max)) throw new Error(`${path}: [body_shape.penis.generation.${label}.${part}] 需 min < max`)
        if (part === 'main' && !(p.sd > 0)) throw new Error(`${path}: [body_shape.penis.generation.${label}.main] sd 必须 > 0`)
      }
      if (!weightsSumTo1({ main: c.main.weight, low: c.low.weight, high: c.high.weight })) {
        throw new Error(`${path}: [body_shape.penis.generation.${label}] weight 之和必须 ≈ 1`)
      }
    }
    const validateGeneration = (g: any, path: string): void => {
      if (typeof g.tail_mode !== 'boolean') throw new Error(`${path}: [body_shape.penis.generation] tail_mode 必须是 boolean`)
      if (!isNum(g.tail_prob) || g.tail_prob < 0 || g.tail_prob > 0.5) {
        throw new Error(`${path}: [body_shape.penis.generation] tail_prob 需在 [0, 0.5]`)
      }
      for (const k of ['length_bounds', 'girth_bounds', 'length_tail_low', 'length_tail_high', 'girth_tail_low', 'girth_tail_high']) {
        if (!isPair(g[k])) throw new Error(`${path}: [body_shape.penis.generation] ${k} 必须是 [min, max]（min<max）`)
      }
      if (!g.populations || typeof g.populations !== 'object' || Array.isArray(g.populations) || Object.keys(g.populations).length === 0) {
        throw new Error(`${path}: [body_shape.penis.generation.populations] 至少要有一个人群`)
      }
      for (const [name, p] of Object.entries(g.populations)) {
        const pp: any = p
        if (!pp || typeof pp !== 'object' || Array.isArray(pp)) {
          throw new Error(`${path}: [body_shape.penis.generation.populations.${name}] 必须是表`)
        }
        for (const k of ['length_mean', 'length_sd', 'girth_mean', 'girth_sd']) {
          if (!isNum(pp[k])) throw new Error(`${path}: [body_shape.penis.generation.populations.${name}] ${k} 必须是有限数字`)
        }
        if (!(pp.length_sd > 0) || !(pp.girth_sd > 0)) {
          throw new Error(`${path}: [body_shape.penis.generation.populations.${name}] sd 必须 > 0`)
        }
      }
      if (!g.population_weights || typeof g.population_weights !== 'object' || Array.isArray(g.population_weights)) {
        throw new Error(`${path}: [body_shape.penis.generation] population_weights 必须是表`)
      }
      for (const [name, w] of Object.entries(g.population_weights as Record<string, any>)) {
        if (!(name in g.populations)) throw new Error(`${path}: [body_shape.penis.generation] population_weights 引用了不存在的人群 '${name}'`)
        if (!isNum(w) || w < 0) throw new Error(`${path}: [body_shape.penis.generation] population_weights.${name} 必须是 ≥0 的数字`)
      }
      if (!weightsSumTo1(g.population_weights)) throw new Error(`${path}: [body_shape.penis.generation] population_weights 之和必须 ≈ 1`)
      validateCoefficientGen(g.kL, 'kL', path)
      validateCoefficientGen(g.kC, 'kC', path)
      const h: any = g.hardness
      if (!h || typeof h !== 'object' || Array.isArray(h)) {
        throw new Error(`${path}: [body_shape.penis.generation.hardness] 必须是表`)
      }
      for (const k of ['p_exception', 'p_low_tail', 'p_high_tail']) {
        if (!isNum(h[k]) || h[k] < 0 || h[k] > 1) throw new Error(`${path}: [body_shape.penis.generation.hardness] ${k} 需在 [0, 1]`)
      }
      if (h.p_exception + h.p_low_tail + h.p_high_tail > 1 + 1e-9) {
        throw new Error(`${path}: [body_shape.penis.generation.hardness] p_exception + p_low_tail + p_high_tail 需 <= 1`)
      }
      for (const part of ['main', 'low_tail', 'high_tail', 'exception'] as const) {
        const p: any = h[part]
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
          throw new Error(`${path}: [body_shape.penis.generation.hardness.${part}] 必须是表`)
        }
        for (const k of ['min', 'max']) {
          if (!isNum(p[k])) throw new Error(`${path}: [body_shape.penis.generation.hardness.${part}] ${k} 必须是有限数字`)
        }
        if (!(p.min < p.max)) throw new Error(`${path}: [body_shape.penis.generation.hardness.${part}] 需 min < max`)
        if (part === 'main') {
          for (const k of ['mean', 'sd']) {
            if (!isNum(p[k])) throw new Error(`${path}: [body_shape.penis.generation.hardness.main] ${k} 必须是有限数字`)
          }
          if (!(p.sd > 0)) throw new Error(`${path}: [body_shape.penis.generation.hardness.main] sd 必须 > 0`)
        }
      }
      // 硬度低/高尾与主体两端重叠（2026-10 用户要求：偏软/偏硬更容易出现）。
      const hMain = h.main
      if (h.low_tail.min > hMain.min) throw new Error(`${path}: [body_shape.penis.generation.hardness.low_tail] 下限需 <= 主体下限 ${hMain.min}`)
      if (h.low_tail.max < hMain.min) throw new Error(`${path}: [body_shape.penis.generation.hardness.low_tail] 上限需 >= 主体下限 ${hMain.min}（与主体相接/重叠）`)
      if (h.low_tail.max > hMain.max) throw new Error(`${path}: [body_shape.penis.generation.hardness.low_tail] 上限需 <= 主体上限 ${hMain.max}`)
      if (h.high_tail.min < hMain.min) throw new Error(`${path}: [body_shape.penis.generation.hardness.high_tail] 下限需 >= 主体下限 ${hMain.min}`)
      if (h.high_tail.min > hMain.max) throw new Error(`${path}: [body_shape.penis.generation.hardness.high_tail] 下限需 <= 主体上限 ${hMain.max}（与主体相接/重叠）`)
      if (h.high_tail.max < hMain.max) throw new Error(`${path}: [body_shape.penis.generation.hardness.high_tail] 上限需 >= 主体上限 ${hMain.max}`)
    }
    // 注释：通用成长契约校验——每 feature 自己的 age_start/age_mature/factors 通道表；
    // 不读取其他 feature 的阈值。channels 必填，optional 可缺省（如女性 width 缺省=深度）。
    const validateFeatureGrowth = (
      g: any,
      path: string,
      label: string,
      channels: string[],
      optional: string[] = [],
    ): void => {
      if (!isNum(g.age_start) || !isNum(g.age_mature) || !(g.age_start >= 0 && g.age_start < g.age_mature)) {
        throw new Error(`${path}: [body_shape.${label}.growth] 需 0 ≤ age_start < age_mature`)
      }
      if (!g.factors || typeof g.factors !== 'object' || Array.isArray(g.factors)) {
        throw new Error(`${path}: [body_shape.${label}.growth.factors] 必须是表（通道 → 年龄 → 因子）`)
      }
      for (const ch of channels) {
        const table: any = g.factors[ch]
        if (table === undefined) {
          if (optional.includes(ch)) continue
          throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 必须是表`)
        }
        if (!table || typeof table !== 'object' || Array.isArray(table)) {
          throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 必须是表`)
        }
        for (const [age, v] of Object.entries(table as Record<string, any>)) {
          if (!Number.isFinite(Number(age)) || !isNum(v) || v <= 0) {
            throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 年龄键/因子非法（${age}=${String(v)}）`)
          }
        }
        for (let age = Math.floor(g.age_start); age <= Math.floor(g.age_mature); age++) {
          if (!isNum(table[String(age)])) {
            throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 缺少年龄 ${age} 的因子`)
          }
        }
      }
      if (g.phases !== undefined) {
        if (!Array.isArray(g.phases)) throw new Error(`${path}: [body_shape.${label}.growth] phases 必须是数组`)
        for (const ph of g.phases) {
          if (!ph || typeof ph !== 'object' || typeof ph.id !== 'string' || !isNum(ph.from) || !isNum(ph.to)) {
            throw new Error(`${path}: [body_shape.${label}.growth.phases] 条目需 id/from/to`)
          }
        }
      }
    }
    const validateVagina = (v: any, path: string): void => {
      for (const key of ['inner_ratio', 'outer_ratio']) {
        if (!isNum(v[key]) || !(v[key] > 0)) {
          throw new Error(`${path}: [body_shape.vagina] ${key} 必须 > 0`)
        }
      }
      const fb: any = v.fallback
      if (!fb) {
        throw new Error(`${path}: [body_shape.vagina] 缺少 fallback 段（成年基准静息深度/腔径、三系数）`)
      }
      for (const key of ['成年基准静息深度', '成年基准静息腔径', '深度膨胀系数', '内段膨胀系数', '外段收缩系数']) {
        if (!isNum(fb[key])) throw new Error(`${path}: [body_shape.vagina.fallback] ${key} 必须是有限数字`)
      }
      if (!(fb.成年基准静息深度 > 0)) throw new Error(`${path}: [body_shape.vagina.fallback] 成年基准静息深度 必须 > 0`)
      if (!(fb.成年基准静息腔径 > 0)) throw new Error(`${path}: [body_shape.vagina.fallback] 成年基准静息腔径 必须 > 0`)
      if (!(fb.深度膨胀系数 >= 1)) throw new Error(`${path}: [body_shape.vagina.fallback] 深度膨胀系数 必须 ≥ 1`)
      if (!(fb.内段膨胀系数 >= 1)) throw new Error(`${path}: [body_shape.vagina.fallback] 内段膨胀系数 必须 ≥ 1`)
      if (!(fb.外段收缩系数 > 0 && fb.外段收缩系数 <= 1)) {
        throw new Error(`${path}: [body_shape.vagina.fallback] 外段收缩系数 需 0 < k ≤ 1`)
      }
      const g: any = v.generation
      if (g) {
        for (const key of ['depth_mean', 'depth_sd', 'cavity_mean', 'cavity_sd']) {
          if (!isNum(g[key])) throw new Error(`${path}: [body_shape.vagina.generation] ${key} 必须是有限数字`)
        }
        if (!(g.depth_sd > 0) || !(g.cavity_sd > 0)) {
          throw new Error(`${path}: [body_shape.vagina.generation] sd 必须 > 0`)
        }
        if (!isPair(g.depth_bounds)) throw new Error(`${path}: [body_shape.vagina.generation] depth_bounds 必须是 [min, max]（min<max）`)
        if (!isPair(g.cavity_bounds)) throw new Error(`${path}: [body_shape.vagina.generation] cavity_bounds 必须是 [min, max]（min<max）`)
        if (!isNum(g.depth_k_tail_prob) || g.depth_k_tail_prob < 0 || g.depth_k_tail_prob > 1) {
          throw new Error(`${path}: [body_shape.vagina.generation] depth_k_tail_prob 需在 [0, 1]`)
        }
        for (const key of ['depth_k_main', 'inner_k']) {
          const c: any = g[key]
          if (!c || typeof c !== 'object' || Array.isArray(c)) {
            throw new Error(`${path}: [body_shape.vagina.generation.${key}] 必须是表`)
          }
          for (const k of ['mean', 'sd', 'min', 'max']) {
            if (!isNum(c[k])) throw new Error(`${path}: [body_shape.vagina.generation.${key}] ${k} 必须是有限数字`)
          }
          if (!(c.sd > 0)) throw new Error(`${path}: [body_shape.vagina.generation.${key}] sd 必须 > 0`)
          if (!(c.min < c.max)) throw new Error(`${path}: [body_shape.vagina.generation.${key}] 需 min < max`)
        }
        for (const key of ['depth_k_tail', 'outer_k']) {
          const c: any = g[key]
          if (!c || typeof c !== 'object' || Array.isArray(c)) {
            throw new Error(`${path}: [body_shape.vagina.generation.${key}] 必须是表`)
          }
          for (const k of ['min', 'max']) {
            if (!isNum(c[k])) throw new Error(`${path}: [body_shape.vagina.generation.${key}] ${k} 必须是有限数字`)
          }
          if (!(c.min < c.max)) throw new Error(`${path}: [body_shape.vagina.generation.${key}] 需 min < max`)
        }
        if (!(g.outer_k.min > 0 && g.outer_k.max <= 1)) {
          throw new Error(`${path}: [body_shape.vagina.generation.outer_k] 需 0 < min < max ≤ 1`)
        }
        // 注释：ACG 单侧极值尾部（可选）——高尾在主体上限外，低尾在主体下限外。
        const validateOptionalTail = (
          label: string,
          prob: any,
          tail: any,
          mainMin: number,
          mainMax: number,
          lower: boolean,
        ): void => {
          if (tail === undefined) {
            if (prob !== undefined) {
              throw new Error(`${path}: [body_shape.vagina.generation] ${label}_tail_prob 需要同时提供 ${label}_tail`)
            }
            return
          }
          if (!isNum(prob) || prob < 0 || prob > 1) {
            throw new Error(`${path}: [body_shape.vagina.generation] ${label}_tail_prob 需在 [0, 1]`)
          }
          const c: any = tail
          if (!c || typeof c !== 'object' || Array.isArray(c) || !isNum(c.min) || !isNum(c.max) || !(c.min < c.max)) {
            throw new Error(`${path}: [body_shape.vagina.generation.${label}_tail] 需 {min,max} 且 min<max`)
          }
          if (lower) {
            if (!(c.max <= mainMin)) {
              throw new Error(`${path}: [body_shape.vagina.generation.${label}_tail] 低尾 max 需 ≤ 主体下限 ${mainMin}`)
            }
          } else if (!(c.min >= mainMax)) {
            throw new Error(`${path}: [body_shape.vagina.generation.${label}_tail] 高尾 min 需 ≥ 主体上限 ${mainMax}`)
          }
        }
        validateOptionalTail('depth', g.depth_tail_prob, g.depth_tail, g.depth_bounds[0], g.depth_bounds[1], false)
        validateOptionalTail('cavity', g.cavity_tail_prob, g.cavity_tail, g.cavity_bounds[0], g.cavity_bounds[1], false)
        validateOptionalTail('inner_k', g.inner_k_tail_prob, g.inner_k_tail, g.inner_k.min, g.inner_k.max, false)
        validateOptionalTail('outer_k', g.outer_k_tail_prob, g.outer_k_tail, g.outer_k.min, g.outer_k.max, true)
      }
      if (v.growth) validateFeatureGrowth(v.growth, path, 'vagina', ['depth'], ['width'])
    }
    // 注释：女性身高——fallback/generation/growth；成长阈值只属于身高（0–15，15 岁成人）。
    // 注释：四量尾概率——tail_prob 必填（女性对称）；low/high_tail_prob 可选覆盖（男性不对称）。
    const validateTailProbs = (g: any, path: string, label: string): void => {
      if (!isNum(g.tail_prob) || g.tail_prob < 0 || g.tail_prob > 0.5) {
        throw new Error(`${path}: [body_shape.${label}.generation] tail_prob 需在 [0, 0.5]`)
      }
      for (const key of ['low_tail_prob', 'high_tail_prob'] as const) {
        const v = g[key]
        if (v !== undefined && (!isNum(v) || v < 0 || v > 1)) {
          throw new Error(`${path}: [body_shape.${label}.generation] ${key} 需在 [0, 1]`)
        }
      }
      const lowP = g.low_tail_prob ?? g.tail_prob
      const highP = g.high_tail_prob ?? g.tail_prob
      if (lowP + highP > 1 + 1e-9) {
        throw new Error(`${path}: [body_shape.${label}.generation] 低尾+高尾概率需 <= 1（当前 ${lowP + highP}）`)
      }
    }
    const validateHeightGeneration = (g: any, path: string): void => {
      for (const key of ['main_mean', 'main_sd']) {
        if (!isNum(g[key])) throw new Error(`${path}: [body_shape.height.generation] ${key} 必须是有限数字`)
      }
      if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.height.generation] main_sd 必须 > 0`)
      if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.height.generation] main_bounds 必须是 [min, max]（min<max）`)
      if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.height.generation] low_tail 必须是 [min, max]（min<max）`)
      if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.height.generation] high_tail 必须是 [min, max]（min<max）`)
      validateTailProbs(g, path, 'height')
    }
    const validateHeight = (h: any, path: string): void => {
      const fb: any = h.fallback
      if (!fb) throw new Error(`${path}: [body_shape.height] 缺少 fallback 段（成年基准身高）`)
      if (!isNum(fb.成年基准身高) || !(fb.成年基准身高 > 0)) {
        throw new Error(`${path}: [body_shape.height.fallback] 成年基准身高 必须 > 0`)
      }
      if (h.generation) validateHeightGeneration(h.generation, path)
      if (h.growth) validateFeatureGrowth(h.growth, path, 'height', ['height'])
    }
    // 注释：女性体重——fallback/generation/growth；不耦合身高/BMI/体脂率。
    const validateWeight = (w: any, path: string): void => {
      const fb: any = w.fallback
      if (!fb) throw new Error(`${path}: [body_shape.weight] 缺少 fallback 段（成年基准体重）`)
      if (!isNum(fb.成年基准体重) || !(fb.成年基准体重 > 0)) {
        throw new Error(`${path}: [body_shape.weight.fallback] 成年基准体重 必须 > 0`)
      }
      if (w.generation) {
        const g: any = w.generation
        for (const key of ['main_mean', 'main_sd']) {
          if (!isNum(g[key])) throw new Error(`${path}: [body_shape.weight.generation] ${key} 必须是有限数字`)
        }
        if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.weight.generation] main_sd 必须 > 0`)
        if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.weight.generation] main_bounds 必须是 [min, max]（min<max）`)
        if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.weight.generation] low_tail 必须是 [min, max]（min<max）`)
        if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.weight.generation] high_tail 必须是 [min, max]（min<max）`)
        validateTailProbs(g, path, 'weight')
      }
      if (w.growth) validateFeatureGrowth(w.growth, path, 'weight', ['weight'])
    }
    // 注释：女性体脂率——fallback/generation/growth；独立生成，不耦合身高/体重。
    const validateBodyFat = (b: any, path: string): void => {
      const fb: any = b.fallback
      if (!fb) throw new Error(`${path}: [body_shape.body_fat] 缺少 fallback 段（成年基准体脂率）`)
      if (!isNum(fb.成年基准体脂率) || !(fb.成年基准体脂率 > 0)) {
        throw new Error(`${path}: [body_shape.body_fat.fallback] 成年基准体脂率 必须 > 0`)
      }
      if (b.generation) {
        const g: any = b.generation
        for (const key of ['main_mean', 'main_sd']) {
          if (!isNum(g[key])) throw new Error(`${path}: [body_shape.body_fat.generation] ${key} 必须是有限数字`)
        }
        if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.body_fat.generation] main_sd 必须 > 0`)
        if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.body_fat.generation] main_bounds 必须是 [min, max]（min<max）`)
        if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.body_fat.generation] low_tail 必须是 [min, max]（min<max）`)
        if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.body_fat.generation] high_tail 必须是 [min, max]（min<max）`)
        validateTailProbs(g, path, 'body_fat')
      }
      if (b.growth) validateFeatureGrowth(b.growth, path, 'body_fat', ['body_fat'])
    }
    // 注释：女性肩宽——fallback/generation/growth；独立生成，不耦合身高。
    const validateShoulder = (s: any, path: string): void => {
      const fb: any = s.fallback
      if (!fb) throw new Error(`${path}: [body_shape.shoulder] 缺少 fallback 段（成年基准肩宽）`)
      if (!isNum(fb.成年基准肩宽) || !(fb.成年基准肩宽 > 0)) {
        throw new Error(`${path}: [body_shape.shoulder.fallback] 成年基准肩宽 必须 > 0`)
      }
      if (s.generation) {
        const g: any = s.generation
        for (const key of ['main_mean', 'main_sd']) {
          if (!isNum(g[key])) throw new Error(`${path}: [body_shape.shoulder.generation] ${key} 必须是有限数字`)
        }
        if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.shoulder.generation] main_sd 必须 > 0`)
        if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.shoulder.generation] main_bounds 必须是 [min, max]（min<max）`)
        if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.shoulder.generation] low_tail 必须是 [min, max]（min<max）`)
        if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.shoulder.generation] high_tail 必须是 [min, max]（min<max）`)
        validateTailProbs(g, path, 'shoulder')
      }
      if (s.growth) validateFeatureGrowth(s.growth, path, 'shoulder', ['shoulder'])
    }

    // 注释：女性围度（独立算法库）——fallback/generation/d/child 全量校验。
    const validateCircumference = (c: any, path: string): void => {
      const fb: any = c?.fallback
      if (!fb || typeof fb !== 'object' || Array.isArray(fb)) {
        throw new Error(`${path}: [body_shape.circumference] 缺少 fallback 段（下胸围/罩杯差/腰围/臀围/大腿围/臀凸比）`)
      }
      const fbNums = ['下胸围', '罩杯差', '腰围', '臀围', '大腿围', '臀凸比'] as const
      for (const key of fbNums) {
        if (!isNum(fb[key])) throw new Error(`${path}: [body_shape.circumference.fallback] ${key} 必须是有限数字`)
      }
      for (const key of ['下胸围', '腰围', '臀围', '大腿围', '臀凸比'] as const) {
        if (!(fb[key] > 0)) throw new Error(`${path}: [body_shape.circumference.fallback] ${key} 必须 > 0`)
      }
      if (!(fb.罩杯差 >= 0)) throw new Error(`${path}: [body_shape.circumference.fallback] 罩杯差 必须 >= 0`)

      const g: any = c.generation
      if (!g || typeof g !== 'object' || Array.isArray(g)) {
        throw new Error(`${path}: [body_shape.circumference] 缺少 generation 段`)
      }
      const genNums = [
        'height_bar', 'shoulder_bar', 'fm_bar', 'ffm_bar',
        'under_base', 'under_coef_h', 'under_coef_s', 'under_coef_fm', 'under_coef_ffm', 'under_coef_d', 'under_noise_sd',
        'cup_base', 'cup_coef_fm', 'cup_coef_d', 'cup_noise_sd',
        'waist_base', 'waist_coef_h', 'waist_coef_s', 'waist_coef_fm', 'waist_coef_ffm', 'waist_coef_d', 'waist_noise_sd',
        'hip_base', 'hip_coef_h', 'hip_coef_fm', 'hip_coef_ffm', 'hip_coef_d', 'hip_noise_sd',
        'thigh_base', 'thigh_link', 'thigh_link_high', 'thigh_link_low', 'thigh_flesh', 'thigh_coef_fm', 'thigh_coef_ffm', 'thigh_noise_sd',
        'proj_base', 'proj_coef_d', 'proj_noise_sd',
      ]
      for (const key of genNums) {
        if (!isNum(g[key])) throw new Error(`${path}: [body_shape.circumference.generation] ${key} 必须是有限数字`)
      }
      for (const key of ['under_noise_sd', 'cup_noise_sd', 'waist_noise_sd', 'hip_noise_sd', 'thigh_noise_sd', 'proj_noise_sd']) {
        if (!(g[key] > 0)) throw new Error(`${path}: [body_shape.circumference.generation] ${key} 必须 > 0`)
      }
      const genPairs = [
        'under_main_bounds', 'under_low_tail', 'cup_superflat_bounds', 'cup_high_tail', 'cup_bounds',
        'waist_main_bounds', 'waist_low_tail', 'waist_high_tail', 'hip_main_bounds', 'hip_low_tail', 'hip_high_tail',
        'thigh_main_bounds', 'thigh_low_tail', 'thigh_high_tail', 'proj_main_bounds', 'proj_high_tail',
      ]
      for (const key of genPairs) {
        if (!isPair(g[key])) throw new Error(`${path}: [body_shape.circumference.generation] ${key} 必须是 [min, max]（min<max）`)
      }
      const genProbs = [
        'under_low_tail_prob', 'cup_zero_prob', 'cup_superflat_prob', 'cup_high_tail_prob',
        'waist_main_prob', 'waist_low_tail_prob', 'waist_high_tail_prob',
        'hip_main_prob', 'hip_low_tail_prob', 'hip_high_tail_prob',
        'thigh_main_prob', 'thigh_low_tail_prob', 'thigh_high_tail_prob',
        'proj_main_prob', 'proj_high_tail_prob',
      ]
      for (const key of genProbs) {
        if (!isNum(g[key]) || g[key] < 0 || g[key] > 1) {
          throw new Error(`${path}: [body_shape.circumference.generation] ${key} 需在 [0,1]`)
        }
      }
      if (g.under_low_tail_prob > 1) throw new Error(`${path}: [body_shape.circumference.generation] under_low_tail_prob 需 <= 1`)
      if (g.cup_zero_prob + g.cup_superflat_prob + g.cup_high_tail_prob > 1) {
        throw new Error(`${path}: [body_shape.circumference.generation] cup_zero_prob + cup_superflat_prob + cup_high_tail_prob 需 <= 1`)
      }
      for (const [label, parts] of [
        ['waist', [g.waist_main_prob, g.waist_low_tail_prob, g.waist_high_tail_prob]],
        ['hip', [g.hip_main_prob, g.hip_low_tail_prob, g.hip_high_tail_prob]],
        ['thigh', [g.thigh_main_prob, g.thigh_low_tail_prob, g.thigh_high_tail_prob]],
        ['proj', [g.proj_main_prob, g.proj_high_tail_prob]],
      ] as [string, number[]][]) {
        const sum = parts.reduce((a, b) => a + b, 0)
        if (Math.abs(sum - 1) > 1e-3) {
          throw new Error(`${path}: [body_shape.circumference.generation] ${label} 各分支概率之和需为 1（当前 ${sum}）`)
        }
      }
      if (!isNum(g.max_attempts) || !Number.isInteger(g.max_attempts) || g.max_attempts < 1 || g.max_attempts > 1000) {
        throw new Error(`${path}: [body_shape.circumference.generation] max_attempts 需为 1–1000 的整数`)
      }
      const tailChecks: [string, [number, number], [number, number], 'low' | 'high'][] = [
        ['under_low_tail', g.under_low_tail, g.under_main_bounds, 'low'],
        ['cup_superflat_bounds', g.cup_superflat_bounds, g.cup_bounds, 'low'],
        ['cup_high_tail', g.cup_high_tail, g.cup_bounds, 'high'],
        ['waist_low_tail', g.waist_low_tail, g.waist_main_bounds, 'low'],
        ['waist_high_tail', g.waist_high_tail, g.waist_main_bounds, 'high'],
        ['hip_low_tail', g.hip_low_tail, g.hip_main_bounds, 'low'],
        ['hip_high_tail', g.hip_high_tail, g.hip_main_bounds, 'high'],
        ['thigh_low_tail', g.thigh_low_tail, g.thigh_main_bounds, 'low'],
        ['thigh_high_tail', g.thigh_high_tail, g.thigh_main_bounds, 'high'],
        ['proj_high_tail', g.proj_high_tail, g.proj_main_bounds, 'high'],
      ]
      // 注释：尾部允许与主体两端重叠（2026-10 用户要求：偏小/偏大风格化更容易出现）。
      // 低尾：min ≤ 主体 min ≤ 主体 max，且低尾 max ≥ 主体 min（相接/重叠）、≤ 主体 max。
      // 高尾：主体 min ≤ 高尾 min ≤ 主体 max，且高尾 max ≥ 主体 max；低尾上限 < 高尾下限。
      for (const [label, tail, main, side] of tailChecks) {
        if (side === 'low') {
          if (tail[0] > main[0] + 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 下限需 <= 主体下限 ${main[0]}`)
          if (tail[1] < main[0] - 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 上限需 >= 主体下限 ${main[0]}（与主体相接/重叠）`)
          if (tail[1] > main[1] + 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 上限需 <= 主体上限 ${main[1]}`)
        } else {
          if (tail[0] < main[0] - 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 下限需 >= 主体下限 ${main[0]}`)
          if (tail[0] > main[1] + 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 下限需 <= 主体上限 ${main[1]}（与主体相接/重叠）`)
          if (tail[1] < main[1] - 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 上限需 >= 主体上限 ${main[1]}`)
        }
      }
      const lowHighPairs: [string, [number, number], [number, number]][] = [
        ['waist', g.waist_low_tail, g.waist_high_tail],
        ['hip', g.hip_low_tail, g.hip_high_tail],
        ['thigh', g.thigh_low_tail, g.thigh_high_tail],
        ['cup', g.cup_superflat_bounds, g.cup_high_tail],
      ]
      for (const [label, low, high] of lowHighPairs) {
        if (!(low[1] < high[0])) {
          throw new Error(`${path}: [body_shape.circumference.generation] ${label} 低尾上限需 < 高尾下限（${low[1]} < ${high[0]}）`)
        }
      }

      const d: any = c.d
      if (!d || typeof d !== 'object' || Array.isArray(d)) {
        throw new Error(`${path}: [body_shape.circumference] 缺少 d 段`)
      }
      for (const key of ['sd', 'thigh_flesh_sd', 'under_sd']) {
        if (!isNum(d[key]) || !(d[key] > 0)) throw new Error(`${path}: [body_shape.circumference.d] ${key} 必须 > 0`)
      }
      for (const key of ['bounds', 'thigh_flesh_bounds', 'under_bounds']) {
        if (!isPair(d[key])) throw new Error(`${path}: [body_shape.circumference.d] ${key} 必须是 [min, max]`)
      }
      for (const key of ['hip_waist_corr', 'hip_proj_corr']) {
        if (!isNum(d[key]) || d[key] < -1 || d[key] > 1) throw new Error(`${path}: [body_shape.circumference.d] ${key} 需在 [-1,1]`)
      }
      if (!isNum(d.low_fm_lambda) || d.low_fm_lambda < 0) {
        throw new Error(`${path}: [body_shape.circumference.d] low_fm_lambda 必须 >= 0`)
      }
      if (!isNum(d.low_fm_cap) || d.low_fm_cap < 1) {
        throw new Error(`${path}: [body_shape.circumference.d] low_fm_cap 必须 >= 1`)
      }

      const ch: any = c.child
      if (!ch || typeof ch !== 'object' || Array.isArray(ch)) {
        throw new Error(`${path}: [body_shape.circumference] 缺少 child 段`)
      }
      for (const key of ['waist', 'hip', 'under', 'cup', 'thigh'] as const) {
        if (!ch[key]) throw new Error(`${path}: [body_shape.circumference.child] 缺少 ${key} 成长段`)
        validateFeatureGrowth(ch[key], path, `circumference.child.${key}`, [key])
      }
    }

    // 注释：女性腿长——fallback/generation/growth 全量校验（高尾在主体外侧）。
    const validateLeg = (l: any, path: string): void => {
      const fb: any = l?.fallback
      if (!fb || typeof fb !== 'object' || Array.isArray(fb)) {
        throw new Error(`${path}: [body_shape.leg] 缺少 fallback 段（成年基准腿长）`)
      }
      if (!isNum(fb.成年基准腿长) || !(fb.成年基准腿长 > 0)) {
        throw new Error(`${path}: [body_shape.leg.fallback] 成年基准腿长 必须 > 0`)
      }
      const g: any = l.generation
      if (!g || typeof g !== 'object' || Array.isArray(g)) {
        throw new Error(`${path}: [body_shape.leg] 缺少 generation 段`)
      }
      for (const key of ['height_bar', 'ratio_base', 'beta_h', 'd_coef', 'd_sd', 'ratio_sd']) {
        if (!isNum(g[key])) throw new Error(`${path}: [body_shape.leg.generation] ${key} 必须是有限数字`)
      }
      if (!(g.d_sd > 0)) throw new Error(`${path}: [body_shape.leg.generation] d_sd 必须 > 0`)
      if (!(g.ratio_sd >= 0)) throw new Error(`${path}: [body_shape.leg.generation] ratio_sd 必须 >= 0`)
      for (const key of ['d_bounds', 'ratio_bounds', 'high_tail']) {
        if (!isPair(g[key])) throw new Error(`${path}: [body_shape.leg.generation] ${key} 必须是 [min, max]（min<max）`)
      }
      if (!(g.ratio_bounds[0] > 0 && g.ratio_bounds[1] < 1)) {
        throw new Error(`${path}: [body_shape.leg.generation] ratio_bounds 需在 (0,1)`)
      }
      if (!isNum(g.high_tail_prob) || g.high_tail_prob < 0 || g.high_tail_prob > 1) {
        throw new Error(`${path}: [body_shape.leg.generation] high_tail_prob 需在 [0,1]`)
      }
      if (g.high_tail[0] < g.ratio_bounds[1] - 1e-9) {
        throw new Error(`${path}: [body_shape.leg.generation] high_tail 下限需 >= 主体上限 ${g.ratio_bounds[1]}`)
      }
      if (l.growth) validateFeatureGrowth(l.growth, path, 'leg', ['leg'])
    }

    // 注释：男性四量——复用四量 validate；身高档位沿用女性共享 tier 表。
    const validateMale = (m: any, path: string): void => {
      const mp = `${path} [body_shape.male]`
      if (m.height) validateHeight(m.height, mp)
      if (m.weight) validateWeight(m.weight, mp)
      if (m.body_fat) validateBodyFat(m.body_fat, mp)
      if (m.shoulder) validateShoulder(m.shoulder, mp)
    }

    // 注释：ACG 段——身高 tiers/fallback/generation/growth；体重 BMI 规则；体脂 classes；
    // 肩宽 height 参数；围度 cup_classes；腿长复用；timing / archetypes 权重与类名。
    const validateAcg = (a: any, path: string): void => {
      const ap = `${path} [body_shape.acg]`
      if (a.archetypes_enabled !== undefined && typeof a.archetypes_enabled !== 'boolean') {
        throw new Error(`${ap}: archetypes_enabled 必须是 boolean`)
      }
      if (a.height) {
        validateHeight(a.height, ap)
        const tiers = a.height.tiers
        if (!tiers || typeof tiers !== 'object' || Array.isArray(tiers)) {
          throw new Error(`${ap}: [body_shape.acg.height.tiers] 必须是表（档位名 → {min,max}）`)
        }
        for (const [name, t] of Object.entries(tiers as Record<string, any>)) {
          if (!t || typeof t !== 'object' || Array.isArray(t) || !isNum(t.min) || !isNum(t.max) || !(t.min < t.max)) {
            throw new Error(`${ap}: [body_shape.acg.height.tiers] 档 '${name}' 需含数字 min<max`)
          }
        }
        if (!a.height.default || !tiers[a.height.default]) {
          throw new Error(`${ap}: [body_shape.acg.height.default] 引用了不存在的档`)
        }
      }
      if (a.weight) {
        const fb = a.weight.fallback
        if (!fb) throw new Error(`${ap}: [body_shape.acg.weight] 缺少 fallback 段（成年基准体重）`)
        if (!isNum(fb.成年基准体重) || !(fb.成年基准体重 > 0)) {
          throw new Error(`${ap}: [body_shape.acg.weight.fallback] 成年基准体重 必须 > 0`)
        }
        const g = a.weight.generation
        if (g) {
          for (const key of ['bmi_base', 'bmi_bfp_coef', 'bmi_noise_sd']) {
            if (!isNum(g[key])) throw new Error(`${ap}: [body_shape.acg.weight.generation] ${key} 必须是有限数字`)
          }
          if (!(g.bmi_noise_sd > 0)) throw new Error(`${ap}: [body_shape.acg.weight.generation] bmi_noise_sd 必须 > 0`)
          if (!isPair(g.bmi_bounds)) throw new Error(`${ap}: [body_shape.acg.weight.generation] bmi_bounds 必须是 [min,max]（min<max）`)
          if (!isPair(g.weight_bounds)) throw new Error(`${ap}: [body_shape.acg.weight.generation] weight_bounds 必须是 [min,max]（min<max）`)
          const lowP = g.bmi_low_tail_prob ?? 0
          const highP = g.bmi_high_tail_prob ?? 0
          const tails: [number, any, string][] = [
            [lowP, g.bmi_low_tail, 'bmi_low_tail'],
            [highP, g.bmi_high_tail, 'bmi_high_tail'],
          ]
          for (const [p, tail, label] of tails) {
            if (!isNum(p) || p < 0 || p > 1) {
              throw new Error(`${ap}: [body_shape.acg.weight.generation] ${label}_prob 需在 [0,1]`)
            }
            if (p > 0 && !isPair(tail)) {
              throw new Error(`${ap}: [body_shape.acg.weight.generation] ${label} 需为 [min,max]（min<max）`)
            }
          }
          if (lowP + highP > 1) {
            throw new Error(`${ap}: [body_shape.acg.weight.generation] 低尾+高尾概率需 <= 1`)
          }
        }
        if (a.weight.growth) validateFeatureGrowth(a.weight.growth, ap, 'weight', ['weight'])
      }
      if (a.body_fat) {
        const fb = a.body_fat.fallback
        if (!fb) throw new Error(`${ap}: [body_shape.acg.body_fat] 缺少 fallback 段（成年基准体脂率）`)
        if (!isNum(fb.成年基准体脂率) || !(fb.成年基准体脂率 > 0)) {
          throw new Error(`${ap}: [body_shape.acg.body_fat.fallback] 成年基准体脂率 必须 > 0`)
        }
        const g = a.body_fat.generation
        if (g) {
          const classes = g.classes
          if (!Array.isArray(classes) || classes.length === 0) {
            throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 必须是非空数组`)
          }
          let sum = 0
          for (const c of classes) {
            if (!c || typeof c !== 'object' || Array.isArray(c)) {
              throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 条目必须是表`)
            }
            for (const key of ['weight', 'mean', 'sd', 'min', 'max']) {
              if (!isNum(c[key])) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes.${key} 必须是有限数字`)
            }
            if (!(c.weight >= 0)) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes.weight 必须 ≥ 0`)
            if (!(c.sd > 0)) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes.sd 必须 > 0`)
            if (!(c.min < c.max)) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 需 min < max`)
            sum += c.weight
          }
          if (Math.abs(sum - 1) > 1e-3) {
            throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 权重之和必须 ≈ 1`)
          }
        }
        if (a.body_fat.growth) validateFeatureGrowth(a.body_fat.growth, ap, 'body_fat', ['body_fat'])
      }
      if (a.shoulder) {
        validateShoulder(a.shoulder, ap)
        const g = a.shoulder.generation
        if (g && (!isNum(g.height_bar) || !isNum(g.height_coef))) {
          throw new Error(`${ap}: [body_shape.acg.shoulder.generation] height_bar/height_coef 必须是有限数字`)
        }
      }
      if (a.circumference) {
        validateCircumference(a.circumference, ap)
        const classes = a.circumference.generation?.cup_classes
        if (classes !== undefined) {
          if (!Array.isArray(classes) || classes.length === 0) {
            throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 必须是非空数组`)
          }
          let sum = 0
          for (const c of classes) {
            if (!c || typeof c !== 'object' || Array.isArray(c)) {
              throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 条目必须是表`)
            }
            for (const key of ['weight', 'mean', 'sd', 'min', 'max']) {
              if (!isNum(c[key])) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes.${key} 必须是有限数字`)
            }
            if (!(c.weight >= 0)) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes.weight 必须 ≥ 0`)
            if (!(c.sd > 0)) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes.sd 必须 > 0`)
            if (!(c.min < c.max)) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 需 min < max`)
            sum += c.weight
          }
          if (Math.abs(sum - 1) > 1e-3) {
            throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 权重之和必须 ≈ 1`)
          }
        }
      }
      if (a.leg) validateLeg(a.leg, ap)
      if (a.timing) {
        const t = a.timing
        if (!t || typeof t !== 'object' || Array.isArray(t)) {
          throw new Error(`${ap}: [body_shape.acg.timing] 必须是表`)
        }
        for (const key of ['global_offsets', 'bust_hip_offsets'] as const) {
          const arr = t[key]
          if (!Array.isArray(arr) || arr.length === 0) {
            throw new Error(`${ap}: [body_shape.acg.timing] ${key} 必须是非空数组`)
          }
          let sum = 0
          for (const o of arr) {
            if (!o || typeof o !== 'object' || Array.isArray(o) || !isNum(o.weight) || o.weight < 0 || !isNum(o.value) || o.value < 0) {
              throw new Error(`${ap}: [body_shape.acg.timing] ${key} 条目需含 weight≥0/value≥0`)
            }
            sum += o.weight
          }
          if (Math.abs(sum - 1) > 1e-3) {
            throw new Error(`${ap}: [body_shape.acg.timing] ${key} 权重之和必须 ≈ 1`)
          }
        }
        for (const [key, maxKey] of [['global_offsets', 'max_global'], ['bust_hip_offsets', 'max_bust_hip']] as const) {
          const max = t[maxKey]
          if (max !== undefined && (!isNum(max) || max < 0)) {
            throw new Error(`${ap}: [body_shape.acg.timing] ${maxKey} 必须是 ≥ 0 的有限数字`)
          }
          if (max !== undefined) {
            for (const o of t[key]) {
              if (o.value > max + 1e-9) {
                throw new Error(`${ap}: [body_shape.acg.timing] ${key} 的 value 需 ≤ ${maxKey}(${max})`)
              }
            }
          }
        }
      }
      if (a.archetypes) {
        if (typeof a.archetypes !== 'object' || Array.isArray(a.archetypes)) {
          throw new Error(`${ap}: [body_shape.acg.archetypes] 必须是表`)
        }
        const allowed: Record<string, string[]> = {
          height: ['萝莉', '娇小', '标准下', '标准上', '高挑', '极高'],
          bfp: ['纤细', '标准', '丰满'],
          bust: ['绝壁', '超贫乳', '贫乳', '偏小', '标准', '偏大', '巨乳', '爆乳', '超爆乳'],
          cup: ['绝壁', '超贫乳', '贫乳', '偏小', '标准', '偏大', '巨乳', '爆乳', '超爆乳'],
          hip: ['稚臀', '小臀', '娇小的臀部', '紧致的翘臀', '匀称的翘臀', '圆润的翘臀', '结实的肉臀', '柔软的肉臀', '结实的肥臀', '软弹的肥臀', '柔软的肥臀', '夸张的肥臀', '圆滚滚的结实巨臀', '棉花般的柔软巨臀', '沉甸甸的夸张巨臀'],
          proj: ['平臀', '标准', '翘臀'],
          thigh: ['细腿', '标准', '肉腿'],
        }
        const archAllowedKeys = new Set(['weight', 'examples', 'bias', 'optional', 'global_offset', 'chest_offset'])
        const optionalAllowedKeys = new Set(['name', 'probability', 'bias'])
        const validateBias = (bias: any, label: string): void => {
          if (bias === undefined) return
          if (!bias || typeof bias !== 'object' || Array.isArray(bias)) {
            throw new Error(`${label} 必须是表`)
          }
          for (const [dim, weights] of Object.entries(bias as Record<string, any>)) {
            if (!allowed[dim]) throw new Error(`${label} 非法维度 '${dim}'（允许：${Object.keys(allowed).join('/')}）`)
            if (!weights || typeof weights !== 'object' || Array.isArray(weights)) {
              throw new Error(`${label}.${dim} 必须是表`)
            }
            let hasPositive = false
            for (const [cls, w] of Object.entries(weights as Record<string, any>)) {
              if (!allowed[dim].includes(cls)) {
                throw new Error(`${label}.${dim} 非法类 '${cls}'（允许：${allowed[dim].join('/')}）`)
              }
              if (!isNum(w) || w < 0) throw new Error(`${label}.${dim}.${cls} 权重必须 ≥0 数字`)
              if (w > 0) hasPositive = true
            }
            if (!hasPositive) throw new Error(`${label}.${dim} 至少一个权重 > 0`)
          }
        }
        let sum = 0
        for (const [name, arch] of Object.entries(a.archetypes as Record<string, any>)) {
          if (!arch || typeof arch !== 'object' || Array.isArray(arch)) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] 必须是表`)
          }
          for (const key of Object.keys(arch)) {
            if (!archAllowedKeys.has(key)) {
              throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] 未知字段 '${key}'（旧 height/bfp/cup/hip/proj/thigh 已改为 bias）`)
            }
          }
          if (!isNum(arch.weight) || arch.weight < 0) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] weight 必须 ≥ 0`)
          }
          sum += arch.weight
          if (arch.examples !== undefined) {
            if (!Array.isArray(arch.examples) || arch.examples.some((x: any) => typeof x !== 'string')) {
              throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] examples 必须是字符串数组`)
            }
          }
          validateBias(arch.bias, `${ap}: [body_shape.acg.archetypes.${name}.bias]`)
          if (arch.optional !== undefined) {
            if (!Array.isArray(arch.optional)) {
              throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional] 必须是数组`)
            }
            for (const [i, opt] of arch.optional.entries()) {
              if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
                throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] 必须是表`)
              }
              for (const key of Object.keys(opt)) {
                if (!optionalAllowedKeys.has(key)) {
                  throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] 未知字段 '${key}'`)
                }
              }
              if (typeof opt.name !== 'string' || !opt.name) {
                throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] name 必须是非空字符串`)
              }
              if (!isNum(opt.probability) || opt.probability < 0 || opt.probability > 1) {
                throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] probability 必须在 0–1`)
              }
              validateBias(opt.bias, `${ap}: [body_shape.acg.archetypes.${name}.optional[${i}].bias]`)
            }
          }
          for (const key of ['global_offset', 'chest_offset'] as const) {
            if (arch[key] !== undefined && (!isNum(arch[key]) || arch[key] < 0)) {
              throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] ${key} 必须 ≥ 0`)
            }
          }
          if (arch.chest_offset !== undefined && isNum(a.timing?.max_bust_hip) && arch.chest_offset > a.timing.max_bust_hip) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] chest_offset 需 ≤ max_bust_hip`)
          }
          if (arch.global_offset !== undefined && isNum(a.timing?.max_global) && arch.global_offset > a.timing.max_global) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] global_offset 需 ≤ max_global`)
          }
        }
        if (Math.abs(sum - 1) > 1e-3) {
          throw new Error(`${ap}: [body_shape.acg.archetypes] 权重之和必须 ≈ 1`)
        }
      }
      if (a.archetypes_enabled === true && !a.archetypes) {
        throw new Error(`${ap}: archetypes_enabled=true 但缺少 [body_shape.acg.archetypes]`)
      }
    }

    const paths = Object.keys(rawTomlMap).filter(p =>
      p.endsWith('/body-shape.toml') || p === `/mods/${modName}/definitions/body-shape.toml`)
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      const raw = data.body_shape
      if (raw === undefined) continue
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: body-shape.toml 缺少 [body_shape] 段（或不是表）`)
      }
      if (raw.default_mode !== undefined) {
        if (raw.default_mode !== '写实' && raw.default_mode !== 'ACG') {
          throw new Error(`${path}: [body_shape] default_mode 仅支持 写实/ACG`)
        }
        result.default_mode = raw.default_mode
      }
      if (raw.sex_to_apply !== undefined) {
        if (raw.sex_to_apply !== 'female' && raw.sex_to_apply !== 'male') {
          throw new Error(`${path}: [body_shape] sex_to_apply 仅支持 female/male`)
        }
        result.sex_to_apply = raw.sex_to_apply
      }
      for (const dim of ['height', 'penis'] as const) {
        const dimRaw = raw[dim]
        if (dimRaw === undefined) continue
        if (!dimRaw || typeof dimRaw !== 'object' || Array.isArray(dimRaw)) {
          throw new Error(`${path}: [body_shape.${dim}] 必须是表`)
        }
        if (!dimRaw.tiers || typeof dimRaw.tiers !== 'object' || Array.isArray(dimRaw.tiers)) {
          throw new Error(`${path}: [body_shape.${dim}.tiers] 必须是表（档位名 → {min,max}）`)
        }
        if (dimRaw.sex !== undefined && dimRaw.sex !== 'female' && dimRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.${dim}] 的 sex 仅支持 female/male`)
        }
        const prev = result[dim] as any
        const tiers: Record<string, BodyShapeTierDef> = {}
        for (const [tierName, tierRaw] of Object.entries(dimRaw.tiers as Record<string, any>)) {
          if (!tierRaw || typeof tierRaw !== 'object' || Array.isArray(tierRaw) ||
              typeof tierRaw.min !== 'number' || typeof tierRaw.max !== 'number' ||
              !(tierRaw.min < tierRaw.max)) {
            throw new Error(`${path}: [body_shape.${dim}.tiers] 档 '${tierName}' 需含数字 min<max`)
          }
          tiers[tierName] = { min: tierRaw.min, max: tierRaw.max }
        }
        const merged: any = {
          ...(prev ?? {}),
          default: dimRaw.default !== undefined ? dimRaw.default : (prev?.default ?? ''),
          sex: dimRaw.sex !== undefined ? dimRaw.sex : prev?.sex,
          tiers: { ...(prev?.tiers ?? {}), ...tiers },
        }
        if (dim === 'penis') {
          if (dimRaw.model !== undefined) {
            merged.model = mergePenisModel(prev?.model, dimRaw.model, path)
            penisPath = path
          }
          if (dimRaw.fallback !== undefined) {
            merged.fallback = mergePenisFallback(prev?.fallback, dimRaw.fallback, path)
            penisPath = path
          }
          if (dimRaw.generation !== undefined) {
            merged.generation = mergePenisGeneration(prev?.generation, dimRaw.generation, path)
            penisPath = path
          }
          if (dimRaw.growth !== undefined) {
            merged.growth = mergePenisGrowth(prev?.growth, dimRaw.growth, path)
            penisPath = path
          }
        }
        if (dim === 'height') {
          if (dimRaw.fallback !== undefined) {
            merged.fallback = mergeHeightFallback(prev?.fallback, dimRaw.fallback, path)
            heightPath = path
          }
          if (dimRaw.generation !== undefined) {
            merged.generation = deepMergePenis(prev?.generation, dimRaw.generation)
            heightPath = path
          }
          if (dimRaw.growth !== undefined) {
            merged.growth = deepMergePenis(prev?.growth, dimRaw.growth)
            heightPath = path
          }
        }
        result[dim] = merged
      }

      // 注释：女性阴道（无 tiers）——独立段，不进入上面的档位循环。
      const vaginaRaw = raw.vagina
      if (vaginaRaw !== undefined) {
        if (!vaginaRaw || typeof vaginaRaw !== 'object' || Array.isArray(vaginaRaw)) {
          throw new Error(`${path}: [body_shape.vagina] 必须是表`)
        }
        if (vaginaRaw.sex !== undefined && vaginaRaw.sex !== 'female' && vaginaRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.vagina] 的 sex 仅支持 female/male`)
        }
        result.vagina = mergeVagina(result.vagina as any, vaginaRaw, path)
        vaginaPath = path
      }
      // 注释：女性体重（无 tiers）——独立段，不进入档位循环。
      const weightRaw = raw.weight
      if (weightRaw !== undefined) {
        if (!weightRaw || typeof weightRaw !== 'object' || Array.isArray(weightRaw)) {
          throw new Error(`${path}: [body_shape.weight] 必须是表`)
        }
        if (weightRaw.sex !== undefined && weightRaw.sex !== 'female' && weightRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.weight] 的 sex 仅支持 female/male`)
        }
        result.weight = mergeWeight(result.weight as any, weightRaw, path)
        weightPath = path
      }
      // 注释：女性体脂率（无 tiers）——独立段，不进入档位循环。
      const bodyFatRaw = raw.body_fat
      if (bodyFatRaw !== undefined) {
        if (!bodyFatRaw || typeof bodyFatRaw !== 'object' || Array.isArray(bodyFatRaw)) {
          throw new Error(`${path}: [body_shape.body_fat] 必须是表`)
        }
        if (bodyFatRaw.sex !== undefined && bodyFatRaw.sex !== 'female' && bodyFatRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.body_fat] 的 sex 仅支持 female/male`)
        }
        result.body_fat = mergeBodyFat(result.body_fat as any, bodyFatRaw, path)
        bodyFatPath = path
      }
      // 注释：女性肩宽（无 tiers）——独立段，不进入档位循环。
      const shoulderRaw = raw.shoulder
      if (shoulderRaw !== undefined) {
        if (!shoulderRaw || typeof shoulderRaw !== 'object' || Array.isArray(shoulderRaw)) {
          throw new Error(`${path}: [body_shape.shoulder] 必须是表`)
        }
        if (shoulderRaw.sex !== undefined && shoulderRaw.sex !== 'female' && shoulderRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.shoulder] 的 sex 仅支持 female/male`)
        }
        result.shoulder = mergeShoulder(result.shoulder as any, shoulderRaw, path)
        shoulderPath = path
      }

      const circumferenceRaw = raw.circumference
      if (circumferenceRaw !== undefined) {
        if (!circumferenceRaw || typeof circumferenceRaw !== 'object' || Array.isArray(circumferenceRaw)) {
          throw new Error(`${path}: [body_shape.circumference] 必须是表`)
        }
        if (circumferenceRaw.sex !== undefined && circumferenceRaw.sex !== 'female' && circumferenceRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.circumference] 的 sex 仅支持 female/male`)
        }
        result.circumference = mergeCircumference(result.circumference as any, circumferenceRaw, path)
        circumferencePath = path
      }

      const legRaw = raw.leg
      if (legRaw !== undefined) {
        if (!legRaw || typeof legRaw !== 'object' || Array.isArray(legRaw)) {
          throw new Error(`${path}: [body_shape.leg] 必须是表`)
        }
        if (legRaw.sex !== undefined && legRaw.sex !== 'female' && legRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.leg] 的 sex 仅支持 female/male`)
        }
        result.leg = mergeLeg(result.leg as any, legRaw, path)
        legPath = path
      }

      const maleRaw = raw.male
      if (maleRaw !== undefined) {
        if (!maleRaw || typeof maleRaw !== 'object' || Array.isArray(maleRaw)) {
          throw new Error(`${path}: [body_shape.male] 必须是表`)
        }
        result.male = mergeMale(result.male as any, maleRaw, path)
        malePath = path
      }

      const acgRaw = raw.acg
      if (acgRaw !== undefined) {
        if (!acgRaw || typeof acgRaw !== 'object' || Array.isArray(acgRaw)) {
          throw new Error(`${path}: [body_shape.acg] 必须是表`)
        }
        result.acg = mergeAcg(result.acg as any, acgRaw, path)
        acgPath = path
      }
    }
    // 注释：阴茎 model/fallback 语义校验（合并后；结构类型已按文件校验）。
    const penis = result.penis
    if (penis) {
      const model: any = penis.model
      if (!model) {
        throw new Error(`${penisPath}: [body_shape.penis] 缺少 model 段（reference_state/anchor_normal_max/theoretical_max/length/girth）`)
      }
      for (const key of ['reference_state', 'anchor_normal_max', 'theoretical_max']) {
        if (typeof model[key] !== 'number' || !Number.isFinite(model[key])) {
          throw new Error(`${penisPath}: [body_shape.penis.model] ${key} 必须是有限数字`)
        }
      }
      if (!(model.reference_state > 0 && model.reference_state < model.anchor_normal_max && model.anchor_normal_max < model.theoretical_max)) {
        throw new Error(`${penisPath}: [body_shape.penis.model] 需满足 0 < reference_state(${model.reference_state}) < anchor_normal_max(${model.anchor_normal_max}) < theoretical_max(${model.theoretical_max})`)
      }
      for (const ch of ['length', 'girth']) {
        const c: any = model[ch]
        if (!c || typeof c !== 'object' || Array.isArray(c)) {
          throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] 必须是表`)
        }
        for (const key of ['s0', 'k', 'n', 'super_delta']) {
          if (typeof c[key] !== 'number' || !Number.isFinite(c[key])) {
            throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] ${key} 必须是有限数字`)
          }
        }
        if (!(c.s0 >= 0 && c.s0 < model.anchor_normal_max)) {
          throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] s0 需满足 0 ≤ s0 < anchor_normal_max`)
        }
        if (!(c.k > 0)) throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] k 必须 > 0`)
        if (!(c.n > 0)) throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] n 必须 > 0`)
        if (!(c.super_delta >= 0)) throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] super_delta 必须 ≥ 0`)
      }
      const fb: any = penis.fallback
      if (!fb) {
        throw new Error(`${penisPath}: [body_shape.penis] 缺少 fallback 段（成年基准长度/围度、两系数、最大硬度）`)
      }
      for (const key of ['成年基准长度', '成年基准围度', '长度膨胀系数', '围度膨胀系数', '最大硬度']) {
        if (typeof fb[key] !== 'number' || !Number.isFinite(fb[key])) {
          throw new Error(`${penisPath}: [body_shape.penis.fallback] ${key} 必须是有限数字`)
        }
      }
      if (!(fb.成年基准长度 > 0)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 成年基准长度 必须 > 0`)
      if (!(fb.成年基准围度 > 0)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 成年基准围度 必须 > 0`)
      if (!(fb.长度膨胀系数 >= 1)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 长度膨胀系数 必须 ≥ 1`)
      if (!(fb.围度膨胀系数 >= 1)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 围度膨胀系数 必须 ≥ 1`)
      if (!(fb.最大硬度 > 0)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 最大硬度 必须 > 0`)
      if (penis.generation) validateGeneration(penis.generation, penisPath)
      if (penis.growth) validateFeatureGrowth(penis.growth, penisPath, 'penis', ['length', 'girth'])
    }

    const vagina = result.vagina
    if (vagina) validateVagina(vagina, vaginaPath)

    const height = result.height
    if (height) validateHeight(height, heightPath)

    const weight = result.weight
    if (weight) validateWeight(weight, weightPath)

    const bodyFat = result.body_fat
    if (bodyFat) validateBodyFat(bodyFat, bodyFatPath)

    const shoulder = result.shoulder
    if (shoulder) validateShoulder(shoulder, shoulderPath)

    const circumference = result.circumference
    if (circumference) validateCircumference(circumference, circumferencePath)

    const leg = result.leg
    if (leg) validateLeg(leg, legPath)

    const male = result.male
    if (male) validateMale(male, malePath)

    const acg = result.acg
    if (acg) validateAcg(acg, acgPath)
    if (result.default_mode === 'ACG' && !acg) {
      throw new Error(`${acgPath}: [body_shape] default_mode="ACG" 但缺少 [body_shape.acg] 段`)
    }

    for (const dim of ['height', 'penis'] as const) {
      const dimDef = result[dim]
      if (!dimDef) continue
      const sorted = Object.entries(dimDef.tiers).sort((a, b) => a[1].min - b[1].min)
      // 默认档校验：缺失 → warning + 取最小下界档兜底
      if (!dimDef.default || !dimDef.tiers[dimDef.default]) {
        dimDef.default = sorted[0]?.[0] ?? ''
      }
      // 单调性校验：乱序 → warning（运行时仍按 min 排序，行为确定）
      for (let i = 1; i < sorted.length; i++) {
        if (!(sorted[i - 1][1].min < sorted[i][1].min)) {
          errorReporter.report({
            source: 'mod-loader',
            severity: 'warning',
            message: `body-shape.toml [body_shape.${dim}] 档位区间非严格递增（${sorted[i - 1][0]}→${sorted[i][0]}），已按 min 排序处理`,
          })
          break
        }
      }
      // 连续性校验：相邻档区间出现空隙（上一档 max < 下一档 min）→ warning。
      // 空隙内的数值没有档归属，tierOf 会静默收边到末档——作者应保持区间连续。
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i - 1][1].max < sorted[i][1].min) {
          errorReporter.report({
            source: 'mod-loader',
            severity: 'warning',
            message: `body-shape.toml [body_shape.${dim}] 档位区间存在空隙（${sorted[i - 1][0]} max=${sorted[i - 1][1].max} < ${sorted[i][0]} min=${sorted[i][1].min}），空隙内数值将静默收边到末档，建议区间连续`,
          })
        }
      }
    }
    return result
  }
  mod.bodyShape = loadBodyShape()

  // 注释：升级路径校验（须在 talents 加载之后——needs 引用 talent 名需要 talentDefs 就绪）
  validateAbilityUpgrades(mod, modName)
  // 注释：成长曲线校验（2026-09-23）——未知 xp_curve 在运行期会被静默当 100 XP/级
  validateAbilityXpGrowth(mod)

  // 注释：加载 styles.toml（命名样式注册表）
  // 合并语义（2026-08-23 实现默认层）：插件默认层（各插件 data/default/talk/styles.toml，
  // 同属 pluginDefaultModules glob，随 rawTomlMap Layer 1 进入）→ mod 层覆盖。
  // 多插件同名样式键：按 rawTomlMap 顺序后者覆盖前者（glob 字典序 = 插件目录字母序）。
  const stylesPath = modTalkStylesPath(modName)
  const modStyles = stylesPath in rawTomlMap
    ? ((parseFile(stylesPath, rawTomlMap[stylesPath]).styles as Record<string, Record<string, any>>) ?? {})
    : {}
  mod.styles = { ...collectPluginDefaultStyles(rawTomlMap), ...modStyles }

  // 注释：加载 scenes（quests/ + events/ 下所有 toml，子目录自动支持）
  // scene 是统一单位，type=main/side/event 只影响 UI 显示
  const scenePrefixes = [`/mods/${modName}/quests/`, `/mods/${modName}/events/`]
  // C5：任务内嵌对话 → conversations.scene（sceneId 全局唯一，冲突即报错）
  const sceneConversations = new Map<string, Map<string, Conversation>>()
  // B-I-1：scene 文件路径记录（后续引用校验报错带文件路径）
  const scenePaths = new Map<string, string>()
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.endsWith('.toml')) continue
    if (!scenePrefixes.some(p => path.startsWith(p))) continue
    const data = parseFile(path, raw) as any
    const scene = data as Quest
    if (!scene.id) {
      errorReporter.report({ source: 'mod-loader', severity: 'warning', file: path, message: 'Scene 缺少 id 字段，跳过' })
      continue
    }
    if (mod.quests.has(scene.id)) {
      errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: `Scene ID '${scene.id}' 重复` })
      continue
    }
    // 注释：B-M-4（audit-b M-4）——scene id 含 '.' → error + 拒绝注册——条件路径
    // 以 '.' 分段（quest.{id}.status），含点 id 在加载期误报未知字段、运行期把
    // sceneId 解析成前半段（错误场景）
    if (typeof scene.id === 'string' && scene.id.includes('.')) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file: path,
        message: `Scene ID '${scene.id}' 含 '.' 字符（会破坏 quest 条件路径，如 quest.${scene.id}.status）`,
        suggestion: '场景 id 避免使用点号——条件引擎以 "." 分段解析路径',
      })
      continue
    }
    mod.quests.set(scene.id, scene)
    scenePaths.set(scene.id, path)
    // 注释：C2-M（audit-c2 其他发现）——triggers/dialogues 非数组防护——作者误写
    // 单表（triggers = { ... }）时 for...of 抛裸 TypeError 崩溃 loadMod（无兜底 catch，
    // 非精准报错格式）→ error + 跳过该字段
    const triggersRaw = (scene as any).triggers
    if (triggersRaw !== undefined && !Array.isArray(triggersRaw)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file: path,
        message: `任务 '${scene.id}' 的 triggers 字段必须是数组（当前是 ${typeof triggersRaw}）`,
        suggestion: '触发声明用 [[triggers]] 表数组，不是 [triggers]',
      })
    }
    const dialoguesRaw = (scene as any).dialogues
    if (dialoguesRaw !== undefined && !Array.isArray(dialoguesRaw)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file: path,
        message: `任务 '${scene.id}' 的 dialogues 字段必须是数组（当前是 ${typeof dialoguesRaw}）`,
        suggestion: '内嵌对话声明用 [[dialogues]] 表数组，不是 [dialogues]',
      })
    }
    const triggers = Array.isArray(triggersRaw) ? triggersRaw : []
    // 注释：C6——trigger 声明校验（type 合法值）。非法 type → error；
    // 已定义但未实现（location_enter/item_used/time，Phase 2 计划）→ error——
    // 防止作者以为已生效而静默失效。含 scene id + 文件路径
    const VALID_TRIGGER_TYPES = ['command', 'dialogue_end', 'location_enter', 'item_used', 'time']
    const IMPLEMENTED_TRIGGER_TYPES = ['command', 'dialogue_end']
    for (const trig of triggers) {
      if (!trig || typeof trig !== 'object') {
        // 注释：B-I-3（audit-b M-8）——非法 trigger 条目（null/字符串）→ error
        //（原静默 continue：与 events/ai-targets 加载的报错风格对齐）
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的 triggers 含有非法条目（非表对象，已跳过）`,
          suggestion: 'triggers 数组的每个条目必须是表（{ type, ... }）',
        })
        continue
      }
      if (!VALID_TRIGGER_TYPES.includes(trig.type)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的 trigger type '${String(trig.type)}' 非法（合法值：command/dialogue_end/location_enter/item_used/time）`,
          suggestion: '检查 triggers 声明拼写——非法 type 的任务不会触发',
        })
      } else if (!IMPLEMENTED_TRIGGER_TYPES.includes(trig.type)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的 trigger type '${trig.type}' 尚未实现，暂不生效`,
          suggestion: '请使用 command/dialogue_end，其余类型（location_enter/item_used/time）将在后续版本支持',
        })
      } else {
        // 注释：B-I-3（audit-b M-9）——按 type 校验必填字段（原 buildTriggerIndex
        // 静默跳过——触发器失效零诊断）→ 加载期 error
        if (trig.type === 'command' && !trig.command) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 的 command 触发器缺少 command 字段（触发器不会触发）`,
            suggestion: 'triggers = [{ type = "command", command = "指令id", ... }]',
          })
        }
        if (trig.type === 'dialogue_end' && !trig.character) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 的 dialogue_end 触发器缺少 character 字段（触发器不会触发）`,
            suggestion: 'triggers = [{ type = "dialogue_end", character = "角色ID" }]',
          })
        }
      }
    }
    // C5：任务内嵌对话树收集（[[dialogues]] 段，与独立 conversation 文件同格式）
    const inlineDialogues = Array.isArray(dialoguesRaw) ? dialoguesRaw : []
    for (const dlg of inlineDialogues) {
      if (!dlg?.id) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的内嵌对话缺少 id 字段，跳过`,
          suggestion: '每个 [[dialogues]] 条目必须有唯一 id',
        })
        continue
      }
      // 注释：B-I-2（audit-b I-2）——内嵌对话结构校验——nodes 非空 + 每节点有 id +
      // 有 start 节点 + choices[].next 指向存在的节点（原零校验：坏引用运行期
      // renderNode 静默 return → 玩家点击后对话卡死且零诊断，违反 §37）
      const nodes = Array.isArray(dlg.nodes) ? dlg.nodes : []
      if (nodes.length === 0) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 没有节点（nodes 为空）`,
          suggestion: '内嵌对话至少需要一个 start 节点',
        })
        continue
      }
      const nodeIds = new Set<string>()
      let hasStart = false
      for (const node of nodes) {
        if (!node?.id) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 存在缺 id 的节点`,
            suggestion: '对话树的每个 [[dialogues.nodes]] 必须有 id 字段',
          })
          continue
        }
        // 注释：audit-e M5——lines 为字符串时运行期逐字符输出（零报错）；
        // 加载期校验 lines 存在时必须为数组（含 scene+dialogue id 定位）
        if (node.lines !== undefined && !Array.isArray(node.lines)) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 节点 '${node.id}' 的 lines 必须是数组（当前是 ${typeof node.lines}）`,
            suggestion: 'lines 用表数组写法：lines = ["一句台词"]（单字符串会被逐字符输出）',
          })
        }
        nodeIds.add(node.id)
        if (node.id === 'start') hasStart = true
      }
      if (!hasStart) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 缺少 'start' 节点`,
          suggestion: '对话树必须从 id = "start" 的节点开始渲染',
        })
      }
      for (const node of nodes) {
        for (const choice of node?.choices ?? []) {
          if (!choice?.next || !nodeIds.has(choice.next)) {
            errorReporter.report({
              source: 'mod-loader', severity: 'error', file: path,
              message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 的选项 next 指向不存在的节点 '${String(choice?.next)}'`,
              suggestion: 'choices[].next 必须指向本对话树内已定义的节点 id',
            })
          }
        }
      }
      const conv: Conversation = { id: dlg.id, nodes }
      if (!sceneConversations.has(scene.id)) sceneConversations.set(scene.id, new Map())
      const map = sceneConversations.get(scene.id)!
      if (map.has(conv.id)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 内嵌对话 id '${conv.id}' 重复`,
          suggestion: '同任务内嵌对话 id 必须唯一',
        })
        continue
      }
      map.set(conv.id, conv)
    }
    // 注释：custom objective 结构校验（M2 重构：事件名白名单不属 core——
    // h:orgasm/h:end 是 h-core 插件领域事件，core 只做结构校验；
    // 事件名合法性由 quest-system 延迟校验（game:plugins_loaded 挂点，
    // 与条件字段校验同强度）。fail_event ≠ event 属结构问题（同名遮蔽主计数路径）
    for (const step of scene.steps ?? []) {
      const obj = step.objective
      if (step.type === 'objective' && obj?.type === 'custom') {
        if (typeof obj.event !== 'string' || !obj.event) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 步骤 '${step.id}' 的 custom objective 缺少 event 字段（目标不会推进）`,
            suggestion: 'objective.event 声明监听的事件名（如 "h:orgasm"），由 quest-system 在插件就绪后校验合法性',
          })
        }
        if (obj.fail_event && obj.fail_event === obj.event) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 步骤 '${step.id}' 的 custom objective 的 fail_event（'${obj.fail_event}'）与 event 相同（主计数路径被失败分支遮蔽）`,
            suggestion: 'fail_event 必须是与 event 不同的事件（如 event = "h:orgasm"、fail_event = "h:end"）',
          })
        }
      }
    }
  }
  // 解析完成后 conversations.scene = sceneConversations
  mod.conversations.scene = sceneConversations
  // 注释：校验 scene 引用（scene_id 必须存在）+ B-I-1：steps.conversation 引用存在性
  //（§37 铁律：加载时 error——原只校验 scene_id；conversation 坏引用只在运行期
  // dialogue-system 报 warning 后任务静默跳步，作者无感知）+ 步骤图拓扑校验（audit-e I3：
  // 步骤引用/必填字段——TOML 路径与 quest-system registerScene 运行时路径共用
  // validateSceneSteps；含 file 定位）
  for (const [id, scene] of mod.quests) {
    const filePath = scenePaths.get(id) ?? ''
    validateSceneSteps(scene, filePath)
    for (const step of scene.steps ?? []) {
      if (step.type === 'scene' && step.scene_id && !mod.quests.has(step.scene_id)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: filePath, message: `Scene '${id}' 的 step 引用了不存在的 scene_id '${step.scene_id}'`,
          suggestion: `检查 ${scenePrefixes.map(p => p.replace(`/mods/${modName}/`, '')).join(' 或 ')} 下是否有该 id 的文件`,
        })
      }
      if (step.conversation) {
        const ref = parseConversationRef(step.conversation as ConversationRef | string)
        if (!resolveConversation(mod.conversations, ref)) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: filePath,
            message: `任务 '${id}' 步骤 '${step.id}' 的对话引用不存在：${JSON.stringify(ref)}`,
            suggestion: '检查对话引用拼写（scene: 引用需任务内嵌对话已定义；character: 引用需角色对话文件存在）',
          })
        }
      }
    }
  }

  // 注释：展开角色 abilities 简写——数字 → { level, xp: 0 }
  // TODO(phase-6): ability-progression 插件 onEnable 时用 max_level 做升级逻辑，不用于展开
  expandCharacterAbilities(mod)
  initializeTalents(mod)
  // 注释：契约最终化补全——pendingSpawns 的 abilities 默认条目/talents 初始化
  // （roster 循环里 finalize 时 abilities.toml 尚未加载，此处补全；幂等）
  if (mod.pendingSpawns) {
    for (const p of mod.pendingSpawns) {
      finalizeCharacterData(p.data, mod)
    }
  }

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
function expandCharacterAbilitiesForChar(char: any, abilityDefs: Record<string, AbilityDef>): void {
  if (!char) return
  if (!char.abilities) char.abilities = {}
  const expanded: Record<string, { level: number; xp: number | null }> = {}
  // 注释：只展开角色已有的（roster 简写 → {level, xp}；对象保持；attributes 落位的卡能力保留）
  for (const [abilityId, value] of Object.entries(char.abilities)) {
    if (typeof value === 'number') {
      expanded[abilityId] = { level: value, xp: 0 }
    } else if (typeof value === 'object' && value !== null) {
      expanded[abilityId] = value as { level: number; xp: number | null }
    }
  }
  // 注释：condition 模式能力全量注入（升级遍历入口；缺条目则 checkUpgrade 静默不升）
  for (const [abilityId, def] of Object.entries(abilityDefs)) {
    if (def.mode !== 'condition') continue
    if (expanded[abilityId] === undefined) {
      expanded[abilityId] = { level: 0, xp: 0 }
    }
  }
  char.abilities = expanded
}

function expandCharacterAbilities(mod: LoadedMod): void {
  const characters = mod.entities.get('character')
  if (!characters) return
  for (const [, char] of characters) {
    expandCharacterAbilitiesForChar(char as any, mod.abilities)
  }
}

/**
 * 角色数据最终化（标准角色契约：任何进入 entity-system 的角色都必须经过）：
 * ① applyAttributeDefaults（attributes.toml 默认值落位）② abilities 简写展开
 * ③ talents 初始化 0。加载（roster/named/pendingSpawns）与运行时生成
 * （npc.toml 路人/pending 激活）统一走此函数——防止"生成路径漏初始化"静默缺口。
 * G5 决策 2026-08-09：新角色愤怒初始化 rand(1,35)（erArk character.py:99）——
 * 原始数据无愤怒键 → 随机；有键（模板/roster 显式写/存档权威）→ 保留。
 */
export function finalizeCharacterData(char: EntityData, mod: LoadedMod): void {
  if (!char) return
  const hasAngry = (char as any).base?.[ATTR.ANGER] !== undefined
  applyAttributeDefaults(char, mod.attributes)
  expandCharacterAbilitiesForChar(char as any, mod.abilities)
  normalizeInventoryToArray(char as any)
  normalizeRelations(char as any, mod.relationTypes)
  initializeTalentsForChar(char as any, mod.talentDefs)
  if (!hasAngry) {
    if (!(char as any).base) (char as any).base = {}
    ;(char as any).base[ATTR.ANGER] = 1 + Math.floor(Math.random() * 35)
  }
}

// 注释：inventory 归一化（2026-08-09）——对象写法 { 物品ID: 数量 } 转为运行时数组
// [{itemId, count}]（幂等）；运行时 API 全部按数组访问。
function normalizeInventoryToArray(char: any): void {
  const inv = char.inventory
  if (!inv || Array.isArray(inv)) return
  const arr: { itemId: string; count: number }[] = []
  for (const [itemId, count] of Object.entries(inv)) {
    if (typeof count === 'number' && count > 0) arr.push({ itemId, count })
  }
  char.inventory = arr
}

function initializeTalentsForChar(char: any, talentDefs: Record<string, TalentDef>): void {
  if (!char) return
  if (Object.keys(talentDefs).length === 0) return
  if (!char.talents) char.talents = {}
  for (const talentId of Object.keys(talentDefs)) {
    if (char.talents[talentId] === undefined) {
      char.talents[talentId] = 0
    }
  }
}

function initializeTalents(mod: LoadedMod): void {
  const defs = mod.talentDefs
  if (Object.keys(defs).length === 0) return
  const characters = mod.entities.get('character')
  if (!characters) return
  for (const [, char] of characters) {
    initializeTalentsForChar(char as any, defs)
  }
}


