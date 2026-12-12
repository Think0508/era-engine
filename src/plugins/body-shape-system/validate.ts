// body-shape.toml 结构与语义校验（2026-12-10 从 load.ts 拆出）。
// 每个 validate* 只读定义对象并抛带路径的 Error；不写 result、不做层叠。
import { isNum, isPair } from './primitives'

// 注释：结构键清单（中文键名集中声明，避免内联数组字面量被属性扫描器误判为索引访问）。
const VAGINA_FALLBACK_NUM_KEYS = ['定型基准静息深度', '定型基准静息腔径', '深度膨胀系数', '内段膨胀系数', '外段收缩系数'] as const
const CIRCUMFERENCE_POSITIVE_KEYS = ['下胸围', '腰围', '臀围', '大腿围', '臀凸比'] as const
// 0–100 有界功能特征（持久度/恢复力）：fallback 与 generation.traits 共用同一键集。
export const PENIS_BOUNDED_KEYS = ['持久度', '恢复力'] as const
export const PENIS_FALLBACK_NUM_KEYS = ['定型基准长度', '定型基准围度', '长度膨胀系数', '围度膨胀系数', '最大硬度', '持久度', '恢复力'] as const

export const weightsSumTo1 = (w: Record<string, any>): boolean => {
  let sum = 0
  for (const v of Object.values(w)) {
    if (!isNum(v) || v < 0) return false
    sum += v
  }
  return Math.abs(sum - 1) <= 1e-3
}
export const validateCoefficientGen = (c: any, label: string, path: string): void => {
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    throw new Error(`${path}: [body_shape.penis.generation.${label}] 必须是表`)
  }
  for (const part of ['main', 'low', 'high'] as const) {
    const p: any = c[part]
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw new Error(`${path}: [body_shape.penis.generation.${label}.${part}] 必须是表`)
    }
    const keys = part === 'main' ? ['weight', 'mean', 'sd', 'min', 'max'] : ['weight', 'min', 'max']
    for (const k of keys) {
      if (!isNum(p[k])) throw new Error(`${path}: [body_shape.penis.generation.${label}.${part}] ${k} 必须是有限数字`)
    }
    if (!(p.min < p.max)) throw new Error(`${path}: [body_shape.penis.generation.${label}.${part}] 需 min < max`)
    if (part === 'main' && !(p.sd > 0)) throw new Error(`${path}: [body_shape.penis.generation.${label}.main] sd 必须 > 0`)
  }
  if (!weightsSumTo1({ main: c.main.weight, low: c.low.weight, high: c.high.weight })) {
    throw new Error(`${path}: [body_shape.penis.generation.${label}] weight 之和必须 ≈ 1`)
  }
}
export const validateGeneration = (g: any, path: string): void => {
  if (typeof g.tail_mode !== 'boolean') throw new Error(`${path}: [body_shape.penis.generation] tail_mode 必须是 boolean`)
  if (!isNum(g.tail_prob) || g.tail_prob < 0 || g.tail_prob > 0.5) {
    throw new Error(`${path}: [body_shape.penis.generation] tail_prob 需在 [0, 0.5]`)
  }
  for (const k of ['length_bounds', 'girth_bounds', 'length_tail_low', 'length_tail_high', 'girth_tail_low', 'girth_tail_high']) {
    if (!isPair(g[k])) throw new Error(`${path}: [body_shape.penis.generation] ${k} 必须是 [min, max]（min<max）`)
  }
  if (!g.populations || typeof g.populations !== 'object' || Array.isArray(g.populations) || Object.keys(g.populations).length === 0) {
    throw new Error(`${path}: [body_shape.penis.generation.populations] 至少要有一个人群`)
  }
  for (const [name, p] of Object.entries(g.populations)) {
    const pp: any = p
    if (!pp || typeof pp !== 'object' || Array.isArray(pp)) {
      throw new Error(`${path}: [body_shape.penis.generation.populations.${name}] 必须是表`)
    }
    for (const k of ['length_mean', 'length_sd', 'girth_mean', 'girth_sd']) {
      if (!isNum(pp[k])) throw new Error(`${path}: [body_shape.penis.generation.populations.${name}] ${k} 必须是有限数字`)
    }
    if (!(pp.length_sd > 0) || !(pp.girth_sd > 0)) {
      throw new Error(`${path}: [body_shape.penis.generation.populations.${name}] sd 必须 > 0`)
    }
  }
  if (!g.population_weights || typeof g.population_weights !== 'object' || Array.isArray(g.population_weights)) {
    throw new Error(`${path}: [body_shape.penis.generation] population_weights 必须是表`)
  }
  for (const [name, w] of Object.entries(g.population_weights as Record<string, any>)) {
    if (!(name in g.populations)) throw new Error(`${path}: [body_shape.penis.generation] population_weights 引用了不存在的人群 '${name}'`)
    if (!isNum(w) || w < 0) throw new Error(`${path}: [body_shape.penis.generation] population_weights.${name} 必须是 ≥0 的数字`)
  }
  if (!weightsSumTo1(g.population_weights)) throw new Error(`${path}: [body_shape.penis.generation] population_weights 之和必须 ≈ 1`)
  validateCoefficientGen(g.kL, 'kL', path)
  validateCoefficientGen(g.kC, 'kC', path)
  const h: any = g.hardness
  if (!h || typeof h !== 'object' || Array.isArray(h)) {
    throw new Error(`${path}: [body_shape.penis.generation.hardness] 必须是表`)
  }
  for (const k of ['p_exception', 'p_low_tail', 'p_high_tail']) {
    if (!isNum(h[k]) || h[k] < 0 || h[k] > 1) throw new Error(`${path}: [body_shape.penis.generation.hardness] ${k} 需在 [0, 1]`)
  }
  if (h.p_exception + h.p_low_tail + h.p_high_tail > 1 + 1e-9) {
    throw new Error(`${path}: [body_shape.penis.generation.hardness] p_exception + p_low_tail + p_high_tail 需 <= 1`)
  }
  for (const part of ['main', 'low_tail', 'high_tail', 'exception'] as const) {
    const p: any = h[part]
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw new Error(`${path}: [body_shape.penis.generation.hardness.${part}] 必须是表`)
    }
    for (const k of ['min', 'max']) {
      if (!isNum(p[k])) throw new Error(`${path}: [body_shape.penis.generation.hardness.${part}] ${k} 必须是有限数字`)
    }
    if (!(p.min < p.max)) throw new Error(`${path}: [body_shape.penis.generation.hardness.${part}] 需 min < max`)
    if (part === 'main') {
      for (const k of ['mean', 'sd']) {
        if (!isNum(p[k])) throw new Error(`${path}: [body_shape.penis.generation.hardness.main] ${k} 必须是有限数字`)
      }
      if (!(p.sd > 0)) throw new Error(`${path}: [body_shape.penis.generation.hardness.main] sd 必须 > 0`)
    }
  }
  // 硬度低/高尾与主体两端重叠（2026-10 用户要求：偏软/偏硬更容易出现）。
  const hMain = h.main
  if (h.low_tail.min > hMain.min) throw new Error(`${path}: [body_shape.penis.generation.hardness.low_tail] 下限需 <= 主体下限 ${hMain.min}`)
  if (h.low_tail.max < hMain.min) throw new Error(`${path}: [body_shape.penis.generation.hardness.low_tail] 上限需 >= 主体下限 ${hMain.min}（与主体相接/重叠）`)
  if (h.low_tail.max > hMain.max) throw new Error(`${path}: [body_shape.penis.generation.hardness.low_tail] 上限需 <= 主体上限 ${hMain.max}`)
  if (h.high_tail.min < hMain.min) throw new Error(`${path}: [body_shape.penis.generation.hardness.high_tail] 下限需 >= 主体下限 ${hMain.min}`)
  if (h.high_tail.min > hMain.max) throw new Error(`${path}: [body_shape.penis.generation.hardness.high_tail] 下限需 <= 主体上限 ${hMain.max}（与主体相接/重叠）`)
  if (h.high_tail.max < hMain.max) throw new Error(`${path}: [body_shape.penis.generation.hardness.high_tail] 上限需 >= 主体上限 ${hMain.max}`)
  // 持久度/恢复力：0–100 有界功能特征（可缺省 = 生成时确定性 50）。
  if (g.traits) {
    if (typeof g.traits !== 'object' || Array.isArray(g.traits)) {
      throw new Error(`${path}: [body_shape.penis.generation.traits] 必须是表`)
    }
    for (const k of Object.keys(g.traits)) {
      if (!(PENIS_BOUNDED_KEYS as readonly string[]).includes(k)) {
        throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] 未知键（只允许 ${PENIS_BOUNDED_KEYS.join('/')}）`)
      }
    }
    for (const k of PENIS_BOUNDED_KEYS) {
      const t: any = g.traits[k]
      if (!t || !isNum(t.mean) || !isNum(t.sd) || !isNum(t.min) || !isNum(t.max)) {
        throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] 需 mean/sd/min/max`)
      }
      if (!(t.sd > 0)) throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] sd 必须 > 0`)
      if (!(t.min < t.max && t.min >= 0 && t.max <= 100)) {
        throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] 需 0 ≤ min < max ≤ 100`)
      }
      if (!(t.mean >= t.min && t.mean <= t.max)) {
        throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] mean 需在 [min, max] 内`)
      }
    }
  }
}
// 注释：通用成长契约校验——每 feature 自己的 age_start/age_mature/factors 通道表；
// 不读取其他 feature 的阈值。channels 必填，optional 可缺省（如女性 width 缺省=深度）。
export const validateFeatureGrowth = (
  g: any,
  path: string,
  label: string,
  channels: string[],
  optional: string[] = [],
): void => {
  if (!isNum(g.age_start) || !isNum(g.age_mature) || !(g.age_start >= 0 && g.age_start < g.age_mature)) {
    throw new Error(`${path}: [body_shape.${label}.growth] 需 0 ≤ age_start < age_mature`)
  }
  if (!g.factors || typeof g.factors !== 'object' || Array.isArray(g.factors)) {
    throw new Error(`${path}: [body_shape.${label}.growth.factors] 必须是表（通道 → 年龄 → 因子）`)
  }
  for (const ch of channels) {
    const table: any = g.factors[ch]
    if (table === undefined) {
      if (optional.includes(ch)) continue
      throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 必须是表`)
    }
    if (!table || typeof table !== 'object' || Array.isArray(table)) {
      throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 必须是表`)
    }
    for (const [age, v] of Object.entries(table as Record<string, any>)) {
      if (!Number.isFinite(Number(age)) || !isNum(v) || v <= 0) {
        throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 年龄键/因子非法（${age}=${String(v)}）`)
      }
    }
    for (let age = Math.floor(g.age_start); age <= Math.floor(g.age_mature); age++) {
      if (!isNum(table[String(age)])) {
        throw new Error(`${path}: [body_shape.${label}.growth.factors.${ch}] 缺少年龄 ${age} 的因子`)
      }
    }
  }
  if (g.phases !== undefined) {
    if (!Array.isArray(g.phases)) throw new Error(`${path}: [body_shape.${label}.growth] phases 必须是数组`)
    for (const ph of g.phases) {
      if (!ph || typeof ph !== 'object' || typeof ph.id !== 'string' || !isNum(ph.from) || !isNum(ph.to)) {
        throw new Error(`${path}: [body_shape.${label}.growth.phases] 条目需 id/from/to`)
      }
    }
  }
}
export const validateVagina = (v: any, path: string): void => {
  for (const key of ['inner_ratio', 'outer_ratio']) {
    if (!isNum(v[key]) || !(v[key] > 0)) {
      throw new Error(`${path}: [body_shape.vagina] ${key} 必须 > 0`)
    }
  }
  const fb: any = v.fallback
  if (!fb) {
    throw new Error(`${path}: [body_shape.vagina] 缺少 fallback 段（定型基准静息深度/腔径、三系数）`)
  }
  for (const key of VAGINA_FALLBACK_NUM_KEYS) {
    if (!isNum(fb[key])) throw new Error(`${path}: [body_shape.vagina.fallback] ${key} 必须是有限数字`)
  }
  if (!(fb.定型基准静息深度 > 0)) throw new Error(`${path}: [body_shape.vagina.fallback] 定型基准静息深度 必须 > 0`)
  if (!(fb.定型基准静息腔径 > 0)) throw new Error(`${path}: [body_shape.vagina.fallback] 定型基准静息腔径 必须 > 0`)
  if (!(fb.深度膨胀系数 >= 1)) throw new Error(`${path}: [body_shape.vagina.fallback] 深度膨胀系数 必须 ≥ 1`)
  if (!(fb.内段膨胀系数 >= 1)) throw new Error(`${path}: [body_shape.vagina.fallback] 内段膨胀系数 必须 ≥ 1`)
  if (!(fb.外段收缩系数 > 0 && fb.外段收缩系数 <= 1)) {
    throw new Error(`${path}: [body_shape.vagina.fallback] 外段收缩系数 需 0 < k ≤ 1`)
  }
  const g: any = v.generation
  if (g) {
    for (const key of ['depth_mean', 'depth_sd', 'cavity_mean', 'cavity_sd']) {
      if (!isNum(g[key])) throw new Error(`${path}: [body_shape.vagina.generation] ${key} 必须是有限数字`)
    }
    if (!(g.depth_sd > 0) || !(g.cavity_sd > 0)) {
      throw new Error(`${path}: [body_shape.vagina.generation] sd 必须 > 0`)
    }
    if (!isPair(g.depth_bounds)) throw new Error(`${path}: [body_shape.vagina.generation] depth_bounds 必须是 [min, max]（min<max）`)
    if (!isPair(g.cavity_bounds)) throw new Error(`${path}: [body_shape.vagina.generation] cavity_bounds 必须是 [min, max]（min<max）`)
    if (!isNum(g.depth_k_tail_prob) || g.depth_k_tail_prob < 0 || g.depth_k_tail_prob > 1) {
      throw new Error(`${path}: [body_shape.vagina.generation] depth_k_tail_prob 需在 [0, 1]`)
    }
    for (const key of ['depth_k_main', 'inner_k']) {
      const c: any = g[key]
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        throw new Error(`${path}: [body_shape.vagina.generation.${key}] 必须是表`)
      }
      for (const k of ['mean', 'sd', 'min', 'max']) {
        if (!isNum(c[k])) throw new Error(`${path}: [body_shape.vagina.generation.${key}] ${k} 必须是有限数字`)
      }
      if (!(c.sd > 0)) throw new Error(`${path}: [body_shape.vagina.generation.${key}] sd 必须 > 0`)
      if (!(c.min < c.max)) throw new Error(`${path}: [body_shape.vagina.generation.${key}] 需 min < max`)
    }
    for (const key of ['depth_k_tail', 'outer_k']) {
      const c: any = g[key]
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        throw new Error(`${path}: [body_shape.vagina.generation.${key}] 必须是表`)
      }
      for (const k of ['min', 'max']) {
        if (!isNum(c[k])) throw new Error(`${path}: [body_shape.vagina.generation.${key}] ${k} 必须是有限数字`)
      }
      if (!(c.min < c.max)) throw new Error(`${path}: [body_shape.vagina.generation.${key}] 需 min < max`)
    }
    if (!(g.outer_k.min > 0 && g.outer_k.max <= 1)) {
      throw new Error(`${path}: [body_shape.vagina.generation.outer_k] 需 0 < min < max ≤ 1`)
    }
    // 注释：ACG 单侧极值尾部（可选）——高尾在主体上限外，低尾在主体下限外。
    const validateOptionalTail = (
      label: string,
      prob: any,
      tail: any,
      mainMin: number,
      mainMax: number,
      lower: boolean,
    ): void => {
      if (tail === undefined) {
        if (prob !== undefined) {
          throw new Error(`${path}: [body_shape.vagina.generation] ${label}_tail_prob 需要同时提供 ${label}_tail`)
        }
        return
      }
      if (!isNum(prob) || prob < 0 || prob > 1) {
        throw new Error(`${path}: [body_shape.vagina.generation] ${label}_tail_prob 需在 [0, 1]`)
      }
      const c: any = tail
      if (!c || typeof c !== 'object' || Array.isArray(c) || !isNum(c.min) || !isNum(c.max) || !(c.min < c.max)) {
        throw new Error(`${path}: [body_shape.vagina.generation.${label}_tail] 需 {min,max} 且 min<max`)
      }
      if (lower) {
        if (!(c.max <= mainMin)) {
          throw new Error(`${path}: [body_shape.vagina.generation.${label}_tail] 低尾 max 需 ≤ 主体下限 ${mainMin}`)
        }
      } else if (!(c.min >= mainMax)) {
        throw new Error(`${path}: [body_shape.vagina.generation.${label}_tail] 高尾 min 需 ≥ 主体上限 ${mainMax}`)
      }
    }
    validateOptionalTail('depth', g.depth_tail_prob, g.depth_tail, g.depth_bounds[0], g.depth_bounds[1], false)
    validateOptionalTail('cavity', g.cavity_tail_prob, g.cavity_tail, g.cavity_bounds[0], g.cavity_bounds[1], false)
    validateOptionalTail('inner_k', g.inner_k_tail_prob, g.inner_k_tail, g.inner_k.min, g.inner_k.max, false)
    validateOptionalTail('outer_k', g.outer_k_tail_prob, g.outer_k_tail, g.outer_k.min, g.outer_k.max, true)
  }
  if (v.growth) validateFeatureGrowth(v.growth, path, 'vagina', ['depth'], ['width'])
}
// 注释：女性身高——fallback/generation/growth；成长阈值只属于身高（0–15，15 岁成人）。
// 注释：四量尾概率——tail_prob 必填（女性对称）；low/high_tail_prob 可选覆盖（男性不对称）。
export const validateTailProbs = (g: any, path: string, label: string): void => {
  if (!isNum(g.tail_prob) || g.tail_prob < 0 || g.tail_prob > 0.5) {
    throw new Error(`${path}: [body_shape.${label}.generation] tail_prob 需在 [0, 0.5]`)
  }
  for (const key of ['low_tail_prob', 'high_tail_prob'] as const) {
    const v = g[key]
    if (v !== undefined && (!isNum(v) || v < 0 || v > 1)) {
      throw new Error(`${path}: [body_shape.${label}.generation] ${key} 需在 [0, 1]`)
    }
  }
  const lowP = g.low_tail_prob ?? g.tail_prob
  const highP = g.high_tail_prob ?? g.tail_prob
  if (lowP + highP > 1 + 1e-9) {
    throw new Error(`${path}: [body_shape.${label}.generation] 低尾+高尾概率需 <= 1（当前 ${lowP + highP}）`)
  }
}
export const validateHeightGeneration = (g: any, path: string): void => {
  for (const key of ['main_mean', 'main_sd']) {
    if (!isNum(g[key])) throw new Error(`${path}: [body_shape.height.generation] ${key} 必须是有限数字`)
  }
  if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.height.generation] main_sd 必须 > 0`)
  if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.height.generation] main_bounds 必须是 [min, max]（min<max）`)
  if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.height.generation] low_tail 必须是 [min, max]（min<max）`)
  if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.height.generation] high_tail 必须是 [min, max]（min<max）`)
  validateTailProbs(g, path, 'height')
}
export const validateHeight = (h: any, path: string): void => {
  const fb: any = h.fallback
  if (!fb) throw new Error(`${path}: [body_shape.height] 缺少 fallback 段（定型基准身高）`)
  if (!isNum(fb.定型基准身高) || !(fb.定型基准身高 > 0)) {
    throw new Error(`${path}: [body_shape.height.fallback] 定型基准身高 必须 > 0`)
  }
  if (h.generation) validateHeightGeneration(h.generation, path)
  if (h.growth) validateFeatureGrowth(h.growth, path, 'height', ['height'])
}
// 注释：女性体重——fallback/generation/growth；不耦合身高/BMI/体脂率。
export const validateWeight = (w: any, path: string): void => {
  const fb: any = w.fallback
  if (!fb) throw new Error(`${path}: [body_shape.weight] 缺少 fallback 段（定型基准体重）`)
  if (!isNum(fb.定型基准体重) || !(fb.定型基准体重 > 0)) {
    throw new Error(`${path}: [body_shape.weight.fallback] 定型基准体重 必须 > 0`)
  }
  if (w.generation) {
    const g: any = w.generation
    for (const key of ['main_mean', 'main_sd']) {
      if (!isNum(g[key])) throw new Error(`${path}: [body_shape.weight.generation] ${key} 必须是有限数字`)
    }
    if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.weight.generation] main_sd 必须 > 0`)
    if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.weight.generation] main_bounds 必须是 [min, max]（min<max）`)
    if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.weight.generation] low_tail 必须是 [min, max]（min<max）`)
    if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.weight.generation] high_tail 必须是 [min, max]（min<max）`)
    validateTailProbs(g, path, 'weight')
  }
  if (w.growth) validateFeatureGrowth(w.growth, path, 'weight', ['weight'])
}
// 注释：女性体脂率——fallback/generation/growth；独立生成，不耦合身高/体重。
export const validateBodyFat = (b: any, path: string): void => {
  const fb: any = b.fallback
  if (!fb) throw new Error(`${path}: [body_shape.body_fat] 缺少 fallback 段（定型基准体脂率）`)
  if (!isNum(fb.定型基准体脂率) || !(fb.定型基准体脂率 > 0)) {
    throw new Error(`${path}: [body_shape.body_fat.fallback] 定型基准体脂率 必须 > 0`)
  }
  if (b.generation) {
    const g: any = b.generation
    for (const key of ['main_mean', 'main_sd']) {
      if (!isNum(g[key])) throw new Error(`${path}: [body_shape.body_fat.generation] ${key} 必须是有限数字`)
    }
    if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.body_fat.generation] main_sd 必须 > 0`)
    if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.body_fat.generation] main_bounds 必须是 [min, max]（min<max）`)
    if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.body_fat.generation] low_tail 必须是 [min, max]（min<max）`)
    if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.body_fat.generation] high_tail 必须是 [min, max]（min<max）`)
    validateTailProbs(g, path, 'body_fat')
  }
  if (b.growth) validateFeatureGrowth(b.growth, path, 'body_fat', ['body_fat'])
}
// 注释：女性肩宽——fallback/generation/growth；独立生成，不耦合身高。
export const validateShoulder = (s: any, path: string): void => {
  const fb: any = s.fallback
  if (!fb) throw new Error(`${path}: [body_shape.shoulder] 缺少 fallback 段（定型基准肩宽）`)
  if (!isNum(fb.定型基准肩宽) || !(fb.定型基准肩宽 > 0)) {
    throw new Error(`${path}: [body_shape.shoulder.fallback] 定型基准肩宽 必须 > 0`)
  }
  if (s.generation) {
    const g: any = s.generation
    for (const key of ['main_mean', 'main_sd']) {
      if (!isNum(g[key])) throw new Error(`${path}: [body_shape.shoulder.generation] ${key} 必须是有限数字`)
    }
    if (!(g.main_sd > 0)) throw new Error(`${path}: [body_shape.shoulder.generation] main_sd 必须 > 0`)
    if (!isPair(g.main_bounds)) throw new Error(`${path}: [body_shape.shoulder.generation] main_bounds 必须是 [min, max]（min<max）`)
    if (!isPair(g.low_tail)) throw new Error(`${path}: [body_shape.shoulder.generation] low_tail 必须是 [min, max]（min<max）`)
    if (!isPair(g.high_tail)) throw new Error(`${path}: [body_shape.shoulder.generation] high_tail 必须是 [min, max]（min<max）`)
    validateTailProbs(g, path, 'shoulder')
  }
  if (s.growth) validateFeatureGrowth(s.growth, path, 'shoulder', ['shoulder'])
}

