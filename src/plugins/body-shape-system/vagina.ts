// 注释：女性阴道 feature 的存储/派生逻辑（body-shape-system 内部模块，与 penis.ts 并列）。
//
// 存储（char.body_shape.阴道）：五个初始量——
//   定型基准静息深度 / 定型基准静息腔径（cm，中段基准；= 成年静息值）/
//   深度膨胀系数 / 内段膨胀系数 / 外段收缩系数；
//   状态：'静息' | '兴奋'（默认静息；H 系统写）。
// 当前值：定型基准 × 女性年龄因子（growth，12 岁=1）；兴奋 = 当前静息 × 系数；成人因子=1，当前=基准。
//   中段=基准；内/外段 = 当前中段 × 固定比例（1.08 / 0.87）；外段兴奋收缩。
// 单位：cm；腔径=直径（不乘 π）。女性成长阈值只属于阴道（age_mature=12），不影响阴茎/未来胸部。

import { ATTR } from '../../core/entity-utils'
import type { BodyShapeVaginaFallbackDef, FeatureGrowthDef, VaginaGenerationDef } from './types'
import { errorReporter } from '../../core/error-reporter'
import { growthStage } from './generate'
import type { GrowthPolicyConfig } from './growth-policy'
import { projectFeature } from './growth-policy'

const PAYLOAD = 'body_shape'
const VAGINA = '阴道'
const STATE_KEY = '状态'

const AUTH_KEYS = ['定型基准静息深度', '定型基准静息腔径', '深度膨胀系数', '内段膨胀系数', '外段收缩系数'] as const
export type VaginaAuthoredKey = typeof AUTH_KEYS[number]
export type VaginaState = '静息' | '兴奋'

export interface VaginaRuntime {
  sexValue: number
  fallback: BodyShapeVaginaFallbackDef
  generation?: VaginaGenerationDef
  growth?: FeatureGrowthDef
  innerRatio: number
  outerRatio: number
  growthPolicy: GrowthPolicyConfig
}

export interface VaginaAuthored {
  定型基准静息深度: number
  定型基准静息腔径: number
  深度膨胀系数: number
  内段膨胀系数: number
  外段收缩系数: number
}

export interface VaginaMetrics extends VaginaAuthored {
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子深度: number
  成长因子宽度: number
  状态: VaginaState
  兴奋: boolean
  当前静息深度: number
  当前静息腔径: number
  兴奋深度: number
  内段静息腔径: number
  内段兴奋腔径: number
  内段当前腔径: number
  外段静息腔径: number
  外段兴奋腔径: number
  外段当前腔径: number
  当前深度: number
  当前内段腔径: number
  当前外段腔径: number
}

const warned = new Set<string>()

function warnOnce(char: any, msg: string): void {
  const key = `${char?.id}:${msg}`
  if (warned.has(key)) return
  warned.add(key)
  errorReporter.report({
    source: 'body-shape-system',
    severity: 'warning',
    message: `角色 '${char?.id}' 阴道数据：${msg}`,
  })
}

export function clearVaginaWarnings(): void {
  warned.clear()
}

export function isApplicable(char: any, r: VaginaRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function payloadOf(char: any): any {
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  return char[PAYLOAD]
}

function vaginaBlock(char: any): any {
  const bs = payloadOf(char)
  if (!bs[VAGINA] || typeof bs[VAGINA] !== 'object') bs[VAGINA] = {}
  return bs[VAGINA]
}

function readAge(char: any): number | null {
  const raw = char?.base?.[ATTR.AGE] ?? char?.base?.age
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function normalizeState(v: any): VaginaState | null {
  return v === '静息' || v === '兴奋' ? v : null
}

function readState(char: any): VaginaState {
  const v = char?.[PAYLOAD]?.[VAGINA]?.[STATE_KEY]
  return v === '兴奋' ? '兴奋' : '静息'
}

function isValid(key: VaginaAuthoredKey, v: any): v is number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return false
  if (key === '深度膨胀系数' || key === '内段膨胀系数') return v >= 1
  if (key === '外段收缩系数') return v > 0 && v <= 1
  return v > 0
}

function reportInvalid(char: any, key: VaginaAuthoredKey, v: any): void {
  const rule = key === '深度膨胀系数' || key === '内段膨胀系数'
    ? '需 ≥ 1'
    : key === '外段收缩系数' ? '需 0 < k ≤ 1' : '需 > 0'
  warnOnce(char, `${key}=${String(v)} 非法（${rule}），使用 fallback`)
}

// 读五个初始量（payload → fallback；不写入）
export function readAuthored(char: any, r: VaginaRuntime): VaginaAuthored {
  const p = char[PAYLOAD]?.[VAGINA]
  const out: any = {}
  for (const key of AUTH_KEYS) {
    const v = p?.[key]
    if (isValid(key, v)) {
      out[key] = v
    } else {
      if (v !== undefined) reportInvalid(char, key, v)
      out[key] = r.fallback[key]
    }
  }
  return out as VaginaAuthored
}

const FALLBACK_STATE: VaginaState = '静息'

function compute(
  char: any,
  r: VaginaRuntime,
  a: VaginaAuthored,
  state: VaginaState,
  ageOverride?: number | null,
): VaginaMetrics {
  const age = ageOverride !== undefined ? ageOverride : readAge(char)
  const pD = projectFeature(char, undefined, r.growth, 'depth', a.定型基准静息深度, r.growthPolicy, ageOverride)
  const pW = projectFeature(char, undefined, r.growth, 'width', a.定型基准静息腔径, r.growthPolicy, ageOverride)
  const f = { depth: pD.factor, width: pW.factor }
  const stage = growthStage(age, r.growth)
  const currentD = pD.current
  const currentW = pW.current
  const innerRest = currentW * r.innerRatio
  const outerRest = currentW * r.outerRatio
  const excitedD = currentD * a.深度膨胀系数
  const innerExcited = innerRest * a.内段膨胀系数
  const outerExcited = outerRest * a.外段收缩系数
  const excited = state === '兴奋'
  return {
    ...a,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子深度: f.depth,
    成长因子宽度: f.width,
    状态: state,
    兴奋: excited,
    当前静息深度: currentD,
    当前静息腔径: currentW,
    兴奋深度: excitedD,
    内段静息腔径: innerRest,
    内段兴奋腔径: innerExcited,
    内段当前腔径: excited ? innerExcited : innerRest,
    外段静息腔径: outerRest,
    外段兴奋腔径: outerExcited,
    外段当前腔径: excited ? outerExcited : outerRest,
    当前深度: excited ? excitedD : currentD,
    当前内段腔径: excited ? innerExcited : innerRest,
    当前外段腔径: excited ? outerExcited : outerRest,
  }
}

// 一致化 + 懒物化：补齐缺失/非法初始量（fallback）；状态缺失/非法默认静息
export function reconcile(char: any, r: VaginaRuntime): boolean {
  if (!isApplicable(char, r)) return false
  const p = vaginaBlock(char)
  let changed = false
  for (const key of AUTH_KEYS) {
    const v = p[key]
    if (!isValid(key, v)) {
      if (v !== undefined) reportInvalid(char, key, v)
      p[key] = r.fallback[key]
      changed = true
    }
  }
  const st = p[STATE_KEY]
  if (st !== '静息' && st !== '兴奋') {
    p[STATE_KEY] = FALLBACK_STATE
    changed = true
  }
  return changed
}

// 完整 metrics（先 reconcile；性别不符 → null）
export function getMetrics(char: any, r: VaginaRuntime, stateOverride?: any): VaginaMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const state = normalizeState(stateOverride) ?? readState(char)
  return compute(char, r, readAuthored(char, r), state)
}

