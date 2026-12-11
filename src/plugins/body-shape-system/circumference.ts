// 注释：女性围度生成模块（独立算法库）——成人生成 + 儿童因子派生 + 存储/指标。
//
// 成人：输入四量定型基准（身高/体重/体脂率/肩宽）→ D 因子 → 下胸围/罩杯差/胸围/腰围/臀围/大腿围/臀凸比
//   （含低 FM 补偿、ACG 极值尾部、胸>下胸 / 腰<臀 / 大腿<臀 联合约束、BMI 拒绝标记）。
// 儿童：当前 = 定型基准 × 年龄因子（下胸围/罩杯差分别有因子；胸围=下胸当前+罩杯当前；臀凸比无成长）。
// 本模块是胸/臀数值的唯一 canonical 来源；旧 body_shape.胸围/臀围 静态字段已删除。
// ACG 模式：cup/hip 可用有效年龄（胸臀偏移）；其余通道用全身有效年龄。

import type {
  BodyShapeCircumferenceFallbackDef,
  CircumferenceChildDef,
  CircumferenceDFactorDef,
  CircumferenceGenerationDef,
} from './types'
import { errorReporter } from '../../core/error-reporter'
import type { GrowthPolicyConfig } from './growth-policy'
import { invertCurrent, projectFeature } from './growth-policy'
import { effectiveAgeFor, growthStage, truncatedNormal, uniform, type Rng } from './generate'

const PAYLOAD = 'body_shape'
const SECTION = '围度'
const ADULT_KEY = '定型基准'

export const CIR_FIELDS = ['下胸围', '罩杯差', '腰围', '臀围', '大腿围', '臀凸比'] as const
export type CircumferenceField = typeof CIR_FIELDS[number]
// 当前值可读的字段：存储字段 + 派生胸围。
export type CircumferenceCurrentField = CircumferenceField | '胸围'

const CHILD_FIELDS = ['under', 'cup', 'waist', 'hip', 'thigh'] as const
type ChildField = typeof CHILD_FIELDS[number]

export interface CircumferenceRuntime {
  sexValue: number
  mode?: 'ACG'
  fallback: BodyShapeCircumferenceFallbackDef
  generation?: CircumferenceGenerationDef
  d?: CircumferenceDFactorDef
  child?: CircumferenceChildDef
  growthPolicy: GrowthPolicyConfig
}

export interface CircumferenceInputs {
  height: number                // 定型基准身高 cm
  weight: number                // 定型基准体重 kg
  bfpPercent: number            // 定型基准体脂率（%）
  shoulder: number              // 定型基准肩宽 cm
}

export interface CircumferenceBase {
  下胸围: number
  罩杯差: number
  腰围: number
  臀围: number
  大腿围: number
  臀凸比: number
}

export interface CircumferencePart {
  基准: number
  当前: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子: number
}

export interface CircumferenceMetrics {
  年龄: number | null
  下胸围: CircumferencePart
  罩杯差: CircumferencePart
  胸围: CircumferencePart
  腰围: CircumferencePart
  臀围: CircumferencePart
  大腿围: CircumferencePart
  臀凸比: number
}

export interface GeneratedCircumference {
  年龄: number | null
  下胸围: number
  罩杯差: number
  胸围: number
  腰围: number
  臀围: number
  大腿围: number
  臀凸比: number
  rejected?: 'bmi' | 'constraints'
}

export interface GenerateCircumferenceOptions {
  age?: number | null
  rng?: Rng
}

const warned = new Set<string>()

function warnOnce(char: any, msg: string): void {
  const key = `${char?.id}:${msg}`
  if (warned.has(key)) return
  warned.add(key)
  errorReporter.report({
    source: 'body-shape-system',
    severity: 'warning',
    message: `角色 '${char?.id}' 围度数据：${msg}`,
  })
}

export function clearCircumferenceWarnings(): void {
  warned.clear()
}

const isNum = (v: any): boolean => typeof v === 'number' && Number.isFinite(v)

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

function stdNormal(rng: Rng): number {
  return truncatedNormal(0, 1, -6, 6, rng)
}

