// 只读诊断：比较投影与可信上限/相关性；绝不改实体。
import type { FeatureGrowthDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { projectFeature, readCeiling } from './growth-policy'

export interface ProjectionDiagnostic {
  channel: string
  projected: number
  ceiling: number
  warnAt: number | null
  clamped: boolean
  reason: 'ceiling' | 'warn' | 'correlation' | 'bmi' | 'constraint'
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function snapshotValues(char: any): Record<string, number | null> {
  const bs = char?.body_shape ?? {}
  const cir = bs.围度?.成年基准 ?? {}
  const penis = bs.阴茎 ?? {}
  const vagina = bs.阴道 ?? {}
  return {
    height: num(bs.成年基准身高),
    weight: num(bs.成年基准体重),
    body_fat: num(bs.成年基准体脂率),
    shoulder: num(bs.成年基准肩宽),
    leg: num(bs.成年基准腿长),
    under: num(cir.下胸围),
    cup: num(cir.罩杯差),
    waist: num(cir.腰围),
    hip: num(cir.臀围),
    thigh: num(cir.大腿围),
    proj: num(cir.臀凸比),
    length: num(penis.成年基准长度),
    girth: num(penis.成年基准围度),
    depth: num(vagina.成年基准静息深度),
    width: num(vagina.成年基准静息腔径),
  }
}

export function diagnoseBodyShape(
  char: any,
  cfg: GrowthPolicyConfig,
  growthOf: (channel: string) => FeatureGrowthDef | undefined,
  mode?: '写实' | 'ACG',
): ProjectionDiagnostic[] {
  const out: ProjectionDiagnostic[] = []
  const snap = snapshotValues(char)
  const projected = (channel: string): number | null => {
    const v = snap[channel]
    if (v === null || v === undefined) return null
    return projectFeature(char, mode, growthOf(channel), channel, v, cfg).projected
  }

  for (const channel of Object.keys(snap)) {
    const p = projected(channel)
    if (p === null) continue
    const ceiling = readCeiling(char, channel, cfg)
    const warnAt = cfg.limits[channel]?.warnAt ?? null
    if (p > ceiling) out.push({ channel, projected: p, ceiling, warnAt, clamped: true, reason: 'ceiling' })
    else if (warnAt !== null && p > warnAt) out.push({ channel, projected: p, ceiling, warnAt, clamped: false, reason: 'warn' })
  }

  const H = projected('height')
  const under = projected('under')
  const cup = projected('cup')
  const W = projected('weight')

  if (H !== null && H > 0) {
    if (under !== null && cup !== null) {
      const ratio = (under + cup) / H
      const max = cfg.correlationBustHeightMax ?? 0.68
      if (ratio > max) out.push({ channel: 'bust/height', projected: ratio, ceiling: max, warnAt: max, clamped: false, reason: 'correlation' })
    }
    if (W !== null) {
      const bmi = W / Math.pow(H / 100, 2)
      const [lo, hi] = cfg.correlationBmi ?? [14, 32]
      if (bmi < lo || bmi > hi) out.push({ channel: 'bmi', projected: bmi, ceiling: hi, warnAt: lo, clamped: false, reason: 'bmi' })
    }
  }

  const waist = projected('waist')
  const hip = projected('hip')
  const thigh = projected('thigh')
  if (waist !== null && hip !== null && hip > 0 && waist >= hip) {
    out.push({ channel: 'waist/hip', projected: waist / hip, ceiling: 1, warnAt: 1, clamped: false, reason: 'constraint' })
  }
  if (thigh !== null && hip !== null && hip > 0 && thigh >= hip) {
    out.push({ channel: 'thigh/hip', projected: thigh / hip, ceiling: 1, warnAt: 1, clamped: false, reason: 'constraint' })
  }
  return out
}
