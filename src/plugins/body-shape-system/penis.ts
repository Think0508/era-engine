// 注释：阴茎 feature 的存储/派生逻辑（body-shape-system 内部模块）。
//
// 存储（char.body_shape.阴茎）：authored 初始量——定型基准长度/围度（S=83 成年常态勃起；围度=周长 cm）、
//   长度膨胀系数、围度膨胀系数、最大硬度、持久度、恢复力。出生时一次定下，儿童/成人共用；默认不随成长改变，
//   后续游戏可通过 setBase 修改。
// 当前值：定型基准值 × 年龄因子（generate.ageFactors；年龄读 base.年龄）；成人因子=1，当前=基准。
//   硬度不随年龄缩放：当前硬度 = 最大硬度 × S/100。
// 角色级 char.body_shape.相对硬度 = S（0–100，即相对硬度百分比）。
//
// 单位：存储/公式用「围度（周长 cm）」；内容面（条件路径/API 入参）用「直径 cm」，此处负责换算。

import { ATTR } from '../../core/entity-utils'
import type { BodyShapePenisFallbackDef, FeatureGrowthDef, PenisGenerationDef } from './types'
import { createWarnOnce } from './warnings'
import { tierOf, type TierTable } from './tiers'
import {
  type FeatureStateModel,
  advanceFactor,
  clampState,
  flaccidFromReference,
  normalMaxFromReference,
  resolveFromReference,
  superMaxFromReference,
} from './formula'
import { growthStage } from './generate'
import type { GrowthPolicyConfig } from './growth-policy'
import { projectFeature } from './growth-policy'

const PAYLOAD = 'body_shape'
const PENIS = '阴茎'
const S_KEY = '相对硬度'
const PI = Math.PI
const MIN_CM = 0.1

const AUTH_KEYS = ['定型基准长度', '定型基准围度', '长度膨胀系数', '围度膨胀系数', '最大硬度', '持久度', '恢复力'] as const
export type AuthoredKey = typeof AUTH_KEYS[number]

// 0–100 的有界性功能特征：持久度修正有效射精欲上限，恢复力决定不应期长短。
const BOUNDED_KEYS = ['持久度', '恢复力'] as const
function isBounded(key: AuthoredKey): boolean {
  return (BOUNDED_KEYS as readonly string[]).includes(key)
}

export interface PenisRuntime {
  sexValue: number
  tier: TierTable
  model: FeatureStateModel
  fallback: BodyShapePenisFallbackDef
  growth?: FeatureGrowthDef
  generation?: PenisGenerationDef
  growthPolicy: GrowthPolicyConfig
}

export interface PenisAuthored {
  定型基准长度: number
  定型基准围度: number
  长度膨胀系数: number
  围度膨胀系数: number
  最大硬度: number
  持久度: number
  恢复力: number
}

export interface PenisMetrics {
  定型基准长度: number
  定型基准围度: number
  定型基准直径: number
  年龄: number | null
  阶段: '成人' | '儿童'
  是否成年: boolean
  成长因子长度: number
  成长因子围度: number
  常态勃起长度: number
  常态勃起围度: number
  常态勃起直径: number
  疲软长度: number
  疲软围度: number
  疲软直径: number
  正常最大长度: number
  正常最大围度: number
  正常最大直径: number
  超常最大长度: number
  超常最大围度: number
  超常最大直径: number
  当前长度: number
  当前围度: number
  当前直径: number
  长度膨胀系数: number
  围度膨胀系数: number
  最大硬度: number
  持久度: number
  恢复力: number
  相对硬度: number
  当前硬度: number
  档名: string | null
  基准档名: string | null
}

const warnings = createWarnOnce('阴茎数据')
const warnOnce = warnings.warnOnce

export function clearPenisWarnings(): void {
  warnings.clear()
}

