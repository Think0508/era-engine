import { describe, expect, it } from 'vitest'
import { compileScopedCondition, type ScopedConditionResolver } from './condition-engine'
import { evaluateScoreSpec, type ScoreSpec } from './scoring'

function resolver(values: Record<string, number>): ScopedConditionResolver {
  return path => (Object.prototype.hasOwnProperty.call(values, path)
    ? { found: true, value: values[path] }
    : { found: false })
}

function evaluate(spec: ScoreSpec, values: Record<string, number>) {
  const resolve = resolver(values)
  return evaluateScoreSpec(
    spec,
    source => (Object.prototype.hasOwnProperty.call(values, source)
      ? { found: true, value: values[source] }
      : { found: false }),
    compiled => compiled.evaluate(resolve),
  )
}

describe('core scoring（ScoreSpec）', () => {
  it('原始项与归一化项：无 range 用 raw×weight，有 range 用 clamp01 归一化×weight', () => {
    const spec: ScoreSpec = {
      base: 5,
      terms: [
        { source: 'dim.d', weight: 0.5 },
        { source: 'trait.shame', weight: 40, range: { from: 0, to: 100 } },
        { source: 'trait.shame', weight: 20, range: { from: 60, to: 100 } },
      ],
      modifiers: [],
    }
    const result = evaluate(spec, { 'dim.d': 100, 'trait.shame': 90 })
    // 5 + 100*0.5 + 0.9*40 + clamp01((90-60)/40)=0.75*20 = 5 + 50 + 36 + 15 = 106 → clamp 100
    expect(result.breakdown.terms.map(t => t.contribution)).toEqual([50, 36, 15])
    expect(result.breakdown.terms[1].normalized).toBeCloseTo(0.9)
    expect(result.score).toBe(100)
  })

  it('归一化区间钳制在 0..1，负权重可表示抑制', () => {
    const spec: ScoreSpec = {
      base: 50,
      terms: [
        { source: 'x', weight: 20, range: { from: 0, to: 100 } },
        { source: 'y', weight: -30, range: { from: 0, to: 100 } },
      ],
      modifiers: [],
    }
    const result = evaluate(spec, { x: 200, y: 100 })
    // 50 + 20 - 30 = 40
    expect(result.score).toBe(40)
    expect(result.breakdown.terms[0].normalized).toBe(1)
  })

  it('term/modifier 的 when 条件：满足才生效，缺失字段 fail-closed 并记入 missingSources', () => {
    const spec: ScoreSpec = {
      base: 10,
      terms: [
        { source: 'a', weight: 20, range: { from: 0, to: 100 }, when: compileScopedCondition('flag.x >= 1') },
        { source: 'b', weight: 10, range: { from: 0, to: 100 }, when: compileScopedCondition('flag.x < 1') },
      ],
      modifiers: [
        { when: compileScopedCondition('flag.missing >= 1'), add: 100 },
        { when: compileScopedCondition('flag.x >= 1'), add: 5, mul: 2 },
      ],
    }
    const result = evaluate(spec, { a: 50, b: 50, 'flag.x': 1 })
    // base 10 + a(0.5*20=10) + b skipped + add 5 = 25 → ×2 = 50
    expect(result.score).toBe(50)
    expect(result.breakdown.terms[1].skipped).toBe('when')
    expect(result.breakdown.modifiers[0]).toMatchObject({ applied: false })
    expect(result.missingSources).toContain('flag.missing')
  })

  it('来源缺失贡献 0 并记录一次 missingSources；全部缺失仍可求值', () => {
    const spec: ScoreSpec = {
      base: 0,
      terms: [
        { source: 'missing.a', weight: 50 },
        { source: 'missing.a', weight: 20 },
      ],
      modifiers: [],
    }
    const result = evaluate(spec, {})
    expect(result.score).toBe(0)
    expect(result.missingSources).toEqual(['missing.a'])
    expect(result.breakdown.terms.every(t => t.skipped === 'missing')).toBe(true)
  })

  it('乘修正先于四舍五入/钳制；modifier add 累加后整体乘 mul', () => {
    const spec: ScoreSpec = {
      base: 20,
      terms: [{ source: 'v', weight: 30, range: { from: 0, to: 100 } }],
      modifiers: [
        { add: 10 },
        { add: 5, mul: 0.5 },
        { when: compileScopedCondition('neg == 1'), mul: 2 },
      ],
    }
    // raw = 20 + 15 + 10 + 5 = 50; mul = 0.5 * 1 (neg missing → not applied) = 0.5 → 25
    const result = evaluate(spec, { v: 50 })
    expect(result.breakdown.rawScore).toBe(50)
    expect(result.breakdown.addTotal).toBe(15)
    expect(result.breakdown.mulProduct).toBe(0.5)
    expect(result.score).toBe(25)
    expect(result.missingSources).toEqual(['neg'])

    const negative = evaluate(spec, { v: 50, neg: 1 })
    expect(negative.score).toBe(50)
  })
})
