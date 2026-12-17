// 全身着装汇总（纯函数）：可见正经值 / 真实色情值 / 可见色情值 / 反差。
import type { OutfitPartView, OutfitSummary, RegionLayers, Tuning } from '../types'

/** 加权平均或 soft-or（`1 - Π(1 - v/100)^w`，让一件极色情的衣物更容易主导）。 */
export function aggregate(
  values: { value: number; weight: number }[],
  mode: 'average' | 'soft_or',
): number {
  const total = values.reduce((sum, v) => sum + v.weight, 0)
  if (total <= 0) return 0
  if (mode === 'soft_or') {
    let keep = 1
    for (const v of values) {
      if (v.weight <= 0) continue
      keep *= Math.pow(1 - Math.min(1, v.value / 100), v.weight)
    }
    return (1 - keep) * 100
  }
  return values.reduce((sum, v) => sum + v.value * v.weight, 0) / total
}

/** 正经与色情同时高 → 反差高。v0 占位公式，后续在 tuning 里调。 */
export function contrast(a: number, b: number): number {
  return (a / 100) * (b / 100) * 100
}

/** 每件的可见权重：外层先分配，内层只吃外层透射余量。 */
function visibleWeights(regions: RegionLayers[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const { region, layers } of regions) {
    const sorted = [...layers].sort((a, b) => b.layer - a.layer || b.order - a.order)
    let remaining = 1
    for (const l of sorted) {
      const opacity = l.coverage * (1 - l.transparency)
      out.set(l.partId, (out.get(l.partId) ?? 0) + region.weight * opacity * remaining)
      remaining *= 1 - opacity
    }
  }
  return out
}

/** 每件的真实权重：覆盖质量（不看是否被遮住）。 */
function coverageMasses(regions: RegionLayers[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const { region, layers } of regions) {
    for (const l of layers) {
      out.set(l.partId, (out.get(l.partId) ?? 0) + l.coverage * region.weight)
    }
  }
  return out
}

export function summarizeOutfit(
  views: OutfitPartView[],
  regions: RegionLayers[],
  tuning: Tuning,
): OutfitSummary {
  const visible = visibleWeights(regions)
  const masses = coverageMasses(regions)

  const massOf = (v: OutfitPartView): number => {
    const m = masses.get(v.part.id) ?? 0
    return m > 0 ? m : (v.style.visualWeight ?? tuning.secondaryVisualWeight)
  }
  const visibleOf = (v: OutfitPartView): number => {
    const w = visible.get(v.part.id) ?? 0
    if (w > 0) return w
    // 无任何覆盖的次要件（装饰/鞋袜占位）按兜底权重算可见。
    return masses.get(v.part.id) === undefined
      ? (v.style.visualWeight ?? tuning.secondaryVisualWeight)
      : 0
  }

  const visibleSerious = aggregate(
    views.map(v => ({ value: v.style.serious, weight: visibleOf(v) })),
    'average',
  )
  const trueErotic = aggregate(
    views.map(v => ({ value: v.effective.erotic, weight: massOf(v) })),
    tuning.eroticAggregate,
  )
  const visibleErotic = aggregate(
    views.map(v => ({ value: v.effective.erotic, weight: visibleOf(v) })),
    tuning.eroticAggregate,
  )

  return {
    visibleSerious,
    trueErotic,
    trueContrast: contrast(visibleSerious, trueErotic),
    visibleErotic,
    visibleContrast: contrast(visibleSerious, visibleErotic),
  }
}
