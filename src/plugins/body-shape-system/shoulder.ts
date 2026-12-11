// 注释：女性肩宽 feature 的存储/派生逻辑（body-shape-system 内部模块，与 height/weight/body-fat 并列）。
//
// 存储（char.body_shape.定型基准肩宽）：出生时一次抽定的成年肩宽（cm；源数据 mm ÷10）。
// 当前肩宽 = 定型基准 × 年龄因子（shoulder.growth；0–1 跳过=1 岁；1–5 推论；18 岁成熟 → 当前=基准）。
// 阶段 = age 缺失/>=18 ? 成人 : 儿童；无档位/镜像；独立生成、不读身高；
// 肩宽比 = 当前肩宽 / 当前身高（派生指标，不拒绝）；联合可行性留给后续围度/体成分 feature。
// 女性：沿用 root sex_to_apply。

import type { FeatureGrowthDef, ShoulderGenerationDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { invertCurrent, projectFeature } from './growth-policy'
import { errorReporter } from '../../core/error-reporter'
import { effectiveAgeFor, growthFactor, growthStage, sampleShoulder } from './generate'
import * as height from './height'

const PAYLOAD = 'body_shape'
const BASE_KEY = '定型基准肩宽'
const MIN_CM = 1

export interface ShoulderRuntime {
  sexValue: number
  mode?: 'ACG'
  fallback: number
  generation?: ShoulderGenerationDef
  growth?: FeatureGrowthDef
  growthPolicy: GrowthPolicyConfig
}

export interface ShoulderMetrics {
  定型基准肩宽: number
  当前肩宽: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子: number
  肩宽比: number | null        // 当前肩宽 / 当前身高（cm/cm）
  基准肩宽比: number | null    // 基准肩宽 / 基准身高（cm/cm）
}

export interface GeneratedShoulder {
  定型基准肩宽: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  当前肩宽: number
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
    message: `角色 '${char?.id}' 肩宽数据：${msg}`,
  })
}

export function clearShoulderWarnings(): void {
  warned.clear()
}

export function isApplicable(char: any, r: ShoulderRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function readAge(char: any, r: any): number | null {
  return effectiveAgeFor(char, r.mode, 'shoulder')
}

function readBase(char: any, r: ShoulderRuntime): number {
  const v = char?.[PAYLOAD]?.[BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  if (v !== undefined) warnOnce(char, `定型基准肩宽=${String(v)} 非法（需 > 0），使用 fallback`)
  return r.fallback
}

// 一致化 + 懒物化：缺/非法定型基准 → fallback；不再物化 body_shape.肩宽
export function reconcile(char: any, r: ShoulderRuntime): boolean {
  if (!isApplicable(char, r)) return false
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  const v = char[PAYLOAD][BASE_KEY]
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return false
  if (v !== undefined) warnOnce(char, `定型基准肩宽=${String(v)} 非法（需 > 0），使用 fallback`)
  char[PAYLOAD][BASE_KEY] = r.fallback
  return true
}

function compute(
  char: any,
  r: ShoulderRuntime,
  base: number,
  ageOverride?: number | null,
  heightRuntime?: height.HeightRuntime | null,
): ShoulderMetrics {
  const age = ageOverride !== undefined ? ageOverride : readAge(char, r)
  const p = projectFeature(char, r.mode, r.growth, 'shoulder', base, r.growthPolicy, ageOverride)
  const stage = growthStage(age, r.growth)
  let ratio: number | null = null
  let baseRatio: number | null = null
  if (heightRuntime) {
    const curH = height.getHeight(char, heightRuntime)
    const baseH = height.getHeightBase(char, heightRuntime)
    if (typeof curH === 'number' && curH > 0) ratio = p.current / curH
    if (typeof baseH === 'number' && baseH > 0) baseRatio = base / baseH
  }
  return {
    定型基准肩宽: base,
    当前肩宽: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
    肩宽比: ratio,
    基准肩宽比: baseRatio,
  }
}

export function getMetrics(
  char: any,
  r: ShoulderRuntime,
  heightRuntime?: height.HeightRuntime | null,
): ShoulderMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return compute(char, r, readBase(char, r), undefined, heightRuntime)
}

export function getShoulder(char: any, r: ShoulderRuntime, heightRuntime?: height.HeightRuntime | null): number | null {
  return getMetrics(char, r, heightRuntime)?.当前肩宽 ?? null
}

export function getShoulderBase(char: any, r: ShoulderRuntime, heightRuntime?: height.HeightRuntime | null): number | null {
  return getMetrics(char, r, heightRuntime)?.定型基准肩宽 ?? null
}

export function getShoulderStage(char: any, r: ShoulderRuntime): '成人' | '儿童' | null {
  return getMetrics(char, r)?.阶段 ?? null
}

export function getShoulderAdult(char: any, r: ShoulderRuntime): boolean | null {
  return getMetrics(char, r)?.是否成年 ?? null
}

// 永久写定型基准；当前立刻跟随
export function setBase(
  char: any,
  r: ShoulderRuntime,
  cm: number,
  heightRuntime?: height.HeightRuntime | null,
): ShoulderMetrics | null {
  if (!isApplicable(char, r)) return null
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm <= 0) {
    warnOnce(char, `定型基准肩宽=${String(cm)} 非法（需 > 0）`)
    return null
  }
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = cm
  return getMetrics(char, r, heightRuntime)
}

// 孩子当前肩宽 → 反算定型基准
export function setCurrent(
  char: any,
  r: ShoulderRuntime,
  patch: { 当前肩宽?: number; age?: number },
  heightRuntime?: height.HeightRuntime | null,
): ShoulderMetrics | null {
  if (!isApplicable(char, r)) return null
  const v = patch?.当前肩宽
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    warnOnce(char, `当前肩宽=${String(v)} 非法（需 > 0）`)
    return null
  }
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char, r)
  const base = invertCurrent(char, r.mode, r.growth, 'shoulder', v, r.growthPolicy, age)
  if (base === null) {
    warnOnce(char, `当前成长模式/上限下无法把当前值设为 ${String(v)}`)
    return null
  }
  return setBase(char, r, base, heightRuntime)
}

export interface ShoulderAdjustResult {
  old: number
  value: number
}

// 增量改定型基准；当前肩宽跟随
export function adjustBase(char: any, r: ShoulderRuntime, delta: number): ShoulderAdjustResult | null {
  if (!isApplicable(char, r)) return null
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  reconcile(char, r)
  const base = readBase(char, r)
  const value = Math.max(MIN_CM, base + delta)
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  char[PAYLOAD][BASE_KEY] = value
  return { old: base, value }
}

// 随机生成定型基准 + 当前（按 age）；不写 payload（由 index 的 apply 写）
export function generate(r: ShoulderRuntime, options: { age?: number | null } = {}): GeneratedShoulder | null {
  if (!r.generation) return null
  const base = sampleShoulder(r.generation)
  const age = typeof options.age === 'number' && Number.isFinite(options.age) ? options.age : null
  const factor = growthFactor(age, r.growth, 'shoulder')
  const current = base * factor
  const stage = growthStage(age, r.growth)
  return {
    定型基准肩宽: base,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    当前肩宽: current,
    成长因子: factor,
  }
}


