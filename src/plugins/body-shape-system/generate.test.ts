// 注释：阴茎随机生成 + 生长因子的纯函数测试（unit；固定种子 LCG，不做无种子统计断言）。
// 覆盖：初始量范围/均值、尾部模式、A_max 分组、儿童当前=基准×因子、16 岁=基准、阶段/是否成年、因子插值、无 growth 退化。

import { describe, it, expect } from 'vitest'
import type { FeatureGrowthDef, PenisGenerationDef } from './types'
import type { FeatureStateModel } from './formula'
import { flaccidFromReference } from './formula'
import { ageFactors, factorAt, samplePenis } from './generate'

const MODEL: FeatureStateModel = {
  reference: 83,
  anchor: 91,
  theory: 100,
  length: { s0: 10, k: 35, n: 1.8, superDelta: 0.2 },
  girth: { s0: 35, k: 30, n: 2.2, superDelta: 0.1 },
}

const GROWTH: FeatureGrowthDef = {
  age_start: 1,
  age_mature: 16,
  factors: {
    length: {
      1: 0.463, 2: 0.479, 3: 0.485, 4: 0.489, 5: 0.502, 6: 0.523,
      7: 0.525, 8: 0.541, 9: 0.547, 10: 0.550, 11: 0.585,
      12: 0.724, 13: 0.826, 14: 0.946, 15: 1.0, 16: 1.0,
    },
    girth: {
      1: 0.389, 2: 0.418, 3: 0.484, 4: 0.494, 5: 0.509, 6: 0.524,
      7: 0.524, 8: 0.524, 9: 0.531, 10: 0.531, 11: 0.553,
      12: 0.706, 13: 0.851, 14: 0.949, 15: 1.0, 16: 1.0,
    },
  },
}

const GEN: PenisGenerationDef = {
  population_weights: { CN: 1.0, global: 0.0 },
  tail_mode: true,
  tail_prob: 0.05,
  length_bounds: [7.0, 20.0],
  girth_bounds: [6.0, 16.0],
  length_tail_low: [1.0, 10.0],
  length_tail_high: [14.0, 22.0],
  girth_tail_low: [3.0, 9.0],
  girth_tail_high: [12.0, 17.0],
  populations: {
    CN: { length_mean: 12.42, length_sd: 1.63, girth_mean: 10.75, girth_sd: 1.34 },
    global: { length_mean: 13.12, length_sd: 1.66, girth_mean: 11.66, girth_sd: 1.10 },
  },
  kL: {
    main: { weight: 0.8, mean: 1.64, sd: 0.22, min: 1.02, max: 2.8 },
    low: { weight: 0.1, min: 1.02, max: 1.3 },
    high: { weight: 0.1, min: 1.9, max: 2.8 },
  },
  kC: {
    main: { weight: 0.8, mean: 1.35, sd: 0.08, min: 1.02, max: 1.7 },
    low: { weight: 0.1, min: 1.02, max: 1.2 },
    high: { weight: 0.1, min: 1.4, max: 1.7 },
  },
  hardness: {
    p_exception: 0,
    p_low_tail: 0.05,
    low_tail: { min: 100, max: 500 },
    p_high_tail: 0.05,
    high_tail: { min: 1300, max: 2000 },
    main: { mean: 795, sd: 175, min: 300, max: 1500 },
    exception: { min: 100, max: 300 },
  },
  traits: {
    持久度: { mean: 50, sd: 15, min: 0, max: 100 },
    恢复力: { mean: 50, sd: 15, min: 0, max: 100 },
  },
}