function noise(sd: number, rng: Rng): number {
  return truncatedNormal(0, sd, -6 * sd, 6 * sd, rng)
}

export function isApplicable(char: any, r: CircumferenceRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function readAge(char: any, r: CircumferenceRuntime): number | null {
  return effectiveAgeFor(char, r.mode, 'under')
}

function legalValue(field: CircumferenceField, v: any): boolean {
  if (!isNum(v)) return false
  if (field === '罩杯差') return v >= 0
  return v > 0
}

function fallbackBase(r: CircumferenceRuntime): CircumferenceBase {
  const f = r.fallback
  return {
    下胸围: f.下胸围,
    罩杯差: f.罩杯差,
    腰围: f.腰围,
    臀围: f.臀围,
    大腿围: f.大腿围,
    臀凸比: f.臀凸比,
  }
}

function readAuthored(char: any): any | null {
  const sec = char?.[PAYLOAD]?.[SECTION]
  if (!sec || typeof sec !== 'object' || Array.isArray(sec)) return null
  const base = sec[ADULT_KEY]
  return base && typeof base === 'object' && !Array.isArray(base) ? base : null
}

export function writeBase(char: any, base: CircumferenceBase): void {
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  if (!char[PAYLOAD][SECTION] || typeof char[PAYLOAD][SECTION] !== 'object') char[PAYLOAD][SECTION] = {}
  char[PAYLOAD][SECTION][ADULT_KEY] = {
    下胸围: base.下胸围,
    罩杯差: base.罩杯差,
    腰围: base.腰围,
    臀围: base.臀围,
    大腿围: base.大腿围,
    臀凸比: base.臀凸比,
  }
}

// 懒物化：缺/非法字段 → fallback（写回完整定型基准）。
export function reconcile(char: any, r: CircumferenceRuntime): boolean {
  if (!isApplicable(char, r)) return false
  const raw = readAuthored(char)
  const fb = fallbackBase(r)
  const out = { ...fb }
  let changed = raw === null
  if (raw) {
    for (const field of CIR_FIELDS) {
      if (legalValue(field, raw[field])) out[field] = raw[field]
      else changed = true
    }
  }
  if (changed) writeBase(char, out)
  return changed
}

export function getBase(char: any, r: CircumferenceRuntime): CircumferenceBase | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const raw = readAuthored(char)
  if (!raw) return fallbackBase(r)
  const out = fallbackBase(r)
  for (const field of CIR_FIELDS) {
    if (legalValue(field, raw[field])) out[field] = raw[field]
  }
  return out
}

function childGrowth(r: CircumferenceRuntime, field: ChildField) {
  return r.child?.[field]
}

function partOf(
  char: any,
  field: ChildField,
  age: number | null,
  base: number,
  r: CircumferenceRuntime,
  ageOverride?: number | null,
): CircumferencePart {
  const growth = childGrowth(r, field)
  const p = projectFeature(char, r.mode, growth, field, base, r.growthPolicy, ageOverride)
  const stage = growthStage(age, growth)
  return {
    基准: base,
    当前: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
  }
}

export function getMetrics(char: any, r: CircumferenceRuntime, ageOverride?: number | null): CircumferenceMetrics | null {
  if (!isApplicable(char, r)) return null
  const base = getBase(char, r)
  if (!base) return null
  const age = ageOverride !== undefined ? ageOverride : readAge(char, r)
  // ACG：胸/臀可吃额外早熟偏移；其余通道用全身有效年龄。
  const ageCup = ageOverride !== undefined ? ageOverride : effectiveAgeFor(char, r.mode, 'cup')
  const ageHip = ageOverride !== undefined ? ageOverride : effectiveAgeFor(char, r.mode, 'hip')
  const under = partOf(char, 'under', age, base.下胸围, r, ageOverride)
  const cup = partOf(char, 'cup', ageCup, base.罩杯差, r, ageOverride)
  const waist = partOf(char, 'waist', age, base.腰围, r, ageOverride)
  const hip = partOf(char, 'hip', ageHip, base.臀围, r, ageOverride)
  const thigh = partOf(char, 'thigh', age, base.大腿围, r, ageOverride)
  const bustBase = base.下胸围 + base.罩杯差
  const bustCur = under.当前 + cup.当前
  const bust: CircumferencePart = {
    基准: bustBase,
    当前: bustCur,
    年龄: age,
    阶段: under.阶段,
    是否成年: under.是否成年,
    成长因子: bustBase > 0 ? bustCur / bustBase : 1,
  }
  return {
    年龄: age,
    下胸围: under,
    罩杯差: cup,
    胸围: bust,
    腰围: waist,
    臀围: hip,
    大腿围: thigh,
    臀凸比: base.臀凸比,
  }
}

