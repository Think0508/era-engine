// 单元测试：指令定义加载（owner: h-core）——2026-12-10 从 core runtime-data.test.ts 迁入
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { loadInstructionDefinitions } from './instruction-load'

beforeEach(() => errorReporter.clear())

describe('loadInstructionDefinitions', () => {
  it('instructions + effect_blocks 落位', () => {
    const defs = loadInstructionDefinitions({
      '/mods/x/definitions/instructions/a.toml': [
        '[[instructions]]',
        'id = "i1"',
        'label = "指令一"',
        '[effect_blocks.blk]',
        'type = "modify_attribute"',
      ].join('\n'),
    }, 'x')
    expect(defs.instructions).toHaveLength(1)
    expect(defs.effectBlocks?.blk).toBeDefined()
  })

  it('instruction 缺 id → error + 跳过（其余照常）', () => {
    const defs = loadInstructionDefinitions({
      '/mods/x/definitions/instructions/b.toml': '[[instructions]]\nlabel = "无 id"\n[[instructions]]\nid = "ok"\nlabel = "有 id"\n',
    }, 'x')
    expect(defs.instructions.map(i => i.id)).toEqual(['ok'])
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('instructions[0].id'))).toBe(true)
  })
})
