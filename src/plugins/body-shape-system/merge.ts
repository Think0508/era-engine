// body-shape.toml 字段级合并助手（2026-12-10 从 load.ts 拆出）。
// 只做层叠合并；语义校验在 validate.ts。
import { isNum } from './primitives'

export const mergePenisChannel = (prev: any, raw: any, path: string, dim: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.penis.model.${dim}] 必须是表`)
  }
  return { ...(prev ?? {}), ...raw }
}
export const mergePenisModel = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.penis.model] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  for (const key of ['reference_state', 'anchor_normal_max', 'theoretical_max']) {
    if (raw[key] !== undefined) out[key] = raw[key]
  }
  for (const ch of ['length', 'girth']) {
    if (raw[ch] !== undefined) out[ch] = mergePenisChannel(out[ch], raw[ch], path, ch)
  }
  return out
}
export const mergePenisFallback = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.penis.fallback] 必须是表`)
  }
  return { ...(prev ?? {}), ...raw }
}
export const mergeHeightFallback = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.height.fallback] 必须是表`)
  }
  return { ...(prev ?? {}), ...raw }
}
export const mergeWeightFallback = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.weight.fallback] 必须是表`)
  }
  return { ...(prev ?? {}), ...raw }
}
export const mergeBodyFatFallback = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.body_fat.fallback] 必须是表`)
  }
  return { ...(prev ?? {}), ...raw }
}
export const mergeShoulderFallback = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.shoulder.fallback] 必须是表`)
  }
  return { ...(prev ?? {}), ...raw }
}

// 注释：generation/growth 字段级合并（表递归合并，数组整体替换）。
export const deepMergePenis = (prev: any, raw: any): any => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const out: any = { ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {}) }
  for (const [k, v] of Object.entries(raw)) {
    if (v === null) { delete out[k]; continue }
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMergePenis(out[k], v) : v
  }
  return out
}
export const mergePenisGeneration = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.penis.generation] 必须是表`)
  }
  return deepMergePenis(prev, raw)
}
export const mergePenisGrowth = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.penis.growth] 必须是表`)
  }
  return deepMergePenis(prev, raw)
}
// 注释：女性阴道——sex/比例标量覆盖，fallback 字段级，generation/growth 递归合并。
export const mergeVagina = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.vagina] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  for (const key of ['sex', 'inner_ratio', 'outer_ratio']) {
    if (raw[key] !== undefined) out[key] = raw[key]
  }
  if (raw.fallback !== undefined) {
    if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
      throw new Error(`${path}: [body_shape.vagina.fallback] 必须是表`)
    }
    out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
  }
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.vagina.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.vagina.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}
// 注释：女性体重（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
export const mergeWeight = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.weight] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) out.fallback = mergeWeightFallback(prev?.fallback, raw.fallback, path)
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.weight.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.weight.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}
// 注释：女性体脂率（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
export const mergeBodyFat = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.body_fat] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) out.fallback = mergeBodyFatFallback(prev?.fallback, raw.fallback, path)
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.body_fat.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.body_fat.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}
// 注释：女性肩宽（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
export const mergeShoulder = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.shoulder] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) out.fallback = mergeShoulderFallback(prev?.fallback, raw.fallback, path)
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.shoulder.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.shoulder.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}

// 注释：女性围度（独立算法库）——sex 标量覆盖，fallback 字段级，generation/d/child 递归合并。
export const mergeCircumference = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.circumference] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) {
    if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
      throw new Error(`${path}: [body_shape.circumference.fallback] 必须是表`)
    }
    out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
  }
  for (const key of ['generation', 'd', 'child'] as const) {
    if (raw[key] !== undefined) {
      if (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key])) {
        throw new Error(`${path}: [body_shape.circumference.${key}] 必须是表`)
      }
      out[key] = deepMergePenis(prev?.[key], raw[key])
    }
  }
  return out
}

// 注释：女性腿长（无 tiers）——sex 标量覆盖，fallback 字段级，generation/growth 递归合并。
export const mergeLeg = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.leg] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) {
    if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
      throw new Error(`${path}: [body_shape.leg.fallback] 必须是表`)
    }
    out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
  }
  for (const key of ['generation', 'growth'] as const) {
    if (raw[key] !== undefined) {
      if (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key])) {
        throw new Error(`${path}: [body_shape.leg.${key}] 必须是表`)
      }
      out[key] = deepMergePenis(prev?.[key], raw[key])
    }
  }
  return out
}

// 注释：女性形状分类（无 tiers）——sex 标量覆盖，fallback 字段级，generation 递归合并。
export const mergeShape = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.shape] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) {
    if (!raw.fallback || typeof raw.fallback !== 'object' || Array.isArray(raw.fallback)) {
      throw new Error(`${path}: [body_shape.shape.fallback] 必须是表`)
    }
    out.fallback = { ...(prev?.fallback ?? {}), ...raw.fallback }
  }
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.shape.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  return out
}

