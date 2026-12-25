// 风格偏好：样式轴线值 × 角色权重（纯函数）
import { filterStyles, getCatalog } from '../catalog'
import type { StyleFilter } from '../catalog'
import type { AxisDef, PreferenceCatalog, PreferenceProfile, StyleDef, TraitGender } from '../types'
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
// 0..100：中心 50、半幅 50；−100..100（H 字段）：50 为中性，负侧半幅 150。
export function normalizeTrait(value: number, bipolar = false): number {
  if (!bipolar) return clamp((value - 50) / 50, -1, 1)
  if (value >= 50) return clamp((value - 50) / 50, -1, 1)
  return clamp((value - 50) / 150, -1, 1)
}

function softmax(scores: Map<string, number>): Record<string, number> {
  const max = Math.max(...scores.values())
  const out: Record<string, number> = {}
  let sum = 0
  for (const [id, score] of scores) {
    const value = Math.exp(score - max)
    out[id] = value
    sum += value
  }
  if (sum > 0) for (const id of Object.keys(out)) out[id] /= sum
  return out
}

/** 原型隶属度（全量，归一化到 1）。 */
function archetypeDistribution(
  traits: Record<string, number | null | undefined>,
  preference: PreferenceCatalog,
): Record<string, number> {
  const scores = new Map<string, number>()
  const tau = preference.model.archetypeTemperature
  for (const [id, archetype] of preference.archetypes) {
    let sum = 0
    let n = 0
    for (const [role, center] of Object.entries(archetype.centroid)) {
      const value = traits[role]
      if (typeof value !== 'number') continue
      const bipolar = preference.bipolarTraits.has(role)
      const delta = normalizeTrait(value, bipolar) - normalizeTrait(center, bipolar)
      sum += delta * delta
      n += 1
    }
    if (n > 0) scores.set(id, -sum / n / tau)
  }
  return scores.size ? softmax(scores) : {}
}

/** 只留 top-k 并归一化（默认 4 个，低于 minShare 的丢掉）。 */
export function topArchetypes(distribution: Record<string, number>, k = 4, minShare = 0.02): Record<string, number> {
  const entries = Object.entries(distribution)
    .filter(([, value]) => value >= minShare)
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
  const sum = entries.reduce((acc, [, value]) => acc + value, 0)
  const out: Record<string, number> = {}
  for (const [id, value] of entries) out[id] = sum > 0 ? value / sum : 0
  return out
}

/** 从 trait 语义角色派生偏好权重与原型标签。 */
export function derivePreferenceProfile(
  traits: Record<string, number | null | undefined>,
  preference: PreferenceCatalog = getCatalog().preference,
  gender?: TraitGender,
): PreferenceProfile {
  const distribution = archetypeDistribution(traits, preference)
  const preferences: Record<string, number> = {}
  for (const rule of preference.derivations) {
    if (rule.appliesTo !== 'all' && rule.appliesTo !== gender) continue
    const coefficients = gender === 'male' && rule.maleCoefficients ? rule.maleCoefficients : rule.coefficients
    let sum = 0
    for (const [role, coefficient] of Object.entries(coefficients)) {
      const value = traits[role]
      if (typeof value === 'number') sum += normalizeTrait(value, preference.bipolarTraits.has(role)) * coefficient
    }
    for (const term of rule.interactions) {
      const a = traits[term.traits[0]]
      const b = traits[term.traits[1]]
      if (typeof a !== 'number' || typeof b !== 'number') continue
      const xa = normalizeTrait(a, preference.bipolarTraits.has(term.traits[0]))
      const xb = normalizeTrait(b, preference.bipolarTraits.has(term.traits[1]))
      sum += xa * xb * term.coefficient
    }
    const archetypeCoefficients = gender === 'male' && rule.maleArchetypeCoefficients
      ? rule.maleArchetypeCoefficients
      : rule.archetypeCoefficients
    for (const [id, coefficient] of Object.entries(archetypeCoefficients)) {
      const p = distribution[id]
      if (p !== undefined) sum += p * coefficient
    }
    const calibrated = clamp(sum * rule.gain + rule.bias, -1, 1)
    preferences[rule.axis] = Math.abs(calibrated) < preference.model.softThreshold ? 0 : calibrated
  }
  return { preferences, archetypes: topArchetypes(distribution) }
}

/** 兼容旧接口：只要轴权重。 */
export function derivePreferenceWeights(
  traits: Record<string, number | null | undefined>,
  preference: PreferenceCatalog = getCatalog().preference,
  gender?: TraitGender,
): Record<string, number> {
  return derivePreferenceProfile(traits, preference, gender).preferences
}

/**
 * 从已解析的线性特征值派生偏好（clothing-preference-linear.toml）。
 * featureValues 的 key 为线性模型特征 id，值已是基础归一化值（trait 归一化 / 能力等级÷scale / 原始围度 / 年龄 / 题材 0-1）。
 */
export function deriveLinearPreferenceProfile(
  featureValues: Record<string, number>,
  preference: PreferenceCatalog,
  gender?: TraitGender,
): PreferenceProfile {
  const model = preference.linearModel
  if (!model) return { preferences: {}, archetypes: {} }
  const rules = gender === 'male' ? model.male : model.female
  const preferences: Record<string, number> = {}
  for (const [axis, rule] of rules) {
    let raw = rule.bias
    for (const [featureId, coefficient] of Object.entries(rule.coefficients)) {
      const value = featureValues[featureId]
      if (typeof value === 'number' && Number.isFinite(value)) raw += coefficient * value
    }
    const calibrated = clamp(raw, -1, 1)
    preferences[axis] = Math.abs(calibrated) < model.softThreshold ? 0 : calibrated
  }
  return { preferences, archetypes: {} }
}

/** 粘性：0-1，越高越倾向熟悉的默认选择；与偏好轴无关。 */
export function deriveStickiness(
  traits: Record<string, number | null | undefined>,
  preference: PreferenceCatalog = getCatalog().preference,
): number {
  const rule = preference.stickiness
  let sum = 0
  for (const [role, coefficient] of Object.entries(rule.coefficients)) {
    const value = traits[role]
    if (typeof value === 'number') sum += normalizeTrait(value, preference.bipolarTraits.has(role)) * coefficient
  }
  const sigmoid = 1 / (1 + Math.exp(-sum))
  return clamp01(rule.base + rule.gain * sigmoid)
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
