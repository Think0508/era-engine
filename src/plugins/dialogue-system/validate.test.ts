// 对话树数据加载期校验的单元测试（不启动插件集：手工注入定义表）。
import { describe, it, expect, beforeEach } from 'vitest'
import { conditionEngine } from '../../core/condition-engine'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { validateDialogueData } from './validate'
import { createEmptyConversations } from './conversation-load'

beforeEach(() => {
  clearDefinitionData()
  errorReporter.clear()
  conditionEngine.clear()
  conditionEngine.registerPremise('test_ok', () => true)
  putDefinition('conversation', createEmptyConversations())
})

describe('validateDialogueData', () => {
  it('合法对话树条件 → 无错误无警告', () => {
    const conversations = createEmptyConversations()
    conversations.global.set('ok', { id: 'ok', condition: 'premise(test_ok)', nodes: [] })
    putDefinition('conversation', conversations)
    expect(validateDialogueData()).toEqual({ errors: 0, warnings: 0 })
  })

  it('对话树 condition 未注册字段 → 精准计数', () => {
    const conversations = createEmptyConversations()
    conversations.global.set('bad', { id: 'bad', condition: 'player.no_such_attr > 0', nodes: [] })
    putDefinition('conversation', conversations)
    expect(validateDialogueData().errors).toBe(1)
  })
})
