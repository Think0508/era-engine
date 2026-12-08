// 单元测试：手写 schema 校验器（零依赖；只做 TOML 边界结构校验）
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { S, validateSchema } from './schema'

const CTX = { file: '/mods/x/definitions/items.toml', path: 'items.回血丹' }

beforeEach(() => errorReporter.clear())

describe('validateSchema', () => {
  it('合法值通过且零上报', () => {
    const schema = S.object({
      type: S.required(S.string()),
      use: S.optional(S.array(S.string())),
      consume: S.optional(S.boolean()),
    })
    expect(validateSchema({ type: 'consumable', use: ['self'], consume: true }, schema, CTX)).toBe(true)
    expect(errorReporter.getErrors()).toHaveLength(0)
  })

  it('缺必填字段 → error，消息含文件与键路径，带建议', () => {
    const schema = S.object({ type: S.required(S.string()) })
    expect(validateSchema({}, schema, CTX)).toBe(false)
    const [err] = errorReporter.getErrors()
    expect(err.severity).toBe('error')
    expect(err.file).toBe(CTX.file)
    expect(err.message).toContain(`${CTX.file}: 缺少必填字段 'items.回血丹.type'`)
    expect(err.suggestion).toBeTruthy()
  })

  it('类型不符 → error，实际类型写进消息', () => {
    expect(validateSchema(123, S.string(), CTX)).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain('实际是 number')
  })

  it('数组逐元素校验，路径带下标', () => {
    expect(validateSchema(['a', 2], S.array(S.string()), CTX)).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain("'items.回血丹[1]'")
  })

  it('record 逐键校验，路径带键名', () => {
    const schema = S.record(S.object({ type: S.required(S.string()) }))
    expect(validateSchema({ 好: { type: 'number' }, 坏: {} }, schema, { file: CTX.file, path: 'attributes' })).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain("'attributes.坏.type'")
  })

  it('enum 只接受声明值', () => {
    expect(validateSchema('写实', S.enum('写实', 'ACG'), CTX)).toBe(true)
    expect(validateSchema('其它', S.enum('写实', 'ACG'), CTX)).toBe(false)
  })

  it('非表值进 object → error（不抛异常）', () => {
    expect(validateSchema([], S.object({ id: S.required(S.string()) }), CTX)).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain('需要 表')
  })
})
