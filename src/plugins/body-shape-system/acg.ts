// 注释：ACG 幻想女角色纯算法库（零 core/entity 依赖）。
//
// 生成：定型基准（16 岁标准）+ 发育偏移/胸臀偏移 + 可选人设先验。
//   体脂（软度轴）→ BMI → 体重；身高独立；肩宽条件于身高；围度读四量 + 强调轴；
//   腿长以身高为锚点。人设先验默认关闭；显式 { 人设 } 始终可用。
//   早熟 = 有效年龄提前（base.年龄 + 偏移，clamp 16），不延长增长期；见 generate.effectiveAgeFor。
// 人设是生成先验，不存储；本模块只返回生成值。
//
// 2026-11 v2.2：人设偏置用「区间类权重乘数」；细类只用于生成/参考文档，不是条件/档位。
//   胸部双维（bust 胸围 + cup 罩杯差）；臀部 15 细类；身高 6 细类；bfp/proj/thigh 3 类。
//   判定“胸大/身高/臀大”由调用方直接对 canonical 数值做区间比较（见 docs），不在本模块暴露档位。

import type {
  AcgArchetypeDef,
  AcgBiasDef,
  AcgChestFineClass,
  AcgHeightFineClass,
  AcgHipFineClass,
  AcgProjClass,
  AcgSoftnessClass,
  AcgThighClass,
  AcgTimingDef,
  BodyShapeAcgDef,
  CircumferenceDFactorDef,
  CircumferenceGenerationDef,
} from './types'
import {
  sampleCupClasses,
  sampleD,
  sampleHip,
  sampleProj,
  sampleThigh,
  sampleUnder,
  sampleWaist,
  type CircumferenceBase,
  type CircumferenceInputs,
} from './circumference'
import {
  growthFactor,
  sampleHeight,
  sampleLeg,
  sampleTailed,
  truncatedNormal,
  uniform,
  weightedChoice,
  type Rng,
} from './generate'

export interface AcgTimingValues {
  发育偏移: number
  胸臀偏移: number
}

export interface GeneratedAcgInitials {
  人设: string | null
  修饰: string[]
  发育偏移: number
  胸臀偏移: number
  定型基准身高: number
  定型基准体重: number
  定型基准体脂率: number
  定型基准肩宽: number
  围度: CircumferenceBase
  定型基准腿长: number
  rejected?: 'constraints'
}

// 注释：未来标签入口：archetypeWeights 只作用于「随机抽人设」；显式 人设 强制。
export interface AcgGenerateOptions {
  人设?: string
  extraBias?: AcgBiasDef
  archetypeWeights?: Record<string, number>
  rng?: Rng
}

export type {
  AcgBiasDef,
  AcgChestFineClass,
  AcgHeightFineClass,
  AcgHipFineClass,
} from './types'

// 注释：生成偏置区间（仅内部/TOML/参考文档；不注册为条件）。
const BIAS_DIMS = ['height', 'bfp', 'bust', 'cup', 'hip', 'proj', 'thigh'] as const

export function heightFineClassOf(v: number): AcgHeightFineClass {
  if (v < 148) return '萝莉'
  if (v < 155) return '娇小'
  if (v < 159) return '标准下'
  if (v < 163) return '标准上'
  if (v < 172) return '高挑'
  return '极高'
}

export function bustFineClassOf(v: number): AcgChestFineClass {
  if (v < 70) return '绝壁'
  if (v < 74) return '超贫乳'
  if (v < 78) return '贫乳'
  if (v < 82) return '偏小'
  if (v < 87) return '标准'
  if (v < 91) return '偏大'
  if (v < 96) return '巨乳'
  if (v < 102) return '爆乳'
  return '超爆乳'
}

export function cupFineClassOf(v: number): AcgChestFineClass {
  if (v <= 0.001) return '绝壁'
  if (v < 4) return '超贫乳'
  if (v < 8) return '贫乳'
  if (v < 12) return '偏小'
  if (v < 16) return '标准'
  if (v < 20) return '偏大'
  if (v < 28) return '巨乳'
  if (v < 36) return '爆乳'
  return '超爆乳'
}

