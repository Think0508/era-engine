// 注释：阴茎随机生成 + 年龄成长投影（纯函数，零 core/entity 依赖）。
//
// 生成：一次抽初始量（成年潜在长度/围度、kL、kC、A_max、持久度、恢复力）；儿童/成人共用同一套采样。
// 成长：当前尺寸 = 成年潜在值 × 年龄因子；kL/kC/A_max 不随年龄改变；硬度不缩放。
// 年龄因子以 age_mature（默认 16）为 1.0 归一；0–1 岁按 age_start（1）计。

import type {
  BodyFatGenerationDef,
  FeatureGrowthDef,
  HeightGenerationDef,
  LegGenerationDef,
  PenisGenerationDef,
  ShoulderGenerationDef,
  VaginaGenerationDef,
  WeightGenerationDef,
} from './types'
import { ATTR } from '../../core/entity-utils'
import type { FeatureStateModel } from './formula'
import { flaccidFromReference } from './formula'

export type Rng = () => number
export type HardnessGroup = 'main_body' | 'main_tail_low' | 'main_tail_high' | 'exception'

// 注释：ACG 有效年龄 = base.年龄 + 发育偏移（全身）+ 胸臀偏移（仅 cup/hip）；clamp 1–16。
// 写实/男性不读偏移，直接用 base.年龄。阴道不调用本函数（沿用既定 12 岁模型）。
export type AgeChannel = 'height' | 'weight' | 'body_fat' | 'shoulder' | 'under' | 'cup' | 'waist' | 'hip' | 'thigh' | 'leg'

// 注释：纯年龄→有效年龄变换；effectiveAgeFor 负责从 char 读原始年龄，本函数不读实体。
export function effectiveAgeOf(
  age: number | null,
  char: any,
  mode?: '写实' | 'ACG',
  channel?: AgeChannel,
): number | null {
  if (mode !== 'ACG' || age === null) return age
  const g = char?.body_shape?.发育偏移
  const b = char?.body_shape?.胸臀偏移
  const global = typeof g === 'number' && Number.isFinite(g) ? Math.max(0, g) : 0
  const bustHip = typeof b === 'number' && Number.isFinite(b) ? Math.max(0, b) : 0
  const extra = channel === 'cup' || channel === 'hip' ? bustHip : 0
  return Math.min(16, Math.max(1, age + global + extra))
}

export function effectiveAgeFor(char: any, mode?: '写实' | 'ACG', channel?: AgeChannel): number | null {
  const raw = char?.base?.[ATTR.AGE] ?? char?.base?.age
  const age = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  return effectiveAgeOf(age, char, mode, channel)
}

export interface GeneratedPenis {
  定型基准长度: number
  定型基准围度: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子长度: number
  成长因子围度: number
  常态勃起长度: number
  常态勃起围度: number
  疲软长度: number
  疲软围度: number
  长度膨胀系数: number
  围度膨胀系数: number
  最大硬度: number
  持久度: number
  恢复力: number
  硬度组: HardnessGroup
  抽样人群: string
}

export interface GeneratePenisOptions {
  age?: number | null
  population?: string
  tail_mode?: boolean
  tail_prob?: number
}

// 注释：女性阴道生成结果（定型基准 + 当前静息/兴奋；状态由调用方按 静息/兴奋 取当前）。
export interface GeneratedVagina {
  定型基准静息深度: number
  定型基准静息腔径: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子深度: number
  成长因子宽度: number
  当前静息深度: number
  当前静息腔径: number
  兴奋深度: number
  内段静息腔径: number
  内段兴奋腔径: number
  外段静息腔径: number
  外段兴奋腔径: number
  深度膨胀系数: number
  内段膨胀系数: number
  外段收缩系数: number
}

export interface GenerateVaginaOptions {
  age?: number | null
}

export function uniform(min: number, max: number, rng: Rng): number {
  return min + (max - min) * rng()
}