// 持久度/恢复力生成参数（单独夹具：不改变既有统计用例的 rng 序列）
const TRAITS: PenisGenerationDef['traits'] = {
  持久度: { mean: 50, sd: 15, min: 0, max: 100 },
  恢复力: { mean: 50, sd: 15, min: 0, max: 100 },
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('阴茎随机生成 generate', () => {
  it('初始量在范围内；成人（age 16）当前=基准；均值接近参数', () => {
    const rng = lcg(12345)
    const n = 3000
    let sumL = 0
    let sumC = 0
    let sumKL = 0
    let sumKC = 0
    let sumA = 0
    let sumStamina = 0
    let sumRecovery = 0
    for (let i = 0; i < n; i++) {
      const g = samplePenis(GEN, MODEL, GROWTH, { age: 16 }, rng)
      expect(g.定型基准长度).toBeGreaterThanOrEqual(1)
      expect(g.定型基准长度).toBeLessThanOrEqual(22)
      expect(g.定型基准围度).toBeGreaterThanOrEqual(3)
      expect(g.定型基准围度).toBeLessThanOrEqual(17)
      expect(g.长度膨胀系数).toBeGreaterThanOrEqual(1.02)
      expect(g.长度膨胀系数).toBeLessThanOrEqual(2.8)
      expect(g.围度膨胀系数).toBeGreaterThanOrEqual(1.02)
      expect(g.围度膨胀系数).toBeLessThanOrEqual(1.7)
      expect(g.最大硬度).toBeGreaterThanOrEqual(100)
      expect(g.最大硬度).toBeLessThanOrEqual(2000)
      expect(g.持久度).toBeGreaterThanOrEqual(0)
      expect(g.持久度).toBeLessThanOrEqual(100)
      expect(g.恢复力).toBeGreaterThanOrEqual(0)
      expect(g.恢复力).toBeLessThanOrEqual(100)
      expect(g.成长因子长度).toBe(1)
      expect(g.成长因子围度).toBe(1)
      expect(g.阶段).toBe('成人')
      expect(g.是否成年).toBe(true)
      expect(g.常态勃起长度).toBeCloseTo(g.定型基准长度, 9)
      expect(g.常态勃起围度).toBeCloseTo(g.定型基准围度, 9)
      sumL += g.定型基准长度
      sumC += g.定型基准围度
      sumKL += g.长度膨胀系数
      sumKC += g.围度膨胀系数
      sumA += g.最大硬度
      sumStamina += g.持久度
      sumRecovery += g.恢复力
    }
    expect(sumL / n).toBeCloseTo(12.4, 0)
    expect(sumC / n).toBeCloseTo(10.7, 0)
    expect(sumKL / n).toBeCloseTo(1.66, 1)
    expect(sumKC / n).toBeCloseTo(1.35, 1)
    expect(sumA / n).toBeCloseTo(813, -1)
    expect(sumStamina / n).toBeGreaterThan(45)
    expect(sumStamina / n).toBeLessThan(55)
    expect(sumRecovery / n).toBeGreaterThan(45)
    expect(sumRecovery / n).toBeLessThan(55)
  })

  it('尾部越界：长度 <7 / >20、围度 <6 / >16 的低概率（重叠段不单算）', () => {
    const rng = lcg(7)
    const n = 4000
    let lenLow = 0
    let lenHigh = 0
    let girLow = 0
    let girHigh = 0
    for (let i = 0; i < n; i++) {
      const g = samplePenis(GEN, MODEL, GROWTH, { age: 16 }, rng)
      if (g.定型基准长度 < 7) lenLow++
      if (g.定型基准长度 > 20) lenHigh++
      if (g.定型基准围度 < 6) girLow++
      if (g.定型基准围度 > 16) girHigh++
    }
    expect(lenLow / n).toBeGreaterThan(0.015)
    expect(lenLow / n).toBeLessThan(0.06)
    expect(lenHigh / n).toBeGreaterThan(0.003)
    expect(lenHigh / n).toBeLessThan(0.03)
    expect(girLow / n).toBeGreaterThan(0.008)
    expect(girLow / n).toBeLessThan(0.05)
    expect(girHigh / n).toBeGreaterThan(0.002)
    expect(girHigh / n).toBeLessThan(0.03)
  })

  it('A_max 分组：低尾约 5%、高尾约 5%、主 90%；p_exception=0 → 无 exception', () => {
    const rng = lcg(99)
    const n = 5000
    let low = 0
    let high = 0
    let exception = 0
    let main = 0
    for (let i = 0; i < n; i++) {
      const g = samplePenis(GEN, MODEL, GROWTH, { age: 16 }, rng)
      if (g.硬度组 === 'main_tail_low') low++
      else if (g.硬度组 === 'main_tail_high') high++
      else if (g.硬度组 === 'exception') exception++
      else main++
    }
    expect(exception).toBe(0)
    expect(low / n).toBeGreaterThan(0.03)
    expect(low / n).toBeLessThan(0.08)
    expect(high / n).toBeGreaterThan(0.03)
    expect(high / n).toBeLessThan(0.08)
    expect(main / n).toBeGreaterThan(0.85)
    expect(main / n).toBeLessThan(0.95)
  })

  it('儿童：当前 = 基准 × 因子；16 岁 = 基准；疲软同步缩放', () => {
    const rng = lcg(2024)
    for (const age of [1, 11, 12, 13, 14, 16]) {
      const g = samplePenis(GEN, MODEL, GROWTH, { age }, rng)
      const f = ageFactors(age, GROWTH)
      expect(g.成长因子长度).toBeCloseTo(f.length, 9)
      expect(g.成长因子围度).toBeCloseTo(f.girth, 9)
      expect(g.阶段).toBe(age >= 16 ? '成人' : '儿童')
      expect(g.是否成年).toBe(age >= 16)
      expect(g.常态勃起长度).toBeCloseTo(g.定型基准长度 * f.length, 9)
      expect(g.常态勃起围度).toBeCloseTo(g.定型基准围度 * f.girth, 9)
      expect(g.疲软长度).toBeCloseTo(flaccidFromReference(g.常态勃起长度, g.长度膨胀系数, MODEL.length, MODEL), 9)
    }
    const g16 = samplePenis(GEN, MODEL, GROWTH, { age: 16 }, rng)
    expect(g16.成长因子长度).toBe(1)
    expect(g16.常态勃起长度).toBeCloseTo(g16.定型基准长度, 9)
  })

  it('持久度/恢复力不随年龄成长：同一 RNG 序列下 1 岁与 16 岁相同；缺 traits 取中性 50', () => {
    const a = samplePenis(GEN, MODEL, GROWTH, { age: 1 }, lcg(777))
    const b = samplePenis(GEN, MODEL, GROWTH, { age: 16 }, lcg(777))
    expect(a.持久度).toBe(b.持久度)
    expect(a.恢复力).toBe(b.恢复力)
    expect(a.定型基准长度).toBe(b.定型基准长度)
    const plain = samplePenis({ ...GEN, traits: undefined }, MODEL, GROWTH, { age: 16 }, lcg(1))
    expect(plain.持久度).toBe(50)
    expect(plain.恢复力).toBe(50)
  })

  it('ageFactors：缺失/≥16 → 1；<=0 → start 因子；小数插值；无 growth → 1', () => {
    expect(ageFactors(null, GROWTH)).toEqual({ length: 1, girth: 1 })
    expect(ageFactors(16, GROWTH)).toEqual({ length: 1, girth: 1 })
    expect(ageFactors(18, GROWTH)).toEqual({ length: 1, girth: 1 })
    expect(ageFactors(0, GROWTH).length).toBeCloseTo(0.463, 9)
    expect(ageFactors(-1, GROWTH).length).toBeCloseTo(0.463, 9)
    expect(ageFactors(11, GROWTH)).toEqual({ length: 0.585, girth: 0.553 })
    expect(ageFactors(11.5, GROWTH).length).toBeCloseTo((0.585 + 0.724) / 2, 9)
    expect(ageFactors(11, undefined)).toEqual({ length: 1, girth: 1 })
  })

  it('factorAt：mature 处取 1；低于 start 取 start', () => {
    expect(factorAt(16, 1, 16, GROWTH.factors.length)).toBe(1)
    expect(factorAt(0, 1, 16, GROWTH.factors.length)).toBeCloseTo(0.463, 9)
    expect(factorAt(11, 1, 16, GROWTH.factors.length)).toBe(0.585)
  })

  it('持久度/恢复力生成：落在 [0,100]，均值约 50；缺省 traits → 50', () => {
    const rng = lcg(2026)
    const xs: number[] = []
    const ys: number[] = []
    for (let i = 0; i < 2000; i++) {
      const g = samplePenis({ ...GEN, traits: TRAITS }, MODEL, undefined, {}, rng)
      xs.push(g.持久度)
      ys.push(g.恢复力)
    }
    for (const v of [...xs, ...ys]) expect(v >= 0 && v <= 100).toBe(true)
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
    expect(avg(xs)).toBeGreaterThan(45)
    expect(avg(xs)).toBeLessThan(55)
    expect(avg(ys)).toBeGreaterThan(45)
    expect(avg(ys)).toBeLessThan(55)
    // 未配置 traits 的旧数据 → 确定性 50（不吞 rng）
    const { traits: _omit, ...genNoTraits } = GEN
    const noTraits = samplePenis(genNoTraits as PenisGenerationDef, MODEL, undefined, {}, lcg(1))
    expect(noTraits.持久度).toBe(50)
    expect(noTraits.恢复力).toBe(50)
  })

  it('population 覆盖：global 人群；未知人群抛错', () => {
    const g = samplePenis(GEN, MODEL, GROWTH, { age: 16, population: 'global' }, lcg(1))
    expect(g.抽样人群).toBe('global')
    expect(() => samplePenis(GEN, MODEL, GROWTH, { age: 16, population: 'xx' }, lcg(1))).toThrow(/未知人群/)
  })
})
