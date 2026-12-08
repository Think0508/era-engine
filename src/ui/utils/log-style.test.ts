import { describe, it, expect } from 'vitest'
import { logTypeClass } from './log-style'

describe('logTypeClass', () => {
  it('已登记类型映射到唯一 class（合并三个旧组件的并集，含 skill）', () => {
    expect(logTypeClass('system')).toBe('log-type-system')
    expect(logTypeClass('combat')).toBe('log-type-combat')
    expect(logTypeClass('dialogue')).toBe('log-type-dialogue')
    expect(logTypeClass('movement')).toBe('log-type-movement')
    expect(logTypeClass('item')).toBe('log-type-item')
    expect(logTypeClass('quest')).toBe('log-type-quest')
    expect(logTypeClass('skill')).toBe('log-type-skill')
  })

  it('未知类型返回空串（基础样式兜底）', () => {
    expect(logTypeClass('unknown')).toBe('')
  })
})
