// 交互式对话定义加载（owner: dialogue-system）。
// 2026-12-10 从 core/mod-parse/conversations.ts 迁出：对话树是对话渲染的数据模型。
// 4 种文件来源 + 任务内嵌对话（从 mod.quests 的 [[dialogues]] 汇总）。
import { getDefinition } from '../../core/definition-registry'
import { modNamedCharactersPrefix } from '../../core/data-paths'
import { errorReporter } from '../../core/error-reporter'
import { parseFile } from '../../core/mod-parse/shared'
import { parseConversationRef, resolveConversation } from '../../core/mod-types'
import type { Conversation, ConversationNode, ConversationRef, RawTomlMap } from '../../core/mod-types'
import type { NarrativeLine } from '../narrative-system/types'

/**
 * 对话行归一化：纯文本 → narrator 行；对象行保留展示字段并补 speaker/text。
 * 供加载期（parseConversation）与运行期（conversation-runtime 防御性兜底）共用。
 */
export function normalizeConversationLine(raw: unknown): NarrativeLine {
  if (typeof raw === 'string') return { speaker: 'narrator', text: raw }
  if (!raw || typeof raw !== 'object') return { speaker: 'narrator', text: String(raw ?? '') }
  const obj = raw as Record<string, any>
  return { ...obj, speaker: obj.speaker ?? 'narrator', text: String(obj.text ?? '') }
}

/** 加载期归一化节点行（非数组 lines 保留原样，运行期仍按原逻辑告警/兜底）。 */
function normalizeNodes(rawNodes: unknown): ConversationNode[] {
  if (!Array.isArray(rawNodes)) return []
  return rawNodes.map((node: any) => {
    if (!node || typeof node !== 'object') return node
    return {
      ...node,
      lines: Array.isArray(node.lines) ? node.lines.map(normalizeConversationLine) : node.lines,
    }
  })
}

export interface ConversationDefinitions {
  /** characterId → name → Conversation */
  character: Map<string, Map<string, Conversation>>
  /** name → Conversation */
  global: Map<string, Conversation>
  /** 相对路径 → Conversation */
  quest: Map<string, Conversation>
  /** 相对路径 → Conversation */
  event: Map<string, Conversation>
  /** sceneId（任务 ID）→ dialogueId → Conversation */
  scene: Map<string, Map<string, Conversation>>
}

export function createEmptyConversations(): ConversationDefinitions {
  return {
    character: new Map(), global: new Map(), quest: new Map(), event: new Map(), scene: new Map(),
  }
}

export function loadConversations(
  rawTomlMap: RawTomlMap,
  modName: string,
): ConversationDefinitions {
  const conversations = createEmptyConversations()

  function parseConversation(path: string, raw: string, name: string): Conversation {
    const data = parseFile(path, raw)
    return {
      id: (data.id as string) ?? name.replace(/\.toml$/, ''),
      condition: data.condition as string | undefined,
      nodes: normalizeNodes(data.nodes),
    }
  }

  // 注释：1. 角色 conversation（characters/named/{charId}/conversations/[{subdir}/]{name}.toml）
  const namedPrefix = modNamedCharactersPrefix(modName)
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(namedPrefix) || !path.endsWith('.toml')) continue
    const rest = path.slice(namedPrefix.length)
    const convIdx = rest.indexOf('/conversations/')
    if (convIdx < 0) continue
    const charId = rest.slice(0, convIdx)
    const name = rest.slice(convIdx + '/conversations/'.length).replace(/\.toml$/, '')
    if (!charId || !name) continue
    const conv = parseConversation(path, raw, name)
    if (!conversations.character.has(charId)) {
      conversations.character.set(charId, new Map())
    }
    conversations.character.get(charId)!.set(name, conv)
  }

  // 注释：2. 全局 conversation（conversations/{name}.toml）
  const globalConvPrefix = `/mods/${modName}/conversations/`
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(globalConvPrefix) || !path.endsWith('.toml')) continue
    const name = path.slice(globalConvPrefix.length).replace(/\.toml$/, '')
    conversations.global.set(name, parseConversation(path, raw, name))
  }

  // 注释：3. quest/event conversation（quests|events/**/conversations/{path}.toml）
  for (const type of ['quest', 'event'] as const) {
    const convDir = `/mods/${modName}/${type}s/`
    for (const [path, raw] of Object.entries(rawTomlMap)) {
      if (!path.startsWith(convDir) || !path.endsWith('.toml')) continue
      if (!path.includes('/conversations/')) continue
      const relPath = path.slice(convDir.length)
      const convPath = relPath.replace(/\.toml$/, '')
      conversations[type].set(convPath, parseConversation(path, raw, convPath.split('/').pop()!))
    }
  }

  // 注释：任务内嵌对话（[[dialogues]]）→ scene 桶由 post validator 汇总
  // （quest 定义先于本插件的 loader 或后于，取决于插件加载顺序；post 阶段全部就绪）。
  return conversations
}

/** 当前 mod 的对话定义（注册表单一来源）。 */
export function getConversations(): ConversationDefinitions {
  return getDefinition<ConversationDefinitions>('conversation') ?? createEmptyConversations()
}

/** 运行时注册场景内嵌对话（quest-system registerScene 调用；sceneId → dialogueId → Conversation）。 */
export function registerSceneConversations(
  sceneId: string,
  dialogues: { id: string; nodes?: ConversationNode[] }[],
): void {
  const conversations = getDefinition<ConversationDefinitions>('conversation')
  if (!conversations) return
  let map = conversations.scene.get(sceneId)
  if (!map) {
    map = new Map()
    conversations.scene.set(sceneId, map)
  }
  for (const dlg of dialogues) {
    if (dlg?.id) map.set(dlg.id, { id: dlg.id, nodes: dlg.nodes ?? [] })
  }
}

/** 任务内嵌对话 → scene 桶（quest 定义 owner = quest-system，经 registry 读取）。 */
function syncSceneConversations(): void {
  const conversations = getDefinition<ConversationDefinitions>('conversation')
  const quests = getDefinition<Map<string, any>>('quest')
  if (!conversations || !quests) return
  for (const [sceneId, scene] of quests) {
    const dialogues = scene?.dialogues
    if (!Array.isArray(dialogues)) continue
    let map = conversations.scene.get(sceneId)
    if (!map) {
      map = new Map()
      conversations.scene.set(sceneId, map)
    }
    // 同 id 首个胜出（与 quest loader 的重复报错语义一致）
    for (const dlg of dialogues) {
      if (dlg?.id && !map.has(dlg.id)) map.set(dlg.id, { id: dlg.id, nodes: dlg.nodes ?? [] })
    }
  }
}

/** 任务步骤的对话引用存在性校验（原 core scenes.ts，2026-12-10 迁入 owner）。 */
export function validateConversationRefs(): void {
  syncSceneConversations()
  const conversations = getConversations()
  const quests = getDefinition<Map<string, any>>('quest') ?? new Map()
  for (const [id, scene] of quests) {
    for (const step of scene.steps ?? []) {
      if (!step.conversation) continue
      const ref = parseConversationRef(step.conversation as ConversationRef | string)
      if (!resolveConversation(conversations, ref)) {
        errorReporter.report({
          source: 'dialogue-system',
          severity: 'error',
          message: `任务 '${id}' 步骤 '${step.id}' 的对话引用不存在：${JSON.stringify(ref)}`,
          suggestion: '检查对话引用拼写（scene: 引用需任务内嵌对话已定义；character: 引用需角色对话文件存在）',
        })
      }
    }
  }
}