export function getCurrent(char: any, field: CircumferenceCurrentField, r: CircumferenceRuntime): number | null {
  const m = getMetrics(char, r)
  if (!m) return null
  if (field === '臀凸比') return m.臀凸比
  return m[field].当前
}

export function getCurrentBase(char: any, field: CircumferenceCurrentField, r: CircumferenceRuntime): number | null {
  const m = getMetrics(char, r)
  if (!m) return null
  if (field === '臀凸比') return m.臀凸比
  return m[field].基准
}

export function getStage(char: any, field: CircumferenceCurrentField, r: CircumferenceRuntime): '成人' | '儿童' | null {
  const m = getMetrics(char, r)
  if (!m) return null
  if (field === '臀凸比') return '成人'
  return m[field].阶段
}

export function getAdult(char: any, field: CircumferenceCurrentField, r: CircumferenceRuntime): boolean | null {
  const m = getMetrics(char, r)
  if (!m) return null
  if (field === '臀凸比') return true
  return m[field].是否成年
}

// ============ 成人采样 ============

interface DValues {
  chest: number
  hip: number
  waist: number
  proj: number
  thighFlesh: number
  under: number
}

export function sampleD(d: CircumferenceDFactorDef, rng: Rng): DValues {
  const [lo, hi] = d.bounds
  const sd = d.sd
  const z1 = stdNormal(rng)
  const z2 = stdNormal(rng)
  const z3 = stdNormal(rng)
  const rHW = d.hip_waist_corr
  const rHP = d.hip_proj_corr
  const cHW = Math.sqrt(Math.max(1e-12, 1 - rHW * rHW))
  // r(waist,proj)=0 时的条件系数
  const c = (0 - rHW * rHP) / cHW
  const cHP = Math.sqrt(Math.max(0, 1 - rHP * rHP - c * c))
  const hip = clamp(sd * z1, lo, hi)
  const waist = clamp(sd * (rHW * z1 + cHW * z2), lo, hi)
  const proj = clamp(sd * (rHP * z1 + c * z2 + cHP * z3), lo, hi)
  const chest = clamp(sd * stdNormal(rng), lo, hi)
  const thighFlesh = clamp(
    d.thigh_flesh_sd * stdNormal(rng),
    d.thigh_flesh_bounds[0],
    d.thigh_flesh_bounds[1],
  )
  const under = clamp(
    d.under_sd * stdNormal(rng),
    d.under_bounds[0],
    d.under_bounds[1],
  )
  return { chest, hip, waist, proj, thighFlesh, under }
}

export function sampleUnder(
  g: CircumferenceGenerationDef, rng: Rng,
  dH: number, dS: number, dFM: number, dFFM: number, dUnder: number,
): number {
  if (rng() < g.under_low_tail_prob) {
    return uniform(g.under_low_tail[0], g.under_low_tail[1], rng)
  }
  const v = g.under_base
    + g.under_coef_h * dH + g.under_coef_s * dS
    + g.under_coef_fm * dFM + g.under_coef_ffm * dFFM
    + g.under_coef_d * dUnder + noise(g.under_noise_sd, rng)
  return clamp(v, g.under_main_bounds[0], g.under_main_bounds[1])
}

