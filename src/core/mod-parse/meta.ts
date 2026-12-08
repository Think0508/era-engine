// meta.toml → LoadedMod 基本字段 + ui_text + upgrade 开关。
import type { LoadedMod, ModDependency, RawTomlMap } from '../mod-types'
import { parseFile } from './shared'

export function createEmptyMod(): LoadedMod {
  return {
    id: '',
    name: '',
    version: '',
    dependencies: [],
    upgradeSettings: { player_sleep: true, npc_sleep: true, npc_h_end: true },
    uiTexts: {},
    counterDefs: {},
    counterViews: {},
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
    conversations: { character: new Map(), global: new Map(), quest: new Map(), event: new Map(), scene: new Map() },
    items: {},
    sets: [],
    statusEffects: {},
    battleEffects: {},
    juelDefs: {},
    abilities: {},
    manuals: {},
    manualTiers: {},
    manualConfig: {},
    quests: new Map(),
    scripts: new Map(),
    talentDefs: {},
    gainRules: {},
    achievements: {},
    styles: {},
    relationTypes: {},
    relationPairs: {},
    relationGroups: {},
    moveConfig: { parent_time_cost: 10, child_time_cost: 5, edge_default_time_cost: 10 },
    hConfig: {},
    instructions: [],
    effectBlocks: {},
    aiTargets: [],
    aiBehaviors: {},
    aiWorkTypes: {},
    aiEntertainmentTypes: {},
    events: [],
    sleepConfig: {},
    bodyShape: {},
    modItemLayerIds: new Set(),
    migrations: [],
  }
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

export function loadMeta(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const metaPath = `/mods/${modName}/meta.toml`
  if (!(metaPath in rawTomlMap)) {
    throw new Error(`模组 '${modName}' 不存在：找不到 ${metaPath}（请检查 era-engine.config.toml 中的 active_mod 是否指向有效的模组目录）`)
  }
  const meta = parseFile(metaPath, rawTomlMap[metaPath])
  const metaSection = meta.meta
  if (!metaSection) {
    throw new Error(`${metaPath}：缺少 [meta] 段，请添加 [meta] 并包含 id、name、version 字段`)
  }
  mod.id = (metaSection.id as string) ?? ''
  mod.name = (metaSection.name as string) ?? ''
  mod.version = (metaSection.version as string) ?? ''
  mod.dependencies = (metaSection.dependencies as ModDependency[]) ?? []
  mod.startingLocation = (metaSection.starting_location as string) ?? undefined
  mod.playerCharacter = (metaSection.player_character as string) ?? undefined
  mod.title = (metaSection.title as string) ?? undefined
  mod.description = (metaSection.description as string) ?? undefined
  mod.titleImage = (metaSection.title_image as string) ?? undefined
  mod.loadingImage = (metaSection.loading_image as string) ?? undefined
  mod.loadingVideo = (metaSection.loading_video as string) ?? undefined
  mod.upgradeSettings = {
    player_sleep: (metaSection.upgrade_on_player_sleep as boolean | undefined) ?? true,
    npc_sleep: (metaSection.upgrade_on_npc_sleep as boolean | undefined) ?? true,
    npc_h_end: (metaSection.upgrade_on_npc_h_end as boolean | undefined) ?? true,
  }
  mod.uiTexts = parseUiTexts(meta)
}
