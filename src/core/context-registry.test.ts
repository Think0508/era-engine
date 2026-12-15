import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  getContextProviderIds,
  hasContextProvider,
  registerContextProvider,
  resolveContextProvider,
} from './context-registry'

describe('context-registry', () => {
  beforeEach(() => clearContextProviders())

  it('注册/查询/解析上下文；重复 id 覆盖', () => {
    registerContextProvider('stake', () => ({ partner: 10 }))
    registerContextProvider('stake', () => ({ partner: 20 }))
    expect(hasContextProvider('stake')).toBe(true)
    expect(getContextProviderIds()).toEqual(['stake'])
    const request = { subjectId: 'a', otherId: 'b' }
    expect(resolveContextProvider('stake', request)).toEqual({ partner: 20 })
    expect(resolveContextProvider('missing', request)).toBeNull()
  })

  it('提供者返回 null 表示不适用', () => {
    registerContextProvider('stake', () => null)
    expect(resolveContextProvider('stake', { subjectId: 'a', otherId: null })).toBeNull()
  })

  it('非法 id / 非函数 / 非法返回值明确抛错', () => {
    expect(() => registerContextProvider('', () => null)).toThrow('provider id')
    expect(() => registerContextProvider('x', null as unknown as never)).toThrow('必须是函数')
    registerContextProvider('bad', (() => []) as unknown as never)
    expect(() => resolveContextProvider('bad', { subjectId: 'a', otherId: null })).toThrow('必须返回对象或 null')
    registerContextProvider('nan', () => ({ x: Number.NaN }))
    expect(() => resolveContextProvider('nan', { subjectId: 'a', otherId: null })).toThrow(
      "字段 'x' 必须是有限数字",
    )
  })
})