function sampleCup(
  g: CircumferenceGenerationDef, rng: Rng,
  dFM: number, gammaChest: number, dChest: number,
): number {
  const u = rng()
  if (u < g.cup_zero_prob) return 0
  if (u < g.cup_zero_prob + g.cup_superflat_prob) {
    return uniform(g.cup_superflat_bounds[0], g.cup_superflat_bounds[1], rng)
  }
  if (u < g.cup_zero_prob + g.cup_superflat_prob + g.cup_high_tail_prob) {
    return uniform(g.cup_high_tail[0], g.cup_high_tail[1], rng)
  }
  const v = g.cup_base + g.cup_coef_fm * dFM + gammaChest * dChest + noise(g.cup_noise_sd, rng)
  return clamp(v, g.cup_bounds[0], g.cup_bounds[1])
}

// 注释：ACG 罩杯类混合采样（类内截断 + FM 修正 + clamp 回类区间）。
// classIndex：0 贫乳 / 1 普通 / 2 巨乳 / 3 爆乳（与 TOML cup_classes 顺序一致）；缺省按权重抽。
export function sampleCupClasses(
  g: CircumferenceGenerationDef, dFM: number, rng: Rng, classIndex?: number,
): number {
  const classes = g.cup_classes
  if (!classes || classes.length === 0) return NaN
  let cls: (typeof classes)[number]
  if (classIndex !== undefined && classes[classIndex]) {
    cls = classes[classIndex]
  } else {
    let r = rng()
    cls = classes[classes.length - 1]
    for (const c of classes) {
      r -= c.weight
      if (r <= 0) { cls = c; break }
    }
  }
  const v = truncatedNormal(cls.mean, cls.sd, cls.min, cls.max, rng)
    + (g.cup_coef_fm ?? 0) * dFM
  return Math.min(cls.max, Math.max(cls.min, v))
}

export function sampleWaist(
  g: CircumferenceGenerationDef, rng: Rng,
  dH: number, dS: number, dFM: number, dFFM: number, dWaist: number,
): number {
  const u = rng()
  if (u < g.waist_low_tail_prob) {
    return uniform(g.waist_low_tail[0], g.waist_low_tail[1], rng)
  }
  if (u < g.waist_low_tail_prob + g.waist_high_tail_prob) {
    return uniform(g.waist_high_tail[0], g.waist_high_tail[1], rng)
  }
  const v = g.waist_base
    + g.waist_coef_h * dH + g.waist_coef_s * dS
    + g.waist_coef_fm * dFM + g.waist_coef_ffm * dFFM
    + g.waist_coef_d * dWaist + noise(g.waist_noise_sd, rng)
  return clamp(v, g.waist_main_bounds[0], g.waist_main_bounds[1])
}

export function sampleHip(
  g: CircumferenceGenerationDef, rng: Rng,
  dH: number, dFM: number, dFFM: number, gammaHip: number, dHip: number,
): number {
  const u = rng()
  if (u < g.hip_low_tail_prob) {
    return uniform(g.hip_low_tail[0], g.hip_low_tail[1], rng)
  }
  if (u < g.hip_low_tail_prob + g.hip_high_tail_prob) {
    return uniform(g.hip_high_tail[0], g.hip_high_tail[1], rng)
  }
  const v = g.hip_base
    + g.hip_coef_h * dH + g.hip_coef_fm * dFM + g.hip_coef_ffm * dFFM
    + gammaHip * dHip + noise(g.hip_noise_sd, rng)
  return clamp(v, g.hip_main_bounds[0], g.hip_main_bounds[1])
}

export function sampleThigh(
  g: CircumferenceGenerationDef, rng: Rng,
  dFM: number, dFFM: number, hip: number, dHip: number, dFlesh: number,
): number {
  const u = rng()
  if (u < g.thigh_low_tail_prob) {
    return uniform(g.thigh_low_tail[0], g.thigh_low_tail[1], rng)
  }
  if (u < g.thigh_low_tail_prob + g.thigh_high_tail_prob) {
    return uniform(g.thigh_high_tail[0], g.thigh_high_tail[1], rng)
  }
  const link = dHip > 1 ? g.thigh_link_high : dHip < -1 ? g.thigh_link_low : g.thigh_link
  const v = g.thigh_base
    + link * (hip - g.hip_base)
    + g.thigh_flesh * dFlesh
    + g.thigh_coef_fm * dFM + g.thigh_coef_ffm * dFFM
    + noise(g.thigh_noise_sd, rng)
  return clamp(v, g.thigh_main_bounds[0], g.thigh_main_bounds[1])
}

