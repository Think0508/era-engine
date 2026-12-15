// 注释：查询输入作用域（InputScope）——把「内置字段（situation/dim/trait 等由调用方注入）」与
// 「context provider 字段（<providerId>.<field>）」统一解析为条件/考虑项可读的只读值。
// 同一次查询内 provider 字段解析被 createContextValueScope 缓存一次；不写任何状态。

import {
  createContextValueScope,
  type ContextProviderRequest,
} from './context-registry'
import type { ScopedConditionResolution } from './condition-engine'

export interface InputScopeOptions {
  request: ContextProviderRequest
  /** 内置字段解析（返回 undefined 表示交给 provider 解析） */
  builtin: (path: string) => ScopedConditionResolution | undefined
  /** provider 错误包装前缀（如 'interaction' / 'evaluation'） */
  errorPrefix?: string
  /** 调用方提供的额外 provider 字段值（仅覆盖非内置路径；用于角色化情境等派生上下文） */
  contextValues?: Record<string, number>
}

export interface InputScope {
  /** 条件求值：返回数字/字符串/布尔或缺失 */
  resolveValue(path: string): ScopedConditionResolution
  /** 数值考虑项：只接受有限数字；缺失/非数字均 found:false */
  resolveNumber(path: string): { found: boolean; value?: number }
}

function splitProviderKey(path: string): { providerId: string; field: string } | null {
  const dot = path.indexOf('.')
  if (dot <= 0 || dot === path.length - 1) return null
  return { providerId: path.slice(0, dot), field: path.slice(dot + 1) }
}

export function createInputScope(options: InputScopeOptions): InputScope {
  const contextScope = createContextValueScope(options.request)

  function resolveValue(path: string): ScopedConditionResolution {
    const builtin = options.builtin(path)
    if (builtin !== undefined) return builtin
    const extra = options.contextValues?.[path]
    if (typeof extra === 'number' && Number.isFinite(extra)) return { found: true, value: extra }
    const split = splitProviderKey(path)
    if (!split) return { found: false }
    let resolved: { found: boolean; value?: number }
    try {
      resolved = contextScope.resolve(split.providerId, split.field)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (options.errorPrefix) {
        throw new Error(
          `${options.errorPrefix}: 上下文提供者 '${split.providerId}' 执行失败：${message}`,
          { cause: err },
        )
      }
      throw err
    }
    if (!resolved.found) return { found: false }
    return { found: true, value: resolved.value }
  }

  function resolveNumber(path: string): { found: boolean; value?: number } {
    const resolved = resolveValue(path)
    if (!resolved.found || typeof resolved.value !== 'number' || !Number.isFinite(resolved.value)) {
      return { found: false }
    }
    return { found: true, value: resolved.value }
  }

  return { resolveValue, resolveNumber }
}
