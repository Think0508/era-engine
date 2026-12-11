// 注释：女性腿长 feature 的存储/派生逻辑（body-shape-system 内部模块，与 height/shoulder/circumference 并列）。
//
// 存储（char.body_shape.定型基准腿长）：出生时一次抽定的成年全腿长（cm）。
// 生成：身高锚点 × 腿身比 R_leg（D_leg 出生定；主体 95% clamp [0.38,0.60] + 5% 高尾 U(0.60,0.70)）。
// 当前腿长 = 定型基准 × 年龄因子（leg.growth；0–1 跳过=1 岁；15 岁成熟 → 当前=基准）。
// 腿长比 = 当前腿长/当前身高；基准腿长比 = 基准/基准身高；只派生、不拒绝。
// 女性：沿用 root sex_to_apply。

import type { FeatureGrowthDef, LegGenerationDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { invertCurrent, projectFeature } from './growth-policy'
import { errorReporter } from '../../core/error-reporter'
import { effectiveAgeFor, growthFactor, growthStage, sampleLeg, type Rng } from './generate'
import * as height from './height'

const PAYLOAD = 'body_shape'
const BASE_KEY = '定型基准腿长'
const MIN_CM = 1

export interface LegRuntime {
  sexValue: number
  mode?: 'ACG'
  fallback: number
  generation?: LegGenerationDef
  growth?: FeatureGrowthDef
  growthPolicy: GrowthPolicyConfig
}

export interface LegMetrics {
  定型基准腿长: number
  当前腿长: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子: number
  腿长比: number | null        // 当前腿长 / 当前身高（cm/cm）
  基准腿长比: number | null    // 基准腿长 / 基准身高（cm/cm）
}

export interface GeneratedLeg {
  定型基准腿长: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  当前腿长: number
  成长因子: number
}

export interface GenerateLegOptions {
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
    message: `角色 '${char?.id}' 腿长数据：${msg}`,
  })
}

export function clearLegWarnings(): void {
  warned.clear()
}

export function isApplicable(char: any, r: LegRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function readAge(char: any, r: any): number | null {
  return effectiveAgeFor(char, r.mode, 'leg')
}

function readBase(char: any, r: LegRuntime): number {
  const v = char?.[PAYLOAD]?.[BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  if (v !== undefined) warnOnce(char, `定型基准腿长=${String(v)} 非法（需 > 0），使用 fallback`)
  return r.fallback
}

// 一致化 + 懒物化：缺/非法定型基准 → fallback；不物化 body_shape.腿长
export function reconcile(char: any, r: LegRuntime): boolean {
  if (!isApplicable(char, r)) return false
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  const v = char[PAYLOAD][BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return false
  if (v !== undefined) warnOnce(char, `定型基准腿长=${String(v)} 非法（需 > 0），使用 fallback`)
  char[PAYLOAD][BASE_KEY] = r.fallback
  return true
}

function compute(char: any, r: LegRuntime, base: number, ageOverride?: number | null): LegMetrics {
  const age = ageOverride !== undefined ? ageOverride : readAge(char, r)
  const p = projectFeature(char, r.mode, r.growth, 'leg', base, r.growthPolicy, ageOverride)
  const stage = growthStage(age, r.growth)
  return {
    定型基准腿长: base,
    当前腿长: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
    腿长比: null,
    基准腿长比: null,
  }
}

function withRatios(m: LegMetrics, char: any, rh: height.HeightRuntime | null): LegMetrics {
  if (!rh) return m
  try {
    const hm = height.getMetrics(char, rh)
    if (!hm) return m
    return {
      ...m,
      腿长比: hm.当前身高 > 0 ? m.当前腿长 / hm.当前身高 : null,
      基准腿长比: hm.定型基准身高 > 0 ? m.定型基准腿长 / hm.定型基准身高 : null,
    }
  } catch {
    return m
  }
}

export function getMetrics(
  char: any,
  r: LegRuntime,
  rh: height.HeightRuntime | null,
  ageOverride?: number | null,
): LegMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return withRatios(compute(char, r, readBase(char, r), ageOverride), char, rh)
}

export function getLegLength(char: any, r: LegRuntime, rh: height.HeightRuntime | null): number | null {
  return getMetrics(char, r, rh)?.当前腿长 ?? null
}

export function getLegLengthBase(char: any, r: LegRuntime, rh: height.HeightRuntime | null): number | null {
  return getMetrics(char, r, rh)?.定型基准腿长 ?? null
}

export function getLegLengthStage(char: any, r: LegRuntime, rh: height.HeightRuntime | null): '成人' | '儿童' | null {
  return getMetrics(char, r, rh)?.阶段 ?? null
}

export function getLegLengthAdult(char: any, r: LegRuntime, rh: height.HeightRuntime | null): boolean | null {
  return getMetrics(char, r, rh)?.是否成年 ?? null
}

export function getLegLengthRatio(char: any, r: LegRuntime, rh: height.HeightRuntime | null): number | null {
  return getMetrics(char, r, rh)?.腿长比 ?? null
}

export function getLegLengthBaseRatio(char: any, r: LegRuntime, rh: height.HeightRuntime | null): number | null {
  return getMetrics(char, r, rh)?.基准腿长比 ?? null
}

// 永久写定型基准；当前立刻跟随
export function setBase(char: any, r: LegRuntime, cm: number, rh: height.HeightRuntime | null): LegMetrics | null {
  if (!isApplicable(char, r)) return null
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm <= MIN_CM) {
    warnOnce(char, `定型基准腿长=${String(cm)} 非法（需 > ${MIN_CM}）`)
    return null
  }
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = cm
  return getMetrics(char, r, rh)
}

// 孩子当前腿长 → 反算定型基准
export function setCurrent(
  char: any,
  r: LegRuntime,
  rh: height.HeightRuntime | null,
  patch: { 当前腿长?: number; age?: number },
): LegMetrics | null {
  if (!isApplicable(char, r)) return null
  const v = patch?.当前腿长
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    warnOnce(char, `当前腿长=${String(v)} 非法（需 > 0）`)
    return null
  }
  const age = patch?.age !== undefined ? patch.age : readAge(char, r)
  const base = invertCurrent(char, r.mode, r.growth, 'leg', v, r.growthPolicy, age)
  if (base === null) {
    warnOnce(char, `当前成长模式/上限下无法把当前值设为 ${String(v)}`)
    return null
  }
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = base
  return getMetrics(char, r, rh)
}

// 改定型基准；返回 old/value（供 adjusted 事件）
export function adjustBase(
  char: any,
  r: LegRuntime,
  delta: number,
): { old: number; value: number } | null {
  if (!isApplicable(char, r)) return null
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  reconcile(char, r)
  const old = readBase(char, r)
  const value = old + delta
  if (!(value > MIN_CM)) return null
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = value
  return { old, value }
}

export function generate(
  r: LegRuntime | null,
  H: number | null,
  options: GenerateLegOptions = {},
): GeneratedLeg | null {
  if (!r?.generation) return null
  if (typeof H !== 'number' || !Number.isFinite(H) || H <= 0) return null
  const s = sampleLeg(r.generation, H, options.rng ?? Math.random)
  const age = options.age !== undefined ? options.age : null
  const factor = growthFactor(age, r.growth, 'leg')
  const stage = growthStage(age, r.growth)
  return {
    定型基准腿长: s.leg,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    当前腿长: s.leg * factor,
    成长因子: factor,
  }
}


