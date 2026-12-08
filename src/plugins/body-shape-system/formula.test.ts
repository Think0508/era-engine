// 注释：阴茎状态模型纯数学层单测（无 loadMod → 单元层）。
// 覆盖：三锚点（S=0/83/91/100）、单调、连续、钳制、k=1 恒定、围度后启动、模型校验。

import { describe, it, expect } from 'vitest'
import {
  type FeatureStateModel,
  clampState,
  flaccidFromReference,
  normalFactor,
  normalMaxFromReference,
  resolveFromBase,
  resolveFromReference,
  superMaxFromReference,
  validateModel,
} from './formula'

const MODEL: FeatureStateModel = {
  reference: 83,
  anchor: 91,
  theory: 100,
  length: { s0: 10, k: 35, n: 1.8, superDelta: 0.2 },
  girth: { s0: 35, k: 30, n: 2.2, superDelta: 0.1 },
}

const LEN_REF = 15
const LEN_K = 1.64
const GIRTH_REF = 11
const GIRTH_K = 1.35

describe('阴茎状态模型 formula', () => {
  it('S=83 精确等于 authored 常态勃起值', () => {
    expect(resolveFromReference(LEN_REF, LEN_K, MODEL.length, 83, MODEL)).toBeCloseTo(15, 9)
    expect(resolveFromReference(GIRTH_REF, GIRTH_K, MODEL.girth, 83, MODEL)).toBeCloseTo(11, 9)
  })

  it('S=0 疲软 = 参考值 / A(83)', () => {
    const fl = flaccidFromReference(LEN_REF, LEN_K, MODEL.length, MODEL)
    expect(fl).toBeCloseTo(9.276, 3)
    expect(resolveFromReference(LEN_REF, LEN_K, MODEL.length, 0, MODEL)).toBeCloseTo(fl, 9)
    expect(flaccidFromReference(GIRTH_REF, GIRTH_K, MODEL.girth, MODEL)).toBeCloseTo(8.311, 3)
  })

  it('S=91 正常最大 = 参考值 × k / A(83)', () => {
    expect(normalMaxFromReference(LEN_REF, LEN_K, MODEL.length, MODEL)).toBeCloseTo(15.213, 3)
    expect(normalMaxFromReference(GIRTH_REF, GIRTH_K, MODEL.girth, MODEL)).toBeCloseTo(11.219, 3)
  })

  it('S=100 超常最大 = 正常最大 × (1+δ)', () => {
    const nl = normalMaxFromReference(LEN_REF, LEN_K, MODEL.length, MODEL)
    const ng = normalMaxFromReference(GIRTH_REF, GIRTH_K, MODEL.girth, MODEL)
    expect(superMaxFromReference(LEN_REF, LEN_K, MODEL.length, MODEL)).toBeCloseTo(nl * 1.2, 9)
    expect(superMaxFromReference(GIRTH_REF, GIRTH_K, MODEL.girth, MODEL)).toBeCloseTo(ng * 1.1, 9)
  })

  it('0→100 步进 0.5 单调不减', () => {
    let prevL = -Infinity
    let prevC = -Infinity
    for (let s = 0; s <= 100; s += 0.5) {
      const l = resolveFromReference(LEN_REF, LEN_K, MODEL.length, s, MODEL)
      const c = resolveFromReference(GIRTH_REF, GIRTH_K, MODEL.girth, s, MODEL)
      expect(l).toBeGreaterThanOrEqual(prevL - 1e-9)
      expect(c).toBeGreaterThanOrEqual(prevC - 1e-9)
      prevL = l
      prevC = c
    }
  })

  it('S=91 处连续（正常通道截平 / 超常通道从 0 起步）', () => {
    const l91 = resolveFromReference(LEN_REF, LEN_K, MODEL.length, 91, MODEL)
    const lJust = resolveFromReference(LEN_REF, LEN_K, MODEL.length, 90.999, MODEL)
    expect(Math.abs(l91 - lJust)).toBeLessThan(1e-3)
  })

  it('S 越界/非有限被钳制', () => {
    expect(clampState(-5, 100)).toBe(0)
    expect(clampState(150, 100)).toBe(100)
    expect(clampState(NaN, 100)).toBe(0)
    expect(resolveFromReference(LEN_REF, LEN_K, MODEL.length, -10, MODEL))
      .toBeCloseTo(resolveFromReference(LEN_REF, LEN_K, MODEL.length, 0, MODEL), 9)
    expect(resolveFromReference(LEN_REF, LEN_K, MODEL.length, 150, MODEL))
      .toBeCloseTo(resolveFromReference(LEN_REF, LEN_K, MODEL.length, 100, MODEL), 9)
  })

  it('k=1 且 δ=0 时尺寸恒定', () => {
    const flat: FeatureStateModel = { ...MODEL, length: { ...MODEL.length, superDelta: 0 } }
    for (const s of [0, 30, 83, 91, 100]) {
      expect(resolveFromReference(10, 1, flat.length, s, flat)).toBeCloseTo(10, 9)
      expect(normalMaxFromReference(10, 1, flat.length, flat)).toBeCloseTo(10, 9)
      expect(superMaxFromReference(10, 1, flat.length, flat)).toBeCloseTo(10, 9)
    }
  })

  it('围度晚于长度启动（S=50 时围度进度更小）', () => {
    expect(normalFactor(50, MODEL.girth, 91)).toBeLessThan(normalFactor(50, MODEL.length, 91))
    expect(normalFactor(50, MODEL.length, 91)).toBeCloseTo(0.683, 3)
    expect(normalFactor(50, MODEL.girth, 91)).toBeCloseTo(0.224, 3)
  })

  it('反算往返：参考值 → 疲软 → 参考值', () => {
    const cases: [number, number, any][] = [
      [LEN_REF, LEN_K, MODEL.length],
      [GIRTH_REF, GIRTH_K, MODEL.girth],
    ]
    for (const [ref, k, ch] of cases) {
      const fl = flaccidFromReference(ref, k, ch, MODEL)
      expect(resolveFromBase(fl, k, ch, 83, MODEL)).toBeCloseTo(ref, 9)
    }
  })

  it('尺寸线性缩放：潜在 × factor → 全段 × factor（硬度不在此层）', () => {
    const f = 0.585
    for (const s of [0, 50, 83, 91, 100]) {
      const a = resolveFromReference(LEN_REF, LEN_K, MODEL.length, s, MODEL)
      const b = resolveFromReference(LEN_REF * f, LEN_K, MODEL.length, s, MODEL)
      expect(b).toBeCloseTo(a * f, 9)
    }
  })

  it('validateModel：合法模型无错误；非法参数逐条报错', () => {
    expect(validateModel(MODEL)).toEqual([])
    const badRef = validateModel({ ...MODEL, reference: 91 })
    expect(badRef.join('\n')).toMatch(/reference/)
    const badS0 = validateModel({ ...MODEL, length: { ...MODEL.length, s0: 95 } })
    expect(badS0.join('\n')).toMatch(/s0/)
    const badK = validateModel({ ...MODEL, length: { ...MODEL.length, k: 0 } })
    expect(badK.join('\n')).toMatch(/k 必须 > 0/)
    const badDelta = validateModel({ ...MODEL, length: { ...MODEL.length, superDelta: -0.1 } })
    expect(badDelta.join('\n')).toMatch(/super_delta/)
  })
})
