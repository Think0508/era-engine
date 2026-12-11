// 注释：女性体重 feature 的存储/派生逻辑（body-shape-system 内部模块，与 height/penis/vagina 并列）。
//
// 存储（char.body_shape.定型基准体重）：出生时一次抽定的成年体重（kg）。
// 当前体重 = 定型基准 × 年龄因子（weight.growth；0–1 跳过=1 岁；18 岁成熟 → 当前=基准）。
// 阶段 = age 缺失/>=18 ? 成人 : 儿童；无档位/镜像；不耦合身高/BMI/体脂率。
// 女性：沿用 root sex_to_apply。

import type { FeatureGrowthDef, WeightGenerationDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { invertCurrent, projectFeature } from './growth-policy'
import { errorReporter } from '../../core/error-reporter'
import { effectiveAgeFor, growthFactor, growthStage, sampleWeight } from './generate'

const PAYLOAD = 'body_shape'
const BASE_KEY = '定型基准体重'
const MIN_KG = 1

export interface WeightRuntime {
  sexValue: number
  mode?: 'ACG'
  fallback: number
  generation?: WeightGenerationDef
  growth?: FeatureGrowthDef
  growthPolicy: GrowthPolicyConfig
}

export interface WeightMetrics {
  定型基准体重: number
  当前体重: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子: number
}

export interface GeneratedWeight {
  定型基准体重: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  当前体重: number
  成长因子: number
}

const warned = new Set<string>()

function warnOnce(char: any, msg: string): void {
  const key = `${char?.id}:${msg}`
  if (warned.has(key)) return
  warned.add(key)
  errorReporter.report({
    source: 'body-shape-system',
    severity: 'warning',
    message: `角色 '${char?.id}' 体重数据：${msg}`,
  })
}

export function clearWeightWarnings(): void {
  warned.clear()
}

export function isApplicable(char: any, r: WeightRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function readAge(char: any, r: any): number | null {
  return effectiveAgeFor(char, r.mode, 'weight')
}

function readBase(char: any, r: WeightRuntime): number {
  const v = char?.[PAYLOAD]?.[BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  if (v !== undefined) warnOnce(char, `定型基准体重=${String(v)} 非法（需 > 0），使用 fallback`)
  return r.fallback
}

// 一致化 + 懒物化：缺/非法定型基准 → fallback；不再物化 body_shape.体重
export function reconcile(char: any, r: WeightRuntime): boolean {
  if (!isApplicable(char, r)) return false
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  const v = char[PAYLOAD][BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return false
  if (v !== undefined) warnOnce(char, `定型基准体重=${String(v)} 非法（需 > 0），使用 fallback`)
  char[PAYLOAD][BASE_KEY] = r.fallback
  return true
}

function compute(char: any, r: WeightRuntime, base: number, ageOverride?: number | null): WeightMetrics {
  const age = ageOverride !== undefined ? ageOverride : readAge(char, r)
  const p = projectFeature(char, r.mode, r.growth, 'weight', base, r.growthPolicy, ageOverride)
  const stage = growthStage(age, r.growth)
  return {
    定型基准体重: base,
    当前体重: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
  }
}

export function getMetrics(char: any, r: WeightRuntime, ageOverride?: number | null): WeightMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return compute(char, r, readBase(char, r), ageOverride)
}

export function getWeight(char: any, r: WeightRuntime): number | null {
  return getMetrics(char, r)?.当前体重 ?? null
}

export function getWeightBase(char: any, r: WeightRuntime): number | null {
  return getMetrics(char, r)?.定型基准体重 ?? null
}

export function getWeightStage(char: any, r: WeightRuntime): '成人' | '儿童' | null {
  return getMetrics(char, r)?.阶段 ?? null
}

export function getWeightAdult(char: any, r: WeightRuntime): boolean | null {
  return getMetrics(char, r)?.是否成年 ?? null
}

// 永久写定型基准；当前立刻跟随
export function setBase(char: any, r: WeightRuntime, kg: number): WeightMetrics | null {
  if (!isApplicable(char, r)) return null
  if (typeof kg !== 'number' || !Number.isFinite(kg) || kg <= 0) {
    warnOnce(char, `定型基准体重=${String(kg)} 非法（需 > 0）`)
    return null
  }
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = kg
  return getMetrics(char, r)
}

// 孩子当前体重 → 反算定型基准
export function setCurrent(
  char: any,
  r: WeightRuntime,
  patch: { 当前体重?: number; age?: number },
): WeightMetrics | null {
  if (!isApplicable(char, r)) return null
  const v = patch?.当前体重
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    warnOnce(char, `当前体重=${String(v)} 非法（需 > 0）`)
    return null
  }
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char, r)
  const base = invertCurrent(char, r.mode, r.growth, 'weight', v, r.growthPolicy, age)
  if (base === null) {
    warnOnce(char, `当前成长模式/上限下无法把当前值设为 ${String(v)}`)
    return null
  }
  return setBase(char, r, base)
}

export interface WeightAdjustResult {
  old: number
  value: number
}

// 增量改定型基准；当前体重跟随
export function adjustBase(char: any, r: WeightRuntime, delta: number): WeightAdjustResult | null {
  if (!isApplicable(char, r)) return null
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  reconcile(char, r)
  const base = readBase(char, r)
  const value = Math.max(MIN_KG, base + delta)
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = value
  return { old: base, value }
}

// 随机生成定型基准 + 当前（按 age）；不写 payload（由 index 的 apply 写）
export function generate(r: WeightRuntime, options: { age?: number | null } = {}): GeneratedWeight | null {
  if (!r.generation) return null
  const base = sampleWeight(r.generation)
  const age = typeof options.age === 'number' && Number.isFinite(options.age) ? options.age : null
  const factor = growthFactor(age, r.growth, 'weight')
  const current = base * factor
  const stage = growthStage(age, r.growth)
  return {
    定型基准体重: base,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    当前体重: current,
    成长因子: factor,
  }
}


