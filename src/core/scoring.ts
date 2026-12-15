// 注释：通用评分规格（ScoreSpec）纯求值器——评价维度与交互行动共用。
// 语义：
//   - term 有 range：取值先归一化 clamp01((value-from)/(to-from))，贡献 = normalized × weight；
//   - term 无 range：原始值 × weight（供 facets/traits/context 简写表编译的原始线性项使用）；
//   - when 条件未满足 → 跳过该 term（不计贡献）；来源缺失 → 贡献 0 并记录 missingSources；
//   - modifier：满足 when 时累加 add、累乘 mul；
//   - score = clamp(0..100, round((base + Σterm + Σadd) × Πmul))。
// 求值不读全局状态，来源解析与条件求值由调用方通过 QueryScope/条件闭包注入。

import type {
  CompiledScopedCondition,
  ScopedConditionResolver,
  ScopedConditionResult,
} from './condition-engine'

export interface ScoreRange {
  from: number
  to: number
}

export interface ScoreTerm {
  source: string
  weight: number
  /** 存在 = 归一化区间；缺省 = 原始值×权重 */
  range?: ScoreRange
  when?: CompiledScopedCondition
}

/** 条件编译前（TOML/定义层）的考虑项形状 */
export interface RawScoreTerm {
  source: string
  weight: number
  range?: ScoreRange
  when?: string
}

export interface ScoreModifier {
  when?: CompiledScopedCondition
  add?: number
  mul?: number
}

export interface RawScoreModifier {
  when?: string
  add?: number
  mul?: number
}

export interface ScoreSpec {
  base: number
  terms: readonly ScoreTerm[]
  modifiers: readonly ScoreModifier[]
}

export interface ScoreTermTrace {
  source: string
  weight: number
  range: ScoreRange | null
  /** 原始数值（非有限/缺失为 null） */
  value: number | null
  /** range 归一化值（无 range 时为 null） */
  normalized: number | null
  contribution: number
  skipped: 'when' | 'missing' | null
  conditionMissing?: string[]
}

export interface ScoreModifierTrace {
  add?: number
  mul?: number
  applied: boolean
  conditionMissing?: string[]
}

export interface ScoreBreakdown {
  base: number
  terms: ScoreTermTrace[]
  modifiers: ScoreModifierTrace[]
  addTotal: number
  mulProduct: number
  /** 乘修正前的分（base + Σterm + Σadd） */
  rawScore: number
  score: number
}

export interface ScoreEvaluation {
  score: number
  breakdown: ScoreBreakdown
  /** 被考虑项引用但解析缺失的来源（去重，保留首次出现顺序） */
  missingSources: string[]
}

export type ScoreSourceResolution = { found: boolean; value?: number }
export type ScoreSourceResolver = (source: string) => ScoreSourceResolution
export type ScoreConditionEvaluator = (
  condition: CompiledScopedCondition,
) => ScopedConditionResult

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

export function evaluateScoreSpec(
  spec: ScoreSpec,
  resolveSource: ScoreSourceResolver,
  evaluateCondition: ScoreConditionEvaluator,
): ScoreEvaluation {
  const missingSources: string[] = []
  const terms: ScoreTermTrace[] = []
  let rawTotal = spec.base

  for (const term of spec.terms) {
    let skipped: ScoreTermTrace['skipped'] = null
    let conditionMissing: string[] | undefined
    if (term.when) {
      const condition = evaluateCondition(term.when)
      if (!condition.pass) {
        skipped = 'when'
        if (condition.missing.length > 0) {
          conditionMissing = [...condition.missing]
          for (const ref of condition.missing) {
            if (!missingSources.includes(ref)) missingSources.push(ref)
          }
        }
        terms.push({
          source: term.source,
          weight: term.weight,
          range: term.range ?? null,
          value: null,
          normalized: null,
          contribution: 0,
          skipped,
          ...(conditionMissing ? { conditionMissing } : {}),
        })
        continue
      }
    }

    const resolved = resolveSource(term.source)
    if (!resolved.found || typeof resolved.value !== 'number' || !Number.isFinite(resolved.value)) {
      skipped = 'missing'
      if (!missingSources.includes(term.source)) missingSources.push(term.source)
      terms.push({
        source: term.source,
        weight: term.weight,
        range: term.range ?? null,
        value: null,
        normalized: null,
        contribution: 0,
        skipped,
      })
      continue
    }

    const value = resolved.value
    const normalized = term.range
      ? clamp01((value - term.range.from) / (term.range.to - term.range.from))
      : null
    const effective = normalized === null ? value : normalized
    const contribution = effective * term.weight
    rawTotal += contribution
    terms.push({
      source: term.source,
      weight: term.weight,
      range: term.range ?? null,
      value,
      normalized,
      contribution,
      skipped: null,
    })
  }

  const modifiers: ScoreModifierTrace[] = []
  let addTotal = 0
  let mulProduct = 1
  for (const modifier of spec.modifiers) {
    let conditionMissing: string[] | undefined
    let applied = true
    if (modifier.when) {
      const condition = evaluateCondition(modifier.when)
      if (!condition.pass) {
        applied = false
        if (condition.missing.length > 0) {
          conditionMissing = [...condition.missing]
          for (const ref of condition.missing) {
            if (!missingSources.includes(ref)) missingSources.push(ref)
          }
        }
      }
    }
    if (applied) {
      if (modifier.add !== undefined) addTotal += modifier.add
      if (modifier.mul !== undefined) mulProduct *= modifier.mul
    }
    modifiers.push({
      ...(modifier.add !== undefined ? { add: modifier.add } : {}),
      ...(modifier.mul !== undefined ? { mul: modifier.mul } : {}),
      applied,
      ...(conditionMissing ? { conditionMissing } : {}),
    })
  }

  const rawScore = rawTotal + addTotal
  const score = clampScore(rawScore * mulProduct)
  return {
    score,
    breakdown: {
      base: spec.base,
      terms,
      modifiers,
      addTotal,
      mulProduct,
      rawScore,
      score,
    },
    missingSources,
  }
}

/**
 * 条件求值闭包工厂：接受显式 resolver，便于把条件编译对象接到 QueryScope。
 */
export function createConditionEvaluator(
  resolver: ScopedConditionResolver,
): ScoreConditionEvaluator {
  return condition => condition.evaluate(resolver)
}