// 注释：男性四量——各子段字段级合并（身高档位沿用女性共享 tier 表；子段复用对应 merge）。
export const mergeMale = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.male] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  for (const key of ['height', 'weight', 'body_fat', 'shoulder'] as const) {
    if (raw[key] === undefined) continue
    if (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key])) {
      throw new Error(`${path}: [body_shape.male.${key}] 必须是表`)
    }
    const base = prev?.[key]
    if (key === 'weight') out.weight = mergeWeight(base, raw.weight, path)
    else if (key === 'body_fat') out.body_fat = mergeBodyFat(base, raw.body_fat, path)
    else if (key === 'shoulder') out.shoulder = mergeShoulder(base, raw.shoulder, path)
    else {
      const m: any = { ...(base ?? {}) }
      if (raw.height.sex !== undefined) m.sex = raw.height.sex
      if (raw.height.fallback !== undefined) m.fallback = mergeHeightFallback(base?.fallback, raw.height.fallback, path)
      if (raw.height.generation !== undefined) m.generation = deepMergePenis(base?.generation, raw.height.generation)
      if (raw.height.growth !== undefined) m.growth = deepMergePenis(base?.growth, raw.height.growth)
      out.height = m
    }
  }
  return out
}

// 注释：ACG 段——身高复用男性身高合并（含自带的 tiers/default）；体重/体脂用 ACG 生成规则；
// 肩宽/围度/腿长复用既有 merge；timing/archetypes 字段级合并（数组整体替换）。
export const mergeAcgHeight = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.acg.height] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.default !== undefined) out.default = raw.default
  if (raw.tiers !== undefined) {
    if (!raw.tiers || typeof raw.tiers !== 'object' || Array.isArray(raw.tiers)) {
      throw new Error(`${path}: [body_shape.acg.height.tiers] 必须是表（档位名 → {min,max}）`)
    }
    const tiers: any = {}
    for (const [name, t] of Object.entries(raw.tiers as Record<string, any>)) {
      if (!t || typeof t !== 'object' || Array.isArray(t) ||
          !isNum(t.min) || !isNum(t.max) || !(t.min < t.max)) {
        throw new Error(`${path}: [body_shape.acg.height.tiers] 档 '${name}' 需含数字 min<max`)
      }
      tiers[name] = { min: t.min, max: t.max }
    }
    out.tiers = { ...(prev?.tiers ?? {}), ...tiers }
  }
  if (raw.fallback !== undefined) out.fallback = mergeHeightFallback(prev?.fallback, raw.fallback, path)
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.acg.height.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.acg.height.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}
export const mergeAcgWeight = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.acg.weight] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) out.fallback = mergeWeightFallback(prev?.fallback, raw.fallback, path)
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.acg.weight.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.acg.weight.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}
export const mergeAcgBodyFat = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.acg.body_fat] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.sex !== undefined) out.sex = raw.sex
  if (raw.fallback !== undefined) out.fallback = mergeBodyFatFallback(prev?.fallback, raw.fallback, path)
  if (raw.generation !== undefined) {
    if (!raw.generation || typeof raw.generation !== 'object' || Array.isArray(raw.generation)) {
      throw new Error(`${path}: [body_shape.acg.body_fat.generation] 必须是表`)
    }
    out.generation = deepMergePenis(prev?.generation, raw.generation)
  }
  if (raw.growth !== undefined) {
    if (!raw.growth || typeof raw.growth !== 'object' || Array.isArray(raw.growth)) {
      throw new Error(`${path}: [body_shape.acg.body_fat.growth] 必须是表`)
    }
    out.growth = deepMergePenis(prev?.growth, raw.growth)
  }
  return out
}
export const mergeAcg = (prev: any, raw: any, path: string): any => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${path}: [body_shape.acg] 必须是表`)
  }
  const out: any = { ...(prev ?? {}) }
  if (raw.archetypes_enabled !== undefined) out.archetypes_enabled = raw.archetypes_enabled
  if (raw.timing !== undefined) {
    if (!raw.timing || typeof raw.timing !== 'object' || Array.isArray(raw.timing)) {
      throw new Error(`${path}: [body_shape.acg.timing] 必须是表`)
    }
    out.timing = { ...(prev?.timing ?? {}), ...raw.timing }
  }
  if (raw.archetypes !== undefined) {
    if (!raw.archetypes || typeof raw.archetypes !== 'object' || Array.isArray(raw.archetypes)) {
      throw new Error(`${path}: [body_shape.acg.archetypes] 必须是表`)
    }
    const arch: any = { ...(prev?.archetypes ?? {}) }
    for (const [name, a] of Object.entries(raw.archetypes as Record<string, any>)) {
      if (!a || typeof a !== 'object' || Array.isArray(a)) {
        throw new Error(`${path}: [body_shape.acg.archetypes.${name}] 必须是表`)
      }
      const merged: any = { ...(arch[name] ?? {}), ...a }
      if (a.bias !== undefined) {
        if (!a.bias || typeof a.bias !== 'object' || Array.isArray(a.bias)) {
          throw new Error(`${path}: [body_shape.acg.archetypes.${name}.bias] 必须是表`)
        }
        merged.bias = deepMergePenis(arch[name]?.bias, a.bias)
      }
      if (a.optional !== undefined) merged.optional = a.optional
      if (a.examples !== undefined) merged.examples = a.examples
      arch[name] = merged
    }
    out.archetypes = arch
  }
  if (raw.height !== undefined) out.height = mergeAcgHeight(prev?.height, raw.height, path)
  if (raw.weight !== undefined) out.weight = mergeAcgWeight(prev?.weight, raw.weight, path)
  if (raw.body_fat !== undefined) out.body_fat = mergeAcgBodyFat(prev?.body_fat, raw.body_fat, path)
  if (raw.shoulder !== undefined) out.shoulder = mergeShoulder(prev?.shoulder, raw.shoulder, path)
  if (raw.circumference !== undefined) out.circumference = mergeCircumference(prev?.circumference, raw.circumference, path)
  if (raw.leg !== undefined) out.leg = mergeLeg(prev?.leg, raw.leg, path)
  return out
}
