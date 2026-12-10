import { describe, it, expect } from 'vitest'
import { parseVersion, satisfies } from './semver'

describe('semver', () => {
  it('parseVersion 接受 x.y.z 与 v 前缀，拒绝非法格式', () => {
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 })
    expect(parseVersion('v2.0.1')).toEqual({ major: 2, minor: 0, patch: 1 })
    expect(() => parseVersion('1.2')).toThrow("无效版本号 '1.2'")
  })

  it('精确与比较范围', () => {
    expect(satisfies('1.0.0', '1.0.0')).toBe(true)
    expect(satisfies('1.0.1', '1.0.0')).toBe(false)
    expect(satisfies('1.0.1', '>=1.0.0')).toBe(true)
    expect(satisfies('1.0.0', '>1.0.0')).toBe(false)
    expect(satisfies('1.0.0', '<=1.0.0')).toBe(true)
    expect(satisfies('0.9.9', '<1.0.0')).toBe(true)
  })

  it('caret：主版本内兼容，0.x 按 npm 语义收窄', () => {
    expect(satisfies('1.9.9', '^1.0.0')).toBe(true)
    expect(satisfies('2.0.0', '^1.0.0')).toBe(false)
    expect(satisfies('0.2.5', '^0.2.0')).toBe(true)
    expect(satisfies('0.3.0', '^0.2.0')).toBe(false)
    expect(satisfies('0.0.4', '^0.0.3')).toBe(false)
  })

  it('tilde 与 || 与 *', () => {
    expect(satisfies('1.2.9', '~1.2.0')).toBe(true)
    expect(satisfies('1.3.0', '~1.2.0')).toBe(false)
    expect(satisfies('2.0.0', '^1.0.0 || ^2.0.0')).toBe(true)
    expect(satisfies('9.9.9', '*')).toBe(true)
  })

  it('非法范围抛错而不是静默通过', () => {
    expect(() => satisfies('1.0.0', 'banana')).toThrow("无效版本范围 'banana'")
  })
})
