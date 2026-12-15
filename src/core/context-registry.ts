// 注释：通用上下文提供者注册表。
// 用于让查询时评价（以及其他需要上下文的派生系统）按 provider id 获取数值上下文，
// 避免评价系统硬绑定具体领域插件（如关系 stake）。
// 形状与 skip-registry / effect-type-registry 一致：core 提供通用注册机制，插件注册实现。

export interface ContextProviderRequest {
  subjectId: string
  otherId: string | null
  situation?: unknown
}

export type ContextProvider = (
  request: ContextProviderRequest,
) => Record<string, number> | null | undefined

const providers = new Map<string, ContextProvider>()

function requireProviderId(id: string): string {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error('context-registry: provider id 必须是非空字符串')
  }
  return id.trim()
}

/** 注册上下文提供者。重复 id = 覆盖（插件重载/HMR 场景）。 */
export function registerContextProvider(id: string, provider: ContextProvider): void {
  const key = requireProviderId(id)
  if (typeof provider !== 'function') {
    throw new Error(`context-registry: 上下文提供者 '${key}' 必须是函数`)
  }
  providers.set(key, provider)
}

export function hasContextProvider(id: string): boolean {
  return providers.has(requireProviderId(id))
}

export function getContextProviderIds(): string[] {
  return [...providers.keys()].sort()
}

/**
 * 解析一个提供者的上下文值。未注册返回 null；返回值必须是「键为非空字符串、值为有限数字」的普通对象。
 * 提供者抛错原样传播（调用方负责添加上下文错误前缀/上报）。
 */
export function resolveContextProvider(
  id: string,
  request: ContextProviderRequest,
): Record<string, number> | null {
  const key = requireProviderId(id)
  const provider = providers.get(key)
  if (!provider) return null
  const raw = provider(request)
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`context-registry: 上下文提供者 '${key}' 必须返回对象或 null`)
  }
  const result: Record<string, number> = {}
  for (const [field, value] of Object.entries(raw)) {
    if (typeof field !== 'string' || field.trim() === '') {
      throw new Error(`context-registry: 上下文提供者 '${key}' 含空字段名`)
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`context-registry: 上下文提供者 '${key}' 的字段 '${field}' 必须是有限数字`)
    }
    result[field] = value
  }
  return result
}

/** 测试/重启用：清空提供者。 */
export function clearContextProviders(): void {
  providers.clear()
}
