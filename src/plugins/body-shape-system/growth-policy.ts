// 成长策略：定型态锚定 + 三模式 + 可信上限。
// 纯函数：不写实体、不发事件；只读 char 上的 body_shape 字段。
import type { FeatureGrowthDef } from './types'
import { effectiveAgeFor, effectiveAgeOf, growthFactor } from './generate'

export type GrowthMode = '跟随' | '封顶' | '定格'

export interface GrowthLimits {
  plausibleMax?: number
  warnAt?: number
}

export interface GrowthPolicyConfig {
  defaultAnchorAge: number
  limits: Partial<Record<string, GrowthLimits>>
  correlationBustHeightMax?: number
  correlationBmi?: [number, number]
}

export interface ProjectionResult {
  factor: number
  current: number
  projected: number
  ceiling: number
  clamped: boolean
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function readAnchorAge(char: any, fallback: number): number {
  const v = char?.body_shape?.定型年龄
  return isFiniteNumber(v) && v >= 0 ? v : fallback
}

export function readGrowthMode(char: any): GrowthMode {
  const m = char?.body_shape?.成长模式
  return m === '封顶' || m === '定格' ? m : '跟随'
}

export function readCeiling(char: any, channel: string, cfg: GrowthPolicyConfig): number {
  const override = char?.body_shape?.成年上限?.[channel]
  if (isFiniteNumber(override) && override > 0) return override
  const limit = cfg.limits[channel]?.plausibleMax
  return isFiniteNumber(limit) && limit > 0 ? limit : Infinity
}

export function projectFeature(
  char: any,
  mode: '写实' | 'ACG' | undefined,
  growth: FeatureGrowthDef | undefined,
  channel: string,
  snapshot: number,
  cfg: GrowthPolicyConfig,
  ageOverride?: number | null,
): ProjectionResult {
  const age = ageOverride !== undefined ? ageOverride : effectiveAgeFor(char, mode, channel as any)
  if (age === null) {
    return { factor: 1, current: snapshot, projected: snapshot, ceiling: Infinity, clamped: false }
  }
  const anchorAge = readAnchorAge(char, cfg.defaultAnchorAge)
  const anchorEffective = effectiveAgeOf(anchorAge, char, mode, channel as any)
  const fNow = growthFactor(age, growth, channel)
  const fAnchor = growthFactor(anchorEffective, growth, channel)
  const factor = fAnchor > 0 ? fNow / fAnchor : 1
  const projected = snapshot * factor

  const growthMode = readGrowthMode(char)
  let floor = 0
  let ceiling: number
  if (growthMode === '跟随') ceiling = Math.max(snapshot, readCeiling(char, channel, cfg))
  else if (growthMode === '封顶') ceiling = snapshot
  else { floor = snapshot; ceiling = snapshot }

  const current = Math.min(ceiling, Math.max(floor, projected))
  return { factor, current, projected, ceiling, clamped: projected > ceiling }
}

// 反算通道基准值：写入后当前值必须精确达到 desired；否则返回 null。
export function invertCurrent(
  char: any,
  mode: '写实' | 'ACG' | undefined,
  growth: FeatureGrowthDef | undefined,
  channel: string,
  desired: number,
  cfg: GrowthPolicyConfig,
  ageOverride?: number | null,
): number | null {
  const p = projectFeature(char, mode, growth, channel, 1, cfg, ageOverride)
  if (!(p.factor > 0)) return null
  const base = desired / p.factor
  const achieved = projectFeature(char, mode, growth, channel, base, cfg, ageOverride).current
  return Math.abs(achieved - desired) <= 1e-6 ? base : null
}
