// 单元测试：任务/场景定义加载（owner: quest-system）——2026-12-10 从 core scenes.test.ts 迁入
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { loadQuestDefinitions } from './quest-load'

beforeEach(() => errorReporter.clear())

describe('loadQuestDefinitions', () => {
  it('quest 文件注册为 scene', () => {
    const quests = loadQuestDefinitions({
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
    }, 'x')
    expect(quests.get('q1')).toBeDefined()
  })

  it('scene id 重复 → error', () => {
    loadQuestDefinitions({
      '/mods/x/quests/main/a.toml': 'id = "dup"\n[[steps]]\nid = "s"\ntype = "reward"\n',
      '/mods/x/quests/main/b.toml': 'id = "dup"\n[[steps]]\nid = "s"\ntype = "reward"\n',
    }, 'x')
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes("Scene ID 'dup' 重复"))).toBe(true)
  })
})
