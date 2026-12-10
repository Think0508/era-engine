// 对话树运行时行渲染测试（owner: dialogue-system）
// 行级 speaker 与展示字段优先级（2026-12-11 复查修复：行级 speaker 曾被静默丢弃）
import { describe, it, expect, beforeAll } from 'vitest'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { narrativeLog } from '../../core/narrative-log'
import { bootTestPlugins } from '../../utils/test-helpers'
import { registerSceneConversations, getConversations } from './conversation-load'
import { endConversation, startConversationInternal } from './conversation-runtime'

describe('conversation-runtime 行级 speaker 与展示字段', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  it('对象行：行级 speaker 覆盖节点 speaker，display 合并进日志', async () => {
    entitySystem.register('character', 'npc_b', {
      id: 'npc_b', name: '测试乙', base: {}, current_location: 'town_square',
    })
    registerSceneConversations('scene-lines', [{
      id: 'line-speaker',
      nodes: [{
        id: 'start',
        lines: [
          // 行级 speaker（角色 id）+ 行级展示字段
          { speaker: 'npc_b', text: '行级说话者', display: 'typewriter', speed: 40 },
          // 纯文本行：无 speaker → 回退节点级
          '纯文本行',
        ],
      }],
    }])
    const events: any[] = []
    const onLine = (p: any) => { events.push(p) }
    eventBus.on('dialogue:line', onLine)
    narrativeLog.clear()
    try {
      await startConversationInternal({ type: 'scene', scene: 'scene-lines', name: 'line-speaker' }, '节点甲')
    } finally {
      eventBus.off('dialogue:line', onLine)
      await endConversation()
    }

    // 行级 speaker 解析为实体名（优先于节点 speaker）
    expect(events[0]?.speaker).toBe('测试乙')
    // 行级展示字段进入日志 _display
    const first = narrativeLog.getEntries().find(e => String(e.text) === '行级说话者')
    expect(first?._display).toMatchObject({ display: 'typewriter', speed: 40 })
    // 无 speaker 的行回退节点级 speaker
    expect(events[1]?.speaker).toBe('节点甲')
  })

  it('行插值：{actor.name} = 对话角色，{target.name} = 玩家（NPC 对话）', async () => {
    entitySystem.register('character', 'npc_c', {
      id: 'npc_c', name: '测试丙', base: {}, current_location: 'town_square',
    })
    const conversations = getConversations()
    if (!conversations.character.has('npc_c')) conversations.character.set('npc_c', new Map())
    conversations.character.get('npc_c')!.set('interp-test', {
      id: 'interp-test',
      nodes: [{ id: 'start', lines: ['{actor.name}对{target.name}说话'] }],
    })
    const events: any[] = []
    const onLine = (p: any) => { events.push(p) }
    eventBus.on('dialogue:line', onLine)
    narrativeLog.clear()
    try {
      await startConversationInternal({ type: 'character', character: 'npc_c', name: 'interp-test' })
    } finally {
      eventBus.off('dialogue:line', onLine)
      await endConversation()
      conversations.character.get('npc_c')?.delete('interp-test')
    }

    const player = entitySystem.get('character', 'player') as any
    // NPC 对话：actor = NPC，target = 玩家
    expect(events[0]?.text).toBe(`测试丙对${player.name}说话`)
  })
})
