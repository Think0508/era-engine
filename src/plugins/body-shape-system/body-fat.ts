// 注释：女性体脂率 feature 的存储/派生逻辑（body-shape-system 内部模块，与 height/weight/penis/vagina 并列）。
//
// 存储（char.body_shape.定型基准体脂率）：出生时一次抽定的成年体脂率（%）。
// 当前体脂率 = 定型基准 × 年龄因子（body_fat.growth；0–1 跳过=1 岁；0–3 用 3 岁；16 岁成熟 → 当前=基准）。
// 阶段 = age 缺失/>=16 ? 成人 : 儿童；无档位/镜像；不耦合身高/体重/BMI。
// 女性：沿用 root sex_to_apply。

import type { BodyFatGenerationDef, FeatureGrowthDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { invertCurrent, projectFeature } from './growth-policy'
import { errorReporter } from '../../core/error-reporter'
import { effectiveAgeFor, growthFactor, growthStage, sampleBodyFat } from './generate'

const PAYLOAD = 'body_shape'
const BASE_KEY = '定型基准体脂率'
const MIN_PCT = 1

export interface BodyFatRuntime {
  sexValue: number
  mode?: 'ACG'
  fallback: number
  generation?: BodyFatGenerationDef
  growth?: FeatureGrowthDef
  growthPolicy: GrowthPolicyConfig
}

export interface BodyFatMetrics {
  定型基准体脂率: number
  当前体脂率: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子: number
}

export interface GeneratedBodyFat {
  定型基准体脂率: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  当前体脂率: number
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
    message: `角色 '${char?.id}' 体脂率数据：${msg}`,
  })
}

export function clearBodyFatWarnings(): void {
  warned.clear()
}

export function isApplicable(char: any, r: BodyFatRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function readAge(char: any, r: any): number | null {
  return effectiveAgeFor(char, r.mode, 'body_fat')
}

function readBase(char: any, r: BodyFatRuntime): number {
  const v = char?.[PAYLOAD]?.[BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  if (v !== undefined) warnOnce(char, `定型基准体脂率=${String(v)} 非法（需 > 0），使用 fallback`)
  return r.fallback
}

// 一致化 + 懒物化：缺/非法定型基准 → fallback；不再物化 body_shape.体脂率
export function reconcile(char: any, r: BodyFatRuntime): boolean {
  if (!isApplicable(char, r)) return false
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  const v = char[PAYLOAD][BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return false
  if (v !== undefined) warnOnce(char, `定型基准体脂率=${String(v)} 非法（需 > 0），使用 fallback`)
  char[PAYLOAD][BASE_KEY] = r.fallback
  return true
}

function compute(char: any, r: BodyFatRuntime, base: number, ageOverride?: number | null): BodyFatMetrics {
  const age = ageOverride !== undefined ? ageOverride : readAge(char, r)
  const p = projectFeature(char, r.mode, r.growth, 'body_fat', base, r.growthPolicy, ageOverride)
  const stage = growthStage(age, r.growth)
  return {
    定型基准体脂率: base,
    当前体脂率: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
  }
}

export function getMetrics(char: any, r: BodyFatRuntime, ageOverride?: number | null): BodyFatMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return compute(char, r, readBase(char, r), ageOverride)
}

export function getBodyFat(char: any, r: BodyFatRuntime): number | null {
  return getMetrics(char, r)?.当前体脂率 ?? null
}

export function getBodyFatBase(char: any, r: BodyFatRuntime): number | null {
  return getMetrics(char, r)?.定型基准体脂率 ?? null
}

export function getBodyFatStage(char: any, r: BodyFatRuntime): '成人' | '儿童' | null {
  return getMetrics(char, r)?.阶段 ?? null
}

export function getBodyFatAdult(char: any, r: BodyFatRuntime): boolean | null {
  return getMetrics(char, r)?.是否成年 ?? null
}

// 永久写定型基准；当前立刻跟随
export function setBase(char: any, r: BodyFatRuntime, pct: number): BodyFatMetrics | null {
  if (!isApplicable(char, r)) return null
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0) {
    warnOnce(char, `定型基准体脂率=${String(pct)} 非法（需 > 0）`)
    return null
  }
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = pct
  return getMetrics(char, r)
}

// 孩子当前体脂率 → 反算定型基准
export function setCurrent(
  char: any,
  r: BodyFatRuntime,
  patch: { 当前体脂率?: number; age?: number },
): BodyFatMetrics | null {
  if (!isApplicable(char, r)) return null
  const v = patch?.当前体脂率
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    warnOnce(char, `当前体脂率=${String(v)} 非法（需 > 0）`)
    return null
  }
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char, r)
  const base = invertCurrent(char, r.mode, r.growth, 'body_fat', v, r.growthPolicy, age)
  if (base === null) {
    warnOnce(char, `当前成长模式/上限下无法把当前值设为 ${String(v)}`)
    return null
  }
  return setBase(char, r, base)
}

export interface BodyFatAdjustResult {
  old: number
  value: number
}

// 增量改定型基准；当前体脂率跟随
export function adjustBase(char: any, r: BodyFatRuntime, delta: number): BodyFatAdjustResult | null {
  if (!isApplicable(char, r)) return null
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  reconcile(char, r)
  const base = readBase(char, r)
  const value = Math.max(MIN_PCT, base + delta)
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = value
  return { old: base, value }
}

// 随机生成定型基准 + 当前（按 age）；不写 payload（由 index 的 apply 写）
export function generate(r: BodyFatRuntime, options: { age?: number | null } = {}): GeneratedBodyFat | null {
  if (!r.generation) return null
  const base = sampleBodyFat(r.generation)
  const age = typeof options.age === 'number' && Number.isFinite(options.age) ? options.age : null
  const factor = growthFactor(age, r.growth, 'body_fat')
  const current = base * factor
  const stage = growthStage(age, r.growth)
  return {
    定型基准体脂率: base,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    当前体脂率: current,
    成长因子: factor,
  }
}


