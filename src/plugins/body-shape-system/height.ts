// 注释：女性身高 feature 的存储/派生逻辑（body-shape-system 内部模块，与 penis/vagina 并列）。
//
// 存储（char.body_shape.定型基准身高）：出生时一次抽定的成年身高（cm）。
// 当前身高 = 定型基准 × 年龄因子（height.growth；0–1 跳过=1 岁；15 岁成熟 → 当前=基准）。
// 阶段 = age 缺失/>=15 ? 成人 : 儿童；身高档 = tier(当前)；基准身高档 = tier(基准)。
// 女性：沿用 root sex_to_apply。

import type { FeatureGrowthDef, HeightGenerationDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { invertCurrent, projectFeature } from './growth-policy'
import { errorReporter } from '../../core/error-reporter'
import { tierOf, type TierTable } from './tiers'
import { effectiveAgeFor, growthFactor, growthStage, sampleHeight } from './generate'

const PAYLOAD = 'body_shape'
const BASE_KEY = '定型基准身高'
const MIN_CM = 1

export interface HeightRuntime extends TierTable {
  sexValue: number
  mode?: 'ACG'
  fallback: number
  generation?: HeightGenerationDef
  growth?: FeatureGrowthDef
  growthPolicy: GrowthPolicyConfig
}

export interface HeightMetrics {
  定型基准身高: number
  当前身高: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子: number
  身高档: string | null
  基准身高档: string | null
}

export interface GeneratedHeight {
  定型基准身高: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  当前身高: number
  成长因子: number
  身高档: string | null
  基准身高档: string | null
}

const warned = new Set<string>()

function warnOnce(char: any, msg: string): void {
  const key = `${char?.id}:${msg}`
  if (warned.has(key)) return
  warned.add(key)
  errorReporter.report({
    source: 'body-shape-system',
    severity: 'warning',
    message: `角色 '${char?.id}' 身高数据：${msg}`,
  })
}

export function clearHeightWarnings(): void {
  warned.clear()
}

export function isApplicable(char: any, r: HeightRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function readAge(char: any, r: HeightRuntime): number | null {
  return effectiveAgeFor(char, r.mode, 'height')
}

function readBase(char: any, r: HeightRuntime): number {
  const v = char?.[PAYLOAD]?.[BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  if (v !== undefined) warnOnce(char, `定型基准身高=${String(v)} 非法（需 > 0），使用 fallback`)
  return r.fallback
}

// 一致化 + 懒物化：缺/非法定型基准 → fallback；不再物化 body_shape.身高
export function reconcile(char: any, r: HeightRuntime): boolean {
  if (!isApplicable(char, r)) return false
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  const v = char[PAYLOAD][BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return false
  if (v !== undefined) warnOnce(char, `定型基准身高=${String(v)} 非法（需 > 0），使用 fallback`)
  char[PAYLOAD][BASE_KEY] = r.fallback
  return true
}

function compute(char: any, r: HeightRuntime, base: number, ageOverride?: number | null): HeightMetrics {
  const age = ageOverride !== undefined ? ageOverride : readAge(char, r)
  const p = projectFeature(char, r.mode, r.growth, 'height', base, r.growthPolicy, ageOverride)
  const stage = growthStage(age, r.growth)
  return {
    定型基准身高: base,
    当前身高: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
    身高档: tierOf(r, p.current),
    基准身高档: tierOf(r, base),
  }
}

export function getMetrics(char: any, r: HeightRuntime, ageOverride?: number | null): HeightMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return compute(char, r, readBase(char, r), ageOverride)
}

export function getHeight(char: any, r: HeightRuntime): number | null {
  return getMetrics(char, r)?.当前身高 ?? null
}

export function getHeightBase(char: any, r: HeightRuntime): number | null {
  return getMetrics(char, r)?.定型基准身高 ?? null
}

export function getHeightTier(char: any, r: HeightRuntime): string | null {
  return getMetrics(char, r)?.身高档 ?? null
}

export function getHeightBaseTier(char: any, r: HeightRuntime): string | null {
  return getMetrics(char, r)?.基准身高档 ?? null
}

export function getHeightStage(char: any, r: HeightRuntime): '成人' | '儿童' | null {
  return getMetrics(char, r)?.阶段 ?? null
}

export function getHeightAdult(char: any, r: HeightRuntime): boolean | null {
  return getMetrics(char, r)?.是否成年 ?? null
}

// 永久写定型基准；当前立刻跟随
export function setBase(char: any, r: HeightRuntime, cm: number): HeightMetrics | null {
  if (!isApplicable(char, r)) return null
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm <= 0) {
    warnOnce(char, `定型基准身高=${String(cm)} 非法（需 > 0）`)
    return null
  }
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = cm
  return getMetrics(char, r)
}

// 孩子当前身高 → 反算定型基准
export function setCurrent(
  char: any,
  r: HeightRuntime,
  patch: { 当前身高?: number; age?: number },
): HeightMetrics | null {
  if (!isApplicable(char, r)) return null
  const v = patch?.当前身高
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    warnOnce(char, `当前身高=${String(v)} 非法（需 > 0）`)
    return null
  }
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char, r)
  const base = invertCurrent(char, r.mode, r.growth, 'height', v, r.growthPolicy, age)
  if (base === null) {
    warnOnce(char, `当前成长模式/上限下无法把当前值设为 ${String(v)}`)
    return null
  }
  return setBase(char, r, base)
}

export interface HeightAdjustResult {
  old: number
  value: number
  tier: string | null
}

// 增量改定型基准；当前身高/档位跟随
export function adjustBase(char: any, r: HeightRuntime, delta: number): HeightAdjustResult | null {
  if (!isApplicable(char, r)) return null
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  reconcile(char, r)
  const base = readBase(char, r)
  const value = Math.max(MIN_CM, base + delta)
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = value
  return { old: base, value, tier: getHeightTier(char, r) }
}

// 随机生成定型基准 + 当前（按 age）；不写 payload（由 index 的 apply 写）
export function generate(r: HeightRuntime, options: { age?: number | null } = {}): GeneratedHeight | null {
  if (!r.generation) return null
  const base = sampleHeight(r.generation)
  const age = typeof options.age === 'number' && Number.isFinite(options.age) ? options.age : null
  const factor = growthFactor(age, r.growth, 'height')
  const current = base * factor
  const stage = growthStage(age, r.growth)
  return {
    定型基准身高: base,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    当前身高: current,
    成长因子: factor,
    身高档: tierOf(r, current),
    基准身高档: tierOf(r, base),
  }
}
