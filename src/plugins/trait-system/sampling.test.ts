import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadTraitDefinitions } from './load'
import { cholesky, sampleTraits } from './sampling'
import type { TraitDefinitions } from './types'

/** 固定序列随机源，测试可复现。 */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state += 0x6d2b79f5
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('trait-system · 相关采样', () => {
  it('Cholesky 还原相关矩阵', () => {
    const R = [[1, 0.6], [0.6, 1]]
    const L = cholesky(R)
    expect(L[0][0] * L[0][0]).toBeCloseTo(1, 6)
    expect(L[1][0] * L[0][0]).toBeCloseTo(0.6, 6)
    expect(L[1][0] ** 2 + L[1][1] ** 2).toBeCloseTo(1, 6)
  })

  it('采样保留相关结构并落在角色范围内', () => {
    const definitions: TraitDefinitions = {
      roles: {
        a: { min: 10, max: 90 },
        b: { min: 0, max: 100 },
      },
      sampling: {
        order: ['a', 'b'],
        traits: { a: { mean: 50, std: 15 }, b: { mean: 50, std: 20 } },
        correlation: [[1, 0.6], [0.6, 1]],
      },
    }
    const rng = seeded(42)
    const xs: number[] = []
    const ys: number[] = []
    for (let i = 0; i < 20000; i += 1) {
      const s = sampleTraits(definitions, rng)
      expect(s.a).toBeGreaterThanOrEqual(10)
      expect(s.a).toBeLessThanOrEqual(90)
      expect(s.b).toBeGreaterThanOrEqual(0)
      expect(s.b).toBeLessThanOrEqual(100)
      xs.push(s.a)
      ys.push(s.b)
    }
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length
    const mx = mean(xs)
    const my = mean(ys)
    const cov = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.length
    const sx = Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0) / xs.length)
    const sy = Math.sqrt(ys.reduce((s, y) => s + (y - my) ** 2, 0) / ys.length)
    expect(cov / (sx * sy)).toBeGreaterThan(0.5)
    expect(cov / (sx * sy)).toBeLessThan(0.7)
  })

  it('默认 trait-copula.toml：19 项统计边际、矩阵正定可分解', () => {
    const raw = readFileSync('src/plugins/trait-system/data/default/trait-copula.toml', 'utf8')
    const rawTomlMap = { '/src/plugins/trait-system/data/default/trait-copula.toml': raw }
    const defs = loadTraitDefinitions(rawTomlMap, 'test-mod')
    expect(defs.sampling).toBeDefined()
    expect(defs.sampling!.order.length).toBe(19)
    const L = cholesky(defs.sampling!.correlation)
    expect(L.every(row => row.every(v => Number.isFinite(v)))).toBe(true)
    const sample = sampleTraits(defs, seeded(7))
    expect(Object.keys(sample).length).toBe(19)
  })

  it('默认 trait.toml + copula：自信心 暂无统计，采样回落区间中点 50', () => {
    const traitRaw = readFileSync('src/plugins/trait-system/data/default/trait.toml', 'utf8')
    const copulaRaw = readFileSync('src/plugins/trait-system/data/default/trait-copula.toml', 'utf8')
    const defs = loadTraitDefinitions({
      '/src/plugins/trait-system/data/default/trait.toml': traitRaw,
      '/src/plugins/trait-system/data/default/trait-copula.toml': copulaRaw,
    }, 'test-mod')
    expect(defs.roles.self_confidence.attr).toBe('自信心')
    const sample = sampleTraits(defs, seeded(7))
    expect(Object.keys(sample).length).toBe(21)
    expect(sample.self_confidence).toBe(50)
  })

  it('没有 copula 时回落到角色区间中点', () => {
    const sample = sampleTraits({ roles: { a: { min: 0, max: 100 }, b: { min: 20, max: 40 } } })
    expect(sample).toEqual({ a: 50, b: 30 })
  })
})
