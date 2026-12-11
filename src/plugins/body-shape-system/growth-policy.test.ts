import { describe, expect, it } from 'vitest'
import type { FeatureGrowthDef } from './types'
import { projectFeature, readAnchorAge, readGrowthMode, type GrowthPolicyConfig } from './growth-policy'

const GROWTH: FeatureGrowthDef = {
  age_start: 0,
  age_mature: 16,
  factors: {
    height: { '1': 0.58, '10': 0.855, '14': 0.978, '16': 1 },
    cup: { '1': 0.03, '10': 0.15, '14': 0.85, '16': 1 },
  },
}
const CFG: GrowthPolicyConfig = {
  defaultAnchorAge: 18,
  limits: { cup: { plausibleMax: 36, warnAt: 28 } },
}
const char = (body_shape: Record<string, unknown> = {}, age = 10) =>
  ({ id: 'c1', base: { 年龄: age }, body_shape })

describe('growth-policy', () => {
  it('缺省锚点 18：行为与旧 adult×factor 完全一致', () => {
    const p = projectFeature(char({}, 10), '写实', GROWTH, 'height', 160, CFG)
    expect(p.factor).toBeCloseTo(0.855, 6)
    expect(p.current).toBeCloseTo(160 * 0.855, 6)
  })

  it('锚点处精确等于快照', () => {
    const p = projectFeature(char({ 定型年龄: 14 }, 14), '写实', GROWTH, 'height', 150, CFG)
    expect(p.factor).toBe(1)
    expect(p.current).toBe(150)
  })

  it('14 岁锚点、16 岁时按相对因子长大', () => {
    const p = projectFeature(char({ 定型年龄: 14 }, 16), '写实', GROWTH, 'height', 150, CFG)
    expect(p.factor).toBeCloseTo(1 / 0.978, 6)
    expect(p.current).toBeCloseTo(150 / 0.978, 6)
  })

  it('ageOverride 直接作为生长年龄', () => {
    const p = projectFeature(char({ 定型年龄: 14 }, 10), '写实', GROWTH, 'height', 150, CFG, 16)
    expect(p.factor).toBeCloseTo(1 / 0.978, 6)
    expect(p.current).toBeCloseTo(150 / 0.978, 6)
  })

  it('跟随：撞到可信上限即停，且快照永不被压低', () => {
    const p = projectFeature(char({ 定型年龄: 10 }, 14), '写实', GROWTH, 'cup', 10, CFG)
    expect(p.ceiling).toBe(36)
    expect(p.current).toBe(36)
    expect(p.clamped).toBe(true)
    const q = projectFeature(char({ 定型年龄: 10 }, 14), '写实', GROWTH, 'cup', 40, CFG)
    expect(q.current).toBe(40)
  })

  it('封顶：到锚点为止，回退仍变小', () => {
    const up = projectFeature(char({ 定型年龄: 14, 成长模式: '封顶' }, 16), '写实', GROWTH, 'height', 150, CFG)
    expect(up.current).toBe(150)
    const down = projectFeature(char({ 定型年龄: 14, 成长模式: '封顶' }, 10), '写实', GROWTH, 'height', 150, CFG)
    expect(down.current).toBeCloseTo(150 * 0.855 / 0.978, 6)
  })

  it('定格：上下都不动', () => {
    for (const age of [8, 16, 30]) {
      const p = projectFeature(char({ 定型年龄: 14, 成长模式: '定格' }, age), '写实', GROWTH, 'height', 150, CFG)
      expect(p.current).toBe(150)
    }
  })

  it('无年龄 / 无成长数据 → 快照原值', () => {
    expect(projectFeature({ id: 'x', body_shape: {} }, '写实', GROWTH, 'height', 150, CFG).current).toBe(150)
    expect(projectFeature(char({}, 10), '写实', undefined, 'height', 150, CFG).factor).toBe(1)
  })

  it('读取字段的默认与容错', () => {
    expect(readAnchorAge({}, 18)).toBe(18)
    expect(readAnchorAge({ body_shape: { 定型年龄: 14 } }, 18)).toBe(14)
    expect(readAnchorAge({ body_shape: { 定型年龄: -1 } }, 18)).toBe(18)
    expect(readGrowthMode({})).toBe('跟随')
    expect(readGrowthMode({ body_shape: { 成长模式: '定格' } })).toBe('定格')
    expect(readGrowthMode({ body_shape: { 成长模式: '乱写' } })).toBe('跟随')
  })
})
