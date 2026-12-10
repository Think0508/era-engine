// 口上（反应式台词）定义加载（owner: dialogue-system）。
// 2026-12-10 从 core/mod-parse/conversations.ts 迁出：场景通用 / 角色通用 / 角色专属口上
// 是对话渲染的数据模型，由本插件加载；core 只提供 definition-registry 与加载阶段。
import { getDefinition } from '../../core/definition-registry'
import { modCharacterDialoguePath, modNamedCharactersPrefix, modSceneDialoguePath } from '../../core/data-paths'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap, ReactiveLine } from '../../core/mod-types'

export interface DialogueLineDefinitions {
  /** 场景通用口上（definitions/scene-dialogue.toml [[scene_lines]]） */
  sceneLines: ReactiveLine[]
  /** 角色通用口上（definitions/character-dialogue.toml [[character_lines]]） */
  characterLines: ReactiveLine[]
  /** 角色专属口上（characters/named/{charId}/dialogue.toml [[lines]]） */
  characterSpecific: Map<string, ReactiveLine[]>
}

export function loadDialogueLines(rawTomlMap: RawTomlMap, modName: string): DialogueLineDefinitions {
  // 注释：加载场景通用口上
  const sceneDialoguePath = modSceneDialoguePath(modName)
  const sceneLines = sceneDialoguePath in rawTomlMap
    ? ((parseFile(sceneDialoguePath, rawTomlMap[sceneDialoguePath]).scene_lines as ReactiveLine[]) ?? [])
    : []

  // 注释：加载角色通用口上
  const charDialoguePath = modCharacterDialoguePath(modName)
  const characterLines = charDialoguePath in rawTomlMap
    ? ((parseFile(charDialoguePath, rawTomlMap[charDialoguePath]).character_lines as ReactiveLine[]) ?? [])
    : []

  // 注释：加载角色专属口上
  const characterSpecific = new Map<string, ReactiveLine[]>()
  const prefix = modNamedCharactersPrefix(modName)
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(prefix) || !path.endsWith('.toml')) continue
    const rest = path.slice(prefix.length)
    const parts = rest.split('/')
    if (parts.length < 2) continue
    const charId = parts[0]
    if (parts.length === 2 && parts[1] === 'dialogue.toml') {
      const data = parseFile(path, raw)
      const lines = (data.lines as ReactiveLine[]) ?? []
      characterSpecific.set(charId, lines)
    }
  }

  return { sceneLines, characterLines, characterSpecific }
}

/** 当前 mod 的口上定义（注册表单一来源）。 */
export function getDialogueLineDefinitions(): DialogueLineDefinitions {
  return getDefinition<DialogueLineDefinitions>('dialogue_lines')
    ?? { sceneLines: [], characterLines: [], characterSpecific: new Map() }
}
