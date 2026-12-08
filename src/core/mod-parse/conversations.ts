// 口上（scene/character/specific）与交互式对话（4 种来源）。
import type { Conversation, ConversationNode, LoadedMod, RawTomlMap, ReactiveLine } from '../mod-types'
import { modCharacterDialoguePath, modNamedCharactersPrefix, modSceneDialoguePath } from '../data-paths'
import { parseFile } from './shared'

export function loadConversations(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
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
}