function gaussian(rng: Rng): number {
  const u1 = Math.max(rng(), 1e-12)
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

export function truncatedNormal(mean: number, sd: number, min: number, max: number, rng: Rng): number {
  for (let i = 0; i < 1000; i++) {
    const x = mean + sd * gaussian(rng)
    if (x >= min && x <= max) return x
  }
  return Math.min(max, Math.max(min, mean))
}

export function weightedChoice(weights: Record<string, number>, rng: Rng): string {
  const entries = Object.entries(weights)
  if (entries.length === 0) throw new Error('weightedChoice: 空权重表')
  let sum = 0
  for (const [, w] of entries) sum += w
  if (!(sum > 0)) return entries[0][0]
  let r = rng() * sum
  for (const [name, w] of entries) {
    r -= w
    if (r <= 0) return name
  }
  return entries[entries.length - 1][0]
}

// 单表因子：整数年龄取表值，小数年龄在相邻整数间线性插值；>= mature 取 1.0。
export function factorAt(age: number, start: number, mature: number, factors: Record<string, number>): number {
  if (age >= mature) return 1
  const a = Math.max(start, age)
  const lo = Math.floor(a)
  const hi = Math.min(Math.ceil(mature), Math.ceil(a))
  const fLo = factors[String(lo)] ?? 1
  const fHi = factors[String(hi)] ?? fLo
  if (hi === lo) return fLo
  return fLo + (fHi - fLo) * (a - lo)
}

// 通用成长因子：成年/缺失 → 1；儿童按该 feature 的 factors[channel] 插值。
export function growthFactor(
  age: number | null | undefined,
  growth: FeatureGrowthDef | undefined,
  channel: string,
): number {
  if (!growth) return 1
  if (age === null || age === undefined || !Number.isFinite(age)) return 1
  if (age >= growth.age_mature) return 1
  const a = Math.max(growth.age_start, age)
  const table = growth.factors[channel] ?? growth.factors.depth
  if (!table) return 1
  return factorAt(a, growth.age_start, growth.age_mature, table)
}

// 显式阶段：成人=基准值（因子 1）；儿童=定型基准 × 因子。每 feature 自己判定。
export function growthStage(
  age: number | null | undefined,
  growth: FeatureGrowthDef | undefined,
): '成人' | '儿童' {
  if (!growth) return '成人'
  if (age === null || age === undefined || !Number.isFinite(age)) return '成人'
  if (age >= growth.age_mature) return '成人'
  return '儿童'
}

export function ageFactors(
  age: number | null | undefined,
  growth: FeatureGrowthDef | undefined,
): { length: number; girth: number } {
  return {
    length: growthFactor(age, growth, 'length'),
    girth: growthFactor(age, growth, 'girth'),
  }
}

export function vaginaAgeFactors(
  age: number | null | undefined,
  growth: FeatureGrowthDef | undefined,
): { depth: number; width: number } {
  return {
    depth: growthFactor(age, growth, 'depth'),
    width: growthFactor(age, growth, 'width'),
  }
}

function sampleDimension(
  mean: number,
  sd: number,
  bounds: [number, number],
  tailMode: boolean,
  tailProb: number,
  lowTail: [number, number],
  highTail: [number, number],
  rng: Rng,
): number {
  if (tailMode) {
    const u = rng()
    if (u < tailProb) return uniform(lowTail[0], lowTail[1], rng)
    if (u < 2 * tailProb) return uniform(highTail[0], highTail[1], rng)
  }
  return truncatedNormal(mean, sd, bounds[0], bounds[1], rng)
}

function sampleCoefficient(c: any, rng: Rng): number {
  const u = rng()
  if (u < c.low.weight) return uniform(c.low.min, c.low.max, rng)
  if (u < c.low.weight + c.high.weight) return uniform(c.high.min, c.high.max, rng)
  return truncatedNormal(c.main.mean, c.main.sd, c.main.min, c.main.max, rng)
}

function sampleHardness(h: any, rng: Rng): { value: number; group: HardnessGroup } {
  const u = rng()
  if (u < h.p_exception) {
    return { value: uniform(h.exception.min, h.exception.max, rng), group: 'exception' }
  }
  if (u < h.p_exception + h.p_low_tail) {
    return { value: uniform(h.low_tail.min, h.low_tail.max, rng), group: 'main_tail_low' }
  }
  if (u < h.p_exception + h.p_low_tail + h.p_high_tail) {
    return { value: uniform(h.high_tail.min, h.high_tail.max, rng), group: 'main_tail_high' }
  }
  return {
    value: truncatedNormal(h.main.mean, h.main.sd, h.main.min, h.main.max, rng),
    group: 'main_body',
  }
}

// 注释：持久度/恢复力是 0–100 的有界性功能特征；不进入任何 growth.factors 通道，
// 因此从出生/生成起就是 authored 值，年龄成长不改变它们。
function sampleTrait(t: { mean: number; sd: number; min: number; max: number } | undefined, rng: Rng): number {
  if (!t) return 50
  return truncatedNormal(t.mean, t.sd, t.min, t.max, rng)
}

export function samplePenis(
  gen: PenisGenerationDef,
  model: FeatureStateModel,
  growth: FeatureGrowthDef | undefined,
  options: GeneratePenisOptions = {},
  rng: Rng = Math.random,
): GeneratedPenis {
  let popName: string
  if (options.population !== undefined) {
    if (!gen.populations[options.population]) throw new Error(`未知人群 '${options.population}'`)
    popName = options.population
  } else {
    popName = weightedChoice(gen.population_weights, rng)
  }
  const pop = gen.populations[popName]
  const tailMode = options.tail_mode ?? gen.tail_mode
  const tailProb = options.tail_prob ?? gen.tail_prob
  const L83 = sampleDimension(pop.length_mean, pop.length_sd, gen.length_bounds, tailMode, tailProb, gen.length_tail_low, gen.length_tail_high, rng)
  const C83 = sampleDimension(pop.girth_mean, pop.girth_sd, gen.girth_bounds, tailMode, tailProb, gen.girth_tail_low, gen.girth_tail_high, rng)
  const kL = sampleCoefficient(gen.kL, rng)
  const kC = sampleCoefficient(gen.kC, rng)
  const h = sampleHardness(gen.hardness, rng)
  const stamina = sampleTrait(gen.traits?.持久度, rng)
  const recovery = sampleTrait(gen.traits?.恢复力, rng)

  const age = typeof options.age === 'number' && Number.isFinite(options.age) ? options.age : null
  const f = ageFactors(age, growth)
  const stage = growthStage(age, growth)
  const scaledL = L83 * f.length
  const scaledC = C83 * f.girth
  return {
    定型基准长度: L83,
    定型基准围度: C83,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子长度: f.length,
    成长因子围度: f.girth,
    常态勃起长度: scaledL,
    常态勃起围度: scaledC,
    疲软长度: flaccidFromReference(scaledL, kL, model.length, model),
    疲软围度: flaccidFromReference(scaledC, kC, model.girth, model),
    长度膨胀系数: kL,
    围度膨胀系数: kC,
    最大硬度: h.value,
    硬度组: h.group,
    抽样人群: popName,
    持久度: stamina,
    恢复力: recovery,
  }
}

// 注释：女性阴道生成——抽成年潜在静息值 + 三系数；按 age 给出当前静息/兴奋。
export function sampleVagina(
  gen: VaginaGenerationDef,
  growth: FeatureGrowthDef | undefined,
  ratios: { inner: number; outer: number },
  options: GenerateVaginaOptions = {},
  rng: Rng = Math.random,
): GeneratedVagina {
  const D0 = gen.depth_tail && rng() < (gen.depth_tail_prob ?? 0)
    ? uniform(gen.depth_tail.min, gen.depth_tail.max, rng)
    : truncatedNormal(gen.depth_mean, gen.depth_sd, gen.depth_bounds[0], gen.depth_bounds[1], rng)
  const W0 = gen.cavity_tail && rng() < (gen.cavity_tail_prob ?? 0)
    ? uniform(gen.cavity_tail.min, gen.cavity_tail.max, rng)
    : truncatedNormal(gen.cavity_mean, gen.cavity_sd, gen.cavity_bounds[0], gen.cavity_bounds[1], rng)
  const kD = rng() < gen.depth_k_tail_prob
    ? uniform(gen.depth_k_tail.min, gen.depth_k_tail.max, rng)
    : truncatedNormal(gen.depth_k_main.mean, gen.depth_k_main.sd, gen.depth_k_main.min, gen.depth_k_main.max, rng)
  const kInner = gen.inner_k_tail && rng() < (gen.inner_k_tail_prob ?? 0)
    ? uniform(gen.inner_k_tail.min, gen.inner_k_tail.max, rng)
    : truncatedNormal(gen.inner_k.mean, gen.inner_k.sd, gen.inner_k.min, gen.inner_k.max, rng)
  const kOuter = gen.outer_k_tail && rng() < (gen.outer_k_tail_prob ?? 0)
    ? uniform(gen.outer_k_tail.min, gen.outer_k_tail.max, rng)
    : uniform(gen.outer_k.min, gen.outer_k.max, rng)

  const age = typeof options.age === 'number' && Number.isFinite(options.age) ? options.age : null
  const f = vaginaAgeFactors(age, growth)
  const stage = growthStage(age, growth)
  const currentD = D0 * f.depth
  const currentW = W0 * f.width
  return {
    定型基准静息深度: D0,
    定型基准静息腔径: W0,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子深度: f.depth,
    成长因子宽度: f.width,
    当前静息深度: currentD,
    当前静息腔径: currentW,
    兴奋深度: currentD * kD,
    内段静息腔径: currentW * ratios.inner,
    内段兴奋腔径: currentW * ratios.inner * kInner,
    外段静息腔径: currentW * ratios.outer,
    外段兴奋腔径: currentW * ratios.outer * kOuter,
    深度膨胀系数: kD,
    内段膨胀系数: kInner,
    外段收缩系数: kOuter,
  }
}

// 注释：四量通用——主体 + 低/高尾。尾部概率默认 tail_prob；可用 low_tail_prob/high_tail_prob
// 覆盖（男性不对称：身高 6/4、体重 5/7、肩宽 6/7、体脂 9/9）；女性不填 → 保持原 5/5。
interface TailedGen {
  main_mean: number
  main_sd: number
  main_bounds: [number, number]
  tail_prob: number
  low_tail_prob?: number
  high_tail_prob?: number
  low_tail: [number, number]
  high_tail: [number, number]
}

export function sampleTailed(gen: TailedGen, rng: Rng): number {
  const lowP = gen.low_tail_prob ?? gen.tail_prob
  const highP = gen.high_tail_prob ?? gen.tail_prob
  const u = rng()
  if (u < lowP) return uniform(gen.low_tail[0], gen.low_tail[1], rng)
  if (u < lowP + highP) return uniform(gen.high_tail[0], gen.high_tail[1], rng)
  return truncatedNormal(gen.main_mean, gen.main_sd, gen.main_bounds[0], gen.main_bounds[1], rng)
}

// 注释：身高——主体 + 低/高尾（女性 5/5；男性 6/4）。
export function sampleHeight(gen: HeightGenerationDef, rng: Rng = Math.random): number {
  return sampleTailed(gen, rng)
}

// 注释：体重——主体 + 低/高尾（女性 5/5；男性 5/7）；不耦合身高/BMI。
export function sampleWeight(gen: WeightGenerationDef, rng: Rng = Math.random): number {
  return sampleTailed(gen, rng)
}

// 注释：体脂率——主体 + 低/高尾（女性 5/5；男性 9/9）；不耦合身高/体重。
export function sampleBodyFat(gen: BodyFatGenerationDef, rng: Rng = Math.random): number {
  return sampleTailed(gen, rng)
}

// 注释：肩宽——主体 + 低/高尾（女性 5/5；男性 6/7）；不读身高。
export function sampleShoulder(gen: ShoulderGenerationDef, rng: Rng = Math.random): number {
  return sampleTailed(gen, rng)
}

// 注释：女性腿长——身高锚点 × 腿身比（D_leg 出生定）；主体 clamp + 5% 高尾（ACG 大长腿）。
// R_leg = ratio_base + beta_h×(H−height_bar) + d_coef×D_leg + N(0,ratio_sd²)。
export function sampleLeg(
  gen: LegGenerationDef,
  height: number,
  rng: Rng = Math.random,
): { leg: number; ratio: number } {
  if (rng() < gen.high_tail_prob) {
    const ratio = uniform(gen.high_tail[0], gen.high_tail[1], rng)
    return { leg: height * ratio, ratio }
  }
  const d = truncatedNormal(0, gen.d_sd, gen.d_bounds[0], gen.d_bounds[1], rng)
  const raw = gen.ratio_base
    + gen.beta_h * (height - gen.height_bar)
    + gen.d_coef * d
    + truncatedNormal(0, gen.ratio_sd, -6 * gen.ratio_sd, 6 * gen.ratio_sd, rng)
  const ratio = Math.min(gen.ratio_bounds[1], Math.max(gen.ratio_bounds[0], raw))
  return { leg: height * ratio, ratio }
}