const HIP_FINE_THRESHOLDS: Array<[number, AcgHipFineClass]> = [
  [78.5, '小臀'],
  [80, '娇小的臀部'],
  [81.5, '紧致的翘臀'],
  [83.5, '匀称的翘臀'],
  [85.5, '圆润的翘臀'],
  [87.5, '结实的肉臀'],
  [89.5, '柔软的肉臀'],
  [91.5, '结实的肥臀'],
  [93.5, '软弹的肥臀'],
  [95.5, '柔软的肥臀'],
  [98, '夸张的肥臀'],
  [103, '圆滚滚的结实巨臀'],
  [108, '棉花般的柔软巨臀'],
]

export function hipFineClassOf(v: number): AcgHipFineClass {
  if (v < 76) return '稚臀'
  for (const [max, cls] of HIP_FINE_THRESHOLDS) if (v < max) return cls
  return '沉甸甸的夸张巨臀'
}

export function softnessClassOf(v: number): AcgSoftnessClass {
  return v < 18.5 ? '纤细' : v < 25.5 ? '标准' : '丰满'
}
export function projClassOf(v: number): AcgProjClass {
  return v < 1.45 ? '平臀' : v < 2.3 ? '标准' : '翘臀'
}
export function thighClassOf(thigh: number, height: number): AcgThighClass {
  const ratio = height > 0 ? thigh / height : 0
  return ratio < 0.285 ? '细腿' : ratio <= 0.315 ? '标准' : '肉腿'
}

function maxWeight(weights: Record<string, number> | undefined): number {
  let m = 1
  if (weights) {
    for (const v of Object.values(weights)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > m) m = v
    }
  }
  return m
}

// 注释：类权重拒绝采样——基础分布 × 类权重；无偏置时一次直接返回。
function sampleWithBias<T>(
  base: () => T,
  weightOf: (v: T) => number,
  maxW: number,
  rng: Rng,
  attempts = 96,
): T {
  if (!(maxW > 0)) return base()
  let last: T | undefined
  for (let i = 0; i < attempts; i++) {
    last = base()
    const w = weightOf(last)
    if (w >= maxW) return last
    if (rng() < Math.max(0, w) / maxW) return last
  }
  return last ?? base()
}

function sampleByClass<T>(
  base: () => T,
  classify: (v: T) => string,
  weights: Record<string, number> | undefined,
  rng: Rng,
): T {
  if (!weights) return base()
  const maxW = maxWeight(weights)
  return sampleWithBias(base, v => {
    const w = weights[classify(v)]
    return typeof w === 'number' && Number.isFinite(w) ? Math.max(0, w) : 1
  }, maxW, rng)
}

// 注释：多层偏置乘算（基础人设 × 触发修饰 × extraBias）。
export function mergeBias(...maps: (AcgBiasDef | undefined)[]): AcgBiasDef | undefined {
  let any = false
  const out: AcgBiasDef = {}
  for (const map of maps) {
    if (!map) continue
    for (const dim of BIAS_DIMS) {
      const weights = map[dim] as Record<string, number> | undefined
      if (!weights) continue
      const target = (out[dim] as Record<string, number> | undefined) ?? ((out[dim] as Record<string, number>) = {})
      for (const [cls, w] of Object.entries(weights)) {
        if (typeof w !== 'number' || !Number.isFinite(w)) continue
        target[cls] = (target[cls] ?? 1) * w
        any = true
      }
    }
  }
  return any ? out : undefined
}

function pickOffset(list: { weight: number; value: number }[], rng: Rng): number {
  if (!list || list.length === 0) return 0
  let r = rng()
  for (const o of list) {
    r -= o.weight
    if (r <= 0) return o.value
  }
  return list[list.length - 1].value
}