export function sampleProj(g: CircumferenceGenerationDef, rng: Rng, dProj: number): number {
  const u = rng()
  if (u < g.proj_high_tail_prob) {
    return uniform(g.proj_high_tail[0], g.proj_high_tail[1], rng)
  }
  const v = g.proj_base + g.proj_coef_d * dProj + noise(g.proj_noise_sd, rng)
  return clamp(v, g.proj_main_bounds[0], g.proj_main_bounds[1])
}

function adultBmi(inputs: CircumferenceInputs): number {
  return inputs.weight / Math.pow(inputs.height / 100, 2)
}

function generateAttempt(
  g: CircumferenceGenerationDef,
  d: CircumferenceDFactorDef,
  inputs: CircumferenceInputs,
  dH: number, dS: number, dFM: number, dFFM: number,
  rng: Rng,
): CircumferenceBase {
  const dd = sampleD(d, rng)
  // 低 FM 补偿：FM 低于中心时放大胸/臀 D 系数（上限 cap 倍）。
  const lowFmBonus = d.low_fm_lambda * Math.max(0, g.fm_bar - (inputs.weight * inputs.bfpPercent / 100))
  const gammaChest = Math.min(g.cup_coef_d * (1 + lowFmBonus), d.low_fm_cap * g.cup_coef_d)
  const gammaHip = Math.min(g.hip_coef_d * (1 + lowFmBonus), d.low_fm_cap * g.hip_coef_d)
  const under = sampleUnder(g, rng, dH, dS, dFM, dFFM, dd.under)
  const cup = sampleCup(g, rng, dFM, gammaChest, dd.chest)
  const waist = sampleWaist(g, rng, dH, dS, dFM, dFFM, dd.waist)
  const hip = sampleHip(g, rng, dH, dFM, dFFM, gammaHip, dd.hip)
  const thigh = sampleThigh(g, rng, dFM, dFFM, hip, dd.hip, dd.thighFlesh)
  const proj = sampleProj(g, rng, dd.proj)
  return { 下胸围: under, 罩杯差: cup, 腰围: waist, 臀围: hip, 大腿围: thigh, 臀凸比: proj }
}

