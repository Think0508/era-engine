// 注释：通用上下文提供者注册表。
// 用于让查询时评价（以及其他需要上下文的派生系统）按 provider id 获取数值上下文，
// 避免评价系统硬绑定具体领域插件（如关系 stake）。
// 形状与 skip-registry / effect-type-registry 一致：core 提供通用注册机制，插件注册实现。
// 2026-12-16：扩展字段元数据（min/max/label/说明）与按字段惰性解析，供条件/考虑项归一化与校验用。

export interface ContextProviderRequest {
  subjectId: string
  otherId: string | null
  situation?: unknown
}

export type ContextProvider = (
  request: ContextProviderRequest,
) => Record<string, number> | null | undefined

export interface ContextFieldMeta {
  label?: string
  description?: string
  min?: number
  max?: number
}

export interface ContextProviderOptions {
  /** 字段元数据；对象或惰性函数（动态字段由归属定义生成） */
  fields?: Record<string, ContextFieldMeta> | (() => Record<string, ContextFieldMeta>)
  /** 动态字段校验（字段不在静态 fields 中时调用；返回 true 表示合法） */
  validateField?: (field: string) => boolean
  /** 动态字段元数据（可选；用于校验/文档/归一化范围） */
  describeField?: (field: string) => ContextFieldMeta | null
  /** 按字段惰性解析（提供时优先于 resolve()，避免一次性构造完整字段表） */
  resolveField?: (request: ContextProviderRequest, field: string) => number | null | undefined
}

interface ContextProviderEntry {
  provider: ContextProvider
  options: ContextProviderOptions
}

const providers = new Map<string, ContextProviderEntry>()

function requireProviderId(id: string): string {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error('context-registry: provider id 必须是非空字符串')
  }
  return id.trim()
}

function requireFieldName(field: string): string {
  if (typeof field !== 'string' || field.trim() === '') {
    throw new Error('context-registry: 字段名必须是非空字符串')
  }
  return field.trim()
}

/** 注册上下文提供者。重复 id = 覆盖（插件重载/HMR 场景）。 */
export function registerContextProvider(
  id: string,
  provider: ContextProvider,
  options: ContextProviderOptions = {},
): void {
  const key = requireProviderId(id)
  if (typeof provider !== 'function') {
    throw new Error(`context-registry: 上下文提供者 '${key}' 必须是函数`)
  }
  providers.set(key, { provider, options })
}

export function hasContextProvider(id: string): boolean {
  return providers.has(requireProviderId(id))
}

export function getContextProviderIds(): string[] {
  return [...providers.keys()].sort()
}

function getEntry(id: string): ContextProviderEntry | undefined {
  return providers.get(requireProviderId(id))
}

function staticFields(entry: ContextProviderEntry): Record<string, ContextFieldMeta> | null {
  const fields = entry.options.fields
  if (!fields) return null
  return typeof fields === 'function' ? fields() : fields
}

/** 提供者声明的字段元数据表（无静态声明返回 null） */
export function getContextProviderFields(id: string): Record<string, ContextFieldMeta> | null {
  const entry = getEntry(id)
  if (!entry) return null
  return staticFields(entry)
}

/** 字段是否合法：静态 fields 命中，或动态 validateField/describeField 认可；未声明字段的旧提供者按开放处理 */
export function hasContextField(id: string, field: string): boolean {
  const entry = getEntry(id)
  if (!entry) return false
  const normalizedField = requireFieldName(field)
  const fields = staticFields(entry)
  if (fields && Object.prototype.hasOwnProperty.call(fields, normalizedField)) return true
  if (entry.options.validateField) return entry.options.validateField(normalizedField) === true
  if (entry.options.describeField) return entry.options.describeField(normalizedField) !== null
  if (fields) return false
  return true
}

/** 字段元数据（静态或动态）；未声明返回 null */
export function getContextFieldMeta(id: string, field: string): ContextFieldMeta | null {
  const entry = getEntry(id)
  if (!entry) return null
  const normalizedField = requireFieldName(field)
  const fields = staticFields(entry)
  if (fields && Object.prototype.hasOwnProperty.call(fields, normalizedField)) {
    return fields[normalizedField]
  }
  if (entry.options.describeField) return entry.options.describeField(normalizedField)
  return null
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
  const entry = providers.get(key)
  if (!entry) return null
  const raw = entry.provider(request)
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

export interface ContextFieldResolution {
  found: boolean
  value?: number
}

export interface ContextValueScope {
  /** 按 <providerId>.<field> 解析数值；同一 scope 内缓存，只读 */
  resolve(providerId: string, field: string): ContextFieldResolution
}

/**
 * 一次查询的只读上下文字段作用域：优先按字段惰性解析（resolveField），否则按需解析整个提供者并缓存。
 * 提供者错误原样传播（调用方包装错误前缀）。
 */
export function createContextValueScope(request: ContextProviderRequest): ContextValueScope {
  const fieldCache = new Map<string, ContextFieldResolution>()
  const providerCache = new Map<string, Record<string, number> | null>()

  function resolve(providerId: string, field: string): ContextFieldResolution {
    const key = requireProviderId(providerId)
    const normalizedField = requireFieldName(field)
    const cacheKey = `${key}.${normalizedField}`
    const cached = fieldCache.get(cacheKey)
    if (cached) return cached

    const entry = providers.get(key)
    let result: ContextFieldResolution
    if (!entry) {
      result = { found: false }
    } else if (entry.options.resolveField) {
      const raw = entry.options.resolveField(request, normalizedField)
      if (raw === null || raw === undefined) {
        result = { found: false }
      } else if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        throw new Error(
          `context-registry: 上下文提供者 '${key}' 的字段 '${normalizedField}' 必须是有限数字`,
        )
      } else {
        result = { found: true, value: raw }
      }
    } else {
      let map = providerCache.get(key)
      if (map === undefined) {
        map = resolveContextProvider(key, request)
        providerCache.set(key, map)
      }
      if (map && Object.prototype.hasOwnProperty.call(map, normalizedField)) {
        result = { found: true, value: map[normalizedField] }
      } else {
        result = { found: false }
      }
    }
    fieldCache.set(cacheKey, result)
    return result
  }

  return { resolve }
}

/** 测试/重启用：清空提供者。 */
export function clearContextProviders(): void {
  providers.clear()
}
