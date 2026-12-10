// 口上/对话数据加载期校验的单元测试（不启动插件集：手工注入定义表）。
import { describe, it, expect, beforeEach } from 'vitest'
import { conditionEngine } from '../../core/condition-engine'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import type { ReactiveLine } from '../../core/mod-types'
import { validateDialogueData } from './validate'
import { createEmptyConversations } from './conversation-load'

function line(overrides: Partial<ReactiveLine> = {}): ReactiveLine {
  return { scene: 'greet', text: '你好', ...overrides } as ReactiveLine
}

beforeEach(() => {
  clearDefinitionData()
  errorReporter.clear()
  conditionEngine.clear()
  conditionEngine.registerPremise('test_ok', () => true)
  putDefinition('style', { known: { color: '#ffffff' } })
  putDefinition('conversation', createEmptyConversations())
})

describe('validateDialogueData', () => {
  it('合法口上 / 已知样式 / 已注册前提 → 无错误无警告', () => {
    putDefinition('dialogue_lines', {
      sceneLines: [line({ condition: 'premise(test_ok)', style: 'known' })],
      characterLines: [],
      characterSpecific: new Map(),
    })
    expect(validateDialogueData()).toEqual({ errors: 0, warnings: 0 })
  })

  it('缺 text/scene、坏条件、未知样式/展示字段/effect → 精准计数', () => {
    putDefinition('dialogue_lines', {
      sceneLines: [{
        scene: '',
        text: '',
        condition: 'player.no_such_attr > 0 && premise(no_such_premise)',
        style: 'missing',
        trigger: 'bogus',
        display: 'bogus',
        speed: -1,
        color: 'red',
        effects: [{ type: 'no_such_effect_xyz', params: {} }],
      } as any],
      characterLines: [],
      characterSpecific: new Map(),
    })
    const stats = validateDialogueData()
    // text + scene + 未注册字段 + 未注册前提 = 4 errors
    expect(stats.errors).toBe(4)
    // style + trigger + display + speed + color + effect = 6 warnings
    expect(stats.warnings).toBe(6)
  })

  it('对话树 condition 同样校验', () => {
    const conversations = createEmptyConversations()
    conversations.global.set('bad', { id: 'bad', condition: 'player.no_such_attr > 0', nodes: [] })
    putDefinition('conversation', conversations)
    putDefinition('dialogue_lines', { sceneLines: [], characterLines: [], characterSpecific: new Map() })
    expect(validateDialogueData().errors).toBe(1)
  })
})
