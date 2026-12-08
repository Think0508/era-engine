import { describe, it, expect } from 'vitest'
import { assignCommandNumbers } from './command-numbering'

describe('assignCommandNumbers', () => {
  it('收藏夹与 Act 中的同一指令共享编号（不产生两套数字）', () => {
    const numbers = assignCommandNumbers(['talk', 'rest'], ['talk', 'move'], [])
    expect(numbers.get('talk')).toBe(1)
    expect(numbers.get('rest')).toBe(2)
    expect(numbers.get('move')).toBe(3)
  })

  it('编号连续且唯一，与显示顺序一致', () => {
    const numbers = assignCommandNumbers(['a'], ['b', 'c'], [])
    expect([...numbers.values()]).toEqual([1, 2, 3])
  })

  it('Ex_COM 从 200 起，并跳过已占用的编号', () => {
    const numbers = assignCommandNumbers([], ['x'], ['save', 'options'])
    expect(numbers.get('x')).toBe(1)
    expect(numbers.get('save')).toBe(200)
    expect(numbers.get('options')).toBe(201)
  })

  it('无收藏夹/无 Act 时仍从 200 分配 Ex', () => {
    const numbers = assignCommandNumbers([], [], ['save'])
    expect(numbers.get('save')).toBe(200)
  })

  it('同一 id 重复出现不会重复分配', () => {
    const numbers = assignCommandNumbers(['a'], ['a', 'b'], ['a'])
    expect(numbers.get('a')).toBe(1)
    expect(numbers.get('b')).toBe(2)
    expect(numbers.size).toBe(2)
  })
})