export function isApplicable(char: any, r: PenisRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function payloadOf(char: any): any {
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  return char[PAYLOAD]
}

function penisBlock(char: any): any {
  const bs = payloadOf(char)
  if (!bs[PENIS] || typeof bs[PENIS] !== 'object') bs[PENIS] = {}
  return bs[PENIS]
}

function readAge(char: any): number | null {
  const raw = char?.base?.[ATTR.AGE] ?? char?.base?.age
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function isValid(key: AuthoredKey, v: any): v is number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return false
  if (isBounded(key)) return v >= 0 && v <= 100
  if (key === '长度膨胀系数' || key === '围度膨胀系数') return v >= 1
  return v > 0
}

function reportInvalid(char: any, key: AuthoredKey, v: any): void {
  const rule = isBounded(key) ? '需在 0–100' : key === '长度膨胀系数' || key === '围度膨胀系数' ? '需 ≥ 1' : '需 > 0'
  warnOnce(char, `${key}=${String(v)} 非法（${rule}），使用 fallback`)
}

// 读 authored 初始量（payload → fallback；不写入）
export function readAuthored(char: any, r: PenisRuntime): PenisAuthored {
  const p = char[PAYLOAD]?.[PENIS]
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
  return out as PenisAuthored
}

export function readRelativeHardness(char: any, r: PenisRuntime): number {
  const v = char?.[PAYLOAD]?.[S_KEY]
  return typeof v === 'number' && Number.isFinite(v) ? clampState(v, r.model.theory) : 0
}

// 写 S（角色级；不限性别，未来女性 feature 共用）
export function writeRelativeHardness(char: any, r: PenisRuntime, s: number): number | null {
  if (typeof s !== 'number' || !Number.isFinite(s)) return null
  const bs = payloadOf(char)
  bs[S_KEY] = clampState(s, r.model.theory)
  return bs[S_KEY]
}

function compute(char: any, r: PenisRuntime, a: PenisAuthored, s: number): PenisMetrics {
  const m = r.model
  const age = readAge(char)
  const pL = projectFeature(char, undefined, r.growth, 'length', a.定型基准长度, r.growthPolicy)
  const pC = projectFeature(char, undefined, r.growth, 'girth', a.定型基准围度, r.growthPolicy)
  const f = { length: pL.factor, girth: pC.factor }
  const stage = growthStage(age, r.growth)
  // 当前尺寸 = 成年潜在值 × 锚点相对年龄因子；硬度不缩放
  const pl = pL.current
  const pc = pC.current

  const fl = flaccidFromReference(pl, a.长度膨胀系数, m.length, m)
  const fc = flaccidFromReference(pc, a.围度膨胀系数, m.girth, m)
  const nl = normalMaxFromReference(pl, a.长度膨胀系数, m.length, m)
  const nc = normalMaxFromReference(pc, a.围度膨胀系数, m.girth, m)
  const sl = superMaxFromReference(pl, a.长度膨胀系数, m.length, m)
  const sc = superMaxFromReference(pc, a.围度膨胀系数, m.girth, m)
  const cl = resolveFromReference(pl, a.长度膨胀系数, m.length, s, m)
  const cc = resolveFromReference(pc, a.围度膨胀系数, m.girth, s, m)
  return {
    定型基准长度: a.定型基准长度,
    定型基准围度: a.定型基准围度,
    定型基准直径: a.定型基准围度 / PI,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子长度: f.length,
    成长因子围度: f.girth,
    常态勃起长度: pl,
    常态勃起围度: pc,
    常态勃起直径: pc / PI,
    疲软长度: fl,
    疲软围度: fc,
    疲软直径: fc / PI,
    正常最大长度: nl,
    正常最大围度: nc,
    正常最大直径: nc / PI,
    超常最大长度: sl,
    超常最大围度: sc,
    超常最大直径: sc / PI,
    当前长度: cl,
    当前围度: cc,
    当前直径: cc / PI,
    长度膨胀系数: a.长度膨胀系数,
    围度膨胀系数: a.围度膨胀系数,
    最大硬度: a.最大硬度,
    持久度: a.持久度,
    恢复力: a.恢复力,
    相对硬度: s,
    当前硬度: a.最大硬度 * s / 100,
    档名: tierOf(r.tier, nl),
    基准档名: tierOf(r.tier, normalMaxFromReference(a.定型基准长度, a.长度膨胀系数, m.length, m)),
  }
}

// 当前正常最大长度落档 rank（0-based；jj_0~3 的唯一数据源）——零写入、不做完整 metrics。
export function getSizeRank(char: any, r: PenisRuntime): number | null {
  if (!isApplicable(char, r)) return null
  const a = readAuthored(char, r)
  const curL = projectFeature(char, undefined, r.growth, 'length', a.定型基准长度, r.growthPolicy).current
  const nl = normalMaxFromReference(curL, a.长度膨胀系数, r.model.length, r.model)
  const rank = r.tier.names.indexOf(tierOf(r.tier, nl) ?? '')
  return rank >= 0 ? rank : null
}

// 一致化 + 懒物化：补齐缺失/非法初始量（fallback）
export function reconcile(char: any, r: PenisRuntime): boolean {
  if (!isApplicable(char, r)) return false
  const p = penisBlock(char)
  let changed = false
  for (const key of AUTH_KEYS) {
    const v = p[key]
    if (!isValid(key, v)) {
      if (v !== undefined) reportInvalid(char, key, v)
      p[key] = r.fallback[key]
      changed = true
    }
  }
  return changed
}

// 完整 metrics（先 reconcile；性别不符 → null）
export function getMetrics(char: any, r: PenisRuntime, sOverride?: number): PenisMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const s = typeof sOverride === 'number' && Number.isFinite(sOverride)
    ? clampState(sOverride, r.model.theory)
    : readRelativeHardness(char, r)
  return compute(char, r, readAuthored(char, r), s)
}

