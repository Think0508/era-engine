// 单元测试：效果条目的数值/参数词汇
import { describe, it, expect } from 'vitest'
import { usedParams, type ResolvedEffect } from './effect-entry'

function makeEntry(spec: Partial<ResolvedEffect['spec']> = {}): ResolvedEffect {
  return {
    id: 'test',
    delivery: 'instant',
    target: 'enemy',
    chance: 1,
    action: 'damage',
    spec: {
      action: 'damage',
      duration: 'battle',
      category: 'debuff',
      merge: 'refresh',
      maxStack: 99,
      stacks: 1,
      value: { flat: 0, percent: 0 },
      growth: 0,
      priority: 0,
      ...spec,
    },
  }
}

describe('usedParams', () => {
  it('空数值不列为已用参数（可覆盖参数清单只含实际使用的项）', () => {
    expect(usedParams(makeEntry())).not.toContain('value')
  })

  it('有固定值/比例/覆盖值时列为已用参数', () => {
    expect(usedParams(makeEntry({ value: { flat: 10, percent: 0 } }))).toContain('value')
    expect(usedParams(makeEntry({ value: { flat: 0, percent: 0.5 } }))).toContain('value')
    expect(usedParams(makeEntry({ value: { flat: 0, percent: 0, set: 0 } }))).toContain('value')
  })
})