// 纯查询（零写入）：state/age 可覆盖
export function resolve(
  char: any,
  r: VaginaRuntime,
  stateOverride?: any,
  ageOverride?: number | null,
): VaginaMetrics | null {
  if (!isApplicable(char, r)) return null
  const state = normalizeState(stateOverride) ?? readState(char)
  return compute(char, r, readAuthored(char, r), state, ageOverride)
}

export function getState(char: any, r: VaginaRuntime): VaginaState | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return readState(char)
}

// 永久写五个初始量（成年潜在值）；当前值由年龄/状态派生
export function setBase(char: any, r: VaginaRuntime, patch: any): VaginaMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const p = vaginaBlock(char)
  let wrote = false
  for (const key of AUTH_KEYS) {
    const v = patch?.[key]
    if (v === undefined) continue
    if (!isValid(key, v)) {
      reportInvalid(char, key, v)
      return null
    }
    p[key] = v
    wrote = true
  }
  if (!wrote) return getMetrics(char, r)
  return getMetrics(char, r)
}

// 孩子初始静息输入：当前静息 = 成年潜在 × 因子 → 成年潜在 = 当前静息 / 因子
export function setResting(
  char: any,
  r: VaginaRuntime,
  patch: { 当前静息深度?: number; 当前静息腔径?: number; age?: number },
): VaginaMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const p = vaginaBlock(char)
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char)
  const f = {
    depth: projectFeature(char, undefined, r.growth, 'depth', 1, r.growthPolicy, age).factor,
    width: projectFeature(char, undefined, r.growth, 'width', 1, r.growthPolicy, age).factor,
  }
  let wrote = false
  if (patch?.当前静息深度 !== undefined) {
    const v = patch.当前静息深度
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      warnOnce(char, `当前静息深度=${String(v)} 非法（需 > 0）`)
      return null
    }
    if (!(f.depth > 0)) {
      warnOnce(char, `当前成长模式/上限下无法把当前静息深度设为 ${String(v)}`)
      return null
    }
    const base = v / f.depth
    const achieved = projectFeature(char, undefined, r.growth, 'depth', base, r.growthPolicy, age).current
    if (Math.abs(achieved - v) > 1e-6) {
      warnOnce(char, `当前成长模式/上限下无法把当前静息深度设为 ${String(v)}`)
      return null
    }
    p.定型基准静息深度 = base
    wrote = true
  }
  if (patch?.当前静息腔径 !== undefined) {
    const v = patch.当前静息腔径
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      warnOnce(char, `当前静息腔径=${String(v)} 非法（需 > 0）`)
      return null
    }
    if (!(f.width > 0)) {
      warnOnce(char, `当前成长模式/上限下无法把当前静息腔径设为 ${String(v)}`)
      return null
    }
    const base = v / f.width
    const achieved = projectFeature(char, undefined, r.growth, 'width', base, r.growthPolicy, age).current
    if (Math.abs(achieved - v) > 1e-6) {
      warnOnce(char, `当前成长模式/上限下无法把当前静息腔径设为 ${String(v)}`)
      return null
    }
    p.定型基准静息腔径 = base
    wrote = true
  }
  if (!wrote) return getMetrics(char, r)
  return getMetrics(char, r)
}

export function setState(char: any, r: VaginaRuntime, state: any): VaginaMetrics | null {
  if (!isApplicable(char, r)) return null
  const s = normalizeState(state)
  if (!s) return null
  reconcile(char, r)
  const p = vaginaBlock(char)
  p[STATE_KEY] = s
  return getMetrics(char, r, s)
}