// 纯查询（零写入）：给定 S（缺省用当前 S）算当前值
export function resolve(char: any, r: PenisRuntime, sOverride?: number): PenisMetrics | null {
  if (!isApplicable(char, r)) return null
  const s = typeof sOverride === 'number' && Number.isFinite(sOverride)
    ? clampState(sOverride, r.model.theory)
    : readRelativeHardness(char, r)
  return compute(char, r, readAuthored(char, r), s)
}

export function getTier(char: any, r: PenisRuntime): string | null {
  return getMetrics(char, r)?.档名 ?? null
}

// 永久写 authored 初始量；支持内部围度键与内容面直径键（直径优先）
export function setBase(char: any, r: PenisRuntime, patch: any): PenisMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const p = penisBlock(char)
  const write = (key: AuthoredKey): boolean => {
    const v = patch?.[key]
    if (v === undefined) return true
    if (!isValid(key, v)) {
      reportInvalid(char, key, v)
      return false
    }
    p[key] = v
    return true
  }
  for (const key of AUTH_KEYS) {
    if (!write(key)) return null
  }
  const diameter = patch?.定型基准直径
  if (diameter !== undefined) {
    if (typeof diameter !== 'number' || !Number.isFinite(diameter) || diameter <= 0) {
      warnOnce(char, `定型基准直径=${String(diameter)} 非法（需 > 0）`)
      return null
    }
    p.定型基准围度 = diameter * PI
  }
  return getMetrics(char, r)
}

// 孩子初始疲软输入：当前疲软 = 成年潜在疲软 × 因子 → 成年潜在 = 疲软 × A(83) / 因子
export function setFlaccid(
  char: any,
  r: PenisRuntime,
  patch: { 疲软长度?: number; 疲软围度?: number; 疲软直径?: number; age?: number },
): PenisMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const p = penisBlock(char)
  const a = readAuthored(char, r)
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char)
  const f = {
    length: projectFeature(char, undefined, r.growth, 'length', 1, r.growthPolicy, age).factor,
    girth: projectFeature(char, undefined, r.growth, 'girth', 1, r.growthPolicy, age).factor,
  }
  const aL = advanceFactor(r.model.reference, a.长度膨胀系数, r.model.length, r.model.anchor)
  const aC = advanceFactor(r.model.reference, a.围度膨胀系数, r.model.girth, r.model.anchor)
  if (patch?.疲软长度 !== undefined) {
    const v = patch.疲软长度
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      warnOnce(char, `疲软长度=${String(v)} 非法（需 > 0）`)
      return null
    }
    const target = v * aL
    if (!(f.length > 0)) {
      warnOnce(char, `当前成长模式/上限下无法把疲软长度设为 ${String(v)}`)
      return null
    }
    const base = target / f.length
    const achieved = projectFeature(char, undefined, r.growth, 'length', base, r.growthPolicy, age).current
    if (Math.abs(achieved - target) > 1e-6) {
      warnOnce(char, `当前成长模式/上限下无法把疲软长度设为 ${String(v)}`)
      return null
    }
    p.定型基准长度 = base
  }
  const girth = patch?.疲软围度 ?? (typeof patch?.疲软直径 === 'number' ? patch.疲软直径 * PI : undefined)
  if (girth !== undefined) {
    if (typeof girth !== 'number' || !Number.isFinite(girth) || girth <= 0) {
      warnOnce(char, `疲软围度=${String(girth)} 非法（需 > 0）`)
      return null
    }
    const target = girth * aC
    if (!(f.girth > 0)) {
      warnOnce(char, `当前成长模式/上限下无法把疲软围度设为 ${String(girth)}`)
      return null
    }
    const base = target / f.girth
    const achieved = projectFeature(char, undefined, r.growth, 'girth', base, r.growthPolicy, age).current
    if (Math.abs(achieved - target) > 1e-6) {
      warnOnce(char, `当前成长模式/上限下无法把疲软围度设为 ${String(girth)}`)
      return null
    }
    p.定型基准围度 = base
  }
  return getMetrics(char, r)
}

export interface PenisAdjustResult {
  old: number
  value: number
  tier: string | null
}

// 增量写成年潜在值；dim 用内容面单位（长度 cm / 直径 cm），钳制 ≥ MIN_CM
export function adjustBase(
  char: any,
  r: PenisRuntime,
  dim: 'penis_length' | 'penis_diameter',
  delta: number,
): PenisAdjustResult | null {
  if (!isApplicable(char, r)) return null
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  reconcile(char, r)
  const p = penisBlock(char)
  if (dim === 'penis_length') {
    const old = p.定型基准长度
    const value = Math.max(MIN_CM, old + delta)
    p.定型基准长度 = value
    return { old, value, tier: getTier(char, r) }
  }
  if (dim === 'penis_diameter') {
    const old = p.定型基准围度 / PI
    const value = Math.max(MIN_CM, old + delta)
    p.定型基准围度 = value * PI
    return { old, value, tier: getTier(char, r) }
  }
  return null
}
