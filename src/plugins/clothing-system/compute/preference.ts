// 风格偏好：样式轴线值 × 角色权重（纯函数）
import { filterStyles, getCatalog } from '../catalog'
import type { StyleFilter } from '../catalog'
import type { AxisDef, PreferenceCatalog, StyleDef } from '../types'
import { clamp, clamp01 } from './part'

/** 样式的静态暴露度估计（无层序、无遮挡上下文）：cover 条目的平均不透明度。 */
export function styleExposure(style: StyleDef): number {
  if (!style.cover.length) return 0
  let sum = 0
  for (const cover of style.cover) {
    const transparency = cover.transparency ?? style.transparency
    sum += cover.coverage * (1 - transparency)
  }
  return clamp01(sum / style.cover.length)
}

/** 一个样式在一条轴上的值：tag 轴 0/1，numeric 轴 0-1。 */
export function axisValue(axis: AxisDef, style: StyleDef): number {
  if (axis.kind === 'tag') {
    if (style.tags.includes(axis.id)) return 1
    if (axis.fromTags?.some(tag => style.tags.includes(tag))) return 1
    return 0
  }
  switch (axis.source) {
    case 'region_exposure': return styleExposure(style)
    case 'style_serious': return style.serious / 100
    case 'style_erotic': return style.erotic / 100
    default: return 0
  }
}

export function styleAxisVector(
  style: StyleDef,
  preference: PreferenceCatalog = getCatalog().preference,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const axis of preference.axes.values()) out[axis.id] = axisValue(axis, style)
  return out
}

// 个体值先围绕中性值归一化，避免“所有系数为正 → 所有角色都偏高”的偏置。
// 软区间大部分是 0-100，中心 50、半幅 50；有符号个体值被钳制到 -1..1。
const TRAIT_CENTER = 50
const TRAIT_HALF_RANGE = 50

export function normalizeTrait(value: number): number {
  return clamp((value - TRAIT_CENTER) / TRAIT_HALF_RANGE, -1, 1)
}

/** 从 trait 语义角色派生角色权重；结果钳制在 -1..1。 */
export function derivePreferenceWeights(
  traits: Record<string, number | null | undefined>,
  preference: PreferenceCatalog = getCatalog().preference,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const rule of preference.derivations) {
    let sum = 0
    for (const [role, coefficient] of Object.entries(rule.coefficients)) {
      const value = traits[role]
      if (typeof value === 'number') sum += normalizeTrait(value) * coefficient
    }
    out[rule.axis] = clamp(sum, -1, 1)
  }
  return out
}

/** dot(角色权重, 样式轴线值 × 情境倍率)。 */
export function scoreStyle(
  style: StyleDef,
  weights: Record<string, number>,
  context: Record<string, number> = {},
  preference: PreferenceCatalog = getCatalog().preference,
): number {
  const vector = styleAxisVector(style, preference)
  let score = 0
  for (const [axis, weight] of Object.entries(weights)) {
    const value = vector[axis] ?? 0
    if (value === 0 || weight === 0) continue
    score += weight * value * (context[axis] ?? 1)
  }
  return score
}

/**
 * 按偏好从高到低排序；同分按 id 稳定排序。
 * bonus 是选择层加项（如熟悉度 × 粘性），不进入偏好点积本身。
 */
export function rankStyles(
  weights: Record<string, number>,
  filter: StyleFilter = {},
  context: Record<string, number> = {},
  bonus?: (style: StyleDef) => number,
): StyleDef[] {
  return filterStyles(filter)
    .map(style => ({ style, score: scoreStyle(style, weights, context) + (bonus ? bonus(style) : 0) }))
    .sort((a, b) => b.score - a.score || a.style.id.localeCompare(b.style.id))
    .map(entry => entry.style)
}
