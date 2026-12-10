// 单元测试：交互式对话定义加载（owner: dialogue-system）——2026-12-10 从 core conversations.test.ts 迁入
import { beforeEach, describe, expect, it } from 'vitest'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import {
  createEmptyConversations, getConversations, loadConversations, validateConversationRefs,
} from './conversation-load'

beforeEach(() => {
  errorReporter.clear()
  clearDefinitionData()
})

describe('loadConversations', () => {
  it('角色 conversation / 全局 conversation 分别落位', () => {
    const convs = loadConversations({
      '/mods/x/characters/named/alice/conversations/greet.toml': '[[nodes]]\nid = "start"\nlines = ["你好"]\n',
      '/mods/x/conversations/global_chat.toml': '[[nodes]]\nid = "start"\nlines = ["全局"]\n',
    }, 'x')
    expect(convs.character.get('alice')?.get('greet')?.nodes[0].lines).toEqual(['你好'])
    expect(convs.global.get('global_chat')?.nodes[0].lines).toEqual(['全局'])
  })
})

describe('validateConversationRefs（原 core scenes.ts 的引用校验）', () => {
  it('任务内嵌对话汇总进 scene 桶', () => {
    putDefinition('conversation', createEmptyConversations())
    putDefinition('quest', new Map([['q1', {
      id: 'q1', type: 'main', steps: [],
      dialogues: [{ id: 'd1', nodes: [{ id: 'start', lines: ['你好'] }] }],
    }]]))
    validateConversationRefs()
    expect(getConversations().scene.get('q1')?.get('d1')?.nodes[0].lines).toEqual(['你好'])
  })

  it('steps.conversation 引用不存在 → error；合法引用不误报', () => {
    const convs = createEmptyConversations()
    convs.global.set('ok_dlg', { id: 'ok_dlg', nodes: [] })
    putDefinition('conversation', convs)
    putDefinition('quest', new Map([
      ['bad_ref_quest', {
        id: 'bad_ref_quest', type: 'main',
        steps: [{ id: 's1', type: 'dialogue', conversation: 'character:ghost_char/ghost_dlg' }],
      }],
      ['good_ref_quest', {
        id: 'good_ref_quest', type: 'main',
        steps: [{ id: 's2', type: 'dialogue', conversation: 'global:ok_dlg' }],
      }],
    ]))

    validateConversationRefs()

    const errs = errorReporter.getErrors().filter(e => e.severity === 'error' && e.message.includes('对话引用不存在'))
    expect(errs.some(e => e.message.includes('bad_ref_quest'))).toBe(true)
    expect(errs.some(e => e.message.includes('good_ref_quest'))).toBe(false)
  })
})