// 注释：早熟时间轴（正数=提前；只提前、不延长）。
export function sampleAcgTiming(timing: AcgTimingDef | undefined, rng: Rng = Math.random): AcgTimingValues {
  if (!timing) return { 发育偏移: 0, 胸臀偏移: 0 }
  const maxG = timing.max_global ?? 3
  const maxB = timing.max_bust_hip ?? 9
  return {
    发育偏移: Math.min(maxG, Math.max(0, pickOffset(timing.global_offsets, rng))),
    胸臀偏移: Math.min(maxB, Math.max(0, pickOffset(timing.bust_hip_offsets, rng))),
  }
}

// 注释：ACG 体脂——三分类混合（纤细/标准/丰满）；无 target（偏置由外部类权重处理）。
export function sampleAcgBodyFat(
  gen: { classes: { weight: number; mean: number; sd: number; min: number; max: number }[] },
  rng: Rng = Math.random,
): number {
  if (!gen.classes || gen.classes.length === 0) return NaN
  let r = rng()
  let cls = gen.classes[gen.classes.length - 1]
  for (const c of gen.classes) {
    r -= c.weight
    if (r <= 0) { cls = c; break }
  }
  return truncatedNormal(cls.mean, cls.sd, cls.min, cls.max, rng)
}

// 注释：ACG 体重——体脂 → BMI → 体重；BMI 带低/高尾。
export function sampleAcgWeight(
  gen: {
    bmi_base: number
    bmi_bfp_coef: number
    bmi_noise_sd: number
    bmi_bounds: [number, number]
    bmi_low_tail_prob?: number
    bmi_low_tail?: [number, number]
    bmi_high_tail_prob?: number
    bmi_high_tail?: [number, number]
    weight_bounds: [number, number]
  },
  height: number,
  bfpPercent: number,
  rng: Rng = Math.random,
): number {
  const u = rng()
  const lowP = gen.bmi_low_tail_prob ?? 0
  const highP = gen.bmi_high_tail_prob ?? 0
  let bmi: number
  if (u < lowP && gen.bmi_low_tail) {
    bmi = uniform(gen.bmi_low_tail[0], gen.bmi_low_tail[1], rng)
  } else if (u < lowP + highP && gen.bmi_high_tail) {
    bmi = uniform(gen.bmi_high_tail[0], gen.bmi_high_tail[1], rng)
  } else {
    bmi = truncatedNormal(
      gen.bmi_base + gen.bmi_bfp_coef * (bfpPercent - 20),
      gen.bmi_noise_sd,
      gen.bmi_bounds[0],
      gen.bmi_bounds[1],
      rng,
    )
  }
  const w = bmi * Math.pow(height / 100, 2)
  return Math.min(gen.weight_bounds[1], Math.max(gen.weight_bounds[0], w))
}

// 注释：ACG 肩宽——主体/尾 + 身高条件项。
export function sampleAcgShoulder(
  gen: {
    main_mean: number
    main_sd: number
    main_bounds: [number, number]
    tail_prob: number
    low_tail_prob?: number
    high_tail_prob?: number
    low_tail: [number, number]
    high_tail: [number, number]
    height_bar: number
    height_coef: number
  },
  height: number,
  rng: Rng = Math.random,
): number {
  const base = sampleTailed(gen, rng)
  const v = base + gen.height_coef * (height - gen.height_bar)
  return Math.min(48, Math.max(24, v))
}

function sampleAcgCupBase(gen: CircumferenceGenerationDef, dFM: number, rng: Rng): number {
  if (!gen.cup_classes || gen.cup_classes.length === 0) return NaN
  if (rng() < gen.cup_zero_prob) return 0
  return sampleCupClasses(gen, dFM, rng)
}

// 注释：胸部双维偏置：同一个 cup 抽样同时按 cup 类与 bust(under+cup) 类加权。
function sampleAcgChest(
  gen: CircumferenceGenerationDef,
  under: number,
  dFM: number,
  bias: AcgBiasDef | undefined,
  rng: Rng,
): number {
  const cupMap = bias?.cup as Record<string, number> | undefined
  const bustMap = bias?.bust as Record<string, number> | undefined
  if (!cupMap && !bustMap) return sampleAcgCupBase(gen, dFM, rng)
  const maxW = maxWeight(cupMap) * maxWeight(bustMap)
  return sampleWithBias(() => sampleAcgCupBase(gen, dFM, rng), (cup) => {
    const cw = cupMap ? (cupMap[cupFineClassOf(cup)] ?? 1) : 1
    const bw = bustMap ? (bustMap[bustFineClassOf(under + cup)] ?? 1) : 1
    return Math.max(0, cw) * Math.max(0, bw)
  }, maxW, rng)
}

