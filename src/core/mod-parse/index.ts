// 模组数据解析入口：本文件只做编排；具体 loader 在同目录各文件。
// 依赖方向：mod-types ← mod-validate ← mod-parse/* ← mod-parse/index ← mod-loader（无环）
import type { LoadedMod, RawTomlMap } from '../mod-types'
import {
  validateAttributeMods,
  validateCharacterContract,
  validateAbilityUpgrades,
  validateAbilityXpGrowth,
  validateLocations,
  validateManualDefs,
  validateTalents,
} from '../mod-validate'
import { createEmptyMod, loadMeta } from './meta'
import { loadAttributes, loadBindings } from './attributes'
import { loadCharacterData, loadNpcSpawns, finalizeCharacterDefinitions } from './characters'
import { loadMaps } from './maps'
import { loadWorldConfig } from './world-config'
import { loadConversations } from './conversations'
import { loadItems } from './items'
import { loadDefinitions } from './definitions'
import { loadBodyShape } from './body-shape'
import { loadStyles } from './styles'
import { loadScenes } from './scenes'
import { loadRuntimeData } from './runtime-data'

export { finalizeCharacterData, fillMissingAttributes } from './characters'
export { collectPluginDefaultStyles } from './styles'

export function parseModData(modName: string, rawTomlMap: RawTomlMap): LoadedMod {
  const mod = createEmptyMod()
  loadMeta(rawTomlMap, mod, modName)
  loadAttributes(rawTomlMap, mod, modName)
  loadBindings(rawTomlMap, mod, modName)
  loadCharacterData(rawTomlMap, mod, modName)
  loadMaps(rawTomlMap, mod, modName)
  loadWorldConfig(rawTomlMap, mod, modName)
  loadNpcSpawns(rawTomlMap, mod, modName)
  loadConversations(rawTomlMap, mod, modName)
  loadItems(rawTomlMap, mod, modName)
  loadDefinitions(rawTomlMap, mod, modName)
  loadBodyShape(rawTomlMap, mod, modName)
  validateAbilityUpgrades(mod, modName)
  validateAbilityXpGrowth(mod)
  loadStyles(rawTomlMap, mod, modName)
  loadScenes(rawTomlMap, mod, modName)
  finalizeCharacterDefinitions(mod)
  loadRuntimeData(rawTomlMap, mod, modName)
  validateLocations(mod, modName)
  validateTalents(mod, modName)
  validateAttributeMods(mod)
  validateManualDefs(mod)
  validateCharacterContract(mod, modName)
  return mod
}
