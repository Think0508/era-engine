// 单元测试：运行时数据桶（指令/迁移/NPC AI/睡眠/随机事件/H 配置）
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadRuntimeData } from './runtime-data'

beforeEach(() => errorReporter.clear())

describe('loadRuntimeData', () => {
  it('instructions + effect_blocks 落位', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/definitions/instructions/a.toml': [
        '[[instructions]]',
        'id = "i1"',
        'label = "指令一"',
        '[effect_blocks.blk]',
        'type = "modify_attribute"',
      ].join('\n'),
    }, mod, 'x')
    expect(mod.instructions).toHaveLength(1)
    expect(mod.effectBlocks?.blk).toBeDefined()
  })

  it('instruction 缺 id → error + 跳过（其余照常）', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/definitions/instructions/b.toml': '[[instructions]]\nlabel = "无 id"\n[[instructions]]\nid = "ok"\nlabel = "有 id"\n',
    }, mod, 'x')
    expect(mod.instructions.map(i => i.id)).toEqual(['ok'])
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('instructions[0].id'))).toBe(true)
  })

  it('migrations / sleep / events 平铺合并', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/migrations/a.toml': '[[migrations]]\nrename = "a"\ndefault = 1\n',
      '/mods/x/definitions/sleep.toml': 'plan_to_wake_time = [6, 0]\n',
      '/mods/x/definitions/events/e.toml': '[[events]]\nid = "ev1"\nbehavior = "chat"\n',
    }, mod, 'x')
    expect(mod.migrations).toHaveLength(1)
    expect(mod.sleepConfig.plan_to_wake_time).toEqual([6, 0])
    expect(mod.events[0].id).toBe('ev1')
  })
})