export interface AcgCircumferenceResult {
  base: CircumferenceBase
  rejected?: 'constraints'
}

export interface AcgCircumferenceOptions {
  bias?: AcgBiasDef
  rng?: Rng
}

// 注释：ACG 围度——复用写实公式；胸部双维、臀部 15 细类、腿/臀型 3 类按偏置区间加权。
export function sampleAcgCircumference(
  gen: CircumferenceGenerationDef,
  d: CircumferenceDFactorDef,
  inputs: CircumferenceInputs,
  options: AcgCircumferenceOptions = {},
): AcgCircumferenceResult {
  const rng = options.rng ?? Math.random
  const bias = options.bias
  const bfp = inputs.bfpPercent / 100
  const FM = inputs.weight * bfp
  const FFM = inputs.weight - FM
  const dH = inputs.height - gen.height_bar
  const dS = inputs.shoulder - gen.shoulder_bar
  const dFM = FM - gen.fm_bar
  const dFFM = FFM - gen.ffm_bar
  const attempts = Math.max(1, Math.floor(gen.max_attempts))
  let last: CircumferenceBase | null = null
  for (let i = 0; i < attempts; i++) {
    const dd = sampleD(d, rng)
    const lowFmBonus = d.low_fm_lambda * Math.max(0, gen.fm_bar - FM)
    const gammaHip = Math.min(gen.hip_coef_d * (1 + lowFmBonus), d.low_fm_cap * gen.hip_coef_d)
    const under = sampleUnder(gen, rng, dH, dS, dFM, dFFM, dd.under)
    const cup = sampleAcgChest(gen, under, dFM, bias, rng)
    const waist = sampleWaist(gen, rng, dH, dS, dFM, dFFM, dd.waist)
    const hip = sampleByClass(() => sampleHip(gen, rng, dH, dFM, dFFM, gammaHip, dd.hip), hipFineClassOf, bias?.hip as Record<string, number> | undefined, rng)
    const thigh = sampleByClass(() => sampleThigh(gen, rng, dFM, dFFM, hip, dd.hip, dd.thighFlesh), (v) => thighClassOf(v, inputs.height), bias?.thigh as Record<string, number> | undefined, rng)
    const proj = sampleByClass(() => sampleProj(gen, rng, dd.proj), projClassOf, bias?.proj as Record<string, number> | undefined, rng)
    const base: CircumferenceBase = { 下胸围: under, 罩杯差: cup, 腰围: waist, 臀围: hip, 大腿围: thigh, 臀凸比: proj }
    last = base
    if (!(under + Math.max(cup, 0) >= under)) continue
    if (!(waist < hip)) continue
    if (!(thigh < hip)) continue
    return { base }
  }
  return { base: last!, rejected: 'constraints' }
}

function resolveArchetype(
  def: BodyShapeAcgDef,
  options: AcgGenerateOptions,
  rng: Rng,
): { name: string; def: AcgArchetypeDef } | null {
  const table = def.archetypes
  if (!table || Object.keys(table).length === 0) return null
  if (options.人设 !== undefined) {
    const a = table[options.人设]
    return a ? { name: options.人设, def: a } : null
  }
  if (!def.archetypes_enabled) return null
  const weights: Record<string, number> = {}
  let any = false
  for (const [name, a] of Object.entries(table)) {
    const rawMult = options.archetypeWeights?.[name]
    const mult = typeof rawMult === 'number' && Number.isFinite(rawMult) ? Math.max(0, rawMult) : 1
    const w = a.weight * mult
    if (w > 0) { weights[name] = w; any = true }
  }
  if (!any) {
    for (const [name, a] of Object.entries(table)) if (a.weight > 0) weights[name] = a.weight
  }
  if (Object.keys(weights).length === 0) return null
  const name = weightedChoice(weights, rng)
  return table[name] ? { name, def: table[name] } : null
}

