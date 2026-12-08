// 手写轻量 schema 校验（工作流 D，用户裁决：零依赖，不引 zod/valibot）。
// 只做 TOML 边界处的结构校验（类型/必填/数组元素）；语义校验仍在 mod-validate.ts 与各 loader。
// 失败策略（用户裁决）：errorReporter 报 error；调用方决定跳过条目（不中止整个 mod 加载）。
import { errorReporter } from '../error-reporter'

export interface SchemaContext {
  /** rawTomlMap 的文件路径（如 /mods/test-mod/definitions/items.toml） */
  file: string
  /** TOML 键路径（如 attributes.体力.type、roster[2].id） */
  path: string
  /** 该字段的修复建议（缺省用通用建议） */
  suggestion?: string
}

export interface FieldSpec {
  schema: Schema
  required?: boolean
}

export type Schema =
  | { kind: 'any' }
  | { kind: 'string' }
  | { kind: 'number' }
  | { kind: 'boolean' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'array'; items?: Schema }
  | { kind: 'record'; values?: Schema }
  | { kind: 'object'; fields: Record<string, FieldSpec> }

export const S = {
  any: (): Schema => ({ kind: 'any' }),
  string: (): Schema => ({ kind: 'string' }),
  number: (): Schema => ({ kind: 'number' }),
  boolean: (): Schema => ({ kind: 'boolean' }),
  enum: (...values: string[]): Schema => ({ kind: 'enum', values }),
  array: (items?: Schema): Schema => ({ kind: 'array', items }),
  record: (values?: Schema): Schema => ({ kind: 'record', values }),
  object: (fields: Record<string, FieldSpec>): Schema => ({ kind: 'object', fields }),
  required: (schema: Schema): FieldSpec => ({ schema, required: true }),
  optional: (schema: Schema): FieldSpec => ({ schema }),
}

function typeName(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

function isTable(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function report(ctx: SchemaContext, expected: string, actual: unknown): void {
  errorReporter.report({
    source: 'mod-loader',
    severity: 'error',
    file: ctx.file,
    message: `${ctx.file}: 字段 '${ctx.path || '<根>'}' 需要 ${expected}，实际是 ${typeName(actual)}`,
    suggestion: ctx.suggestion ?? '按 docs/mod-file-guide.md 的字段表修正该字段',
  })
}

/** 校验 value 是否符合 schema；报告所有可定位的错误。返回是否全部通过。 */
export function validateSchema(value: unknown, schema: Schema, ctx: SchemaContext): boolean {
  switch (schema.kind) {
    case 'any':
      return true
    case 'string':
      if (typeof value === 'string') return true
      report(ctx, 'string', value)
      return false
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) return true
      report(ctx, '有限 number', value)
      return false
    case 'boolean':
      if (typeof value === 'boolean') return true
      report(ctx, 'boolean', value)
      return false
    case 'enum':
      if (typeof value === 'string' && schema.values.includes(value)) return true
      report(ctx, `以下之一：${schema.values.join(' / ')}`, value)
      return false
    case 'array': {
      if (!Array.isArray(value)) {
        report(ctx, '数组', value)
        return false
      }
      let ok = true
      const items = schema.items
      if (items) {
        value.forEach((item, i) => {
          if (!validateSchema(item, items, { ...ctx, path: `${ctx.path}[${i}]` })) ok = false
        })
      }
      return ok
    }
    case 'record': {
      if (!isTable(value)) {
        report(ctx, '表（key → 值）', value)
        return false
      }
      let ok = true
      const values = schema.values
      if (values) {
        for (const [key, item] of Object.entries(value)) {
          if (!validateSchema(item, values, { ...ctx, path: ctx.path ? `${ctx.path}.${key}` : key })) ok = false
        }
      }
      return ok
    }
    case 'object': {
      if (!isTable(value)) {
        report(ctx, '表', value)
        return false
      }
      let ok = true
      for (const [key, spec] of Object.entries(schema.fields)) {
        const path = ctx.path ? `${ctx.path}.${key}` : key
        if (!(key in value)) {
          if (spec.required) {
            errorReporter.report({
              source: 'mod-loader',
              severity: 'error',
              file: ctx.file,
              message: `${ctx.file}: 缺少必填字段 '${path}'`,
              suggestion: ctx.suggestion ?? '按 docs/mod-file-guide.md 的字段表补齐该字段',
            })
            ok = false
          }
          continue
        }
        if (!validateSchema(value[key], spec.schema, { ...ctx, path })) ok = false
      }
      return ok
    }
  }
}
