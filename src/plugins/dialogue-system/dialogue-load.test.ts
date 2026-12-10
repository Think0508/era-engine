// 单元测试：口上定义加载（owner: dialogue-system）——2026-12-10 从 core conversations.test.ts 迁入
import { describe, expect, it } from 'vitest'
import { loadDialogueLines } from './dialogue-load'

describe('loadDialogueLines', () => {
  it('场景通用 / 角色通用 / 角色专属口上分别落位', () => {
    const defs = loadDialogueLines({
      '/mods/x/definitions/scene-dialogue.toml': '[[scene_lines]]\nscene = "s"\ntext = "场景口上"\n',
      '/mods/x/definitions/character-dialogue.toml': '[[character_lines]]\nscene = "s"\ntext = "角色口上"\n',
      '/mods/x/characters/named/alice/dialogue.toml': '[[lines]]\nscene = "s"\ntext = "专属口上"\n',
    }, 'x')
    expect(defs.sceneLines[0].text).toBe('场景口上')
    expect(defs.characterLines[0].text).toBe('角色口上')
    expect(defs.characterSpecific.get('alice')?.[0].text).toBe('专属口上')
  })
})
