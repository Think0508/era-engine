// 单元测试：口上与交互式对话加载
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadConversations } from './conversations'

describe('loadConversations', () => {
  it('角色 conversation / 全局 conversation / 口上分别落位', () => {
    const mod = createEmptyMod()
    loadConversations({
      '/mods/x/characters/named/alice/conversations/greet.toml': '[[nodes]]\nid = "start"\nlines = ["你好"]\n',
      '/mods/x/conversations/global_chat.toml': '[[nodes]]\nid = "start"\nlines = ["全局"]\n',
      '/mods/x/definitions/scene-dialogue.toml': '[[scene_lines]]\nscene = "s"\ntext = "场景口上"\n',
      '/mods/x/definitions/character-dialogue.toml': '[[character_lines]]\nscene = "s"\ntext = "角色口上"\n',
    }, mod, 'x')
    expect(mod.conversations.character.get('alice')?.get('greet')?.nodes[0].lines).toEqual(['你好'])
    expect(mod.conversations.global.get('global_chat')?.nodes[0].lines).toEqual(['全局'])
    expect(mod.sceneDialogue[0].text).toBe('场景口上')
    expect(mod.characterDialogue[0].text).toBe('角色口上')
  })
})