function rollOptional(archetype: AcgArchetypeDef | null | undefined, rng: Rng): { names: string[]; bias?: AcgBiasDef } {
  const names: string[] = []
  let bias: AcgBiasDef | undefined
  for (const opt of archetype?.optional ?? []) {
    if (rng() < opt.probability) {
      names.push(opt.name)
      bias = mergeBias(bias, opt.bias)
    }
  }
  return { names, bias }
}

// 注释：ACG 联合生成（纯计算；entity 写入由 index.ts 负责）。
// 返回值均为 16 岁定型基准；当前值由创建层用 base.年龄 + 偏移投影。
export function generateAcgInitials(
  def: BodyShapeAcgDef,
  options: AcgGenerateOptions = {},
): GeneratedAcgInitials | null {
  const hg = def.height?.generation
  const wg = def.weight?.generation
  const fg = def.body_fat?.generation
  const sg = def.shoulder?.generation
  const cg = def.circumference?.generation
  const cd = def.circumference?.d
  const lg = def.leg?.generation
  if (!hg || !wg || !fg || !sg || !cg || !cd || !lg) return null
  if (!cg.cup_classes || cg.cup_classes.length === 0) return null
  const rng = options.rng ?? Math.random
  const archetype = resolveArchetype(def, options, rng)
  if (options.人设 !== undefined && !archetype) return null
  const timing = sampleAcgTiming(def.timing, rng)
  if (archetype?.def.global_offset !== undefined) timing.发育偏移 = archetype.def.global_offset
  if (archetype?.def.chest_offset !== undefined) timing.胸臀偏移 = archetype.def.chest_offset
  const optional = rollOptional(archetype?.def, rng)
  const bias = mergeBias(archetype?.def.bias, optional.bias, options.extraBias)
  const height = sampleByClass(() => sampleHeight(hg, rng), heightFineClassOf, bias?.height as Record<string, number> | undefined, rng)
  const bfp = sampleByClass(() => sampleAcgBodyFat(fg, rng), softnessClassOf, bias?.bfp as Record<string, number> | undefined, rng)
  const weight = sampleAcgWeight(wg, height, bfp, rng)
  const shoulder = sampleAcgShoulder(sg, height, rng)
  const circ = sampleAcgCircumference(cg, cd, { height, weight, bfpPercent: bfp, shoulder }, { bias, rng })
  const leg = sampleLeg(lg, height, rng)
  return {
    人设: archetype?.name ?? null,
    修饰: optional.names,
    发育偏移: timing.发育偏移,
    胸臀偏移: timing.胸臀偏移,
    定型基准身高: height,
    定型基准体重: weight,
    定型基准体脂率: bfp,
    定型基准肩宽: shoulder,
    围度: circ.base,
    定型基准腿长: leg.leg,
    rejected: circ.rejected,
  }
}

// ===== 已知角色反推（applyAcgDesign）=====
// 默认 current=true：输入是「当前年龄的身材」，按 ACG 因子反推 16 岁定型基准；
// current=false：输入即定型基准（所见即最终）；缺失字段用公式/生成器补齐。
export interface AcgDesignInput {
  身高?: number
  体重?: number
  体脂率?: number
  肩宽?: number
  胸围?: number
  下胸围?: number
  罩杯差?: number
  腰围?: number
  臀围?: number
  大腿围?: number
  臀凸比?: number
  腿长?: number
  发育偏移?: number
  胸臀偏移?: number
  current?: boolean
}