export function generateCircumference(
  r: CircumferenceRuntime,
  inputs: CircumferenceInputs,
  options: GenerateCircumferenceOptions = {},
): GeneratedCircumference | null {
  const g = r.generation
  const d = r.d
  if (!g || !d) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: '[body-shape] 围度生成缺少 generation/d 配置，跳过',
    })
    return null
  }
  if (![inputs.height, inputs.weight, inputs.bfpPercent, inputs.shoulder].every(isNum)
    || !(inputs.height > 0 && inputs.weight > 0 && inputs.shoulder > 0)
    || inputs.bfpPercent < 0 || inputs.bfpPercent > 100) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: '[body-shape] 围度生成输入非法（身高/体重/体脂率/肩宽），跳过',
    })
    return null
  }
  const rng = options.rng ?? Math.random
  const age = options.age !== undefined ? options.age : null
  const bfp = inputs.bfpPercent / 100
  const FM = inputs.weight * bfp
  const FFM = inputs.weight - FM
  const dH = inputs.height - g.height_bar
  const dS = inputs.shoulder - g.shoulder_bar
  const dFM = FM - g.fm_bar
  const dFFM = FFM - g.ffm_bar
  const bmi = adultBmi(inputs)

  let last: CircumferenceBase | null = null
  let rejected: 'bmi' | 'constraints' | undefined
  const attempts = Math.max(1, Math.floor(g.max_attempts))
  for (let i = 0; i < attempts; i++) {
    const base = generateAttempt(g, d, inputs, dH, dS, dFM, dFFM, rng)
    last = base
    const bust = base.下胸围 + Math.max(base.罩杯差, 0)
    if (!(bust >= base.下胸围)) continue
    if (!(base.腰围 < base.臀围)) continue
    if (!(base.大腿围 < base.臀围)) continue
    // BMI<15 且腰>臀：重抽围度；成人绝对 BMI 超界只做拒绝标记（四量固定，由创建层决定）。
    if (bmi < 15 && base.腰围 >= base.臀围) continue
    last = base
    rejected = undefined
    break
  }
  if (!last) return null
  if (last.腰围 >= last.臀围 || last.大腿围 >= last.臀围 || (last.下胸围 + Math.max(last.罩杯差, 0)) < last.下胸围) {
    rejected = 'constraints'
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: `[body-shape] 围度联合约束重抽 ${attempts} 次仍失败，返回最近一次结果`,
    })
  } else if (bmi < 13 || bmi > 40) {
    rejected = 'bmi'
  }
  return {
    年龄: age,
    下胸围: last.下胸围,
    罩杯差: last.罩杯差,
    胸围: last.下胸围 + Math.max(last.罩杯差, 0),
    腰围: last.腰围,
    臀围: last.臀围,
    大腿围: last.大腿围,
    臀凸比: last.臀凸比,
    rejected,
  }
}

export function applyGenerated(char: any, generated: GeneratedCircumference): void {
  writeBase(char, {
    下胸围: generated.下胸围,
    罩杯差: generated.罩杯差,
    腰围: generated.腰围,
    臀围: generated.臀围,
    大腿围: generated.大腿围,
    臀凸比: generated.臀凸比,
  })
}

export function setBase(
  char: any,
  patch: Partial<CircumferenceBase>,
  r: CircumferenceRuntime,
): CircumferenceBase | null {
  if (!isApplicable(char, r)) return null
  const base = getBase(char, r)
  if (!base) return null
  const out = { ...base }
  for (const field of CIR_FIELDS) {
    const v = patch[field]
    if (v === undefined) continue
    if (!legalValue(field, v)) {
      warnOnce(char, `设置 ${field}=${String(v)} 非法，忽略`)
      return null
    }
    out[field] = v
  }
  writeBase(char, out)
  return out
}

export function setCurrent(
  char: any,
  patch: Partial<CircumferenceBase>,
  age: number | null,
  r: CircumferenceRuntime,
): CircumferenceBase | null {
  if (!isApplicable(char, r)) return null
  const base = getBase(char, r)
  if (!base) return null
  const out = { ...base }
  const pairs: [CircumferenceField, ChildField | null][] = [
    ['下胸围', 'under'],
    ['罩杯差', 'cup'],
    ['腰围', 'waist'],
    ['臀围', 'hip'],
    ['大腿围', 'thigh'],
    ['臀凸比', null],
  ]
  for (const [field, channel] of pairs) {
    const v = patch[field]
    if (v === undefined) continue
    if (!legalValue(field, v)) {
      warnOnce(char, `设置当前 ${field}=${String(v)} 非法，忽略`)
      return null
    }
    if (channel === null) {
      out[field] = v
      continue
    }
    const next = invertCurrent(char, r.mode, childGrowth(r, channel), channel, v, r.growthPolicy, age)
    if (next === null) {
      warnOnce(char, `当前成长模式/上限下无法把当前 ${field} 设为 ${String(v)}`)
      return null
    }
    out[field] = next
  }
  writeBase(char, out)
  return out
}

export function adjustBase(
  char: any,
  field: CircumferenceField,
  delta: number,
  r: CircumferenceRuntime,
): CircumferenceBase | null {
  if (!isApplicable(char, r)) return null
  if (!isNum(delta)) return null
  const base = getBase(char, r)
  if (!base) return null
  const next = base[field] + delta
  if (next <= 0) return null
  const out = { ...base, [field]: next }
  writeBase(char, out)
  return out
}
