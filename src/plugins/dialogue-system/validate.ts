// 对话树数据加载期校验（owner: dialogue-system）。
// 运行时遇到坏数据是"跳过 + 去重 warning"——对作者来说太晚、也看不到是哪一行。
// 本校验在 game:plugins_loaded（全部 premise/condition_fields 注册完）后跑一次，
// 把同一批问题提前报出来：条件不可求值、前提未注册。
// 口上/叙事文本的校验归 narrative-system（validateNarrativeData）。
import { conditionRegistry } from '../../core/condition-registry'
import { errorReporter } from '../../core/error-reporter'
import { getConversations } from './conversation-load'

export interface DialogueLintStats {
  errors: number
  warnings: number
}

/**
 * 全量校验当前 mod 的对话树数据。返回错误/警告计数（测试可直接断言）。
 * 必须在 game:plugins_loaded 之后调用（premise / condition field 全部就绪）。
 */
export function validateDialogueData(): DialogueLintStats {
  let errors = 0
  const warnings = 0

  // 对话树：condition / 选项条件
  const conversations = getConversations()
  const lintConversation = (label: string, condition?: string): void => {
    if (!condition) return
    const { ok, unknown } = conditionRegistry.validateExpression(condition)
    if (ok) return
    errorReporter.reportDedup(`dialogue-lint|${label}|condition`, {
      source: 'dialogue-system', severity: 'error', file: label,
      message: `对话条件字段未注册：${condition} → ${unknown.join(', ')}`,
      suggestion: '检查字段路径拼写；可用字段见 docs/attributes-system.md 与 docs/premises.md',
    })
    errors++
  }
  for (const [name, conv] of conversations.global) {
    lintConversation(`conversations/${name}.toml`, conv.condition)
    conv.nodes.forEach((node, i) => {
      node.choices?.forEach((choice, j) => lintConversation(`conversations/${name}.toml node#${i} choice#${j}`, choice.condition))
    })
  }
  for (const [charId, byName] of conversations.character) {
    for (const [name, conv] of byName) {
      lintConversation(`character:${charId}/${name}`, conv.condition)
    }
  }
  for (const [kind, map] of [['quest', conversations.quest], ['event', conversations.event]] as const) {
    for (const [name, conv] of map) {
      lintConversation(`${kind}:${name}`, conv.condition)
    }
  }
  for (const [sceneId, byId] of conversations.scene) {
    for (const [id, conv] of byId) {
      lintConversation(`scene:${sceneId}/${id}`, conv.condition)
    }
  }

  return { errors, warnings }
}