export interface AcgDesignResult {
  定型基准身高: number
  定型基准体重: number
  定型基准体脂率: number
  定型基准肩宽: number
  围度: CircumferenceBase
  定型基准腿长: number
  定型年龄: number | null
  发育偏移: number
  胸臀偏移: number
  inferred: string[]
  warnings: string[]
}

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function deriveAcgDesign(
  def: BodyShapeAcgDef,
  input: AcgDesignInput,
  age: number | null,
): AcgDesignResult | null {
  const hg = def.height?.generation
  const wg = def.weight?.generation
  const fg = def.body_fat?.generation
  const sg = def.shoulder?.generation
  const cg = def.circumference?.generation
  const d = def.circumference?.d
  const lg = def.leg?.generation
  if (!hg || !wg || !fg || !sg || !cg || !d || !lg) return null
  const current = input.current ?? true
  const global = Math.max(0, input.发育偏移 ?? 0)
  const chest = Math.max(0, input.胸臀偏移 ?? 0)
  const ageG = age === null ? null : Math.min(16, Math.max(1, age + global))
  const ageCup = age === null ? null : Math.min(16, Math.max(1, age + global + chest))
  const ageHip = age === null ? null : Math.min(16, Math.max(1, age + global + chest))
  const fH = current ? growthFactor(ageG, def.height?.growth, 'height') : 1
  const fW = current ? growthFactor(ageG, def.weight?.growth, 'weight') : 1
  const fB = current ? growthFactor(ageG, def.body_fat?.growth, 'body_fat') : 1
  const fS = current ? growthFactor(ageG, def.shoulder?.growth, 'shoulder') : 1
  const fUnder = current ? growthFactor(ageG, def.circumference?.child?.under, 'under') : 1
  const fCup = current ? growthFactor(ageCup, def.circumference?.child?.cup, 'cup') : 1
  const fWaist = current ? growthFactor(ageG, def.circumference?.child?.waist, 'waist') : 1
  const fHip = current ? growthFactor(ageHip, def.circumference?.child?.hip, 'hip') : 1
  const fThigh = current ? growthFactor(ageG, def.circumference?.child?.thigh, 'thigh') : 1
  const fLeg = current ? growthFactor(ageG, def.leg?.growth, 'leg') : 1
  const inferred: string[] = []
  const warnings: string[] = []

  let Hbase: number
  if (input.身高 !== undefined) Hbase = current ? input.身高 / fH : input.身高
  else { Hbase = sampleHeight(hg); inferred.push('身高') }
  if (!(Hbase > 0)) return null

  let Bbase: number
  let Bcur: number
  if (input.体脂率 !== undefined) {
    Bcur = input.体脂率
    Bbase = current ? Bcur / fB : Bcur
  } else if (!current && input.体重 !== undefined) {
    const bmi = input.体重 / Math.pow(Hbase / 100, 2)
    Bbase = clampNum(20 + (bmi - 17.4) / 0.18, 10, 40)
    inferred.push('体脂率')
  } else {
    Bbase = sampleAcgBodyFat(fg)
    inferred.push('体脂率')
  }

  let Wbase: number
  if (input.体重 !== undefined) Wbase = current ? input.体重 / fW : input.体重
  else {
    const bmi = 17.4 + 0.18 * (Bbase - 20)
    Wbase = clampNum(bmi * Math.pow(Hbase / 100, 2), wg.weight_bounds[0], wg.weight_bounds[1])
    inferred.push('体重')
  }

  let Sbase: number
  if (input.肩宽 !== undefined) Sbase = current ? input.肩宽 / fS : input.肩宽
  else {
    Sbase = sg.main_mean + sg.height_coef * (Hbase - sg.height_bar)
    inferred.push('肩宽')
  }

  // 围度：先把输入换算到“当前身体”再算期望（current=false 时当前=成体基准）
  const Hc = current ? Hbase * fH : Hbase
  const Wc = current ? Wbase * fW : Wbase
  const Bc = current ? Bbase * fB : Bbase
  const Sc = current ? Sbase * fS : Sbase
  const FM = Wc * (Bc / 100)
  const FFM = Wc - FM
  const dH = Hc - cg.height_bar
  const dS = Sc - cg.shoulder_bar
  const dFM = FM - cg.fm_bar
  const dFFM = FFM - cg.ffm_bar
  const underExp = clampNum(
    cg.under_base + cg.under_coef_h * dH + cg.under_coef_s * dS + cg.under_coef_fm * dFM + cg.under_coef_ffm * dFFM,
    cg.under_main_bounds[0], cg.under_main_bounds[1],
  )
  const waistExp = clampNum(
    cg.waist_base + cg.waist_coef_h * dH + cg.waist_coef_s * dS + cg.waist_coef_fm * dFM + cg.waist_coef_ffm * dFFM,
    cg.waist_main_bounds[0], cg.waist_main_bounds[1],
  )
  const hipExp = clampNum(
    cg.hip_base + cg.hip_coef_h * dH + cg.hip_coef_fm * dFM + cg.hip_coef_ffm * dFFM,
    cg.hip_main_bounds[0], cg.hip_main_bounds[1],
  )

  let underCur: number
  if (input.下胸围 !== undefined) underCur = input.下胸围
  else if (input.胸围 !== undefined && input.罩杯差 !== undefined) underCur = Math.max(0.01, input.胸围 - input.罩杯差)
  else { underCur = underExp; inferred.push('下胸围') }

  let cupCur: number
  if (input.罩杯差 !== undefined) cupCur = input.罩杯差
  else if (input.胸围 !== undefined) cupCur = Math.max(0, input.胸围 - underCur)
  else {
    const mids = cg.cup_classes ?? []
    cupCur = mids.length >= 2 ? mids[1].mean : cg.cup_base
    inferred.push('罩杯差')
  }
  if (input.胸围 === undefined) inferred.push('胸围')
  if (cupCur < 0) {
    cupCur = 0
    warnings.push('胸围 < 下胸围：罩杯差按 0 处理')
  }

  const waistCur = input.腰围 ?? waistExp
  if (input.腰围 === undefined) inferred.push('腰围')
  const hipCur = input.臀围 ?? hipExp
  if (input.臀围 === undefined) inferred.push('臀围')
  const thighCur = input.大腿围 ?? clampNum(
    cg.thigh_base + cg.thigh_link * (hipCur - cg.hip_base) + cg.thigh_coef_fm * dFM + cg.thigh_coef_ffm * dFFM,
    cg.thigh_main_bounds[0], cg.thigh_main_bounds[1],
  )
  if (input.大腿围 === undefined) inferred.push('大腿围')
  const proj = input.臀凸比 ?? cg.proj_base
  if (input.臀凸比 === undefined) inferred.push('臀凸比')
  if (waistCur >= hipCur) warnings.push('腰围 >= 臀围（保留作者输入）')
  if (thighCur >= hipCur) warnings.push('大腿围 >= 臀围（保留作者输入）')

  const underBase = current ? underCur / fUnder : underCur
  const cupBase = current ? cupCur / fCup : cupCur
  const waistBase = current ? waistCur / fWaist : waistCur
  const hipBase = current ? hipCur / fHip : hipCur
  const thighBase = current ? thighCur / fThigh : thighCur

  let legBase: number
  if (input.腿长 !== undefined) legBase = current ? input.腿长 / fLeg : input.腿长
  else {
    const ratio = clampNum(0.475 + 0.0015 * (Hbase - 156.5), 0.40, 0.70)
    legBase = Hbase * ratio
    inferred.push('腿长')
  }

  const legOut = current
    ? input.腿长 !== undefined
      ? input.腿长
      : Hc * clampNum(0.475 + 0.0015 * (Hc - 156.5), 0.40, 0.70)
    : legBase

  return {
    定型基准身高: current ? Hc : Hbase,
    定型基准体重: current ? Wc : Wbase,
    定型基准体脂率: current ? Bc : Bbase,
    定型基准肩宽: current ? Sc : Sbase,
    围度: current
      ? { 下胸围: underCur, 罩杯差: cupCur, 腰围: waistCur, 臀围: hipCur, 大腿围: thighCur, 臀凸比: proj }
      : { 下胸围: underBase, 罩杯差: cupBase, 腰围: waistBase, 臀围: hipBase, 大腿围: thighBase, 臀凸比: proj },
    定型基准腿长: legOut,
    定型年龄: current ? age : null,
    发育偏移: global,
    胸臀偏移: chest,
    inferred,
    warnings,
  }
}
