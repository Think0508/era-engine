import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  createContextValueScope,
  getContextFieldMeta,
  getContextProviderFields,
  getContextProviderIds,
  hasContextField,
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

  it('字段元数据与合法字段查询（静态/动态/未声明开放）', () => {
    registerContextProvider('trait', () => ({ shame: 30 }), {
      fields: {
        shame: { label: '羞耻心', min: -100, max: 100, description: 'H 方面羞耻心' },
      },
    })
    expect(getContextProviderFields('trait')).toEqual({
      shame: { label: '羞耻心', min: -100, max: 100, description: 'H 方面羞耻心' },
    })
    expect(hasContextField('trait', 'shame')).toBe(true)
    expect(hasContextField('trait', 'missing')).toBe(false)
    expect(getContextFieldMeta('trait', 'shame')).toMatchObject({ min: -100, max: 100 })
    expect(getContextFieldMeta('trait', 'missing')).toBeNull()
    expect(hasContextField('missing-provider', 'x')).toBe(false)

    registerContextProvider('skills', () => null, {
      validateField: field => field.startsWith('skill:'),
      describeField: field => (field.startsWith('skill:') ? { min: 0, max: 10 } : null),
    })
    expect(hasContextField('skills', 'skill:sword')).toBe(true)
    expect(hasContextField('skills', 'bad')).toBe(false)
    expect(getContextFieldMeta('skills', 'skill:sword')).toEqual({ min: 0, max: 10 })

    registerContextProvider('legacy', () => ({ any: 1 }))
    expect(hasContextField('legacy', 'anything')).toBe(true)
  })

  it('createContextValueScope：按字段惰性解析并缓存，支持 provider 兜底与缺失', () => {
    const calls: string[] = []
    registerContextProvider('lazy', () => ({ never: 1 }) as never, {
      resolveField: (request, field) => {
        calls.push(`${request.subjectId}:${field}`)
        if (field === 'a') return 10
        if (field === 'nan') return Number.NaN
        return null
      },
      fields: { a: { min: 0, max: 100 }, nan: { min: 0, max: 1 } },
    })
    registerContextProvider('whole', request => {
      calls.push(`whole:${request.subjectId}`)
      return { x: 5 }
    })

    const scope = createContextValueScope({ subjectId: 'girl', otherId: 'player' })
    expect(scope.resolve('lazy', 'a')).toEqual({ found: true, value: 10 })
    expect(scope.resolve('lazy', 'a')).toEqual({ found: true, value: 10 })
    expect(scope.resolve('lazy', 'missing')).toEqual({ found: false })
    expect(() => scope.resolve('lazy', 'nan')).toThrow("字段 'nan' 必须是有限数字")
    expect(scope.resolve('whole', 'x')).toEqual({ found: true, value: 5 })
    expect(scope.resolve('whole', 'x')).toEqual({ found: true, value: 5 })
    expect(scope.resolve('whole', 'y')).toEqual({ found: false })
    expect(scope.resolve('none', 'x')).toEqual({ found: false })
    expect(calls).toEqual(['girl:a', 'girl:missing', 'girl:nan', 'whole:girl'])
  })
})
