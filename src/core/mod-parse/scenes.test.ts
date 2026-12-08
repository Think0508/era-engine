// 单元测试：scene（quests/events）注册 + 内嵌对话 + 引用校验
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadScenes } from './scenes'

beforeEach(() => errorReporter.clear())

describe('loadScenes', () => {
  it('quest 文件注册为 scene；内嵌对话进入 conversations.scene', () => {
    const mod = createEmptyMod()
    loadScenes({
      '/mods/x/quests/main/q1.toml': [
        'id = "q1"',
        'type = "main"',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        '[[dialogues]]',
        'id = "d1"',
        '[[dialogues.nodes]]',
        'id = "start"',
        'lines = ["你好"]',
      ].join('\n'),
    }, mod, 'x')
    expect(mod.quests.get('q1')).toBeDefined()
    expect(mod.conversations.scene.get('q1')?.get('d1')?.nodes[0].lines).toEqual(['你好'])
  })

  it('scene id 重复 → error', () => {
    const mod = createEmptyMod()
    loadScenes({
      '/mods/x/quests/main/a.toml': 'id = "dup"\n[[steps]]\nid = "s"\ntype = "reward"\n',
      '/mods/x/quests/main/b.toml': 'id = "dup"\n[[steps]]\nid = "s"\ntype = "reward"\n',
    }, mod, 'x')
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes("Scene ID 'dup' 重复"))).toBe(true)
  })
})