// 注释：女性围度（独立算法库）——fallback/generation/d/child 全量校验。
export const validateCircumference = (c: any, path: string): void => {
  const fb: any = c?.fallback
  if (!fb || typeof fb !== 'object' || Array.isArray(fb)) {
    throw new Error(`${path}: [body_shape.circumference] 缺少 fallback 段（下胸围/罩杯差/腰围/臀围/大腿围/臀凸比）`)
  }
  const fbNums = ['下胸围', '罩杯差', '腰围', '臀围', '大腿围', '臀凸比'] as const
  for (const key of fbNums) {
    if (!isNum(fb[key])) throw new Error(`${path}: [body_shape.circumference.fallback] ${key} 必须是有限数字`)
  }
  for (const key of CIRCUMFERENCE_POSITIVE_KEYS) {
    if (!(fb[key] > 0)) throw new Error(`${path}: [body_shape.circumference.fallback] ${key} 必须 > 0`)
  }
  if (!(fb.罩杯差 >= 0)) throw new Error(`${path}: [body_shape.circumference.fallback] 罩杯差 必须 >= 0`)

  const g: any = c.generation
  if (!g || typeof g !== 'object' || Array.isArray(g)) {
    throw new Error(`${path}: [body_shape.circumference] 缺少 generation 段`)
  }
  const genNums = [
    'height_bar', 'shoulder_bar', 'fm_bar', 'ffm_bar',
    'under_base', 'under_coef_h', 'under_coef_s', 'under_coef_fm', 'under_coef_ffm', 'under_coef_d', 'under_noise_sd',
    'cup_base', 'cup_coef_fm', 'cup_coef_d', 'cup_noise_sd',
    'waist_base', 'waist_coef_h', 'waist_coef_s', 'waist_coef_fm', 'waist_coef_ffm', 'waist_coef_d', 'waist_noise_sd',
    'hip_base', 'hip_coef_h', 'hip_coef_fm', 'hip_coef_ffm', 'hip_coef_d', 'hip_noise_sd',
    'thigh_base', 'thigh_link', 'thigh_link_high', 'thigh_link_low', 'thigh_flesh', 'thigh_coef_fm', 'thigh_coef_ffm', 'thigh_noise_sd',
    'proj_base', 'proj_coef_d', 'proj_noise_sd',
  ]
  for (const key of genNums) {
    if (!isNum(g[key])) throw new Error(`${path}: [body_shape.circumference.generation] ${key} 必须是有限数字`)
  }
  for (const key of ['under_noise_sd', 'cup_noise_sd', 'waist_noise_sd', 'hip_noise_sd', 'thigh_noise_sd', 'proj_noise_sd']) {
    if (!(g[key] > 0)) throw new Error(`${path}: [body_shape.circumference.generation] ${key} 必须 > 0`)
  }
  const genPairs = [
    'under_main_bounds', 'under_low_tail', 'cup_superflat_bounds', 'cup_high_tail', 'cup_bounds',
    'waist_main_bounds', 'waist_low_tail', 'waist_high_tail', 'hip_main_bounds', 'hip_low_tail', 'hip_high_tail',
    'thigh_main_bounds', 'thigh_low_tail', 'thigh_high_tail', 'proj_main_bounds', 'proj_high_tail',
  ]
  for (const key of genPairs) {
    if (!isPair(g[key])) throw new Error(`${path}: [body_shape.circumference.generation] ${key} 必须是 [min, max]（min<max）`)
  }
  const genProbs = [
    'under_low_tail_prob', 'cup_zero_prob', 'cup_superflat_prob', 'cup_high_tail_prob',
    'waist_main_prob', 'waist_low_tail_prob', 'waist_high_tail_prob',
    'hip_main_prob', 'hip_low_tail_prob', 'hip_high_tail_prob',
    'thigh_main_prob', 'thigh_low_tail_prob', 'thigh_high_tail_prob',
    'proj_main_prob', 'proj_high_tail_prob',
  ]
  for (const key of genProbs) {
    if (!isNum(g[key]) || g[key] < 0 || g[key] > 1) {
      throw new Error(`${path}: [body_shape.circumference.generation] ${key} 需在 [0,1]`)
    }
  }
  if (g.under_low_tail_prob > 1) throw new Error(`${path}: [body_shape.circumference.generation] under_low_tail_prob 需 <= 1`)
  if (g.cup_zero_prob + g.cup_superflat_prob + g.cup_high_tail_prob > 1) {
    throw new Error(`${path}: [body_shape.circumference.generation] cup_zero_prob + cup_superflat_prob + cup_high_tail_prob 需 <= 1`)
  }
  for (const [label, parts] of [
    ['waist', [g.waist_main_prob, g.waist_low_tail_prob, g.waist_high_tail_prob]],
    ['hip', [g.hip_main_prob, g.hip_low_tail_prob, g.hip_high_tail_prob]],
    ['thigh', [g.thigh_main_prob, g.thigh_low_tail_prob, g.thigh_high_tail_prob]],
    ['proj', [g.proj_main_prob, g.proj_high_tail_prob]],
  ] as [string, number[]][]) {
    const sum = parts.reduce((a, b) => a + b, 0)
    if (Math.abs(sum - 1) > 1e-3) {
      throw new Error(`${path}: [body_shape.circumference.generation] ${label} 各分支概率之和需为 1（当前 ${sum}）`)
    }
  }
  if (!isNum(g.max_attempts) || !Number.isInteger(g.max_attempts) || g.max_attempts < 1 || g.max_attempts > 1000) {
    throw new Error(`${path}: [body_shape.circumference.generation] max_attempts 需为 1–1000 的整数`)
  }
  const tailChecks: [string, [number, number], [number, number], 'low' | 'high'][] = [
    ['under_low_tail', g.under_low_tail, g.under_main_bounds, 'low'],
    ['cup_superflat_bounds', g.cup_superflat_bounds, g.cup_bounds, 'low'],
    ['cup_high_tail', g.cup_high_tail, g.cup_bounds, 'high'],
    ['waist_low_tail', g.waist_low_tail, g.waist_main_bounds, 'low'],
    ['waist_high_tail', g.waist_high_tail, g.waist_main_bounds, 'high'],
    ['hip_low_tail', g.hip_low_tail, g.hip_main_bounds, 'low'],
    ['hip_high_tail', g.hip_high_tail, g.hip_main_bounds, 'high'],
    ['thigh_low_tail', g.thigh_low_tail, g.thigh_main_bounds, 'low'],
    ['thigh_high_tail', g.thigh_high_tail, g.thigh_main_bounds, 'high'],
    ['proj_high_tail', g.proj_high_tail, g.proj_main_bounds, 'high'],
  ]
  // 注释：尾部允许与主体两端重叠（2026-10 用户要求：偏小/偏大风格化更容易出现）。
  // 低尾：min ≤ 主体 min ≤ 主体 max，且低尾 max ≥ 主体 min（相接/重叠）、≤ 主体 max。
  // 高尾：主体 min ≤ 高尾 min ≤ 主体 max，且高尾 max ≥ 主体 max；低尾上限 < 高尾下限。
  for (const [label, tail, main, side] of tailChecks) {
    if (side === 'low') {
      if (tail[0] > main[0] + 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 下限需 <= 主体下限 ${main[0]}`)
      if (tail[1] < main[0] - 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 上限需 >= 主体下限 ${main[0]}（与主体相接/重叠）`)
      if (tail[1] > main[1] + 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 上限需 <= 主体上限 ${main[1]}`)
    } else {
      if (tail[0] < main[0] - 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 下限需 >= 主体下限 ${main[0]}`)
      if (tail[0] > main[1] + 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 下限需 <= 主体上限 ${main[1]}（与主体相接/重叠）`)
      if (tail[1] < main[1] - 1e-9) throw new Error(`${path}: [body_shape.circumference.generation] ${label} 上限需 >= 主体上限 ${main[1]}`)
    }
  }
  const lowHighPairs: [string, [number, number], [number, number]][] = [
    ['waist', g.waist_low_tail, g.waist_high_tail],
    ['hip', g.hip_low_tail, g.hip_high_tail],
    ['thigh', g.thigh_low_tail, g.thigh_high_tail],
    ['cup', g.cup_superflat_bounds, g.cup_high_tail],
  ]
  for (const [label, low, high] of lowHighPairs) {
    if (!(low[1] < high[0])) {
      throw new Error(`${path}: [body_shape.circumference.generation] ${label} 低尾上限需 < 高尾下限（${low[1]} < ${high[0]}）`)
    }
  }

  const d: any = c.d
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    throw new Error(`${path}: [body_shape.circumference] 缺少 d 段`)
  }
  for (const key of ['sd', 'thigh_flesh_sd', 'under_sd']) {
    if (!isNum(d[key]) || !(d[key] > 0)) throw new Error(`${path}: [body_shape.circumference.d] ${key} 必须 > 0`)
  }
  for (const key of ['bounds', 'thigh_flesh_bounds', 'under_bounds']) {
    if (!isPair(d[key])) throw new Error(`${path}: [body_shape.circumference.d] ${key} 必须是 [min, max]`)
  }
  for (const key of ['hip_waist_corr', 'hip_proj_corr']) {
    if (!isNum(d[key]) || d[key] < -1 || d[key] > 1) throw new Error(`${path}: [body_shape.circumference.d] ${key} 需在 [-1,1]`)
  }
  if (!isNum(d.low_fm_lambda) || d.low_fm_lambda < 0) {
    throw new Error(`${path}: [body_shape.circumference.d] low_fm_lambda 必须 >= 0`)
  }
  if (!isNum(d.low_fm_cap) || d.low_fm_cap < 1) {
    throw new Error(`${path}: [body_shape.circumference.d] low_fm_cap 必须 >= 1`)
  }

  const ch: any = c.child
  if (!ch || typeof ch !== 'object' || Array.isArray(ch)) {
    throw new Error(`${path}: [body_shape.circumference] 缺少 child 段`)
  }
  for (const key of ['waist', 'hip', 'under', 'cup', 'thigh'] as const) {
    if (!ch[key]) throw new Error(`${path}: [body_shape.circumference.child] 缺少 ${key} 成长段`)
    validateFeatureGrowth(ch[key], path, `circumference.child.${key}`, [key])
  }
}

// 注释：女性腿长——fallback/generation/growth 全量校验（高尾在主体外侧）。
export const validateLeg = (l: any, path: string): void => {
  const fb: any = l?.fallback
  if (!fb || typeof fb !== 'object' || Array.isArray(fb)) {
    throw new Error(`${path}: [body_shape.leg] 缺少 fallback 段（定型基准腿长）`)
  }
  if (!isNum(fb.定型基准腿长) || !(fb.定型基准腿长 > 0)) {
    throw new Error(`${path}: [body_shape.leg.fallback] 定型基准腿长 必须 > 0`)
  }
  const g: any = l.generation
  if (!g || typeof g !== 'object' || Array.isArray(g)) {
    throw new Error(`${path}: [body_shape.leg] 缺少 generation 段`)
  }
  for (const key of ['height_bar', 'ratio_base', 'beta_h', 'd_coef', 'd_sd', 'ratio_sd']) {
    if (!isNum(g[key])) throw new Error(`${path}: [body_shape.leg.generation] ${key} 必须是有限数字`)
  }
  if (!(g.d_sd > 0)) throw new Error(`${path}: [body_shape.leg.generation] d_sd 必须 > 0`)
  if (!(g.ratio_sd >= 0)) throw new Error(`${path}: [body_shape.leg.generation] ratio_sd 必须 >= 0`)
  for (const key of ['d_bounds', 'ratio_bounds', 'high_tail']) {
    if (!isPair(g[key])) throw new Error(`${path}: [body_shape.leg.generation] ${key} 必须是 [min, max]（min<max）`)
  }
  if (!(g.ratio_bounds[0] > 0 && g.ratio_bounds[1] < 1)) {
    throw new Error(`${path}: [body_shape.leg.generation] ratio_bounds 需在 (0,1)`)
  }
  if (!isNum(g.high_tail_prob) || g.high_tail_prob < 0 || g.high_tail_prob > 1) {
    throw new Error(`${path}: [body_shape.leg.generation] high_tail_prob 需在 [0,1]`)
  }
  if (g.high_tail[0] < g.ratio_bounds[1] - 1e-9) {
    throw new Error(`${path}: [body_shape.leg.generation] high_tail 下限需 >= 主体上限 ${g.ratio_bounds[1]}`)
  }
  if (l.growth) validateFeatureGrowth(l.growth, path, 'leg', ['leg'])
}

// 注释：男性四量——复用四量 validate；身高档位沿用女性共享 tier 表。
export const validateMale = (m: any, path: string): void => {
  const mp = `${path} [body_shape.male]`
  if (m.height) validateHeight(m.height, mp)
  if (m.weight) validateWeight(m.weight, mp)
  if (m.body_fat) validateBodyFat(m.body_fat, mp)
  if (m.shoulder) validateShoulder(m.shoulder, mp)
}

// 注释：形状分类权重表——非空、每项 ≥0、和 ≈1。
const validateShapeWeights = (w: any, label: string, path: string): void => {
  if (!w || typeof w !== 'object' || Array.isArray(w) || Object.keys(w).length === 0) {
    throw new Error(`${path}: [body_shape.shape.generation.${label}] 必须是非空表（形状名 → 权重）`)
  }
  for (const [name, v] of Object.entries(w as Record<string, any>)) {
    if (typeof name !== 'string' || !name) throw new Error(`${path}: [body_shape.shape.generation.${label}] 形状名不能为空`)
    if (!isNum(v) || v < 0) throw new Error(`${path}: [body_shape.shape.generation.${label}] '${name}' 权重必须 ≥ 0`)
  }
  if (!weightsSumTo1(w as Record<string, any>)) {
    throw new Error(`${path}: [body_shape.shape.generation.${label}] 权重之和必须 ≈ 1`)
  }
}

// 注释：女性形状分类（胸型/八字奶/阴唇形状）——fallback 三键 + 生成权重；无 growth 段。
export const validateShape = (s: any, path: string): void => {
  if (s.sex !== undefined && s.sex !== 'female' && s.sex !== 'male') {
    throw new Error(`${path}: [body_shape.shape] 的 sex 仅支持 female/male`)
  }
  const fb: any = s.fallback
  if (!fb || typeof fb !== 'object' || Array.isArray(fb)) {
    throw new Error(`${path}: [body_shape.shape] 缺少 fallback 段（胸型/八字奶/阴唇形状）`)
  }
  if (typeof fb.胸型 !== 'string' || !fb.胸型) {
    throw new Error(`${path}: [body_shape.shape.fallback] 胸型 必须是非空字符串`)
  }
  if (typeof fb.八字奶 !== 'boolean') {
    throw new Error(`${path}: [body_shape.shape.fallback] 八字奶 必须是 boolean`)
  }
  if (typeof fb.阴唇形状 !== 'string' || !fb.阴唇形状) {
    throw new Error(`${path}: [body_shape.shape.fallback] 阴唇形状 必须是非空字符串`)
  }
  const g: any = s.generation
  if (g !== undefined) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) {
      throw new Error(`${path}: [body_shape.shape.generation] 必须是表`)
    }
    const breast: any = g.breast
    if (!breast || typeof breast !== 'object' || Array.isArray(breast)) {
      throw new Error(`${path}: [body_shape.shape.generation.breast] 必须是表`)
    }
    if (!isNum(breast.outer_prob) || breast.outer_prob < 0 || breast.outer_prob > 1) {
      throw new Error(`${path}: [body_shape.shape.generation.breast] outer_prob 需在 [0, 1]`)
    }
    validateShapeWeights(breast.type_weights, 'breast.type_weights', path)
    if (!Object.prototype.hasOwnProperty.call(breast.type_weights, fb.胸型)) {
      throw new Error(`${path}: [body_shape.shape.fallback] 胸型 '${fb.胸型}' 不在 generation.breast.type_weights 中`)
    }
    const labia: any = g.labia
    if (!labia || typeof labia !== 'object' || Array.isArray(labia)) {
      throw new Error(`${path}: [body_shape.shape.generation.labia] 必须是表`)
    }
    validateShapeWeights(labia.weights, 'labia.weights', path)
    if (!Object.prototype.hasOwnProperty.call(labia.weights, fb.阴唇形状)) {
      throw new Error(`${path}: [body_shape.shape.fallback] 阴唇形状 '${fb.阴唇形状}' 不在 generation.labia.weights 中`)
    }
  }
}

// 注释：ACG 段——身高 tiers/fallback/generation/growth；体重 BMI 规则；体脂 classes；
// 肩宽 height 参数；围度 cup_classes；腿长复用；timing / archetypes 权重与类名。
export const validateAcg = (a: any, path: string): void => {
  const ap = `${path} [body_shape.acg]`
  if (a.archetypes_enabled !== undefined && typeof a.archetypes_enabled !== 'boolean') {
    throw new Error(`${ap}: archetypes_enabled 必须是 boolean`)
  }
  if (a.height) {
    validateHeight(a.height, ap)
    const tiers = a.height.tiers
    if (!tiers || typeof tiers !== 'object' || Array.isArray(tiers)) {
      throw new Error(`${ap}: [body_shape.acg.height.tiers] 必须是表（档位名 → {min,max}）`)
    }
    for (const [name, t] of Object.entries(tiers as Record<string, any>)) {
      if (!t || typeof t !== 'object' || Array.isArray(t) || !isNum(t.min) || !isNum(t.max) || !(t.min < t.max)) {
        throw new Error(`${ap}: [body_shape.acg.height.tiers] 档 '${name}' 需含数字 min<max`)
      }
    }
    if (!a.height.default || !tiers[a.height.default]) {
      throw new Error(`${ap}: [body_shape.acg.height.default] 引用了不存在的档`)
    }
  }
  if (a.weight) {
    const fb = a.weight.fallback
    if (!fb) throw new Error(`${ap}: [body_shape.acg.weight] 缺少 fallback 段（定型基准体重）`)
    if (!isNum(fb.定型基准体重) || !(fb.定型基准体重 > 0)) {
      throw new Error(`${ap}: [body_shape.acg.weight.fallback] 定型基准体重 必须 > 0`)
    }
    const g = a.weight.generation
    if (g) {
      for (const key of ['bmi_base', 'bmi_bfp_coef', 'bmi_noise_sd']) {
        if (!isNum(g[key])) throw new Error(`${ap}: [body_shape.acg.weight.generation] ${key} 必须是有限数字`)
      }
      if (!(g.bmi_noise_sd > 0)) throw new Error(`${ap}: [body_shape.acg.weight.generation] bmi_noise_sd 必须 > 0`)
      if (!isPair(g.bmi_bounds)) throw new Error(`${ap}: [body_shape.acg.weight.generation] bmi_bounds 必须是 [min,max]（min<max）`)
      if (!isPair(g.weight_bounds)) throw new Error(`${ap}: [body_shape.acg.weight.generation] weight_bounds 必须是 [min,max]（min<max）`)
      const lowP = g.bmi_low_tail_prob ?? 0
      const highP = g.bmi_high_tail_prob ?? 0
      const tails: [number, any, string][] = [
        [lowP, g.bmi_low_tail, 'bmi_low_tail'],
        [highP, g.bmi_high_tail, 'bmi_high_tail'],
      ]
      for (const [p, tail, label] of tails) {
        if (!isNum(p) || p < 0 || p > 1) {
          throw new Error(`${ap}: [body_shape.acg.weight.generation] ${label}_prob 需在 [0,1]`)
        }
        if (p > 0 && !isPair(tail)) {
          throw new Error(`${ap}: [body_shape.acg.weight.generation] ${label} 需为 [min,max]（min<max）`)
        }
      }
      if (lowP + highP > 1) {
        throw new Error(`${ap}: [body_shape.acg.weight.generation] 低尾+高尾概率需 <= 1`)
      }
    }
    if (a.weight.growth) validateFeatureGrowth(a.weight.growth, ap, 'weight', ['weight'])
  }
  if (a.body_fat) {
    const fb = a.body_fat.fallback
    if (!fb) throw new Error(`${ap}: [body_shape.acg.body_fat] 缺少 fallback 段（定型基准体脂率）`)
    if (!isNum(fb.定型基准体脂率) || !(fb.定型基准体脂率 > 0)) {
      throw new Error(`${ap}: [body_shape.acg.body_fat.fallback] 定型基准体脂率 必须 > 0`)
    }
    const g = a.body_fat.generation
    if (g) {
      const classes = g.classes
      if (!Array.isArray(classes) || classes.length === 0) {
        throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 必须是非空数组`)
      }
      let sum = 0
      for (const c of classes) {
        if (!c || typeof c !== 'object' || Array.isArray(c)) {
          throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 条目必须是表`)
        }
        for (const key of ['weight', 'mean', 'sd', 'min', 'max']) {
          if (!isNum(c[key])) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes.${key} 必须是有限数字`)
        }
        if (!(c.weight >= 0)) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes.weight 必须 ≥ 0`)
        if (!(c.sd > 0)) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes.sd 必须 > 0`)
        if (!(c.min < c.max)) throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 需 min < max`)
        sum += c.weight
      }
      if (Math.abs(sum - 1) > 1e-3) {
        throw new Error(`${ap}: [body_shape.acg.body_fat.generation] classes 权重之和必须 ≈ 1`)
      }
    }
    if (a.body_fat.growth) validateFeatureGrowth(a.body_fat.growth, ap, 'body_fat', ['body_fat'])
  }
  if (a.shoulder) {
    validateShoulder(a.shoulder, ap)
    const g = a.shoulder.generation
    if (g && (!isNum(g.height_bar) || !isNum(g.height_coef))) {
      throw new Error(`${ap}: [body_shape.acg.shoulder.generation] height_bar/height_coef 必须是有限数字`)
    }
  }
  if (a.circumference) {
    validateCircumference(a.circumference, ap)
    const classes = a.circumference.generation?.cup_classes
    if (classes !== undefined) {
      if (!Array.isArray(classes) || classes.length === 0) {
        throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 必须是非空数组`)
      }
      let sum = 0
      for (const c of classes) {
        if (!c || typeof c !== 'object' || Array.isArray(c)) {
          throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 条目必须是表`)
        }
        for (const key of ['weight', 'mean', 'sd', 'min', 'max']) {
          if (!isNum(c[key])) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes.${key} 必须是有限数字`)
        }
        if (!(c.weight >= 0)) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes.weight 必须 ≥ 0`)
        if (!(c.sd > 0)) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes.sd 必须 > 0`)
        if (!(c.min < c.max)) throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 需 min < max`)
        sum += c.weight
      }
      if (Math.abs(sum - 1) > 1e-3) {
        throw new Error(`${ap}: [body_shape.acg.circumference.generation] cup_classes 权重之和必须 ≈ 1`)
      }
    }
  }
  if (a.leg) validateLeg(a.leg, ap)
  if (a.timing) {
    const t = a.timing
    if (!t || typeof t !== 'object' || Array.isArray(t)) {
      throw new Error(`${ap}: [body_shape.acg.timing] 必须是表`)
    }
    for (const key of ['global_offsets', 'bust_hip_offsets'] as const) {
      const arr = t[key]
      if (!Array.isArray(arr) || arr.length === 0) {
        throw new Error(`${ap}: [body_shape.acg.timing] ${key} 必须是非空数组`)
      }
      let sum = 0
      for (const o of arr) {
        if (!o || typeof o !== 'object' || Array.isArray(o) || !isNum(o.weight) || o.weight < 0 || !isNum(o.value) || o.value < 0) {
          throw new Error(`${ap}: [body_shape.acg.timing] ${key} 条目需含 weight≥0/value≥0`)
        }
        sum += o.weight
      }
      if (Math.abs(sum - 1) > 1e-3) {
        throw new Error(`${ap}: [body_shape.acg.timing] ${key} 权重之和必须 ≈ 1`)
      }
    }
    for (const [key, maxKey] of [['global_offsets', 'max_global'], ['bust_hip_offsets', 'max_bust_hip']] as const) {
      const max = t[maxKey]
      if (max !== undefined && (!isNum(max) || max < 0)) {
        throw new Error(`${ap}: [body_shape.acg.timing] ${maxKey} 必须是 ≥ 0 的有限数字`)
      }
      if (max !== undefined) {
        for (const o of t[key]) {
          if (o.value > max + 1e-9) {
            throw new Error(`${ap}: [body_shape.acg.timing] ${key} 的 value 需 ≤ ${maxKey}(${max})`)
          }
        }
      }
    }
  }
  if (a.archetypes) {
    if (typeof a.archetypes !== 'object' || Array.isArray(a.archetypes)) {
      throw new Error(`${ap}: [body_shape.acg.archetypes] 必须是表`)
    }
    const allowed: Record<string, string[]> = {
      height: ['萝莉', '娇小', '标准下', '标准上', '高挑', '极高'],
      bfp: ['纤细', '标准', '丰满'],
      bust: ['绝壁', '超贫乳', '贫乳', '偏小', '标准', '偏大', '巨乳', '爆乳', '超爆乳'],
      cup: ['绝壁', '超贫乳', '贫乳', '偏小', '标准', '偏大', '巨乳', '爆乳', '超爆乳'],
      hip: ['稚臀', '小臀', '娇小的臀部', '紧致的翘臀', '匀称的翘臀', '圆润的翘臀', '结实的肉臀', '柔软的肉臀', '结实的肥臀', '软弹的肥臀', '柔软的肥臀', '夸张的肥臀', '圆滚滚的结实巨臀', '棉花般的柔软巨臀', '沉甸甸的夸张巨臀'],
      proj: ['平臀', '标准', '翘臀'],
      thigh: ['细腿', '标准', '肉腿'],
    }
    const archAllowedKeys = new Set(['weight', 'examples', 'bias', 'optional', 'global_offset', 'chest_offset'])
    const optionalAllowedKeys = new Set(['name', 'probability', 'bias'])
    const validateBias = (bias: any, label: string): void => {
      if (bias === undefined) return
      if (!bias || typeof bias !== 'object' || Array.isArray(bias)) {
        throw new Error(`${label} 必须是表`)
      }
      for (const [dim, weights] of Object.entries(bias as Record<string, any>)) {
        if (!allowed[dim]) throw new Error(`${label} 非法维度 '${dim}'（允许：${Object.keys(allowed).join('/')}）`)
        if (!weights || typeof weights !== 'object' || Array.isArray(weights)) {
          throw new Error(`${label}.${dim} 必须是表`)
        }
        let hasPositive = false
        for (const [cls, w] of Object.entries(weights as Record<string, any>)) {
          if (!allowed[dim].includes(cls)) {
            throw new Error(`${label}.${dim} 非法类 '${cls}'（允许：${allowed[dim].join('/')}）`)
          }
          if (!isNum(w) || w < 0) throw new Error(`${label}.${dim}.${cls} 权重必须 ≥0 数字`)
          if (w > 0) hasPositive = true
        }
        if (!hasPositive) throw new Error(`${label}.${dim} 至少一个权重 > 0`)
      }
    }
    let sum = 0
    for (const [name, arch] of Object.entries(a.archetypes as Record<string, any>)) {
      if (!arch || typeof arch !== 'object' || Array.isArray(arch)) {
        throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] 必须是表`)
      }
      for (const key of Object.keys(arch)) {
        if (!archAllowedKeys.has(key)) {
          throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] 未知字段 '${key}'（旧 height/bfp/cup/hip/proj/thigh 已改为 bias）`)
        }
      }
      if (!isNum(arch.weight) || arch.weight < 0) {
        throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] weight 必须 ≥ 0`)
      }
      sum += arch.weight
      if (arch.examples !== undefined) {
        if (!Array.isArray(arch.examples) || arch.examples.some((x: any) => typeof x !== 'string')) {
          throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] examples 必须是字符串数组`)
        }
      }
      validateBias(arch.bias, `${ap}: [body_shape.acg.archetypes.${name}.bias]`)
      if (arch.optional !== undefined) {
        if (!Array.isArray(arch.optional)) {
          throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional] 必须是数组`)
        }
        for (const [i, opt] of arch.optional.entries()) {
          if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] 必须是表`)
          }
          for (const key of Object.keys(opt)) {
            if (!optionalAllowedKeys.has(key)) {
              throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] 未知字段 '${key}'`)
            }
          }
          if (typeof opt.name !== 'string' || !opt.name) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] name 必须是非空字符串`)
          }
          if (!isNum(opt.probability) || opt.probability < 0 || opt.probability > 1) {
            throw new Error(`${ap}: [body_shape.acg.archetypes.${name}.optional[${i}]] probability 必须在 0–1`)
          }
          validateBias(opt.bias, `${ap}: [body_shape.acg.archetypes.${name}.optional[${i}].bias]`)
        }
      }
      for (const key of ['global_offset', 'chest_offset'] as const) {
        if (arch[key] !== undefined && (!isNum(arch[key]) || arch[key] < 0)) {
          throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] ${key} 必须 ≥ 0`)
        }
      }
      if (arch.chest_offset !== undefined && isNum(a.timing?.max_bust_hip) && arch.chest_offset > a.timing.max_bust_hip) {
        throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] chest_offset 需 ≤ max_bust_hip`)
      }
      if (arch.global_offset !== undefined && isNum(a.timing?.max_global) && arch.global_offset > a.timing.max_global) {
        throw new Error(`${ap}: [body_shape.acg.archetypes.${name}] global_offset 需 ≤ max_global`)
      }
    }
    if (Math.abs(sum - 1) > 1e-3) {
      throw new Error(`${ap}: [body_shape.acg.archetypes] 权重之和必须 ≈ 1`)
    }
  }
  if (a.archetypes_enabled === true && !a.archetypes) {
    throw new Error(`${ap}: archetypes_enabled=true 但缺少 [body_shape.acg.archetypes]`)
  }
}
