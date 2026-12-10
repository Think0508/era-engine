// 角色加载：模板/roster/named、npc.toml spawns、契约最终化与 abilities/talents 补全
// （工作流 D 从 mod-parse/index.ts 拆出；index.ts 重导出 finalizeCharacterData/fillMissingAttributes）。
import type { CharacterEntity, EntityData } from '../types'
import { resolveTemplate, deepMerge } from '../template'
import { ATTR } from '../entity-utils'
import { errorReporter } from '../error-reporter'
import { modNamedCharactersPrefix } from '../data-paths'
import type {
  AttributeDefinition,
  LoadedMod,
  PendingSpawn,
  RawTomlMap,
} from '../mod-types'
import { getDefinition } from '../definition-registry'
import { normalizeRelations } from '../mod-validate'
import { S, validateSchema } from './schema'
import { loadEntriesByPrefix, parseFile } from './shared'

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
  char: CharacterEntity,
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

const ROSTER_ENTRY_SCHEMA = S.object({
  id: S.required(S.string()),
  template: S.optional(S.string()),
  name: S.optional(S.string()),
  spawn_condition: S.optional(S.string()),
  base: S.optional(S.record(S.any())),
  params: S.optional(S.record(S.any())),
  abilities: S.optional(S.record(S.any())),
  talents: S.optional(S.record(S.any())),
  relations: S.optional(S.record(S.any())),
  equipment: S.optional(S.record(S.string())),
  inventory: S.optional(S.any()), // 数组或旧对象写法都合法（运行时归一化）
})

const NAMED_CHARACTER_SCHEMA = S.object({
  id: S.optional(S.string()),
  template: S.optional(S.string()),
  name: S.optional(S.string()),
  base: S.optional(S.record(S.any())),
  params: S.optional(S.record(S.any())),
  abilities: S.optional(S.record(S.any())),
  talents: S.optional(S.record(S.any())),
  relations: S.optional(S.record(S.any())),
  equipment: S.optional(S.record(S.string())),
  inventory: S.optional(S.any()),
})

export function loadCharacterData(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const charTemplatePrefix = `/mods/${modName}/templates/character/`
  mod.entities.set(
    '__templates_character__',
    loadEntriesByPrefix(rawTomlMap, charTemplatePrefix),
  )

  const rosterPath = `/mods/${modName}/characters/roster.toml`
  const characters = new Map<string, EntityData>()
  const pendingSpawns: PendingSpawn[] = []
  if (rosterPath in rawTomlMap) {
    const data = parseFile(rosterPath, rawTomlMap[rosterPath])
    const roster = (data.roster as EntityData[]) ?? []
    const templates = mod.entities.get('__templates_character__')!
    for (const [i, entry] of roster.entries()) {
      if (!validateSchema(entry, ROSTER_ENTRY_SCHEMA, {
        file: rosterPath,
        path: `roster[${i}]`,
        suggestion: 'roster 条目至少需要唯一 id；字段表见 docs/mod-file-guide.md',
      })) continue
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
      finalizeCharacterData(resolved as CharacterEntity, mod)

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
    if (!validateSchema(data, NAMED_CHARACTER_SCHEMA, {
      file: path,
      path: 'base',
      suggestion: 'named 角色 base.toml 字段表见 docs/mod-file-guide.md',
    })) continue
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
    finalizeCharacterData(resolved as CharacterEntity, mod)
    characters.set(charId, resolved)
  }

  mod.entities.set('character', characters)
  if (pendingSpawns.length > 0) mod.pendingSpawns = pendingSpawns
}

function expandCharacterAbilitiesForChar(char: any, abilityDefs: Record<string, { mode?: string }>): void {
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
  const defs = getAbilityDefs()
  for (const [, char] of characters) {
    expandCharacterAbilitiesForChar(char as any, defs)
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
export function finalizeCharacterData(char: CharacterEntity, mod: LoadedMod): void {
  if (!char) return
  const hasAngry = (char as any).base?.[ATTR.ANGER] !== undefined
  applyAttributeDefaults(char, mod.attributes)
  expandCharacterAbilitiesForChar(char as any, getAbilityDefs())
  normalizeInventoryToArray(char as any)
  normalizeRelations(char as any, getRelationTypeKinds())
  initializeTalentsForChar(char as any, getTalentDefs())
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

/** 能力定义（owner: ability-progression，经 definition-registry 读取）。 */
function getAbilityDefs(): Record<string, { mode?: string }> {
  return getDefinition<Record<string, { mode?: string }>>('ability') ?? {}
}

/** 关系类型 kind（owner: character-system，经 definition-registry 读取；只做三档归一化）。 */
function getRelationTypeKinds(): Record<string, { kind?: string }> {
  return getDefinition<{ types: Record<string, { kind?: string }> }>('relation')?.types ?? {}
}

/** 能力定义加载后补跑：简写展开 + condition 模式能力注入（角色与 pendingSpawns，幂等）。 */
export function finalizeAbilityDefaults(mod: LoadedMod): void {
  expandCharacterAbilities(mod)
  if (mod.pendingSpawns) {
    const defs = getAbilityDefs()
    for (const p of mod.pendingSpawns) expandCharacterAbilitiesForChar(p.data, defs)
  }
}

/** 天赋定义（owner: ability-progression，经 definition-registry 读取）。 */
function getTalentDefs(): Record<string, unknown> {
  return getDefinition<Record<string, unknown>>('talent') ?? {}
}

function initializeTalentsForChar(char: any, talentDefs: Record<string, unknown>): void {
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
  const defs = getTalentDefs()
  if (Object.keys(defs).length === 0) return
  const characters = mod.entities.get('character')
  if (!characters) return
  for (const [, char] of characters) {
    initializeTalentsForChar(char as any, defs)
  }
}

/** 天赋定义加载后补跑（owner 的 post validator 调用）：角色与 pendingSpawns 的缺失天赋键初始化（幂等）。 */
export function finalizeTalentDefaults(mod: LoadedMod): void {
  initializeTalents(mod)
  if (mod.pendingSpawns) {
    const defs = getTalentDefs()
    for (const p of mod.pendingSpawns) initializeTalentsForChar(p.data, defs)
  }
}

/**
 * 全部定义加载后的角色最终化补全：
 * abilities 简写展开 + talents 初始化 + pendingSpawns 补全
 * （roster 循环里 finalize 时 abilities.toml 尚未加载，此处补全；幂等）。
 */
export function finalizeCharacterDefinitions(mod: LoadedMod): void {
  // 注释：展开角色 abilities 简写——数字 → { level, xp: 0 }
  // TODO(phase-6): ability-progression 插件 onEnable 时用 max_level 做升级逻辑，不用于展开
  expandCharacterAbilities(mod)
  initializeTalents(mod)
  // 注释：契约最终化补全——pendingSpawns 的 abilities 默认条目/talents 初始化
  // （roster 循环里 finalize 时 abilities.toml 尚未加载，此处补全；幂等）
  if (mod.pendingSpawns) {
    for (const p of mod.pendingSpawns) {
      finalizeCharacterData(p.data as CharacterEntity, mod)
    }
  }
}
